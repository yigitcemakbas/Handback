import { useState } from "react";
import type { Address } from "viem";
import { usePublicClient } from "wagmi";
import { escrowAbi } from "../generated/abis";
import { Status, errorMessages } from "../lib/contracts";
import type { LeaseData } from "../lib/hooks";
import { useHandback } from "../lib/hooks";
import { revertName } from "../lib/tx";
import { Button } from "./ui";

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
      <div className="page-head" style={{ marginBottom: 8, alignItems: "center" }}>
        <h2 style={{ margin: 0 }}>Rule checks</h2>
        <Button variant="secondary" busy={busy} onClick={runAll}>
          {results ? "Run again" : "Run"}
        </Button>
      </div>
      <p className="muted small">Sends forbidden calls as dry runs (no gas) and shows the error the contract refuses each with.</p>

      {results ? (
        <>
          <ul className="plain small">
            {results.map((r) => (
              <li key={r.label}>
                <span className={r.blocked ? "ok" : "bad"}>{r.blocked ? "Blocked" : "Allowed"}</span> · {r.label}
                {r.error ? <span className="muted"> · {r.error}</span> : null}
              </li>
            ))}
          </ul>
          <p className={allBlocked ? "ok small" : "bad small"}>
            {allBlocked ? `All ${results.length} forbidden actions were refused.` : "Some calls were not refused."}
          </p>
        </>
      ) : null}
    </section>
  );
}
