import { useMemo, useState } from "react";
import { useConfig } from "wagmi";
import { signTypedData } from "wagmi/actions";
import { parseUnits, type Hex } from "viem";
import { escrowAbi, escrowDomain, LEASE_OFFER_TYPES } from "../lib/contracts";
import { DEMO_ACCOUNTS, DEMO_CHAIN_ID } from "../lib/demoConnector";
import type { HashedFile } from "../lib/files";
import { asAddress, formatAmount, formatDate, sameAddress } from "../lib/format";
import { useArbiterStats, useChainNow, useHandback, useToken } from "../lib/hooks";
import { computeAgreementHash, offerLink, randomNonce, type OfferPackage } from "../lib/offer";
import { explainError, useToast, useTx } from "../lib/tx";
import { FileDrop } from "../components/FileDrop";
import { Button, Empty, Field } from "../components/ui";

const DAY = 86400n;

function toDateInput(seconds: bigint) {
  return new Date(Number(seconds) * 1000).toISOString().slice(0, 10);
}

export function NewOffer() {
  const { address, chainId, deployment } = useHandback();
  const config = useConfig();
  const token = useToken();
  const now = useChainNow();
  const toast = useToast();
  const { send, pending } = useTx();
  const isLocal = chainId === DEMO_CHAIN_ID;

  const [property, setProperty] = useState("");
  const [tenant, setTenant] = useState(isLocal ? DEMO_ACCOUNTS[1].address : "");
  const [arbiter, setArbiter] = useState(isLocal ? DEMO_ACCOUNTS[2].address : "");
  const [deposit, setDeposit] = useState("1200");
  const [endDate, setEndDate] = useState(() => toDateInput(now + 365n * DAY));
  const [validDays, setValidDays] = useState(7);
  const [file, setFile] = useState<HashedFile | null>(null);
  const [signing, setSigning] = useState(false);
  const [result, setResult] = useState<OfferPackage | null>(null);
  const [copied, setCopied] = useState(false);

  const tenantAddr = asAddress(tenant);
  const arbiterAddr = asAddress(arbiter);
  const arbiterStats = useArbiterStats(arbiterAddr);
  const endsAt = BigInt(Math.floor(new Date(`${endDate}T12:00:00Z`).getTime() / 1000));

  const depositUnits = useMemo(() => {
    try {
      return parseUnits(deposit || "0", token.decimals);
    } catch {
      return 0n;
    }
  }, [deposit, token.decimals]);

  const problems: string[] = [];
  if (!property.trim()) problems.push("Describe the property.");
  if (!tenantAddr) problems.push("Enter the tenant's wallet address.");
  if (!arbiterAddr) problems.push("Enter an arbiter address.");
  if (tenantAddr && sameAddress(tenantAddr, address)) problems.push("You can't be your own tenant.");
  if (arbiterAddr && (sameAddress(arbiterAddr, address) || sameAddress(arbiterAddr, tenantAddr)))
    problems.push("The arbiter must be independent of both parties.");
  if (depositUnits <= 0n) problems.push("Enter a deposit amount.");
  if (!(endsAt > now)) problems.push("The lease must end in the future.");

  if (!address || !deployment) {
    return <Empty title="Connect a wallet to create a lease offer" />;
  }

  const sign = async () => {
    if (problems.length || !tenantAddr || !arbiterAddr) return;
    setSigning(true);
    try {
      const fileHash: Hex | null = file?.hash ?? null;
      const offer = {
        landlord: address,
        tenant: tenantAddr,
        arbiter: arbiterAddr,
        token: deployment.token,
        deposit: depositUnits,
        endsAt,
        agreementHash: computeAgreementHash(property, fileHash),
        nonce: randomNonce(),
        offerExpiry: now + BigInt(validDays) * DAY,
      };
      const signature = await signTypedData(config, {
        domain: escrowDomain(chainId, deployment.escrow),
        types: LEASE_OFFER_TYPES,
        primaryType: "LeaseOffer",
        message: offer,
      });
      setResult({
        v: 1,
        chainId,
        escrow: deployment.escrow,
        offer,
        signature,
        property: property.trim(),
        fileHash,
        fileName: file?.file.name ?? null,
      });
    } catch (e) {
      toast("error", explainError(e));
    } finally {
      setSigning(false);
    }
  };

  if (result) {
    const link = offerLink(result);
    return (
      <div className="narrow">
        <header className="page-head">
          <div>
            <h1>Offer signed</h1>
            <p className="muted">
              Signing cost you nothing: no transaction was sent. Send this link to your tenant by any channel. When they pay the deposit, the lease starts.
            </p>
          </div>
        </header>
        <section className="panel">
          <Field label="Offer link" hint={`Valid until ${formatDate(result.offer.offerExpiry, true)}. The link contains the signed terms; it can't be edited.`}>
            <textarea className="input mono linkbox" readOnly rows={4} value={link} onFocus={(e) => e.target.select()} />
          </Field>
          <div className="row">
            <Button
              onClick={() => {
                navigator.clipboard.writeText(link);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? "Copied" : "Copy link"}
            </Button>
            <a className="btn btn-secondary" href={link}>
              Preview as tenant
            </a>
            <Button
              variant="ghost"
              busy={pending === "Cancel offer"}
              onClick={async () => {
                if (await send("Cancel offer", { address: deployment.escrow, abi: escrowAbi, functionName: "cancelOffer", args: [result.offer.nonce] })) {
                  setResult(null);
                }
              }}
            >
              Revoke this offer
            </Button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="narrow">
      <header className="page-head">
        <div>
          <h1>New lease offer</h1>
          <p className="muted">You sign the terms off-chain (free). The tenant reviews them and pays the deposit into escrow, not to you.</p>
        </div>
      </header>

      <section className="panel form">
        <Field label="Property" hint="Shown to the tenant and sealed into the signed terms.">
          <input className="input" placeholder="Flat 3B, 12 Elm Street, Leeds" value={property} onChange={(e) => setProperty(e.target.value)} />
        </Field>

        <div className="form-2">
          <Field label="Tenant's wallet address">
            <input className="input mono" placeholder="0x…" value={tenant} onChange={(e) => setTenant(e.target.value)} />
          </Field>
          <Field
            label="Arbiter"
            hint={
              arbiterStats ? (
                <>
                  Track record: {arbiterStats.resolved} ruling{arbiterStats.resolved === 1 ? "" : "s"}
                  {arbiterStats.avgTenantShare !== null ? `, tenants awarded ${arbiterStats.avgTenantShare.toFixed(0)}% of disputed sums on average` : ""},{" "}
                  {arbiterStats.timedOut} missed deadline{arbiterStats.timedOut === 1 ? "" : "s"}.
                </>
              ) : (
                "A mediator both sides trust, e.g. a letting agency or deposit scheme."
              )
            }
          >
            <input className="input mono" placeholder="0x…" value={arbiter} onChange={(e) => setArbiter(e.target.value)} />
          </Field>
        </div>

        <div className="form-3">
          <Field label={`Deposit (${token.symbol})`}>
            <input className="input mono" inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} />
          </Field>
          <Field label="Lease ends">
            <input className="input" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </Field>
          <Field label="Offer valid for">
            <select className="input" value={validDays} onChange={(e) => setValidDays(Number(e.target.value))}>
              {[3, 7, 14, 30].map((d) => (
                <option key={d} value={d}>
                  {d} days
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field label="Written agreement (optional)" hint="The PDF stays on your device. Its fingerprint is signed, so the tenant can check they received the exact document.">
          {file ? (
            <div className="filechip">
              <span>{file.file.name}</span>
              <span className="mono muted">{file.hash.slice(0, 14)}…</span>
              <button className="link-btn" onClick={() => setFile(null)}>
                remove
              </button>
            </div>
          ) : (
            <FileDrop multiple={false} onFiles={(f) => setFile(f[0])} compact>
              <span>
                <strong>Attach the rental agreement</strong> <span className="muted">· drop or click</span>
              </span>
            </FileDrop>
          )}
        </Field>

        <div className="summary">
          <p>
            You will offer a lease ending <strong>{formatDate(endsAt)}</strong> with a deposit of{" "}
            <strong className="mono">
              {formatAmount(depositUnits, token.decimals)} {token.symbol}
            </strong>
            . After it ends you will have 14 days to claim damages; otherwise the deposit returns to the tenant automatically.
          </p>
        </div>

        {problems.length ? <p className="field-error">{problems[0]}</p> : null}
        <Button onClick={sign} busy={signing} disabled={problems.length > 0}>
          Sign offer
        </Button>
      </section>
    </div>
  );
}
