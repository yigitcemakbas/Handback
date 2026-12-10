import { useEffect, useMemo, useState } from "react";
import { useConfig } from "wagmi";
import { signTypedData } from "wagmi/actions";
import { parseUnits, type Hex } from "viem";
import { escrowAbi, escrowDomain, LEASE_OFFER_TYPES } from "../lib/contracts";
import { DEMO_ACCOUNTS, useDemo } from "../lib/demoConnector";
import { asAddress, formatDate, sameAddress } from "../lib/format";
import { useChainNow, useHandback, useToken } from "../lib/hooks";
import { computeAgreementHash, offerLink, randomNonce, type OfferPackage } from "../lib/offer";
import { explainError, useToast, useTx } from "../lib/tx";
import { Button, Empty, Field, PageHead } from "../components/ui";

const DAY = 86400n;
const OFFER_VALID_DAYS = 7n;

/** Seconds since epoch -> value for <input type="datetime-local"> in the viewer's time zone. */
function toLocalInput(seconds: bigint) {
  const d = new Date(Number(seconds) * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Quick lease lengths. The short ones let a testnet demo reach move-out in real time. */
const DEMO_LENGTH = 3n * 60n;
const END_PRESETS: { label: string; seconds: bigint }[] = [
  { label: "3 min", seconds: DEMO_LENGTH },
  { label: "15 min", seconds: 15n * 60n },
  { label: "6 months", seconds: 182n * DAY },
  { label: "1 year", seconds: 365n * DAY },
];

export function NewOffer() {
  const { address, chainId, deployment } = useHandback();
  const config = useConfig();
  const token = useToken();
  const now = useChainNow();
  const toast = useToast();
  const { send, pending } = useTx();
  const demo = useDemo();

  const [property, setProperty] = useState("");
  const [tenant, setTenant] = useState("");
  const [arbiter, setArbiter] = useState("");
  // Acting as a demo account: everything is filled in, so the offer is one click.
  useEffect(() => {
    if (!demo.active) return;
    setProperty((p) => p || "Flat 3B, 12 Elm Street");
    setTenant((t) => t || DEMO_ACCOUNTS[1].address);
    setArbiter((a) => a || DEMO_ACCOUNTS[2].address);
    // A 3-minute lease: it ends while the presenter shows the evidence and rule checks, so the
    // claim, dispute and ruling can follow on the same lease, live on a public chain.
    setLength(DEMO_LENGTH);
  }, [demo.active]);
  const [deposit, setDeposit] = useState("1200");
  // A preset is a length counted from the moment of signing; typing a date sets a fixed end instead.
  const [length, setLength] = useState<bigint | null>(365n * DAY);
  const [endLocal, setEndLocal] = useState("");
  const [signing, setSigning] = useState(false);
  const [result, setResult] = useState<OfferPackage | null>(null);
  const [copied, setCopied] = useState(false);
  const [tried, setTried] = useState(false);

  const tenantAddr = asAddress(tenant);
  const arbiterAddr = asAddress(arbiter);
  const endsAtMs = new Date(endLocal).getTime();
  const endsAt = length !== null ? now + length : Number.isFinite(endsAtMs) ? BigInt(Math.floor(endsAtMs / 1000)) : 0n;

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
    return (
      <>
        <PageHead title="New lease offer" />
        <Empty title="Connect a wallet to create a lease offer." />
      </>
    );
  }

  const sign = async () => {
    setTried(true);
    if (problems.length || !tenantAddr || !arbiterAddr) return;
    setSigning(true);
    try {
      const fileHash: Hex | null = null;
      const offer = {
        landlord: address,
        tenant: tenantAddr,
        arbiter: arbiterAddr,
        token: deployment.token,
        deposit: depositUnits,
        endsAt,
        agreementHash: computeAgreementHash(property, fileHash),
        nonce: randomNonce(),
        offerExpiry: now + OFFER_VALID_DAYS * DAY,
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
        fileName: null,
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
      <>
        <PageHead title="Offer signed" sub="No transaction was sent and signing cost nothing. The lease starts when the tenant pays the deposit." />
        <div className="narrow">
        <section className="panel">
          <Field label="Send this link to the tenant" hint={`Valid until ${formatDate(result.offer.offerExpiry, true)}.`}>
            <textarea readOnly rows={4} value={link} onFocus={(e) => e.target.select()} />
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
            <Button
              variant="secondary"
              onClick={async () => {
                if (demo.active) await demo.actAs("Tenant");
                window.location.href = link;
              }}
            >
              Open as tenant
            </Button>
            <Button
              variant="secondary"
              busy={pending === "Cancel offer"}
              onClick={async () => {
                if (await send("Cancel offer", { address: deployment.escrow, abi: escrowAbi, functionName: "cancelOffer", args: [result.offer.nonce] })) {
                  setResult(null);
                }
              }}
            >
              Revoke
            </Button>
          </div>
        </section>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHead title="New lease offer" sub="You sign the terms off-chain for free. The tenant pays the deposit into escrow, never to you." />
      <div className="narrow">
      <section className="panel">
        <Field label="Property">
          <input placeholder="Flat 3B, 12 Elm Street" value={property} onChange={(e) => setProperty(e.target.value)} />
        </Field>
        <Field label="Tenant address">
          <input placeholder="0x…" value={tenant} onChange={(e) => setTenant(e.target.value)} />
        </Field>
        <Field label="Arbiter address">
          <input placeholder="0x…" value={arbiter} onChange={(e) => setArbiter(e.target.value)} />
        </Field>

        <Field label={`Deposit (${token.symbol})`}>
          <input inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} />
        </Field>

        <Field label="Lease ends">
          <input
            type="datetime-local"
            value={length !== null ? toLocalInput(endsAt) : endLocal}
            onChange={(e) => {
              setLength(null);
              setEndLocal(e.target.value);
            }}
          />
        </Field>
        <p className="row small" style={{ marginTop: -8 }}>
          {END_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className="link"
              style={length === p.seconds ? { fontWeight: 600, textDecoration: "none" } : undefined}
              onClick={() => setLength(p.seconds)}
            >
              {p.label}
            </button>
          ))}
          {length !== null && length < DAY ? <span className="muted">Ends {length / 60n} minutes after you sign.</span> : null}
        </p>

        {tried && problems.length ? <p className="error small">{problems[0]}</p> : null}
        <Button onClick={sign} busy={signing}>
          Sign offer
        </Button>
        <p className="muted small" style={{ margin: "10px 0 0" }}>
          After the lease ends you have 14 days to claim damages. No claim means a full refund.
        </p>
      </section>
      </div>
    </>
  );
}
