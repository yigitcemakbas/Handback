import { decodeEventLog, encodeEventTopics, pad, toHex, type Address, type Hex, type PublicClient } from "viem";
import { escrowAbi } from "./contracts";

/**
 * RPC providers cap how many blocks one eth_getLogs call may cover (50,000 on several free
 * Sepolia endpoints, about a week of blocks; 500 on some paid free tiers). A lease's history is therefore fetched in chunks,
 * with every lease event in one request per chunk (topic0 = any of them, topic1 = leaseId).
 */
const MAX_RANGE = 45_000n;
/** Smallest range worth splitting further (stricter providers allow as few as 500 blocks). */
const MIN_RANGE = 500n;
/** Free gateways rate-limit bursts, so only a few chunks are requested at a time. */
const CONCURRENCY = 3;
/**
 * Post-merge Ethereum chains (mainnet, Sepolia) produce at most one block per 12 s slot, so
 * counting back elapsed / 12 blocks never lands after the lease's first block. Local chains
 * mine on demand, so they always scan from the deployment block.
 */
const SECONDS_PER_BLOCK = 12n;
const SLOT_CHAINS = new Set([1, 11155111]);

export const leaseEventNames = [
  "LeaseCreated",
  "EvidenceRecorded",
  "ClaimFiled",
  "ClaimAnswered",
  "SettlementProposed",
  "DisputeResolved",
  "LeaseClosed",
] as const;

export type LeaseEventName = (typeof leaseEventNames)[number];

export interface DecodedLeaseLog {
  eventName: LeaseEventName;
  args: Record<string, unknown>;
  blockNumber: bigint;
  logIndex: number;
  transactionHash: Hex;
}

interface RawLog {
  data: Hex;
  topics: [Hex, ...Hex[]];
  blockNumber: Hex;
  logIndex: Hex;
  transactionHash: Hex;
}

/**
 * First block worth scanning for a lease: the deployment block, or a safe estimate of the block
 * in which the lease was created, whichever is later.
 */
export async function leaseStartBlock(client: PublicClient, deployBlock: bigint, createdAt: bigint): Promise<bigint> {
  if (!SLOT_CHAINS.has(client.chain?.id ?? 0)) return deployBlock;
  const latest = await client.getBlock();
  const elapsed = latest.timestamp > createdAt ? latest.timestamp - createdAt : 0n;
  const estimate = latest.number - elapsed / SECONDS_PER_BLOCK - 100n;
  return estimate > deployBlock ? estimate : deployBlock;
}

export async function getLeaseLogs(client: PublicClient, escrow: Address, leaseId: bigint, fromBlock: bigint): Promise<DecodedLeaseLog[]> {
  // Public endpoints are load-balanced: the node answering getLogs can be a block or two behind
  // the one that reported the head. Chunk up to a few blocks back, and end the last chunk at "latest".
  const head = await client.getBlockNumber();
  const toBlock = head > fromBlock + 8n ? head - 8n : fromBlock;
  const topic0 = leaseEventNames.map((eventName) => encodeEventTopics({ abi: escrowAbi, eventName } as never)[0] as Hex);
  const leaseTopic = pad(toHex(leaseId));

  const ranges: [bigint, bigint][] = [];
  for (let start = fromBlock; start <= toBlock; start += MAX_RANGE) {
    const end = start + MAX_RANGE - 1n;
    ranges.push([start, end < toBlock ? end : toBlock]);
  }

  /** One range; if the provider says it is too large, split it in half and try again. */
  const fetchRange = async (from: bigint, to: bigint, open: boolean): Promise<RawLog[]> => {
    try {
      return (await client.request({
        method: "eth_getLogs",
        params: [{ address: escrow, fromBlock: toHex(from), toBlock: open ? "latest" : toHex(to), topics: [topic0, leaseTopic] }],
      })) as RawLog[];
    } catch (e) {
      const tooLarge = /range|limit|exceed|too many|too large|response size/i.test(e instanceof Error ? e.message : String(e));
      if (!tooLarge || to - from < MIN_RANGE) throw e;
      const mid = from + (to - from) / 2n;
      return [...(await fetchRange(from, mid, false)), ...(await fetchRange(mid + 1n, to, open))];
    }
  };

  const raw: RawLog[] = [];
  for (let i = 0; i < ranges.length; i += CONCURRENCY) {
    const batch = await Promise.all(
      ranges.slice(i, i + CONCURRENCY).map(([from, to], j) => fetchRange(from, to, i + j === ranges.length - 1)),
    );
    raw.push(...batch.flat());
  }

  return raw.map((log) => {
    const decoded = decodeEventLog({ abi: escrowAbi, data: log.data, topics: log.topics });
    return {
      eventName: decoded.eventName as LeaseEventName,
      args: decoded.args as unknown as Record<string, unknown>,
      blockNumber: BigInt(log.blockNumber),
      logIndex: Number(log.logIndex),
      transactionHash: log.transactionHash,
    };
  });
}
