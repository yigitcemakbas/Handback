import type { LeaseData } from "../lib/hooks";
import { depositBreakdown } from "../lib/stage";
import { formatAmount } from "../lib/format";

const segments = [
  { key: "toTenant", label: "Returned to tenant", cls: "seg-tenant" },
  { key: "held", label: "Held in escrow", cls: "seg-held" },
  { key: "claimed", label: "Claimed by landlord, awaiting tenant", cls: "seg-claimed" },
  { key: "disputed", label: "In dispute", cls: "seg-disputed" },
  { key: "toLandlord", label: "Paid to landlord", cls: "seg-landlord" },
] as const;

/**
 * The deposit as one physical object: every unit is always in exactly one place.
 * This mirrors the contract's core invariant (paidToTenant + paidToLandlord + held == deposit).
 */
export function DepositBar({ lease, decimals, symbol }: { lease: LeaseData; decimals: number; symbol: string }) {
  const parts = depositBreakdown(lease);
  const total = lease.deposit;
  const visible = segments.filter((s) => parts[s.key] > 0n);

  return (
    <figure className="depositbar">
      <figcaption className="depositbar-head">
        <span>Where the deposit is</span>
        <span className="mono">
          {formatAmount(total, decimals)} {symbol}
        </span>
      </figcaption>
      <div className="depositbar-track" role="img" aria-label={visible.map((s) => `${s.label}: ${formatAmount(parts[s.key], decimals)}`).join(", ")}>
        {visible.map((s) => (
          <div
            key={s.key}
            className={`seg ${s.cls}`}
            style={{ flexGrow: Number((parts[s.key] * 10000n) / (total || 1n)) }}
            title={`${s.label}: ${formatAmount(parts[s.key], decimals)} ${symbol}`}
          />
        ))}
      </div>
      <ul className="depositbar-legend">
        {visible.map((s) => (
          <li key={s.key}>
            <span className={`swatch ${s.cls}`} aria-hidden />
            <span className="legend-label">{s.label}</span>
            <span className="legend-value mono">{formatAmount(parts[s.key], decimals)}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
