import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAccount, useConnect } from "wagmi";
import { DEMO_ACCOUNTS, DEMO_CHAIN_ID, demoEnabled, rpc } from "../lib/demoConnector";
import { useChainNow, useHandback } from "../lib/hooks";
import { formatDate } from "../lib/format";
import { useToast } from "../lib/tx";

const jumps = [
  { label: "+1 day", seconds: 86400 },
  { label: "+7 days", seconds: 7 * 86400 },
  { label: "+14 days", seconds: 14 * 86400 },
  { label: "+1 year", seconds: 365 * 86400 },
];

/**
 * Local-only presenter console: shows chain time, fast-forwards it, and switches between
 * the demo landlord / tenant / arbiter. Lets a 14-day deadline be demonstrated in a second.
 */
export function PresenterBar() {
  const { chainId } = useHandback();
  const now = useChainNow();
  const { address } = useAccount();
  const { connectors, connect } = useConnect();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  if (!demoEnabled || chainId !== DEMO_CHAIN_ID) return null;

  const travel = async (seconds: number, label: string) => {
    setBusy(true);
    try {
      await rpc("evm_increaseTime", [seconds]);
      await rpc("evm_mine", []);
      await queryClient.invalidateQueries();
      toast("success", `Time travelled ${label}.`);
    } catch {
      toast("error", "Couldn't reach the local Hardhat node on :8545.");
    } finally {
      setBusy(false);
    }
  };

  const demos = connectors.filter((c) => c.type === "demo");

  return (
    <aside className="presenter" aria-label="Local demo controls">
      <div className="presenter-group">
        <span className="presenter-label">Chain time</span>
        <span className="mono presenter-clock">{formatDate(now, true)}</span>
        {jumps.map((j) => (
          <button key={j.label} className="presenter-btn" disabled={busy} onClick={() => travel(j.seconds, j.label)}>
            {j.label}
          </button>
        ))}
      </div>
      <div className="presenter-group">
        <span className="presenter-label">Act as</span>
        {demos.map((c, i) => {
          const active = address?.toLowerCase() === DEMO_ACCOUNTS[i].address.toLowerCase();
          return (
            <button
              key={c.id}
              className={`presenter-btn${active ? " presenter-btn-active" : ""}`}
              onClick={() => !active && connect({ connector: c })}
              aria-pressed={active}
            >
              {DEMO_ACCOUNTS[i].role}
            </button>
          );
        })}
      </div>
    </aside>
  );
}
