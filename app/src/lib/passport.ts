import { useReadContract, useReadContracts } from "wagmi";
import type { Address } from "viem";
import { recordsAbi } from "./contracts";
import { useHandback } from "./hooks";

export interface RentalRecordView {
  tokenId: bigint;
  leaseId: bigint;
  role: "Tenant" | "Landlord";
  outcome: number;
  deposit: bigint;
  returnedToTenant: bigint;
  counterparty: Address;
  closedAt: bigint;
  image: string;
}

/** Reads every soulbound record an address holds, including the on-chain SVG artwork. */
export function usePassport(address: Address | undefined) {
  const { deployment } = useHandback();
  const ids = useReadContract({
    address: deployment?.records,
    abi: recordsAbi,
    functionName: "recordsOf",
    args: address ? [address] : undefined,
    query: { enabled: !!address && !!deployment },
  });
  const tokenIds = ids.data ?? [];

  const details = useReadContracts({
    allowFailure: false,
    contracts: tokenIds.flatMap((id) => [
      { address: deployment?.records, abi: recordsAbi, functionName: "recordOf", args: [id] } as const,
      { address: deployment?.records, abi: recordsAbi, functionName: "tokenURI", args: [id] } as const,
    ]),
    query: { enabled: tokenIds.length > 0 },
  });

  const records: RentalRecordView[] = [];
  if (details.data) {
    tokenIds.forEach((tokenId, i) => {
      const r = details.data[i * 2] as {
        leaseId: bigint;
        closedAt: number;
        role: number;
        outcome: number;
        counterparty: Address;
        deposit: bigint;
        returnedToTenant: bigint;
      };
      const uri = details.data[i * 2 + 1] as string;
      let image = "";
      try {
        image = JSON.parse(atob(uri.split(",")[1])).image;
      } catch {
        /* leave blank */
      }
      records.push({
        tokenId,
        leaseId: BigInt(r.leaseId),
        role: r.role === 0 ? "Tenant" : "Landlord",
        outcome: r.outcome,
        deposit: r.deposit,
        returnedToTenant: r.returnedToTenant,
        counterparty: r.counterparty,
        closedAt: BigInt(r.closedAt),
        image,
      });
    });
  }

  const summarise = (role: "Tenant" | "Landlord") => {
    const mine = records.filter((r) => r.role === role);
    if (!mine.length) return null;
    const deposits = mine.reduce((s, r) => s + r.deposit, 0n);
    const returned = mine.reduce((s, r) => s + r.returnedToTenant, 0n);
    return {
      count: mine.length,
      fullRefunds: mine.filter((r) => r.returnedToTenant === r.deposit).length,
      returnedPct: deposits > 0n ? Number((returned * 1000n) / deposits) / 10 : 0,
    };
  };

  return {
    records: records.slice().reverse(),
    asTenant: summarise("Tenant"),
    asLandlord: summarise("Landlord"),
    isLoading: ids.isLoading || details.isLoading,
  };
}
