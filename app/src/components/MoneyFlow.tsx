import { useEffect, useRef, useState } from "react";
import { formatUnits, type Address } from "viem";
import { useAccount, useReadContract } from "wagmi";
import { Status, tokenAbi } from "../lib/contracts";
import { sameAddress } from "../lib/format";
import { useHandback, useWithdrawable, type LeaseData } from "../lib/hooks";

const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * A token amount that counts to its new value when it changes, and briefly shows the difference
 * ("+800.00") so the audience sees money arrive.
 */
function Animated({ value, decimals, className }: { value: bigint | undefined; decimals: number; className?: string }) {
  const target = value === undefined ? undefined : Number(formatUnits(value, decimals));
  const [shown, setShown] = useState(target ?? 0);
  const [delta, setDelta] = useState<number | null>(null);
  const from = useRef<number | undefined>(target);

  useEffect(() => {
    if (target === undefined) return;
    const start = from.current;
    from.current = target;
    if (start === undefined || start === target) {
      setShown(target);
      return;
    }
    setDelta(target - start);
    const t0 = performance.now();
    let frame = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 1200);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(start + (target - start) * eased);
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    const clear = setTimeout(() => setDelta(null), 2600);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(clear);
    };
  }, [target]);

  if (target === undefined) return <span className={className}>…</span>;
  return (
    <span className={className}>
      {fmt(shown)}
      {delta ? <span className={`delta ${delta > 0 ? "up" : "down"}`}>{`${delta > 0 ? "+" : "−"}${fmt(Math.abs(delta))}`}</span> : null}
    </span>
  );
}

function useWallet(account: Address) {
  const { deployment } = useHandback();
  return useReadContract({
    address: deployment?.token,
    abi: tokenAbi,
    functionName: "balanceOf",
    args: [account],
    query: { enabled: !!deployment },
  }).data;
}

function Arrow({ toward, active, tone }: { toward: "left" | "right"; active: boolean; tone: "tenant" | "landlord" }) {
  return (
    <svg className={`flow-arrow ${tone}${active ? " active" : ""}`} viewBox="0 0 80 24" aria-hidden>
      {toward === "left" ? (
        <path d="M78 12H6M14 4 4 12l10 8" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d="M2 12h72M66 4l10 8-10 8" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

function Party({
  role,
  address,
  got,
  decimals,
  symbol,
  tone,
}: {
  role: string;
  address: Address;
  got: bigint;
  decimals: number;
  symbol: string;
  tone: "tenant" | "landlord";
}) {
  const { address: me } = useAccount();
  const wallet = useWallet(address);
  const owed = useWithdrawable(address);
  return (
    <div className={`flow-party ${tone}${got > 0n ? " has" : ""}`}>
      <div className="flow-role">
        {role}
        {sameAddress(address, me) ? <span className="muted"> (you)</span> : null}
      </div>
      <Animated value={got} decimals={decimals} className="flow-big" />
      <div className="muted small">{symbol} from the deposit</div>
      <div className="flow-wallet small">
        Wallet <Animated value={wallet} decimals={decimals} /> {symbol}
        {owed && got > 0n ? <span className="flow-owed"> · {fmt(Number(formatUnits(owed, decimals)))} ready to collect</span> : null}
      </div>
    </div>
  );
}

/** Where the deposit is right now: tenant ← escrow → landlord, plus a bar of the whole deposit. */
export function MoneyFlow({ lease, now, decimals, symbol }: { lease: LeaseData; now: bigint; decimals: number; symbol: string }) {
  const held = lease.deposit - lease.paidToTenant - lease.paidToLandlord;
  const tenantWallet = useWallet(lease.tenant);

  // When money moves (a payout, a collect), bring this panel into view so the room sees it happen,
  // even if the presenter had scrolled down to the buttons.
  const panel = useRef<HTMLElement>(null);
  const fingerprint = `${lease.paidToTenant}-${lease.paidToLandlord}-${tenantWallet}`;
  const last = useRef<string | null>(null);
  useEffect(() => {
    const previous = last.current;
    last.current = fingerprint;
    if (previous === null || previous === fingerprint || tenantWallet === undefined) return;
    const box = panel.current?.getBoundingClientRect();
    if (box && (box.top < 0 || box.bottom > window.innerHeight)) panel.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [fingerprint, tenantWallet]);
  const pct = (v: bigint) => (lease.deposit > 0n ? Number((v * 10_000n) / lease.deposit) / 100 : 0);
  const escrowNote =
    lease.status === Status.Active
      ? now < BigInt(lease.endsAt)
        ? "Locked until the lease ends"
        : "Lease over: the landlord may claim"
      : lease.status === Status.Claimed
        ? "Claimed amount, waiting for the tenant"
        : lease.status === Status.Disputed
          ? "Disputed, waiting for the arbiter"
          : "Empty: everything is paid out";

  return (
    <section className="panel flow" ref={panel} style={{ scrollMarginTop: 16 }}>
      <h2>Where the deposit is</h2>
      <div className="flow-row">
        <Party role="Tenant" address={lease.tenant} got={lease.paidToTenant} decimals={decimals} symbol={symbol} tone="tenant" />
        <Arrow toward="left" active={lease.paidToTenant > 0n} tone="tenant" />
        <div className={`flow-escrow${held === 0n ? " empty" : ""}`}>
          <div className="flow-role">Escrow contract</div>
          <Animated value={held} decimals={decimals} className="flow-big" />
          <div className="small">
            {symbol} of {fmt(Number(formatUnits(lease.deposit, decimals)))} held
          </div>
          <div className="small flow-note">{escrowNote}</div>
        </div>
        <Arrow toward="right" active={lease.paidToLandlord > 0n} tone="landlord" />
        <Party role="Landlord" address={lease.landlord} got={lease.paidToLandlord} decimals={decimals} symbol={symbol} tone="landlord" />
      </div>
      <div className="flow-bar" role="img" aria-label="Split of the deposit">
        <span className="tenant" style={{ width: `${pct(lease.paidToTenant)}%` }} />
        <span className="held" style={{ width: `${pct(held)}%` }} />
        <span className="landlord" style={{ width: `${pct(lease.paidToLandlord)}%` }} />
      </div>
      <div className="flow-legend small muted">
        <span>
          <i className="tenant" /> Back to the tenant
        </span>
        <span>
          <i className="held" /> In escrow
        </span>
        <span>
          <i className="landlord" /> To the landlord
        </span>
      </div>
    </section>
  );
}
