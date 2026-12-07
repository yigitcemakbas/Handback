import { useState } from "react";
import { useReadContract, useReadContracts } from "wagmi";
import { escrowAbi } from "../lib/contracts";
import { formatDuration, sameAddress } from "../lib/format";
import { useChainNow, useHandback, useToken, type LeaseData } from "../lib/hooks";
import { extractEncodedOffer } from "../lib/offer";
import { navigate } from "../lib/router";
import { describeStage } from "../lib/stage";
import { WalletButton } from "../components/WalletButton";
import { WalletStrip } from "../components/WalletStrip";
import { AddressTag, Amount, Button, Empty, Pill } from "../components/ui";

const rules = [
  { when: "Signing", what: "The landlord signs the terms for free and sends a link. The tenant pays the deposit into escrow. The landlord never holds it." },
  { when: "During the lease", what: "Either side anchors move-in photos. Only their fingerprints go on-chain, so nobody can swap a photo later." },
  { when: "Lease end + 14 days", what: "The landlord may claim damages, with a written reason. No claim means a full automatic refund." },
  { when: "+ 7 days", what: "The tenant accepts, partly accepts or disputes. Undisputed money moves at once." },
  { when: "+ 14 days", what: "The arbiter splits only the disputed part, and can never keep any of it. Silence means a 50/50 split." },
  { when: "Closing", what: "Both sides receive a soulbound rental record: a portable, verifiable rental history." },
];

function Landing() {
  return (
    <div className="landing">
      <section className="hero">
        <h1>A rental deposit nobody can hold hostage.</h1>
        <p className="lede">
          Handback keeps a tenant's security deposit in a smart contract instead of the landlord's bank account. The rules for getting it back are written
          in code: hard deadlines, tamper-proof evidence, and a full refund by default if the landlord stays silent.
        </p>
        <div className="row">
          <WalletButton />
          <a className="btn btn-ghost" href="#/how">
            How disputes work
          </a>
        </div>
      </section>
      <section className="rules">
        <h2>The rules, fixed in code</h2>
        <p className="muted">Neither party can change them, and neither can we.</p>
        <ol className="rules-list">
          {rules.map((r) => (
            <li key={r.when}>
              <span className="rules-when">{r.when}</span>
              <span className="rules-what">{r.what}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function LeaseRow({ id, lease, me, now }: { id: bigint; lease: LeaseData; me?: string; now: bigint }) {
  const token = useToken();
  const stage = describeStage(lease, now);
  const role = sameAddress(me, lease.landlord) ? "Landlord" : sameAddress(me, lease.tenant) ? "Tenant" : "Arbiter";
  const other = role === "Tenant" ? lease.landlord : lease.tenant;
  return (
    <tr className="clickable" onClick={() => navigate(`/lease/${id}`)}>
      <td className="mono">No. {id.toString()}</td>
      <td>{role}</td>
      <td onClick={(e) => e.stopPropagation()}>
        <AddressTag address={other} />
      </td>
      <td className="num">
        <Amount value={lease.deposit} decimals={token.decimals} symbol={token.symbol} />
      </td>
      <td>
        <Pill tone={stage.tone}>{stage.label}</Pill>
      </td>
      <td className="muted">
        {stage.deadline
          ? `${stage.deadlineLabel} in ${formatDuration(now, stage.deadline)}`
          : stage.finalizable
            ? "Ready to finalise"
            : "—"}
      </td>
    </tr>
  );
}

function Dashboard() {
  const { address, deployment } = useHandback();
  const now = useChainNow();
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState("");

  const ids = useReadContract({
    address: deployment?.escrow,
    abi: escrowAbi,
    functionName: "leasesOf",
    args: address ? [address] : undefined,
    query: { enabled: !!address && !!deployment },
  }).data;
  const uniqueIds = [...new Set(ids ?? [])].reverse();
  const leases = useReadContracts({
    allowFailure: false,
    contracts: uniqueIds.map((id) => ({ address: deployment?.escrow, abi: escrowAbi, functionName: "getLease", args: [id] }) as const),
    query: { enabled: uniqueIds.length > 0 },
  }).data as LeaseData[] | undefined;

  const openLink = () => {
    const encoded = extractEncodedOffer(link);
    if (!encoded) return setLinkError("That doesn't look like a Handback offer link.");
    navigate(`/offer/${encoded}`);
  };

  return (
    <div className="dashboard">
      <header className="page-head">
        <div>
          <h1>Your leases</h1>
          <p className="muted">Every deposit you hold a stake in, as landlord, tenant or arbiter.</p>
        </div>
        <Button onClick={() => navigate("/new")}>New lease offer</Button>
      </header>

      <WalletStrip />

      <section className="panel">
        {uniqueIds.length === 0 ? (
          <Empty title="No leases yet">
            <p className="muted">Landlords start by creating an offer. Tenants open the offer link their landlord sent them.</p>
          </Empty>
        ) : (
          <table className="ledger ledger-leases">
            <thead>
              <tr>
                <th>Lease</th>
                <th>Your role</th>
                <th>Other party</th>
                <th className="num">Deposit</th>
                <th>Stage</th>
                <th>Next</th>
              </tr>
            </thead>
            <tbody>
              {leases
                ? uniqueIds.map((id, i) => <LeaseRow key={id.toString()} id={id} lease={leases[i]} me={address} now={now} />)
                : null}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel panel-inline">
        <label className="field grow">
          <span className="field-label">Received an offer link?</span>
          <input
            className="input"
            placeholder="Paste the link your landlord sent you"
            value={link}
            onChange={(e) => {
              setLink(e.target.value);
              setLinkError("");
            }}
            onKeyDown={(e) => e.key === "Enter" && openLink()}
          />
          {linkError ? <span className="field-error">{linkError}</span> : null}
        </label>
        <Button variant="secondary" onClick={openLink} disabled={!link}>
          Review offer
        </Button>
      </section>
    </div>
  );
}

export function Home() {
  const { isConnected } = useHandback();
  return isConnected ? <Dashboard /> : <Landing />;
}
