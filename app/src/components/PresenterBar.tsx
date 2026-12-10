import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { formatEther } from "viem";
import { useAccount, useBalance, useConfig, useConnect } from "wagmi";
import { sendTransaction, waitForTransactionReceipt } from "wagmi/actions";
import { DEMO_ACCOUNTS, DEMO_CHAIN_ID, demoChain, demoEnabled, rpc } from "../lib/demoConnector";
import { useChainNow, useHandback } from "../lib/hooks";
import { formatDate } from "../lib/format";
import { useToast } from "../lib/tx";

const jumps = [
  { label: "+7 days", seconds: 7 * 86400 },
  { label: "+14 days", seconds: 14 * 86400 },
  { label: "+1 year", seconds: 365 * 86400 },
];

/** Below this a demo account might not cover a transaction if Sepolia gas prices spike. */
const LOW_GAS = 2_000_000_000_000_000n; // 0.002 ETH
const TOP_UP = 3_000_000_000_000_000n; // 0.003 ETH

const balanceQuery = { chainId: demoChain.id, query: { refetchInterval: 15_000 } };

/**
 * Presenter bar: switch between the demo landlord, tenant and arbiter with one click.
 * On the local node it also shows chain time and fast-forwards it; on Sepolia time is real,
 * so it shows each account's gas balance instead, with an in-app top-up if one runs low.
 */
export function PresenterBar() {
  const { chainId } = useHandback();
  const now = useChainNow();
  const { address } = useAccount();
  const { connectors, connect } = useConnect();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const config = useConfig();
  const balances = [
    useBalance({ address: DEMO_ACCOUNTS[0].address, ...balanceQuery }).data?.value,
    useBalance({ address: DEMO_ACCOUNTS[1].address, ...balanceQuery }).data?.value,
    useBalance({ address: DEMO_ACCOUNTS[2].address, ...balanceQuery }).data?.value,
  ];

  if (!demoEnabled || chainId !== demoChain.id) return null;
  const local = chainId === DEMO_CHAIN_ID;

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

  // Gas money, shown under each role. A low account is topped up from the richest one, in the app.
  const topUp = async (to: number) => {
    const from = balances.reduce((best, b, i) => ((b ?? 0n) > (balances[best] ?? 0n) ? i : best), 0);
    if ((balances[from] ?? 0n) < TOP_UP * 2n) return toast("error", "The demo accounts are all low on Sepolia ETH. Run `npm run demo:sepolia` to refill them.");
    setBusy(true);
    try {
      const hash = await sendTransaction(config, { connector: demos[from], chainId: demoChain.id, to: DEMO_ACCOUNTS[to].address, value: TOP_UP });
      await waitForTransactionReceipt(config, { hash, chainId: demoChain.id });
      await queryClient.invalidateQueries();
      toast("success", `${DEMO_ACCOUNTS[from].role} sent the ${DEMO_ACCOUNTS[to].role.toLowerCase()} ${formatEther(TOP_UP)} ETH for gas.`);
    } catch {
      toast("error", "Top-up failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="presenter" aria-label="Demo controls">
      {local ? (
        <div className="row">
          <span className="muted">Chain time</span>
          <strong>{formatDate(now, true)}</strong>
          {jumps.map((j) => (
            <button key={j.label} className="secondary" disabled={busy} onClick={() => travel(j.seconds, j.label)}>
              {j.label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="row">
        <span className="muted">Act as</span>
        {demos.map((c, i) => {
          const active = address?.toLowerCase() === DEMO_ACCOUNTS[i].address.toLowerCase();
          return (
            <span key={c.id} className="row" style={{ gap: 6 }}>
              <button className={active ? undefined : "secondary"} onClick={() => !active && connect({ connector: c })} aria-pressed={active}>
                {DEMO_ACCOUNTS[i].role}
              </button>
              {local || balances[i] === undefined ? null : balances[i]! < LOW_GAS ? (
                <button className="link small bad" disabled={busy} onClick={() => topUp(i)} title={DEMO_ACCOUNTS[i].address}>
                  Low on gas: top up
                </button>
              ) : (
                <span className="muted small" title={DEMO_ACCOUNTS[i].address}>
                  {Number(formatEther(balances[i]!)).toFixed(3)} ETH
                </span>
              )}
            </span>
          );
        })}
      </div>
    </aside>
  );
}
