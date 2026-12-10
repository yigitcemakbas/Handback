import { useMemo, useState } from "react";
import { useConfig, useReadContract, useReadContracts } from "wagmi";
import { getBlock, getPublicClient, readContract, signTypedData } from "wagmi/actions";
import { parseEventLogs, parseSignature, recoverTypedDataAddress } from "viem";
import { useQuery } from "@tanstack/react-query";
import { escrowAbi, escrowDomain, LEASE_OFFER_TYPES, tokenAbi } from "../lib/contracts";
import { formatAmount, formatDate, sameAddress } from "../lib/format";
import { useChainNow, useHandback, useToken } from "../lib/hooks";
import { computeAgreementHash, decodeOffer, type OfferPackage } from "../lib/offer";
import { usePassport } from "../lib/passport";
import { navigate } from "../lib/router";
import { explainError, useToast, useTx } from "../lib/tx";
import { FileDrop } from "../components/FileDrop";
import { AddressTag, Amount, Button, Empty, PageHead } from "../components/ui";
import { WalletButton } from "../components/WalletButton";

const min = (a: bigint, b: bigint) => (a < b ? a : b); // the test faucet mints at most 10,000 per call

function Check({ ok, children }: { ok: boolean | undefined; children: React.ReactNode }) {
  return (
    <li>
      <span className={ok === undefined ? "muted" : ok ? "ok" : "bad"}>{ok === undefined ? "…" : ok ? "OK" : "No"}</span> · {children}
    </li>
  );
}

function TrackRecord({ address }: { address: `0x${string}` }) {
  const p = usePassport(address);
  if (p.isLoading || !p.asLandlord) return null;
  return (
    <span className="muted small">
      {" "}
      · {p.asLandlord.count} past lease{p.asLandlord.count === 1 ? "" : "s"}, {p.asLandlord.returnedPct}% returned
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
<Empty title="This offer link is damaged. Ask the landlord to send it again." />
    );
  }
  return <Review pkg={pkg} />;
}

function Review({ pkg }: { pkg: OfferPackage }) {
  const { address, chainId, deployment } = useHandback();
  const config = useConfig();
  const token = useToken();
  const now = useChainNow();
  const toast = useToast();
  const { send, pending } = useTx();
  const [fileCheck, setFileCheck] = useState<boolean | null>(null);
  const [preparing, setPreparing] = useState(false);
  const o = pkg.offer;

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
      let deadline = 0n;
      try {
        // Read chain time now, not from the last render: a stale (or wall-clock) value can put the
        // deadline in the chain's past, and an expired permit fails silently inside the contract.
        deadline = (await getBlock(config)).timestamp + 3600n;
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
      const call = {
        address: deployment.escrow,
        abi: escrowAbi,
        functionName: "createLeaseWithPermit" as const,
        args: [o, pkg.signature, deadline, Number(permit.v ?? BigInt(permit.yParity + 27)), permit.r, permit.s] as const,
      };
      // The contract wraps permit() in try/catch (a front-run permit must not block the deposit). Some gas
      // estimators (Hardhat's) probe with too little gas, the permit fails inside the try, and they report an
      // allowance error instead of a number. Sepolia's estimate is right (about 1.46M for new accounts), so use
      // it with a margin, and fall back to a generous fixed limit only when estimation fails.
      let gas = 3_000_000n;
      try {
        gas = ((await getPublicClient(config)!.estimateContractGas({ ...call, account: address })) * 12n) / 10n;
      } catch {
        /* keep the fallback */
      }
      receipt = await send("Pay deposit", { ...call, gas });
    }
    if (receipt) {
      const [created] = parseEventLogs({ abi: escrowAbi, logs: receipt.logs, eventName: "LeaseCreated" });
      navigate(`/lease/${created.args.leaseId}`);
    }
  };

  return (
    <>
      <PageHead title="Lease offer" sub={pkg.property} />
      <div className="grid-2">
      <section className="panel">
        <h2>Terms</h2>
        <dl>
          <dt>Deposit</dt>
          <dd>
            <Amount value={o.deposit} decimals={token.decimals} symbol={token.symbol} />
          </dd>
          <dt>Lease ends</dt>
          <dd>{formatDate(o.endsAt)}</dd>
          <dt>Landlord</dt>
          <dd>
            <AddressTag address={o.landlord} />
            <TrackRecord address={o.landlord} />
          </dd>
          <dt>Tenant</dt>
          <dd>
            <AddressTag address={o.tenant} />
          </dd>
          <dt>Arbiter</dt>
          <dd>
            <AddressTag address={o.arbiter} />
          </dd>
          <dt>Offer expires</dt>
          <dd>{formatDate(o.offerExpiry, true)}</dd>
        </dl>
      </section>

      <section className="panel">
        <h2>Checks</h2>
        <ul className="plain">
          <Check ok={rightNetwork}>Right network and contract</Check>
          <Check ok={sigValid}>Signed by the landlord</Check>
          <Check ok={termsIntact}>Terms unchanged</Check>
          <Check ok={notExpired}>Not expired</Check>
          <Check ok={unused}>Not used or revoked</Check>
          <Check ok={tokenOk}>Token allowed</Check>
          <Check ok={address ? isTenant : undefined}>{address && !isTenant ? "Your wallet is not the tenant" : "Your wallet is the tenant"}</Check>
          <Check ok={address ? enoughFunds : undefined}>
            {enoughFunds === false ? `Need ${formatAmount(o.deposit - (token.balance ?? 0n), token.decimals)} more ${token.symbol}` : "Enough funds"}
            {enoughFunds === false && deployment?.testToken ? (
              <>
                {" "}
                <button
                  className="link"
                  disabled={pending === "Get test tokens"}
                  onClick={() =>
                    send("Get test tokens", { address: o.token, abi: tokenAbi, functionName: "faucet", args: [min(o.deposit - (token.balance ?? 0n), 10_000n * 10n ** BigInt(token.decimals))] })
                  }
                >
                  {pending === "Get test tokens" ? "Getting…" : `Get free test ${token.symbol}`}
                </button>
              </>
            ) : null}
          </Check>
        </ul>

        {pkg.fileHash ? (
          <>
            <FileDrop multiple={false} onFiles={(f) => setFileCheck(f[0].hash === pkg.fileHash)}>
              Check the agreement file ({pkg.fileName ?? "document"})
            </FileDrop>
            {fileCheck !== null ? (
              <p className={fileCheck ? "ok small" : "bad small"}>{fileCheck ? "Matches the signed agreement." : "Different file. Don't pay yet."}</p>
            ) : null}
          </>
        ) : null}

        {!address ? (
          <WalletButton />
        ) : (
          <Button onClick={pay} busy={preparing || pending === "Pay deposit"} disabled={!allGood}>
            Pay {formatAmount(o.deposit, token.decimals)} {token.symbol} into escrow
          </Button>
        )}
        <p className="muted small" style={{ margin: "10px 0 0" }}>
          The deposit goes to the escrow contract, never to the landlord.
        </p>
      </section>
      </div>
    </>
  );
}
