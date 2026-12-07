import { useQuery } from "@tanstack/react-query";
import { useAccount, useBlock, useChainId, usePublicClient, useReadContract, useReadContracts } from "wagmi";
import type { Address, Hex } from "viem";
import { escrowAbi, getDeployment, tokenAbi } from "./contracts";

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
  const { data } = useBlock({ watch: true, query: { refetchInterval: 4_000 } });
  return data?.timestamp ?? BigInt(Math.floor(Date.now() / 1000));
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

const eventNames = [
  "LeaseCreated",
  "EvidenceRecorded",
  "ClaimFiled",
  "ClaimAnswered",
  "SettlementProposed",
  "DisputeResolved",
  "LeaseClosed",
] as const;

export function useLeaseEvents(leaseId: bigint | undefined) {
  const { deployment, chainId } = useHandback();
  const client = usePublicClient();

  return useQuery({
    queryKey: ["lease-events", chainId, deployment?.escrow, leaseId?.toString()],
    enabled: !!client && !!deployment && leaseId !== undefined,
    queryFn: async (): Promise<TimedLeaseEvent[]> => {
      const logs = (
        await Promise.all(
          eventNames.map((eventName) =>
            client!.getContractEvents({
              address: deployment!.escrow,
              abi: escrowAbi,
              eventName,
              args: { leaseId: leaseId! } as never,
              fromBlock: BigInt(deployment!.deployBlock),
              toBlock: "latest",
            }),
          ),
        )
      ).flat();

      const blocks = new Map<bigint, bigint>();
      await Promise.all(
        [...new Set(logs.map((l) => l.blockNumber!))].map(async (n) => {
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
            blockNumber: log.blockNumber!,
            logIndex: log.logIndex!,
            timestamp: blocks.get(log.blockNumber!) ?? 0n,
            txHash: log.transactionHash!,
          };
        })
        .sort((x, y) => (x.blockNumber === y.blockNumber ? x.logIndex - y.logIndex : x.blockNumber < y.blockNumber ? -1 : 1));
    },
  });
}
