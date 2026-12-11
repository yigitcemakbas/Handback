import { Status } from "../lib/contracts";
import type { LeaseData } from "../lib/hooks";

function clock(seconds: bigint) {
  const s = Number(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/**
 * Second-by-second countdown to the end of a short lease (a live demo's 2 minutes), with a bar that
 * drains as the lease runs. Long leases keep the plain deadline line under the title instead.
 */
export function LeaseClock({ lease, now }: { lease: LeaseData; now: bigint }) {
  const start = BigInt(lease.createdAt);
  const end = BigInt(lease.endsAt);
  if (lease.status !== Status.Active || end - start > 86_400n) return null;

  const left = end > now ? end - now : 0n;
  const total = end - start || 1n;
  const remaining = Number((left * 10_000n) / total) / 100;
  const over = left === 0n;

  return (
    <section className={`panel clock${over ? " over" : ""}`} aria-live="off">
      <div className="clock-row">
        <div>
          <span className="muted small">{over ? "The lease is over" : "Lease ends in"}</span>
          <div className="clock-time">{clock(left)}</div>
        </div>
        <p className="muted small clock-note">
          {over
            ? "Move-out. The landlord has 14 days to claim damages. No claim means a full refund."
            : "Until then the deposit is locked in the contract. Neither side can touch it."}
        </p>
      </div>
      <div className="clock-bar">
        <span style={{ width: `${remaining}%` }} />
      </div>
    </section>
  );
}
