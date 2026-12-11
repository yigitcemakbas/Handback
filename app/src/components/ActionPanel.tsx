import { useEffect, useState, type ReactNode } from "react";
import { parseUnits } from "viem";
import { useReadContract } from "wagmi";
import { escrowAbi, Status } from "../lib/contracts";
import { demoRoleOf, useDemo } from "../lib/demoConnector";
import { formatAmount, sameAddress } from "../lib/format";
import { useBlockTime, useHandback, useWithdrawable, type LeaseData } from "../lib/hooks";
import type { Stage } from "../lib/stage";
import { useTx } from "../lib/tx";
import { Button } from "./ui";

interface Props {
  leaseId: bigint;
  lease: LeaseData;
  stage: Stage;
  now: bigint;
  decimals: number;
  symbol: string;
}

/** Plain amount box bounded to [0, max]. Invalid input simply isn't applied. */
function AmountInput({ max, value, onChange, decimals, symbol }: { max: bigint; value: bigint; onChange: (v: bigint) => void; decimals: number; symbol: string }) {
  const [text, setText] = useState(formatAmount(value, decimals).replace(/,/g, ""));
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

  return (
    <span className="row" style={{ maxWidth: 380 }}>
      <input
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
      <span className="muted">
        {symbol} (max {formatAmount(max, decimals)})
      </span>
    </span>
  );
}

