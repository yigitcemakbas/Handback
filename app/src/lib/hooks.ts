import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount, useBlock, useChainId, usePublicClient, useReadContract, useReadContracts } from "wagmi";
import type { Address, Hex } from "viem";
import { escrowAbi, getDeployment, tokenAbi } from "./contracts";
import { getLeaseLogs, leaseStartBlock } from "./logs";

/** Active chain + deployment + account in one place. */
export function useHandback() {
  const { address, isConnected, chainId: walletChainId } = useAccount();
  const configChainId = useChainId();
  const chainId = walletChainId ?? configChainId;
  const deployment = getDeployment(chainId);
  return { address, isConnected, chainId, deployment, unsupported: isConnected && !deployment };
}

/** "Now" according to the chain (latest block), which is what the contract's deadlines use. */
export function useChainNow(): bigint {
  // The latest block is read every few seconds; between reads the clock ticks locally, once a second,
  // so countdowns move smoothly without polling the RPC. offset = chain time − wall-clock time. A block's
  // timestamp is never ahead of real time, so the largest offset seen is the most accurate one (and
  // time travel on the local chain only ever increases it).
  const chainId = useChainId();
  const { data } = useBlock({ query: { refetchInterval: 6_000 } });
  const best = useRef<{ chainId: number; offset: number } | null>(null);
  if (data) {
    const offset = Number(data.timestamp) - Date.now() / 1000;
    if (!best.current || best.current.chainId !== chainId || offset > best.current.offset) best.current = { chainId, offset };
  }
  const [wall, setWall] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = setInterval(() => setWall(Date.now() / 1000), 1000);
    return () => clearInterval(id);
  }, []);
  const offset = best.current?.chainId === chainId ? best.current.offset : 0;
  return BigInt(Math.floor(wall + offset));
}

/**
 * The timestamp of the latest mined block, re-read every 2 seconds while `fast` is set. Use it to gate
 * actions on a deadline: the contract judges time by the block a transaction lands in, which can trail
 * the ticking countdown by up to one block (12 s on Sepolia).
 */
export function useBlockTime(fast: boolean): bigint | undefined {
  const { data } = useBlock({ query: { refetchInterval: fast ? 2_000 : 12_000 } });
  return data?.timestamp;
}

export function useToken() {
  const { deployment, address } = useHandback();
  const token = deployment?.token;
  const { data } = useReadContracts({
    allowFailure: false,
    contracts: [
      { address: token, abi: tokenAbi, functionName: "symbol" },
      { address: token, abi: tokenAbi, functionName: "decimals" },
    ],
    query: { enabled: !!token, staleTime: Infinity },
  });
  const balance = useReadContract({
    address: token,
    abi: tokenAbi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: !!token && !!address },
  });
  return {
    address: token,
    symbol: data?.[0] ?? "tUSD",
    decimals: data?.[1] ?? 6,
    balance: balance.data,
  };
}

export function useWithdrawable(account?: Address) {
  const { deployment } = useHandback();
  return useReadContract({
    address: deployment?.escrow,
    abi: escrowAbi,
    functionName: "withdrawable",
    args: account && deployment ? [account, deployment.token] : undefined,
    query: { enabled: !!account && !!deployment },
  }).data;
}

export function useLease(leaseId: bigint | undefined) {
  const { deployment } = useHandback();
  return useReadContract({
    address: deployment?.escrow,
    abi: escrowAbi,
    functionName: "getLease",
    args: leaseId !== undefined ? [leaseId] : undefined,
    // An unknown ID reverts with LeaseNotFound; retrying won't change that.
    query: { enabled: !!deployment && leaseId !== undefined, retry: false },
  });
}

export type LeaseData = NonNullable<ReturnType<typeof useLease>["data"]>;

