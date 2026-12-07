import { concat, keccak256, toBytes, type Address, type Hex } from "viem";

/** The struct the landlord signs (mirrors HandbackEscrow.LeaseOffer). */
export interface LeaseOffer {
  landlord: Address;
  tenant: Address;
  arbiter: Address;
  token: Address;
  deposit: bigint;
  endsAt: bigint;
  agreementHash: Hex;
  nonce: bigint;
  offerExpiry: bigint;
}

/** Everything a tenant needs, packed into a shareable link. No server involved. */
export interface OfferPackage {
  v: 1;
  chainId: number;
  escrow: Address;
  offer: LeaseOffer;
  signature: Hex;
  /** Plain-language property description. It is bound into agreementHash, so it can't be edited. */
  property: string;
  /** keccak256 of the written agreement file, if the landlord attached one. */
  fileHash: Hex | null;
  fileName: string | null;
}

const ZERO_HASH = `0x${"0".repeat(64)}` as Hex;

/**
 * agreementHash = keccak256(keccak256(property text) ‖ fileHash)
 * The tenant's browser recomputes this, so the description in the link is tamper-evident,
 * and the tenant can drop the PDF to prove it is the exact file that was signed.
 */
export function computeAgreementHash(property: string, fileHash: Hex | null): Hex {
  return keccak256(concat([keccak256(toBytes(property.trim())), fileHash ?? ZERO_HASH]));
}

export function encodeOffer(pkg: OfferPackage): string {
  const json = JSON.stringify(pkg, (_k, v) => (typeof v === "bigint" ? `${v}n` : v));
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeOffer(encoded: string): OfferPackage {
  const b64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  const json = new TextDecoder().decode(bytes);
  const pkg = JSON.parse(json, (_k, v) => (typeof v === "string" && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v));
  if (pkg?.v !== 1 || !pkg.offer || !pkg.signature) throw new Error("Not a Handback offer link");
  return pkg as OfferPackage;
}

export function offerLink(pkg: OfferPackage): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#/offer/${encodeOffer(pkg)}`;
}

/** Accepts a full link or just the encoded part. */
export function extractEncodedOffer(input: string): string | null {
  const trimmed = input.trim();
  const m = trimmed.match(/#\/offer\/([A-Za-z0-9_-]+)/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{40,}$/.test(trimmed) ? trimmed : null;
}

export function randomNonce(): bigint {
  const buf = new Uint32Array(2);
  crypto.getRandomValues(buf);
  return (BigInt(buf[0]) << 32n) | BigInt(buf[1]);
}
