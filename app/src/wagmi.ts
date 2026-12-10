import { createConfig, fallback, http } from "wagmi";
import { hardhat, sepolia } from "wagmi/chains";
import { injected } from "wagmi/connectors";
import { DEMO_ACCOUNTS, DEMO_RPC, demoConnector, demoEnabled } from "./lib/demoConnector";

/**
 * VITE_NETWORK picks the chain the app reads from before a wallet connects:
 *   "local"   (default) Hardhat node first, Sepolia available — for development and the class demo
 *   "sepolia" Sepolia first — for the hosted public build
 */
const sepoliaFirst = import.meta.env.VITE_NETWORK === "sepolia";
const chains = (sepoliaFirst ? [sepolia, hardhat] : [hardhat, sepolia]) as unknown as readonly [typeof hardhat, typeof sepolia];

/**
 * Sepolia RPCs, tried in order. Tenderly's free public gateway serves full log history with CORS;
 * PublicNode is a fallback for everything else (it prunes old logs). A custom URL goes first.
 */
const SEPOLIA_RPCS = [
  import.meta.env.VITE_SEPOLIA_RPC_URL,
  "https://sepolia.gateway.tenderly.co",
  "https://ethereum-sepolia-rpc.publicnode.com",
].filter((url): url is string => !!url);

export const config = createConfig({
  chains,
  connectors: [injected(), ...(demoEnabled ? DEMO_ACCOUNTS.map(demoConnector) : [])],
  transports: {
    [hardhat.id]: http(DEMO_RPC),
    [sepolia.id]: fallback(SEPOLIA_RPCS.map((url) => http(url, { retryCount: 4, retryDelay: 400 }))),
  },
  pollingInterval: 2_000,
});

declare module "wagmi" {
  interface Register {
    config: typeof config;
  }
}
