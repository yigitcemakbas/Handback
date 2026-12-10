import { formatUnits, getAddress, type Address } from "viem";

export function shortAddress(address: string | undefined): string {
  if (!address) return "";
  const a = getAddress(address);
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

/** 1234560000n (6 decimals) -> "1,234.56" */
export function formatAmount(value: bigint | undefined, decimals = 6, maxFraction = 2): string {
  if (value === undefined) return "—";
  const n = Number(formatUnits(value, decimals));
  return n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: maxFraction });
}

export function formatDate(seconds: bigint | number | undefined, withTime = false): string {
  if (seconds === undefined) return "—";
  const d = new Date(Number(seconds) * 1000);
  return d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

/** Human duration between two unix timestamps: "6 days 4 h", "3 h 12 min", "45 s". */
export function formatDuration(fromSeconds: bigint, toSeconds: bigint): string {
  let s = Number(toSeconds - fromSeconds);
  if (s <= 0) return "now";
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  if (d > 60) return `${Math.round(d / 30)} months`;
  if (d > 0) return h ? `${d} d ${h} h` : `${d} days`;
  if (h > 0) return m ? `${h} h ${m} min` : `${h} h`;
  s -= m * 60;
  if (m >= 10) return `${m} min`;
  if (m > 0) return s ? `${m} min ${s} s` : `${m} min`;
  return `${s} s`;
}

export function sameAddress(a?: string, b?: string): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

export function asAddress(value: string): Address | undefined {
  try {
    return getAddress(value.trim());
  } catch {
    return undefined;
  }
}

export function percent(part: bigint, whole: bigint): string {
  if (whole === 0n) return "0%";
  return `${Math.round(Number((part * 10000n) / whole) / 100)}%`;
}
