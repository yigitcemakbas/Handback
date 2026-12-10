import { Status } from "../lib/contracts";
import { formatAmount, formatDate } from "../lib/format";
import { useChainNow, useHandback, useLease, useLeaseEvents, useToken } from "../lib/hooks";
import { describeStage } from "../lib/stage";
import { revertName } from "../lib/tx";
import { ActionPanel } from "../components/ActionPanel";
import { EvidencePanel } from "../components/EvidencePanel";
import { RuleChecks } from "../components/RuleChecks";
import { Timeline } from "../components/Timeline";
import { AddressTag, Deadline, Empty, PageHead } from "../components/ui";

export function LeasePage({ id }: { id: string }) {
  const leaseId = /^\d+$/.test(id) ? BigInt(id) : undefined;
  const { deployment } = useHandback();
  const now = useChainNow();
  const token = useToken();
  const { data: lease, isLoading, error } = useLease(leaseId);
  const events = useLeaseEvents(leaseId, lease ? BigInt(lease.createdAt) : undefined).data ?? [];

  if (!deployment) return <Empty title="Connect to a supported network to view leases." />;
  if (isLoading) return <p className="muted">Loading…</p>;
  if (error && revertName(error) !== "LeaseNotFound") return <Empty title={`Couldn't load lease ${id}.`} />;
  if (!lease || leaseId === undefined) return <Empty title={`Lease ${id} doesn't exist.`} />;

  const stage = describeStage(lease, now);
  const claim = events.find((e) => e.kind === "claim");
  const amt = (v: bigint) => `${formatAmount(v, token.decimals)} ${token.symbol}`;
  const held = lease.deposit - lease.paidToTenant - lease.paidToLandlord;

  return (
    <>
      <PageHead
        title={
          <>
            Lease {id} <span className="tag" style={{ verticalAlign: "middle", fontWeight: 400 }}>{stage.label}</span>
          </>
        }
        sub={stage.deadline && stage.deadlineLabel ? <Deadline at={stage.deadline} now={now} label={stage.deadlineLabel} /> : "No open deadlines."}
      />

      <div className="grid">
      <div>
        <ActionPanel leaseId={leaseId} lease={lease} stage={stage} now={now} decimals={token.decimals} symbol={token.symbol} />
        <EvidencePanel leaseId={leaseId} lease={lease} events={events} now={now} />
        <RuleChecks leaseId={leaseId} lease={lease} />
      </div>
      <div>
      <section className="panel">
        <h2>Details</h2>
        <dl>
          <dt>Deposit</dt>
          <dd>{amt(lease.deposit)}</dd>
          <dt>In escrow</dt>
          <dd>{amt(held)}</dd>
          <dt>Paid to tenant</dt>
          <dd>{amt(lease.paidToTenant)}</dd>
          <dt>Paid to landlord</dt>
          <dd>{amt(lease.paidToLandlord)}</dd>
          {claim && claim.kind === "claim" && lease.status !== Status.Active ? (
            <>
              <dt>Claim reason</dt>
              <dd>{claim.reason}</dd>
            </>
          ) : null}
          <dt>Landlord</dt>
          <dd>
            <AddressTag address={lease.landlord} />
          </dd>
          <dt>Tenant</dt>
          <dd>
            <AddressTag address={lease.tenant} />
          </dd>
          <dt>Arbiter</dt>
          <dd>
            <AddressTag address={lease.arbiter} />
          </dd>
          <dt>Ends</dt>
          <dd>{formatDate(lease.endsAt)}</dd>
        </dl>
      </section>
      <section className="panel">
        <h2>History</h2>
        <Timeline events={events} lease={lease} decimals={token.decimals} symbol={token.symbol} />
      </section>
      </div>
      </div>
    </>
  );
}
