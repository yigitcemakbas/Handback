import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { Address } from "viem";
import { useAccount } from "wagmi";
import { formatAmount, formatDate, formatDuration, sameAddress, shortAddress } from "../lib/format";

export function Button({
  variant = "primary",
  busy,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary"; busy?: boolean }) {
  return (
    <button className={variant === "secondary" ? "secondary" : undefined} disabled={busy || rest.disabled} {...rest}>
      {busy ? "Working…" : children}
    </button>
  );
}

export function AddressTag({ address, link = true }: { address?: Address; link?: boolean }) {
  const { address: me } = useAccount();
  if (!address) return <span className="muted">—</span>;
  const text = shortAddress(address);
  return (
    <span title={address}>
      {link ? <a href={`#/passport/${address}`}>{text}</a> : text}
      {sameAddress(address, me) ? <span className="muted"> (you)</span> : null}
    </span>
  );
}

export function Amount({ value, decimals, symbol }: { value?: bigint; decimals: number; symbol: string }) {
  return (
    <span className="mono">
      {formatAmount(value, decimals)} {symbol}
    </span>
  );
}

export function Deadline({ at, now, label }: { at: bigint; now: bigint; label: string }) {
  return (
    <span>
      {label}: {formatDate(at, true)} ({now >= at ? "passed" : `in ${formatDuration(now, at)}`})
    </span>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label>
      <span>{label}</span>
      {children}
      {hint ? <span className="muted small">{hint}</span> : null}
    </label>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="panel empty">
      <p>{title}</p>
      {children}
    </div>
  );
}

/** Title, one-line description and an optional action, the same on every page. */
export function PageHead({ title, sub, action }: { title: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub ? <p>{sub}</p> : null}
      </div>
      {action}
    </div>
  );
}
