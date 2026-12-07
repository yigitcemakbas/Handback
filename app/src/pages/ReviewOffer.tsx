import { useMemo, useState } from "react";
import { useConfig, useReadContract, useReadContracts } from "wagmi";
import { readContract, signTypedData } from "wagmi/actions";
import { parseEventLogs, parseSignature, recoverTypedDataAddress } from "viem";
import { useQuery } from "@tanstack/react-query";
import { escrowAbi, escrowDomain, LEASE_OFFER_TYPES, tokenAbi } from "../lib/contracts";
import { formatAmount, formatDate, formatDuration, sameAddress } from "../lib/format";
import { useArbiterStats, useChainNow, useKeyback, useToken } from "../lib/hooks";
import { computeAgreementHash, decodeOffer, type OfferPackage } from "../lib/offer";
import { usePassport } from "../lib/passport";
import { navigate } from "../lib/router";
import { explainError, useToast, useTx } from "../lib/tx";
import { FileDrop } from "../components/FileDrop";
import { AddressTag, Amount, Button, Empty } from "../components/ui";
import { WalletButton } from "../components/WalletButton";

function Check({ ok, children }: { ok: boolean | undefined; children: React.ReactNode }) {
  return (
    <li className={`check ${ok === undefined ? "check-pending" : ok ? "check-ok" : "check-bad"}`}>
      <span className="check-mark" aria-hidden>
        {ok === undefined ? "·" : ok ? "✓" : "✗"}
      </span>
      <span>{children}</span>
    </li>
  );
}

function TrackRecord({ address }: { address: `0x${string}` }) {
  const p = usePassport(address);
  if (p.isLoading) return <span className="muted">Loading track record…</span>;
  if (!p.asLandlord) return <span className="muted">No previous Keyback leases as a landlord.</span>;
  return (
    <span>
      {p.asLandlord.count} previous lease{p.asLandlord.count === 1 ? "" : "s"}, {p.asLandlord.fullRefunds} returned in full, tenants got back{" "}
      <strong>{p.asLandlord.returnedPct}%</strong> of deposits overall. <a href={`#/passport/${address}`}>View records</a>
    </span>
  );
}

export function ReviewOffer({ encoded }: { encoded: string }) {
  const pkg = useMemo<OfferPackage | null>(() => {
    try {
      return decodeOffer(encoded);
    } catch {
      return null;
    }
  }, [encoded]);

  if (!pkg) {
    return (
      <Empty title="This offer link is damaged">
        <p className="muted">Ask the landlord to send it again, and copy the whole link.</p>
      </Empty>
    );
  }
  return <Review pkg={pkg} />;
}

