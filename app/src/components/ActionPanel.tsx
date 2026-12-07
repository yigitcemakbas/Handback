import { useEffect, useState } from "react";
import { parseUnits } from "viem";
import { useReadContract } from "wagmi";
import { escrowAbi, Status } from "../lib/contracts";
import { formatAmount, sameAddress } from "../lib/format";
import { useArbiterStats, useHandback, type LeaseData } from "../lib/hooks";
import type { Stage } from "../lib/stage";
import { useTx } from "../lib/tx";
import { Amount, Button } from "./ui";

interface Props {
  leaseId: bigint;
  lease: LeaseData;
  stage: Stage;
  now: bigint;
  decimals: number;
  symbol: string;
}

/** Amount input + range slider that stay in sync, bounded to [0, max]. */
function AmountPicker({
  max,
  value,
  onChange,
  decimals,
  symbol,
  leftLabel,
  rightLabel,
}: {
  max: bigint;
  value: bigint;
  onChange: (v: bigint) => void;
  decimals: number;
  symbol: string;
  leftLabel: string;
  rightLabel: string;
}) {
  const [text, setText] = useState(formatAmount(value, decimals).replace(/,/g, ""));
  // Re-sync the text box only when the value changed from elsewhere (e.g. the slider),
  // never while the user is mid-typing "4" -> "40" -> "400".
  useEffect(() => {
    setText((current) => {
      try {
        if (parseUnits(current || "0", decimals) === value) return current;
      } catch {
        /* fall through */
      }
      return formatAmount(value, decimals).replace(/,/g, "");
    });
  }, [value, decimals]);
  const step = 10n ** BigInt(Math.max(decimals - 2, 0));

  return (
    <div className="picker">
      <div className="picker-row">
        <input
          className="input mono"
          inputMode="decimal"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            try {
              const v = parseUnits(e.target.value || "0", decimals);
              if (v >= 0n && v <= max) onChange(v);
            } catch {
              /* keep typing */
            }
          }}
        />
        <span className="muted">{symbol}</span>
      </div>
      <input
        type="range"
        min={0}
        max={Number(max / step)}
        value={Number(value / step)}
        onChange={(e) => onChange(BigInt(e.target.value) * step)}
        aria-label="Amount"
      />
      <div className="picker-split">
        <span>
          {leftLabel} <strong className="mono">{formatAmount(value, decimals)}</strong>
        </span>
        <span>
          {rightLabel} <strong className="mono">{formatAmount(max - value, decimals)}</strong>
        </span>
      </div>
    </div>
  );
}