export function useArbiterStats(arbiter: Address | undefined) {
  const { deployment } = useHandback();
  const { data } = useReadContract({
    address: deployment?.escrow,
    abi: escrowAbi,
    functionName: "arbiterStats",
    args: arbiter ? [arbiter] : undefined,
    query: { enabled: !!arbiter && !!deployment },
  });
  if (!data) return undefined;
  const [resolved, timedOut, bpsSum] = data;
  return {
    resolved: Number(resolved),
    timedOut: Number(timedOut),
    avgTenantShare: resolved > 0 ? Number(bpsSum) / Number(resolved) / 100 : null,
  };
}

// -----------------------------------------------------------------------------
// Event history for one lease
// -----------------------------------------------------------------------------

export type LeaseEvent =
  | { kind: "created"; deposit: bigint }
  | { kind: "evidence"; author: Address; evidenceKind: number; contentHash: Hex; label: string }
  | { kind: "claim"; amount: bigint; reason: string; released: bigint }
  | { kind: "answer"; accepted: bigint; disputed: bigint }
  | { kind: "settlement"; by: Address; tenantShare: bigint }
  | { kind: "ruling"; toTenant: bigint; toLandlord: bigint }
  | { kind: "closed"; outcome: number; paidToTenant: bigint; paidToLandlord: bigint };

export type TimedLeaseEvent = LeaseEvent & {
  blockNumber: bigint;
  logIndex: number;
  timestamp: bigint;
  txHash: Hex;
};

/** A lease's history, rebuilt from its events. `createdAt` narrows the block range to scan. */
export function useLeaseEvents(leaseId: bigint | undefined, createdAt: bigint | undefined) {
  const { deployment, chainId } = useHandback();
  const client = usePublicClient();

  return useQuery({
    queryKey: ["lease-events", chainId, deployment?.escrow, leaseId?.toString()],
    enabled: !!client && !!deployment && leaseId !== undefined && createdAt !== undefined,
    queryFn: async (): Promise<TimedLeaseEvent[]> => {
      const fromBlock = await leaseStartBlock(client!, BigInt(deployment!.deployBlock), createdAt!);
      const logs = await getLeaseLogs(client!, deployment!.escrow, leaseId!, fromBlock);

      const blocks = new Map<bigint, bigint>();
      await Promise.all(
        [...new Set(logs.map((l) => l.blockNumber))].map(async (n) => {
          const b = await client!.getBlock({ blockNumber: n });
          blocks.set(n, b.timestamp);
        }),
      );

      return logs
        .map((log) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const a = log.args as any;
          let ev: LeaseEvent;
          switch (log.eventName) {
            case "LeaseCreated":
              ev = { kind: "created", deposit: a.deposit };
              break;
            case "EvidenceRecorded":
              ev = { kind: "evidence", author: a.author, evidenceKind: a.kind, contentHash: a.contentHash, label: a.label };
              break;
            case "ClaimFiled":
              ev = { kind: "claim", amount: a.amount, reason: a.reason, released: a.releasedToTenant };
              break;
            case "ClaimAnswered":
              ev = { kind: "answer", accepted: a.accepted, disputed: a.disputed };
              break;
            case "SettlementProposed":
              ev = { kind: "settlement", by: a.by, tenantShare: a.tenantShare };
              break;
            case "DisputeResolved":
              ev = { kind: "ruling", toTenant: a.toTenant, toLandlord: a.toLandlord };
              break;
            default:
              ev = { kind: "closed", outcome: a.outcome, paidToTenant: a.paidToTenant, paidToLandlord: a.paidToLandlord };
          }
          return {
            ...ev,
            blockNumber: log.blockNumber,
            logIndex: log.logIndex,
            timestamp: blocks.get(log.blockNumber) ?? 0n,
            txHash: log.transactionHash,
          };
        })
        .sort((x, y) => (x.blockNumber === y.blockNumber ? x.logIndex - y.logIndex : x.blockNumber < y.blockNumber ? -1 : 1));
    },
  });
}
