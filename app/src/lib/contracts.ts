import type { Address } from "viem";
import deploymentsJson from "../generated/deployments.json";
import { escrowAbi, recordsAbi, tokenAbi } from "../generated/abis";

export { escrowAbi, recordsAbi, tokenAbi };

export interface Deployment {
  escrow: Address;
  records: Address;
  token: Address;
  owner?: Address;
  testToken?: boolean;
  deployBlock: number;
}

/** The public build (VITE_NETWORK=sepolia) ignores the local Hardhat deployment. */
const publicBuild = import.meta.env.VITE_NETWORK === "sepolia";
const deployments = Object.fromEntries(
  Object.entries(deploymentsJson as Record<string, Deployment>).filter(([chainId]) => !(publicBuild && chainId === "31337")),
);

export function getDeployment(chainId: number | undefined): Deployment | undefined {
  if (chainId === undefined) return undefined;
  return deployments[String(chainId)];
}

export const supportedChainIds = Object.keys(deployments).map(Number);

/** Mirrors `HandbackEscrow.Status`. */
export const Status = { None: 0, Active: 1, Claimed: 2, Disputed: 3, Closed: 4 } as const;
export type StatusValue = (typeof Status)[keyof typeof Status];

/** Mirrors `Outcome` in IRentalRecord.sol. */
export const outcomeLabels = [
  "—",
  "Returned in full by landlord",
  "No claim filed: auto-refunded",
  "Claim accepted by tenant",
  "Claim not contested",
  "Dispute settled by agreement",
  "Dispute decided by arbiter",
  "Arbiter timed out: split 50/50",
] as const;

export const evidenceKinds = ["Move-in", "Move-out", "Damage", "Receipt", "Correspondence", "Other"] as const;

/** Protocol constants (seconds), duplicated from the contract to avoid extra reads. */
export const CLAIM_WINDOW = 14n * 86400n;
export const RESPONSE_WINDOW = 7n * 86400n;
export const ARBITRATION_WINDOW = 14n * 86400n;

export const LEASE_OFFER_TYPES = {
  LeaseOffer: [
    { name: "landlord", type: "address" },
    { name: "tenant", type: "address" },
    { name: "arbiter", type: "address" },
    { name: "token", type: "address" },
    { name: "deposit", type: "uint128" },
    { name: "endsAt", type: "uint64" },
    { name: "agreementHash", type: "bytes32" },
    { name: "nonce", type: "uint256" },
    { name: "offerExpiry", type: "uint64" },
  ],
} as const;

export function escrowDomain(chainId: number, escrow: Address) {
  return { name: "Handback", version: "1", chainId, verifyingContract: escrow } as const;
}

/** Human explanations for the escrow's custom errors. */
export const errorMessages: Record<string, string> = {
  NotTenant: "Only the tenant named in this lease can do that.",
  NotLandlord: "Only the landlord can do that.",
  NotArbiter: "Only the arbiter named in this lease can do that.",
  NotParty: "Only the landlord, tenant or arbiter of this lease can do that.",
  OfferExpired: "This offer has expired. Ask the landlord for a new link.",
  NonceAlreadyUsed: "This offer has already been used or was cancelled by the landlord.",
  TokenNotAllowed: "This token is not accepted for deposits.",
  ZeroDeposit: "The deposit must be greater than zero.",
  InvalidEndDate: "The lease end date must be in the future (and within 5 years).",
  InvalidParties: "Landlord, tenant and arbiter must be three different addresses.",
  InvalidSignature: "The landlord's signature does not match these terms.",
  UnsupportedToken: "This token behaves unexpectedly on transfer and cannot be used.",
  WrongStatus: "The lease is not in the right stage for this action.",
  LeaseNotFound: "No lease exists with that number.",
  LeaseNotEnded: "The landlord can only file a claim after the lease has ended.",
  ClaimWindowClosed: "The 14-day claim window has closed.",
  DeadlinePassed: "The deadline for this step has passed.",
  TooEarly: "Too early: the deadline has not passed yet.",
  InvalidAmount: "That amount is outside the allowed range.",
  NothingToWithdraw: "There is nothing to withdraw.",
  LabelTooLong: "A file label is too long (max 96 characters).",
  InvalidReason: "Please give a reason (max 500 characters).",
  InvalidEvidenceBatch: "Select between 1 and 20 files.",
  EnforcedPause: "New leases are temporarily paused. Existing deposits are unaffected.",
  ERC20InsufficientBalance: "Your wallet doesn't hold enough of the deposit token.",
  ERC20InsufficientAllowance: "The escrow isn't approved to take the deposit yet.",
  FaucetLimitExceeded: "The faucet gives at most 10,000 tUSD per request.",
};