function Review({ pkg }: { pkg: OfferPackage }) {
  const { address, chainId, deployment } = useKeyback();
  const config = useConfig();
  const token = useToken();
  const now = useChainNow();
  const toast = useToast();
  const { send, pending } = useTx();
  const [fileCheck, setFileCheck] = useState<boolean | null>(null);
  const [preparing, setPreparing] = useState(false);
  const o = pkg.offer;
  const arbiterStats = useArbiterStats(o.arbiter);

  const sigValid = useQuery({
    queryKey: ["offer-sig", pkg.signature],
    queryFn: async () => {
      const signer = await recoverTypedDataAddress({
        domain: escrowDomain(pkg.chainId, pkg.escrow),
        types: LEASE_OFFER_TYPES,
        primaryType: "LeaseOffer",
        message: o,
        signature: pkg.signature,
      });
      return sameAddress(signer, o.landlord);
    },
  }).data;

  const onchain = useReadContracts({
    allowFailure: false,
    contracts: [
      { address: deployment?.escrow, abi: escrowAbi, functionName: "nonceUsed", args: [o.landlord, o.nonce] },
      { address: deployment?.escrow, abi: escrowAbi, functionName: "allowedTokens", args: [o.token] },
    ],
    query: { enabled: !!deployment },
  }).data;
  const allowance = useReadContract({
    address: o.token,
    abi: tokenAbi,
    functionName: "allowance",
    args: address && deployment ? [address, deployment.escrow] : undefined,
    query: { enabled: !!address && !!deployment },
  }).data;

  const rightNetwork = pkg.chainId === chainId && sameAddress(pkg.escrow, deployment?.escrow);
  const termsIntact = computeAgreementHash(pkg.property, pkg.fileHash) === o.agreementHash;
  const notExpired = now <= o.offerExpiry;
  const unused = onchain ? !onchain[0] : undefined;
  const tokenOk = onchain ? onchain[1] : undefined;
  const isTenant = sameAddress(address, o.tenant);
  const enoughFunds = token.balance !== undefined ? token.balance >= o.deposit : undefined;
  const allGood = rightNetwork && sigValid && termsIntact && notExpired && unused && tokenOk && isTenant && enoughFunds;

  const pay = async () => {
    if (!deployment || !address) return;
    let receipt;
    if (allowance !== undefined && allowance >= o.deposit) {
      receipt = await send("Pay deposit", {
        address: deployment.escrow,
        abi: escrowAbi,
        functionName: "createLease",
        args: [o, pkg.signature],
      });
    } else {
      // EIP-2612: approve by signature, so approval + deposit is a single transaction.
      setPreparing(true);
      let permit;
      const deadline = now + 3600n;
      try {
        const [, name, version] = await readContract(config, { address: o.token, abi: tokenAbi, functionName: "eip712Domain" });
        const nonce = await readContract(config, { address: o.token, abi: tokenAbi, functionName: "nonces", args: [address] });
        const sig = await signTypedData(config, {
          domain: { name, version, chainId, verifyingContract: o.token },
          types: {
            Permit: [
              { name: "owner", type: "address" },
              { name: "spender", type: "address" },
              { name: "value", type: "uint256" },
              { name: "nonce", type: "uint256" },
              { name: "deadline", type: "uint256" },
            ],
          },
          primaryType: "Permit",
          message: { owner: address, spender: deployment.escrow, value: o.deposit, nonce, deadline },
        });
        permit = parseSignature(sig);
      } catch (e) {
        toast("error", explainError(e));
        return;
      } finally {
        setPreparing(false);
      }
      receipt = await send("Pay deposit", {
        address: deployment.escrow,
        abi: escrowAbi,
        functionName: "createLeaseWithPermit",
        args: [o, pkg.signature, deadline, Number(permit.v ?? BigInt(permit.yParity + 27)), permit.r, permit.s],
      });
    }
    if (receipt) {
      const [created] = parseEventLogs({ abi: escrowAbi, logs: receipt.logs, eventName: "LeaseCreated" });
      navigate(`/lease/${created.args.leaseId}`);
    }
  };

  return (
    <div className="review">
      <header className="page-head">
        <div>
          <h1>Lease offer</h1>
          <p className="lede-sm">{pkg.property}</p>
        </div>
      </header>

      <div className="review-grid">
        <section className="panel">
          <h3>Terms</h3>
          <dl className="terms">
            <dt>Deposit</dt>
            <dd>
              <Amount value={o.deposit} decimals={token.decimals} symbol={token.symbol} strong />
            </dd>
            <dt>Lease ends</dt>
            <dd>
              {formatDate(o.endsAt)} <span className="muted">({formatDuration(now, o.endsAt)} from now)</span>
            </dd>
            <dt>Landlord</dt>
            <dd>
              <AddressTag address={o.landlord} note={false} />
              <div className="small">
                <TrackRecord address={o.landlord} />
              </div>
            </dd>
            <dt>Tenant</dt>
            <dd>
              <AddressTag address={o.tenant} note={false} />
            </dd>
            <dt>Arbiter</dt>
            <dd>
              <AddressTag address={o.arbiter} note={false} />
              <div className="small muted">
                {arbiterStats && arbiterStats.resolved + arbiterStats.timedOut > 0
                  ? `${arbiterStats.resolved} ruling${arbiterStats.resolved === 1 ? "" : "s"}${
                      arbiterStats.avgTenantShare !== null ? `, tenants awarded ${arbiterStats.avgTenantShare.toFixed(0)}% of disputed sums on average` : ""
                    }, ${arbiterStats.timedOut} missed deadline${arbiterStats.timedOut === 1 ? "" : "s"}.`
                  : "No rulings on record yet."}
              </div>
            </dd>
            <dt>Offer expires</dt>
            <dd>{formatDate(o.offerExpiry, true)}</dd>
          </dl>
          <h4>What happens at move-out</h4>
          <ol className="mini-rules">
            <li>The landlord has 14 days after the lease ends to claim damages, with a reason. No claim = full refund.</li>
            <li>Anything not claimed comes back to you immediately.</li>
            <li>You get 7 days to accept, partly accept or dispute a claim.</li>
            <li>The arbiter can only split the disputed part, within 14 days, or it's split 50/50.</li>
          </ol>
        </section>

        <section className="panel">
          <h3>Checks, done in your browser</h3>
          <ul className="checks">
            <Check ok={rightNetwork}>Offer is for this network and this escrow contract</Check>
            <Check ok={sigValid}>Signed by the landlord's wallet (EIP-712 signature verified)</Check>
            <Check ok={termsIntact}>Property description matches the signed terms</Check>
            <Check ok={notExpired}>Offer hasn't expired</Check>
            <Check ok={unused}>Offer hasn't been used or revoked</Check>
            <Check ok={tokenOk}>Deposit token is on the escrow's allow-list</Check>
            <Check ok={address ? isTenant : undefined}>
              {address ? (isTenant ? "Your wallet is the named tenant" : "Your wallet is not the tenant named in this offer") : "Connect the tenant's wallet"}
            </Check>
            <Check ok={address ? enoughFunds : undefined}>
              {enoughFunds === false ? `You need ${formatAmount(o.deposit - (token.balance ?? 0n), token.decimals)} more ${token.symbol}` : "Enough funds for the deposit"}
            </Check>
          </ul>

          {pkg.fileHash ? (
            <div className="agreement-check">
              <h4>Written agreement</h4>
              <p className="muted small">
                The landlord signed the fingerprint of <strong>{pkg.fileName ?? "a document"}</strong>. Drop the file they sent you to confirm it's identical.
              </p>
              <FileDrop multiple={false} compact onFiles={(f) => setFileCheck(f[0].hash === pkg.fileHash)}>
                <span>
                  <strong>Check the agreement PDF</strong> <span className="muted">· drop or click</span>
                </span>
              </FileDrop>
              {fileCheck !== null ? (
                <p className={fileCheck ? "verify verify-ok" : "verify verify-bad"}>
                  {fileCheck ? "Identical to the signed agreement." : "Different file. Don't sign until you have the agreement the landlord signed."}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="pay">
            {!address ? (
              <WalletButton />
            ) : (
              <>
                <Button onClick={pay} busy={preparing || pending === "Pay deposit"} disabled={!allGood}>
                  Pay {formatAmount(o.deposit, token.decimals)} {token.symbol} into escrow
                </Button>
                <p className="muted small">
                  {allowance !== undefined && allowance >= o.deposit
                    ? "One transaction."
                    : "You'll sign a permit (free) and then send one transaction: approval and deposit happen together."}{" "}
                  The money goes to the escrow contract, never to the landlord.
                </p>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
