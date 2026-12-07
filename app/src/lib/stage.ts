import { CLAIM_WINDOW, Status, outcomeLabels } from "./contracts";
import type { LeaseData } from "./hooks";

export type Tone = "neutral" | "waiting" | "dispute" | "done" | "ready";

export interface Stage {
  label: string;
  tone: Tone;
  /** Unix seconds of the next deadline that matters, if any. */
  deadline?: bigint;
  deadlineLabel?: string;
  /** True when anyone may call `finalize` right now. */
  finalizable: boolean;
  finalizeLabel?: string;
}

/** Turns raw contract state + chain time into what a human needs to know. */
export function describeStage(l: LeaseData, now: bigint): Stage {
  const endsAt = BigInt(l.endsAt);
  const deadline = BigInt(l.deadline);

  switch (l.status) {
    case Status.Active: {
      if (now < endsAt) {
        return { label: "Lease running", tone: "neutral", deadline: endsAt, deadlineLabel: "Lease ends", finalizable: false };
      }
      const claimClose = endsAt + CLAIM_WINDOW;
      if (now < claimClose) {
        return {
          label: "Move-out: landlord may claim",
          tone: "waiting",
          deadline: claimClose,
          deadlineLabel: "Claim window closes",
          finalizable: false,
        };
      }
      return {
        label: "No claim filed",
        tone: "ready",
        finalizable: true,
        finalizeLabel: "Refund the full deposit to the tenant",
      };
    }
    case Status.Claimed:
      if (now < deadline) {
        return {
          label: "Claim filed: tenant to answer",
          tone: "waiting",
          deadline,
          deadlineLabel: "Tenant must answer by",
          finalizable: false,
        };
      }
      return {
        label: "Claim not answered",
        tone: "ready",
        finalizable: true,
        finalizeLabel: "Pay the uncontested claim to the landlord",
      };
    case Status.Disputed:
      if (now < deadline) {
        return {
          label: "In dispute",
          tone: "dispute",
          deadline,
          deadlineLabel: "Arbiter must rule by",
          finalizable: false,
        };
      }
      return {
        label: "Arbiter missed the deadline",
        tone: "ready",
        finalizable: true,
        finalizeLabel: "Split the disputed amount 50/50",
      };
    case Status.Closed:
      return { label: outcomeLabels[l.outcome] ?? "Closed", tone: "done", finalizable: false };
    default:
      return { label: "Unknown", tone: "neutral", finalizable: false };
  }
}

/** Where every unit of the deposit is right now. Always sums to the deposit. */
export function depositBreakdown(l: LeaseData) {
  const held = l.deposit - l.paidToTenant - l.paidToLandlord;
  const claimed = l.status === Status.Claimed ? held : 0n;
  const disputed = l.status === Status.Disputed ? held : 0n;
  return {
    toTenant: l.paidToTenant,
    toLandlord: l.paidToLandlord,
    claimed,
    disputed,
    held: held - claimed - disputed,
  };
}
