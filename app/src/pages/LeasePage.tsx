import { Status } from "../lib/contracts";
import { formatDate, sameAddress } from "../lib/format";
import { useChainNow, useHandback, useLease, useLeaseEvents, useToken } from "../lib/hooks";
import { describeStage } from "../lib/stage";
import { revertName } from "../lib/tx";
import { ActionPanel } from "../components/ActionPanel";
import { DepositBar } from "../components/DepositBar";
import { EvidencePanel } from "../components/EvidencePanel";
import { RuleChecks } from "../components/RuleChecks";
import { Timeline } from "../components/Timeline";
import { WalletStrip } from "../components/WalletStrip";
import { AddressTag, Amount, Deadline, Empty, Pill } from "../components/ui";

export function LeasePage({ id }: { id: string }) {
  const leaseId = /^\d+$/.test(id) ? BigInt(id) : undefined;
  const { address, deployment } = useHandback();
  const now = useChainNow();
  const token = useToken();
  const { data: lease, isLoading, error } = useLease(leaseId);
  const events = useLeaseEvents(leaseId).data ?? [];

  if (!deployment) return <Empty title="Connect to a supported network to view leases" />;
  if (isLoading) return <p className="muted">Loading lease…</p>;
  if (error && revertName(error) !== "LeaseNotFound") return <Empty title={`Couldn't load lease No. ${id}`} />;
  if (!lease || leaseId === undefined) return <Empty title={`Lease No. ${id} doesn't exist`} />;

  const stage = describeStage(lease, now);
  const isParty = [lease.landlord, lease.tenant, lease.arbiter].some((a) => sameAddress(a, address));
  const claim = events.find((e) => e.kind === "claim");

  return (
    <div className="lease">
      <header className="lease-head">
        <div>
          <p className="muted">
            <a href="#/">Leases</a> / No. {id}
          </p>
          <h1>Lease No. {id}</h1>
          <Pill tone={stage.tone}>{stage.label}</Pill>
        </div>
        {stage.deadline && stage.deadlineLabel ? <Deadline at={stage.deadline} now={now} label={stage.deadlineLabel} /> : null}
      </header>

      {isParty ? <WalletStrip /> : null}

      <div className="lease-grid">
        <div className="lease-main">
          <DepositBar lease={lease} decimals={token.decimals} symbol={token.symbol} />

          {claim && claim.kind === "claim" && lease.status !== Status.Active ? (
            <blockquote className="claim-reason">
              <span className="muted small">Landlord's claim reason</span>
              <p>{claim.reason}</p>
            </blockquote>
          ) : null}

          <ActionPanel leaseId={leaseId} lease={lease} stage={stage} now={now} decimals={token.decimals} symbol={token.symbol} />

          <EvidencePanel leaseId={leaseId} lease={lease} events={events} />

          <RuleChecks leaseId={leaseId} lease={lease} />
        </div>

        <aside className="lease-side">
          <section className="panel">
            <h3>Parties</h3>
            <dl className="terms">
              <dt>Landlord</dt>
              <dd>
                <AddressTag address={lease.landlord} note={false} />
              </dd>
              <dt>Tenant</dt>
              <dd>
                <AddressTag address={lease.tenant} note={false} />
              </dd>
              <dt>Arbiter</dt>
              <dd>
                <AddressTag address={lease.arbiter} note={false} />
              </dd>
            </dl>
          </section>
          <section className="panel">
            <h3>Terms</h3>
            <dl className="terms">
              <dt>Deposit</dt>
              <dd>
                <Amount value={lease.deposit} decimals={token.decimals} symbol={token.symbol} strong />
              </dd>
              <dt>Started</dt>
              <dd>{formatDate(lease.createdAt)}</dd>
              <dt>Ends</dt>
              <dd>{formatDate(lease.endsAt)}</dd>
              <dt>Agreement</dt>
              <dd className="mono small" title={lease.agreementHash}>
                {lease.agreementHash.slice(0, 18)}…
              </dd>
            </dl>
          </section>
          <section className="panel">
            <h3>History</h3>
            <Timeline events={events} lease={lease} decimals={token.decimals} symbol={token.symbol} />
          </section>
        </aside>
      </div>
    </div>
  );
}
