import { sepolia } from "wagmi/chains";

/** Block-explorer link for a transaction or address, or undefined on the local chain. */
export function explorerUrl(chainId: number | undefined, kind: "tx" | "address", value: string): string | undefined {
  if (chainId === sepolia.id) return `${sepolia.blockExplorers.default.url}/${kind}/${value}`;
  return undefined;
}