/** Shows exactly the actions the connected account can take right now — and nothing else. */
export function ActionPanel({ leaseId, lease, stage, now, decimals, symbol }: Props) {
  const { address, deployment } = useHandback();
  const { send, pending } = useTx();
  const isLandlord = sameAddress(address, lease.landlord);
  const isTenant = sameAddress(address, lease.tenant);
  const isArbiter = sameAddress(address, lease.arbiter);
  const escrow = deployment!.escrow;
  const call = (label: string, functionName: string, args: readonly unknown[]) =>
    send(label, { address: escrow, abi: escrowAbi, functionName, args });

  const held = lease.deposit - lease.paidToTenant - lease.paidToLandlord;
  const [claim, setClaim] = useState(0n);
  const [reason, setReason] = useState("");
  const [accepted, setAccepted] = useState(0n);
  const [share, setShare] = useState(lease.disputedAmount / 2n);
  useEffect(() => setShare(lease.disputedAmount / 2n), [lease.disputedAmount]);

  const settlement = useReadContract({
    address: escrow,
    abi: escrowAbi,
    functionName: "settlements",
    args: [leaseId],
    query: { enabled: lease.status === Status.Disputed },
  }).data;
  const landlordOffer = settlement && settlement[0] > 0n ? settlement[0] - 1n : undefined;
  const tenantOffer = settlement && settlement[1] > 0n ? settlement[1] - 1n : undefined;
  const arbiterStats = useArbiterStats(lease.arbiter);

  const blocks: React.ReactNode[] = [];

  // --- Anyone: deadlines that have passed -------------------------------------
  if (stage.finalizable) {
    blocks.push(
      <div key="finalize" className="action action-ready">
        <h4>The deadline has passed</h4>
        <p>The protocol's default rule now applies. Anyone can trigger it; no permission needed.</p>
        <Button busy={pending === "Finalize"} onClick={() => call("Finalize", "finalize", [leaseId])}>
          {stage.finalizeLabel}
        </Button>
      </div>,
    );
  }

  // --- Active -------------------------------------------------------------------
  if (lease.status === Status.Active && !stage.finalizable) {
    const leaseOver = now >= BigInt(lease.endsAt);
    if (isLandlord) {
      const release = (
        <div key="release" className="action">
          <h4>{leaseOver ? "No damage? Return the deposit" : "Return the deposit early"}</h4>
          <p>Send the full {formatAmount(lease.deposit, decimals)} {symbol} back to the tenant and close the lease.</p>
          <Button variant="secondary" busy={pending === "Return deposit"} onClick={() => call("Return deposit", "releaseDeposit", [leaseId])}>
            Return full deposit
          </Button>
        </div>
      );
      if (!leaseOver) blocks.push(release);
      if (leaseOver) {
        const claimOk = claim > 0n && claim <= lease.deposit && reason.trim().length > 0;
        blocks.push(
          <div key="claim" className="action">
            <h4>File a damage claim</h4>
            <p>
              Whatever you don't claim is released to the tenant immediately. The tenant can accept, partly accept, or dispute.
              Anchor photos in the evidence locker first.
            </p>
            <AmountPicker max={lease.deposit} value={claim} onChange={setClaim} decimals={decimals} symbol={symbol} leftLabel="Claim" rightLabel="Released now" />
            <textarea
              className="input"
              rows={3}
              maxLength={500}
              placeholder="What is the claim for? e.g. Oven door glass cracked, replacement quote attached."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <Button disabled={!claimOk} busy={pending === "File claim"} onClick={() => call("File claim", "fileClaim", [leaseId, claim, reason.trim()])}>
              Claim {formatAmount(claim, decimals)} {symbol}
            </Button>
          </div>,
        );
        blocks.push(release);
      }
    }
    if (isTenant) {
      blocks.push(
        <div key="wait" className="action action-info">
          <h4>{leaseOver ? "Waiting for the landlord" : "Your deposit is safe"}</h4>
          <p>
            {leaseOver
              ? "The landlord has until the claim window closes to file a claim. If they don't, your full deposit becomes claimable automatically."
              : "The money sits in the escrow contract, not with your landlord. Anchor move-in photos now: they are your best protection at move-out."}
          </p>
        </div>,
      );
    }
  }

  // --- Claimed --------------------------------------------------------------------
  if (lease.status === Status.Claimed && !stage.finalizable) {
    if (isTenant) {
      blocks.push(
        <div key="respond" className="action">
          <h4>Answer the claim</h4>
          <p>
            The landlord claims <Amount value={lease.claimAmount} decimals={decimals} symbol={symbol} strong />. Accept any part you agree with;
            the rest goes to the arbiter. If you don't answer before the deadline, the claim stands.
          </p>
          <AmountPicker
            max={lease.claimAmount}
            value={accepted}
            onChange={setAccepted}
            decimals={decimals}
            symbol={symbol}
            leftLabel="I accept"
            rightLabel="I dispute"
          />
          <div className="row">
            <Button busy={pending === "Answer claim"} onClick={() => call("Answer claim", "respondToClaim", [leaseId, accepted])}>
              {accepted === lease.claimAmount ? "Accept the full claim" : accepted === 0n ? "Dispute the whole claim" : "Accept part, dispute the rest"}
            </Button>
          </div>
        </div>,
      );
    }
    if (isLandlord) {
      blocks.push(
        <div key="withdrawclaim" className="action">
          <h4>Waiting for the tenant</h4>
          <p>Changed your mind? Withdrawing the claim returns the remaining {formatAmount(held, decimals)} {symbol} to the tenant.</p>
          <Button variant="secondary" busy={pending === "Withdraw claim"} onClick={() => call("Withdraw claim", "releaseDeposit", [leaseId])}>
            Withdraw claim
          </Button>
        </div>,
      );
    }
  }

  // --- Disputed -------------------------------------------------------------------
  if (lease.status === Status.Disputed && !stage.finalizable) {
    if (isLandlord || isTenant) {
      const theirOffer = isLandlord ? tenantOffer : landlordOffer;
      const myOffer = isLandlord ? landlordOffer : tenantOffer;
      blocks.push(
        <div key="settle" className="action">
          <h4>Settle without the arbiter</h4>
          <p>
            <Amount value={lease.disputedAmount} decimals={decimals} symbol={symbol} strong /> is disputed. Propose how much goes to the tenant; when
            both sides name the same number, it pays out instantly.
          </p>
          {theirOffer !== undefined ? (
            <div className="offer-callout">
              <span>
                The {isLandlord ? "tenant" : "landlord"} offers <strong className="mono">{formatAmount(theirOffer, decimals)}</strong> to the tenant,{" "}
                <strong className="mono">{formatAmount(lease.disputedAmount - theirOffer, decimals)}</strong> to the landlord.
              </span>
              <Button busy={pending === "Accept settlement"} onClick={() => call("Accept settlement", "proposeSettlement", [leaseId, theirOffer])}>
                Accept their offer
              </Button>
            </div>
          ) : null}
          {myOffer !== undefined ? (
            <p className="muted">Your current proposal: {formatAmount(myOffer, decimals)} to the tenant.</p>
          ) : null}
          <AmountPicker
            max={lease.disputedAmount}
            value={share}
            onChange={setShare}
            decimals={decimals}
            symbol={symbol}
            leftLabel="To tenant"
            rightLabel="To landlord"
          />
          <Button variant="secondary" busy={pending === "Propose settlement"} onClick={() => call("Propose settlement", "proposeSettlement", [leaseId, share])}>
            Propose this split
          </Button>
        </div>,
      );
    }
    if (isArbiter) {
      blocks.push(
        <div key="rule" className="action">
          <h4>Rule on the dispute</h4>
          <p>
            You can only divide the disputed <Amount value={lease.disputedAmount} decimals={decimals} symbol={symbol} strong /> between the two parties.
            You cannot receive any of it. Review the evidence locker and the claim reason first.
          </p>
          <AmountPicker
            max={lease.disputedAmount}
            value={share}
            onChange={setShare}
            decimals={decimals}
            symbol={symbol}
            leftLabel="To tenant"
            rightLabel="To landlord"
          />
          <Button busy={pending === "Rule"} onClick={() => call("Rule", "resolveDispute", [leaseId, share])}>
            Issue ruling
          </Button>
          {arbiterStats ? (
            <p className="muted small">
              Your public record: {arbiterStats.resolved} ruling{arbiterStats.resolved === 1 ? "" : "s"}, {arbiterStats.timedOut} missed deadline
              {arbiterStats.timedOut === 1 ? "" : "s"}.
            </p>
          ) : null}
        </div>,
      );
    }
  }

  if (!blocks.length) {
    if (lease.status === Status.Closed) return null;
    blocks.push(
      <div key="none" className="action action-info">
        <h4>Nothing for you to do right now</h4>
        <p>{address ? "This step belongs to another party." : "Connect a wallet to act on this lease."}</p>
      </div>,
    );
  }

  return <div className="actions">{blocks}</div>;
}
