import { createConnector, useAccount, useConnect } from "wagmi";
import { hardhat, sepolia } from "wagmi/chains";
import { createWalletClient, http, SwitchChainError, type Address, type EIP1193RequestFn, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

/**
 * One-click demo accounts: Landlord, Tenant and Arbiter, switchable with "Act as".
 *
 * Each one is an ordinary externally owned account whose key lives in this browser, so it signs
 * without a wallet pop-up. Everything else is the real thing: the same contract, the same
 * transactions, visible on Etherscan. Testnets only.
 *
 *   Local Hardhat node  Hardhat's three well-known test keys (public, worthless), so the seed
 *                       script's leases belong to them.
 *   Sepolia             VITE_DEMO_KEYS from app/.env.local, written by `npm run demo:sepolia`,
 *                       which also gives them gas and test tUSD. Without it (e.g. the public
 *                       build), three keys are generated in the visitor's browser instead.
 */
export const DEMO_RPC = "http://127.0.0.1:8545";
export const DEMO_CHAIN_ID = hardhat.id;

/** The chain the demo accounts live on: the one this build reads first. */
export const demoChain = import.meta.env.VITE_NETWORK === "sepolia" ? sepolia : hardhat;
export const demoEnabled = import.meta.env.VITE_ENABLE_DEMO_ACCOUNTS !== "false";

const ROLES = ["Landlord", "Tenant", "Arbiter"] as const;

// Hardhat's default accounts #1–#3 ("test test … junk" mnemonic). Public test keys: never use them anywhere real.
const HARDHAT_KEYS: Hex[] = [
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
];

function browserKey(role: string): Hex {
  const slot = `handback.demo.${demoChain.id}.${role.toLowerCase()}.key`;
  let key = localStorage.getItem(slot) as Hex | null;
  if (!key) {
    key = generatePrivateKey();
    localStorage.setItem(slot, key);
  }
  return key;
}

const presetKeys = (import.meta.env.VITE_DEMO_KEYS ?? "").split(",").filter(Boolean) as Hex[];

export const DEMO_ACCOUNTS = ROLES.map((role, i) => {
  const key = demoChain.id === hardhat.id ? HARDHAT_KEYS[i] : (presetKeys[i] ?? browserKey(role));
  const account = privateKeyToAccount(key);
  return { role, address: account.address, account };
});

export function demoRoleOf(address?: string): string | undefined {
  return DEMO_ACCOUNTS.find((a) => a.address.toLowerCase() === address?.toLowerCase())?.role;
}

/** Raw JSON-RPC to the local node, for Hardhat-only methods like evm_increaseTime. */
let rpcId = 0;
export async function rpc<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
  const res = await fetch(DEMO_RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const body = await res.json();
  if (body.error) {
    const err = new Error(body.error.message) as Error & { code?: number; data?: unknown };
    err.code = body.error.code;
    err.data = body.error.data;
    throw err;
  }
  return body.result as T;
}

const connectedKey = (id: string) => `handback.demo.${id}.connected`;

export function demoConnector({ role, account }: (typeof DEMO_ACCOUNTS)[number]) {
  const id = `demo-${role.toLowerCase()}`;

  return createConnector((config) => {
    const transport = config.transports?.[demoChain.id] ?? http();
    // Signs in the browser with the account's key, then sends the signed transaction through the app's RPC.
    const client = createWalletClient({ account, chain: demoChain, transport });

    const request = (async ({ method, params }: { method: string; params?: unknown }) => {
      switch (method) {
        case "eth_accounts":
        case "eth_requestAccounts":
          return [account.address];
        case "eth_chainId":
          return `0x${demoChain.id.toString(16)}`;
        default:
          return client.request({ method, params } as never);
      }
    }) as EIP1193RequestFn;
    const provider = { request, on() {}, removeListener() {} };

    return {
      id,
      name: `${role} (demo)`,
      type: "demo",
      async connect() {
        localStorage.setItem(connectedKey(id), "1");
        return { accounts: [account.address], chainId: demoChain.id } as never;
      },
      async disconnect() {
        localStorage.removeItem(connectedKey(id));
      },
      async getAccounts() {
        return [account.address] as readonly Address[];
      },
      async getChainId() {
        return demoChain.id;
      },
      async getProvider() {
        return provider;
      },
      // wagmi uses this client for every write and signature, so nothing goes through a wallet extension.
      async getClient() {
        return client as never;
      },
      async isAuthorized() {
        return localStorage.getItem(connectedKey(id)) === "1";
      },
      async switchChain({ chainId }) {
        if (chainId !== demoChain.id) throw new SwitchChainError(new Error(`Demo accounts only work on ${demoChain.name}`));
        return demoChain;
      },
      onAccountsChanged() {},
      onChainChanged() {},
      onDisconnect() {
        config.emitter.emit("disconnect");
      },
    };
  });
}

/** Whether the app is being driven through a demo account, and a one-click way to switch role. */
export function useDemo() {
  const { connector } = useAccount();
  const { connectors, connectAsync } = useConnect();
  const active = connector?.type === "demo";
  const actAs = async (role: (typeof ROLES)[number]) => {
    const target = connectors.find((c) => c.id === `demo-${role.toLowerCase()}`);
    if (target && target.uid !== connector?.uid) await connectAsync({ connector: target });
  };
  return { active, actAs };
}
