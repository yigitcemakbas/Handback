import { useState } from "react";
import type { Address } from "viem";
import { usePublicClient } from "wagmi";
import { escrowAbi } from "../generated/abis";
import { Status, errorMessages } from "../lib/contracts";
import type { LeaseData } from "../lib/hooks";
import { useHandback } from "../lib/hooks";
import { revertName } from "../lib/tx";
import { Button, Mark } from "./ui";

/** An address that is not a party to any lease, used for "a stranger tries…" checks. */
const STRANGER: Address = "0x000000000000000000000000000000000000dEaD";

interface Check {
  label: string;
  run: () => Promise<unknown>;
}

interface Result {
  label: string;
  blocked: boolean;
  error?: string;
  detail: string;
}

/**
 * Live proof of the rules for the presentation: each check sends a forbidden call to the
 * deployed contract as a dry run (eth_call: no transaction, no gas, no state change) and
 * shows the custom error the contract refuses it with.
 */
export function RuleChecks({ leaseId, lease }: { leaseId: bigint; lease: LeaseData }) {
  const client = usePublicClient();
  const { deployment } = useHandback();
  const [results, setResults] = useState<Result[]>();
  const [busy, setBusy] = useState(false);

  async function runAll() {
    if (!client || !deployment) return;
    const escrow = deployment.escrow;
    const call = (account: Address, functionName: string, args: readonly unknown[]) => () =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client.simulateContract({ address: escrow, abi: escrowAbi, functionName, args, account } as any);
    const owner = await client.readContract({ address: escrow, abi: escrowAbi, functionName: "owner" });
    const leaseCount = await client.readContract({ address: escrow, abi: escrowAbi, functionName: "leaseCount" });
    const unknownId = leaseCount + 1000n;

    const checks: Check[] = [
      { label: "A stranger tries to release the deposit", run: call(STRANGER, "releaseDeposit", [leaseId]) },
      { label: "The tenant tries to file a damage claim", run: call(lease.tenant, "fileClaim", [leaseId, 1n, "Test"]) },
      { label: "The landlord tries to answer their own claim", run: call(lease.landlord, "respondToClaim", [leaseId, 0n]) },
      { label: "The landlord tries to decide the dispute", run: call(lease.landlord, "resolveDispute", [leaseId, 0n]) },
      { label: "The landlord claims more than the deposit", run: call(lease.landlord, "fileClaim", [leaseId, lease.deposit + 1n, "Test"]) },
      { label: "The contract owner tries to withdraw deposits", run: call(owner, "withdraw", [lease.token]) },
      {
        label: `Someone looks up lease No. ${unknownId}, which doesn't exist`,
        run: () => client.readContract({ address: escrow, abi: escrowAbi, functionName: "getLease", args: [unknownId] }),
      },
    ];
    if (lease.status === Status.Closed) {
      checks.push({ label: "The landlord tries to reopen this closed lease", run: call(lease.landlord, "releaseDeposit", [leaseId]) });
    }

    setBusy(true);
    const out: Result[] = [];
    for (const check of checks) {
      try {
        await check.run();
        out.push({ label: check.label, blocked: false, detail: "The contract allowed this call." });
      } catch (e) {
        const name = revertName(e);
        out.push({ label: check.label, blocked: !!name, error: name, detail: name ? (errorMessages[name] ?? name) : "Call failed for another reason." });
      }
    }
    setResults(out);
    setBusy(false);
  }

  const allBlocked = results?.every((r) => r.blocked);

  return (
    <section className="panel">
      <header className="panel-head">
        <h3>Rule checks</h3>
        <p className="muted">
          Try to break this lease. Each check sends a forbidden call to the contract as a dry run (no transaction, no gas) and shows the error it is refused with.
        </p>
      </header>

      {results ? (
        <>
          <ul className="checks">
            {results.map((r) => (
              <li key={r.label} className={`check ${r.blocked ? "check-ok" : "check-bad"}`}>
                <span className="check-mark">
                  <Mark ok={r.blocked} />
                </span>
                <div className="check-body">
                  <strong>{r.label}</strong>
                  <span className="muted small">
                    {r.blocked ? "Blocked: " : ""}
                    {r.detail}
                    {r.error ? <code className="check-error">{r.error}</code> : null}
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <p className={allBlocked ? "small check-summary-ok" : "small check-summary-bad"}>
            {allBlocked ? `All ${results.length} forbidden actions were refused by the contract.` : "Some calls were not refused. Check the details above."}
          </p>
        </>
      ) : null}

      <Button variant="secondary" busy={busy} onClick={runAll}>
        {results ? "Run again" : "Run rule checks"}
      </Button>
    </section>
  );
}