/** Shows exactly the actions the connected account can take right now, and nothing else. */
export function ActionPanel({ leaseId, lease, stage, now, decimals, symbol }: Props) {
  const { address, deployment } = useHandback();
  const { send, pending } = useTx();
  const isLandlord = sameAddress(address, lease.landlord);
  const isTenant = sameAddress(address, lease.tenant);
  const isArbiter = sameAddress(address, lease.arbiter);
  const escrow = deployment!.escrow;
  const call = (label: string, functionName: string, args: readonly unknown[]) => send(label, { address: escrow, abi: escrowAbi, functionName, args });
  const fmt = (v: bigint) => `${formatAmount(v, decimals)} ${symbol}`;
  // The countdown ticks on this computer's clock; a claim only goes through once a block stamped at or
  // after the end time exists, so wait for that block instead of sending a claim the contract refuses.
  const endsAt = BigInt(lease.endsAt);
  const justEnded = lease.status === Status.Active && now >= endsAt && now < endsAt + 120n;
  const blockTime = useBlockTime(justEnded);
  const endOnChain = blockTime !== undefined && blockTime >= endsAt;

  // With demo accounts the inputs come prefilled with the presentation's numbers (still editable).
  const demo = useDemo();
  const preset = (n: number, max: bigint) => {
    const v = parseUnits(String(n), decimals);
    return v < max ? v : max;
  };
  const [claim, setClaim] = useState(0n);
  const [reason, setReason] = useState("");
  const [accepted, setAccepted] = useState(0n);
  const [share, setShare] = useState(lease.disputedAmount / 2n);
  useEffect(() => {
    if (!demo.active) return;
    setClaim(preset(400, lease.deposit));
    setReason("Oven door cracked");
  }, [demo.active, lease.deposit]);
  useEffect(() => setAccepted(demo.active ? preset(100, lease.claimAmount) : 0n), [demo.active, lease.claimAmount]);
  useEffect(() => setShare(demo.active ? preset(200, lease.disputedAmount) : lease.disputedAmount / 2n), [demo.active, lease.disputedAmount]);

  const settlement = useReadContract({
    address: escrow,
    abi: escrowAbi,
    functionName: "settlements",
    args: [leaseId],
    query: { enabled: lease.status === Status.Disputed },
  }).data;
  const landlordOffer = settlement && settlement[0] > 0n ? settlement[0] - 1n : undefined;
  const tenantOffer = settlement && settlement[1] > 0n ? settlement[1] - 1n : undefined;

  const blocks: ReactNode[] = [];

  // Demo accounts: say whose move it is and switch to them in one click.
  const tenantOwed = useWithdrawable(lease.tenant);
  const nextParty =
    stage.finalizable
      ? undefined
      : lease.status === Status.Active && now >= BigInt(lease.endsAt)
        ? lease.landlord
        : lease.status === Status.Claimed
          ? lease.tenant
          : lease.status === Status.Disputed
            ? lease.arbiter
            : lease.status === Status.Closed && lease.paidToTenant > 0n && tenantOwed
              ? lease.tenant
              : undefined;
  const nextRole = demoRoleOf(nextParty) as "Landlord" | "Tenant" | "Arbiter" | undefined;
  const showNext = demo.active && nextRole && !sameAddress(nextParty, address);

  if (stage.finalizable) {
    blocks.push(
      <div key="finalize">
        <p>The deadline has passed. Anyone can apply the default outcome.</p>
        <Button busy={pending === "Finalize"} onClick={() => call("Finalize", "finalize", [leaseId])}>
          {stage.finalizeLabel}
        </Button>
      </div>,
    );
  }

  if (lease.status === Status.Active && !stage.finalizable) {
    const leaseOver = now >= BigInt(lease.endsAt);
    if (isLandlord && leaseOver) {
      const claimOk = claim > 0n && claim <= lease.deposit && reason.trim().length > 0;
      blocks.push(
        <div key="claim">
          <p>File a damage claim. The unclaimed rest goes back to the tenant now.</p>
          <AmountInput max={lease.deposit} value={claim} onChange={setClaim} decimals={decimals} symbol={symbol} />
          <p />
          <textarea rows={2} maxLength={500} placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          <p />
          <Button disabled={!claimOk || !endOnChain} busy={pending === "File claim"} onClick={() => call("File claim", "fileClaim", [leaseId, claim, reason.trim()])}>
            {endOnChain ? `Claim ${fmt(claim)}` : "Confirming the lease end on-chain…"}
          </Button>
        </div>,
      );
    }
    if (isLandlord) {
      blocks.push(
        <div key="release">
          <Button variant="secondary" busy={pending === "Return deposit"} onClick={() => call("Return deposit", "releaseDeposit", [leaseId])}>
            Return full deposit to tenant
          </Button>
        </div>,
      );
    }
    if (isTenant && !showNext) {
      blocks.push(
        <p key="wait" className="muted">
          {leaseOver ? "Waiting for the landlord. No claim before the deadline means a full refund." : "Deposit is held in escrow until the lease ends."}
        </p>,
      );
    }
  }

  if (lease.status === Status.Claimed && !stage.finalizable) {
    if (isTenant) {
      blocks.push(
        <div key="respond">
          <p>The landlord claims {fmt(lease.claimAmount)}. How much do you accept? The rest goes to the arbiter.</p>
          <AmountInput max={lease.claimAmount} value={accepted} onChange={setAccepted} decimals={decimals} symbol={symbol} />
          <p />
          <Button busy={pending === "Answer claim"} onClick={() => call("Answer claim", "respondToClaim", [leaseId, accepted])}>
            {accepted === lease.claimAmount ? "Accept full claim" : accepted === 0n ? "Dispute whole claim" : `Accept ${fmt(accepted)}, dispute rest`}
          </Button>
        </div>,
      );
    }
    if (isLandlord) {
      blocks.push(
        <div key="withdrawclaim">
          <p className="muted">Waiting for the tenant to answer.</p>
          <Button variant="secondary" busy={pending === "Withdraw claim"} onClick={() => call("Withdraw claim", "releaseDeposit", [leaseId])}>
            Withdraw claim
          </Button>
        </div>,
      );
    }
  }

  if (lease.status === Status.Disputed && !stage.finalizable) {
    if (isLandlord || isTenant) {
      const theirOffer = isLandlord ? tenantOffer : landlordOffer;
      const myOffer = isLandlord ? landlordOffer : tenantOffer;
      blocks.push(
        <div key="settle">
          <p>{fmt(lease.disputedAmount)} is disputed. Propose an amount for the tenant; matching proposals pay out at once.</p>
          {theirOffer !== undefined ? (
            <p className="row">
              <span>
                {isLandlord ? "Tenant" : "Landlord"} proposes {fmt(theirOffer)} to the tenant.
              </span>
              <Button busy={pending === "Accept settlement"} onClick={() => call("Accept settlement", "proposeSettlement", [leaseId, theirOffer])}>
                Accept
              </Button>
            </p>
          ) : null}
          {myOffer !== undefined ? <p className="muted">You proposed {fmt(myOffer)} to the tenant.</p> : null}
          <AmountInput max={lease.disputedAmount} value={share} onChange={setShare} decimals={decimals} symbol={symbol} />
          <p />
          <Button variant="secondary" busy={pending === "Propose settlement"} onClick={() => call("Propose settlement", "proposeSettlement", [leaseId, share])}>
            Propose {fmt(share)} to tenant
          </Button>
        </div>,
      );
    }
    if (isArbiter) {
      blocks.push(
        <div key="rule">
          <p>Split the disputed {fmt(lease.disputedAmount)}. Amount to the tenant:</p>
          <AmountInput max={lease.disputedAmount} value={share} onChange={setShare} decimals={decimals} symbol={symbol} />
          <p />
          <Button busy={pending === "Rule"} onClick={() => call("Rule", "resolveDispute", [leaseId, share])}>
            Rule: {fmt(share)} to tenant, {fmt(lease.disputedAmount - share)} to landlord
          </Button>
        </div>,
      );
    }
  }

  // Payouts are credited, not pushed (pull payments), so the money waits here until collected.
  const owed = useWithdrawable(address);
  const paidHere = (isTenant && lease.paidToTenant > 0n) || (isLandlord && lease.paidToLandlord > 0n);
  if (owed && paidHere) {
    blocks.push(
      <div key="collect">
        <p>Your payout is ready. It stays in the contract until you collect it.</p>
        <Button busy={pending === "Collect"} onClick={() => send("Collect", { address: escrow, abi: escrowAbi, functionName: "withdraw", args: [deployment!.token] })}>
          Collect {fmt(owed)}
        </Button>
      </div>,
    );
  }

  if (showNext) {
    blocks.unshift(
      <p key="next" className="row">
        <span>Next step: the {nextRole!.toLowerCase()}.</span>
        <Button variant="secondary" onClick={() => demo.actAs(nextRole!)}>
          Act as {nextRole}
        </Button>
      </p>,
    );
  }

  if (!blocks.length) {
    if (lease.status === Status.Closed) return null;
    blocks.push(
      <p key="none" className="muted">
        {address ? "Nothing for you to do right now." : "Connect a wallet to act on this lease."}
      </p>,
    );
  }

  return (
    <section className="panel">
      <h2>Actions</h2>
      <div className="stack">{blocks}</div>
    </section>
  );
}
