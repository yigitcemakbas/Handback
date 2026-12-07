import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { Address } from "viem";
import { useAccount } from "wagmi";
import { demoRoleOf } from "../lib/demoConnector";
import { formatAmount, formatDate, formatDuration, sameAddress, shortAddress } from "../lib/format";
import type { Tone } from "../lib/stage";

export function Button({
  variant = "primary",
  busy,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; busy?: boolean }) {
  return (
    <button className={`btn btn-${variant}`} disabled={busy || rest.disabled} {...rest}>
      {busy ? <span className="spinner" aria-hidden /> : null}
      {children}
    </button>
  );
}

/** Check / cross / pending mark drawn as SVG, so it renders in Inter-only UI without fallback glyphs. */
export function Mark({ ok }: { ok: boolean | undefined }) {
  return (
    <svg className="mark" viewBox="0 0 16 16" width="14" height="14" aria-hidden focusable="false">
      {ok === undefined ? (
        <circle cx="8" cy="8" r="2" fill="currentColor" />
      ) : ok ? (
        <path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      )}
    </svg>
  );
}

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

export function AddressTag({
  address,
  role,
  link = true,
  note = true,
}: {
  address?: Address;
  role?: string;
  link?: boolean;
  /** Show the "landlord / tenant" demo-account hint. Off where the role is already labelled. */
  note?: boolean;
}) {
  const { address: me } = useAccount();
  const [copied, setCopied] = useState(false);
  if (!address) return <span className="muted">—</span>;
  const demo = demoRoleOf(address);
  const isMe = sameAddress(address, me);
  return (
    <span className="addr">
      {role ? <span className="addr-role">{role}</span> : null}
      {link ? (
        <a className="mono" href={`#/passport/${address}`} title={`${address} — view rental passport`}>
          {shortAddress(address)}
        </a>
      ) : (
        <span className="mono" title={address}>
          {shortAddress(address)}
        </span>
      )}
      {demo && !role && note ? <span className="addr-note">{demo.toLowerCase()}</span> : null}
      {isMe ? <span className="addr-me">you</span> : null}
      <button
        className="addr-copy"
        title="Copy address"
        aria-label="Copy address"
        onClick={() => {
          navigator.clipboard.writeText(address);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }}
      >
        {copied ? "copied" : "copy"}
      </button>
    </span>
  );
}

export function Amount({ value, decimals, symbol, strong }: { value?: bigint; decimals: number; symbol: string; strong?: boolean }) {
  return (
    <span className={`amount${strong ? " amount-strong" : ""}`}>
      {formatAmount(value, decimals)}
      <span className="amount-symbol"> {symbol}</span>
    </span>
  );
}

export function Deadline({ at, now, label }: { at: bigint; now: bigint; label: string }) {
  const passed = now >= at;
  return (
    <div className={`deadline${passed ? " deadline-passed" : ""}`}>
      <span className="deadline-label">{label}</span>
      <span className="deadline-value">
        {formatDate(at, true)}
        <span className="deadline-rel">{passed ? "passed" : `in ${formatDuration(now, at)}`}</span>
      </span>
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children}
    </div>
  );
}
