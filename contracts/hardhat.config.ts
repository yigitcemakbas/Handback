import hardhatToolboxMochaEthersPlugin from "@nomicfoundation/hardhat-toolbox-mocha-ethers";
import { configVariable, defineConfig } from "hardhat/config";

export default defineConfig({
  plugins: [hardhatToolboxMochaEthersPlugin],
  solidity: {
    profiles: {
      default: {
        version: "0.8.28",
        settings: {
          evmVersion: "cancun",
          viaIR: true,
          optimizer: { enabled: true, runs: 500 },
        },
      },
      production: {
        version: "0.8.28",
        settings: {
          evmVersion: "cancun",
          viaIR: true,
          optimizer: { enabled: true, runs: 500 },
        },
      },
    },
  },
  networks: {
    // `npx hardhat node` exposes this on http://127.0.0.1:8545 (chainId 31337)
    localhost: {
      type: "http",
      chainType: "l1",
      url: "http://127.0.0.1:8545",
    },
    // Public Sepolia testnet. The RPC defaults to Tenderly's free public gateway (no key needed); set
    // SEPOLIA_RPC_URL to use your own (Alchemy, Infura…). The deployer key lives in the encrypted
    // Hardhat keystore: `npx hardhat keystore set SEPOLIA_PRIVATE_KEY`.
    sepolia: {
      type: "http",
      chainType: "l1",
      url: process.env.SEPOLIA_RPC_URL ?? "https://sepolia.gateway.tenderly.co",
      accounts: [configVariable("SEPOLIA_PRIVATE_KEY")],
    },
  },
  // Source verification. Etherscan needs a free API key (`npx hardhat keystore set ETHERSCAN_API_KEY`);
  // Sourcify needs none and is used as well.
  verify: {
    etherscan: {
      apiKey: configVariable("ETHERSCAN_API_KEY"),
    },
  },
});
