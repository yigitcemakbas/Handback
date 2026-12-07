import { createConnector } from "wagmi";
import { getAddress, numberToHex, SwitchChainError, type Address, type EIP1193RequestFn } from "viem";

/**
 * One-click local demo wallets.
 *
 * These are Hardhat's well-known *test* accounts (public mnemonic, no real value). The local
 * Hardhat node holds their keys, so this connector simply forwards JSON-RPC to the node,
 * which signs. It lets a presenter switch between landlord / tenant / arbiter instantly.
 * Only works against chain 31337 and is hidden unless VITE_ENABLE_DEMO_ACCOUNTS=true.
 */
export const DEMO_RPC = "http://127.0.0.1:8545";
export const DEMO_CHAIN_ID = 31337;

export const DEMO_ACCOUNTS = [
  { role: "Landlord", address: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" },
  { role: "Tenant", address: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" },
  { role: "Arbiter", address: "0x90F79bf6EB2c4f870365E785982E1f101E93b906" },
] as const satisfies readonly { role: string; address: Address }[];

export const demoEnabled = import.meta.env.VITE_ENABLE_DEMO_ACCOUNTS !== "false";

export function demoRoleOf(address?: string): string | undefined {
  return DEMO_ACCOUNTS.find((a) => a.address.toLowerCase() === address?.toLowerCase())?.role;
}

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

const storageKey = (id: string) => `handback.demo.${id}`;

export function demoConnector(account: { role: string; address: Address }) {
  const id = `demo-${account.role.toLowerCase()}`;
  const address = getAddress(account.address);

  return createConnector((config) => {
    const request = (async ({ method, params }: { method: string; params?: unknown }) => {
      switch (method) {
        case "eth_accounts":
        case "eth_requestAccounts":
          return [address];
        case "eth_chainId":
          return numberToHex(DEMO_CHAIN_ID);
        case "wallet_switchEthereumChain": {
          const [{ chainId }] = params as [{ chainId: string }];
          if (Number(chainId) !== DEMO_CHAIN_ID) throw new SwitchChainError(new Error("Demo accounts are local only"));
          return null;
        }
        default:
          return rpc(method, (params as unknown[]) ?? []);
      }
    }) as EIP1193RequestFn;
    const provider = { request, on() {}, removeListener() {} };

    return {
      id,
      name: `${account.role} (demo)`,
      type: "demo",
      async connect() {
        localStorage.setItem(storageKey(id), "1");
        return { accounts: [address], chainId: DEMO_CHAIN_ID } as never;
      },
      async disconnect() {
        localStorage.removeItem(storageKey(id));
      },
      async getAccounts() {
        return [address];
      },
      async getChainId() {
        return DEMO_CHAIN_ID;
      },
      async getProvider() {
        return provider;
      },
      async isAuthorized() {
        return localStorage.getItem(storageKey(id)) === "1";
      },
      async switchChain({ chainId }) {
        if (chainId !== DEMO_CHAIN_ID) throw new SwitchChainError(new Error("Demo accounts are local only"));
        return config.chains.find((c) => c.id === chainId)!;
      },
      onAccountsChanged() {},
      onChainChanged() {},
      onDisconnect() {
        config.emitter.emit("disconnect");
      },
    };
  });
}
