import { createConfig, http } from "wagmi";
import { hardhat, sepolia } from "wagmi/chains";
import { injected } from "wagmi/connectors";
import { DEMO_ACCOUNTS, DEMO_RPC, demoConnector, demoEnabled } from "./lib/demoConnector";

export const config = createConfig({
  chains: [hardhat, sepolia],
  connectors: [injected(), ...(demoEnabled ? DEMO_ACCOUNTS.map(demoConnector) : [])],
  transports: {
    [hardhat.id]: http(DEMO_RPC),
    [sepolia.id]: http(import.meta.env.VITE_SEPOLIA_RPC_URL || undefined),
  },
  pollingInterval: 2_000,
});

declare module "wagmi" {
  interface Register {
    config: typeof config;
  }
}
