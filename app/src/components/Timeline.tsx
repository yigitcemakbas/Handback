import type { Address } from "viem";
import { evidenceKinds, outcomeLabels } from "../lib/contracts";
import { formatAmount, formatDate, sameAddress } from "../lib/format";
import { explorerUrl } from "../lib/explorer";
import { useHandback, type LeaseData, type TimedLeaseEvent } from "../lib/hooks";

function who(address: Address, lease: LeaseData) {
  if (sameAddress(address, lease.landlord)) return "Landlord";
  if (sameAddress(address, lease.tenant)) return "Tenant";
  if (sameAddress(address, lease.arbiter)) return "Arbiter";
  return "Someone";
}

/** The lease's history, reconstructed purely from on-chain events. */
export function Timeline({
  events,
  lease,
  decimals,
  symbol,
}: {
  events: TimedLeaseEvent[];
  lease: LeaseData;
  decimals: number;
  symbol: string;
}) {
  const { chainId } = useHandback();
  const amt = (v: bigint) => `${formatAmount(v, decimals)} ${symbol}`;

  // Collapse evidence batches (same tx) into one entry.
  const rows: { key: string; ts: bigint; title: string; body?: string}[] = [];
  for (const e of events) {
    const key = `${e.txHash}-${e.logIndex}`;
    switch (e.kind) {
      case "created":
        rows.push({ key, ts: e.timestamp, title: "Deposit locked in escrow", body: `${amt(e.deposit)} paid in by the tenant. The landlord can't spend it.` });
        break;
      case "evidence": {
        const prev = rows[rows.length - 1];
        const title = `${who(e.author, lease)} anchored ${evidenceKinds[e.evidenceKind]?.toLowerCase()} evidence`;
        if (prev && prev.key.startsWith(e.txHash)) {
          prev.body = `${prev.body}, ${e.label}`;
        } else {
          rows.push({ key, ts: e.timestamp, title, body: e.label || "(unlabelled file)" });
        }
        break;
      }
      case "claim":
        rows.push({
          key,
          ts: e.timestamp,
          title: `Landlord claimed ${amt(e.amount)}`,
          body: `“${e.reason}”${e.released > 0n ? ` · ${amt(e.released)} released to the tenant immediately.` : ""}`,
        });
        break;
      case "answer":
        rows.push({
          key,
          ts: e.timestamp,
          title: e.disputed === 0n ? "Tenant accepted the claim" : `Tenant disputed ${amt(e.disputed)}`,
          body: e.accepted > 0n ? `${amt(e.accepted)} accepted and paid to the landlord.` : "Nothing accepted.",
        });
        break;
      case "settlement":
        rows.push({ key, ts: e.timestamp, title: `${who(e.by, lease)} proposed a settlement`, body: `${amt(e.tenantShare)} of the disputed amount to the tenant.` });
        break;
      case "ruling":
        rows.push({ key, ts: e.timestamp, title: "Arbiter ruled", body: `${amt(e.toTenant)} to the tenant, ${amt(e.toLandlord)} to the landlord.` });
        break;
      case "closed":
        rows.push({
          key,
          ts: e.timestamp,
          title: `Closed: ${outcomeLabels[e.outcome]}`,
          body: `Tenant received ${amt(e.paidToTenant)}, landlord ${amt(e.paidToLandlord)}. Rental records issued to both.`,
        });
        break;
    }
  }

  if (!rows.length) return <p className="muted">No events yet.</p>;
  return (
    <ol className="history">
      {rows.map((r) => {
        const url = explorerUrl(chainId, "tx", r.key.split("-")[0]);
        return (
          <li key={r.key}>
            <div>{r.title}</div>
            {r.body ? <div className="muted small">{r.body}</div> : null}
            <div className="muted small">
              {formatDate(r.ts, true)}
              {url ? (
                <>
                  {" · "}
                  <a href={url} target="_blank" rel="noreferrer">
                    Etherscan
                  </a>
                </>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
