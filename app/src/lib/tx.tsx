import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAccount, useConfig } from "wagmi";
import { simulateContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import {
  BaseError,
  ContractFunctionRevertedError,
  UserRejectedRequestError,
  decodeErrorResult,
  type Abi,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { errorMessages, escrowAbi, tokenAbi } from "./contracts";
import { explorerUrl } from "./explorer";

// -----------------------------------------------------------------------------
// Toasts
// -----------------------------------------------------------------------------

type ToastKind = "info" | "success" | "error";
interface Toast {
  id: number;
  kind: ToastKind;
  text: string;
}

const ToastContext = createContext<(kind: ToastKind, text: string) => void>(() => {});
let toastId = 0;

/** The transaction in flight, shown with a live seconds counter so a block wait never looks like a hang. */
interface Progress {
  label: string;
  started: number;
  hash?: Hex;
  chainId?: number;
}
const ProgressContext = createContext<(p: Progress | null) => void>(() => {});

function TxProgress({ p }: { p: Progress }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(id);
  }, []);
  const seconds = Math.floor((Date.now() - p.started) / 1000);
  const link = p.hash ? explorerUrl(p.chainId, "tx", p.hash) : undefined;
  return (
    <div className="toast toast-progress">
      <span className="spinner" aria-hidden />
      <span>
        <strong>{p.label}</strong>
        <br />
        <span className="muted">
          {p.hash ? "Waiting for the next block" : "Signing and sending"} · {seconds} s
        </span>
        {link ? (
          <>
            {" · "}
            <a href={link} target="_blank" rel="noreferrer">
              Etherscan
            </a>
          </>
        ) : null}
      </span>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((kind: ToastKind, text: string) => {
    const id = ++toastId;
    setToasts((t) => [...t.filter((x) => x.kind !== "info"), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 9000 : 4500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      <ProgressContext.Provider value={setProgress}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {progress ? <TxProgress p={progress} /> : null}
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
      </ProgressContext.Provider>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

// -----------------------------------------------------------------------------
// Errors
// -----------------------------------------------------------------------------

/** The custom error a contract call reverted with (e.g. "NotLandlord"), if any. */
export function revertName(e: unknown): string | undefined {
  if (!(e instanceof BaseError)) return undefined;
  const reverted = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
  if (reverted?.data?.errorName) return reverted.data.errorName;

  // Errors from the token aren't in the escrow ABI, and some nodes (Hardhat 3 for errors with
  // arguments) only put the revert data in the message text. Decode whatever data we can find.
  const raw = (reverted?.raw as Hex | undefined) ?? findRevertData(e);
  if (!raw) return undefined;
  for (const abi of [escrowAbi, tokenAbi]) {
    try {
      return decodeErrorResult({ abi, data: raw }).errorName;
    } catch {
      /* not from this contract */
    }
  }
  return undefined;
}

function findRevertData(e: BaseError): Hex | undefined {
  let found: Hex | undefined;
  e.walk((x) => {
    const text = x instanceof BaseError ? `${x.details} ${x.message}` : String((x as Error)?.message ?? "");
    const match = /return data: (0x[0-9a-fA-F]{8,})/.exec(text);
    if (match) found = match[1] as Hex;
    return !!found;
  });
  return found;
}

export function explainError(e: unknown): string {
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError)) return "Request rejected in your wallet.";
    const name = revertName(e);
    if (name) return errorMessages[name] ?? `The contract rejected this (${name}).`;
    const reverted = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (reverted) return reverted.shortMessage;
    return e.shortMessage;
  }
  if (e instanceof Error) return e.message;
  return String(e);
}

// -----------------------------------------------------------------------------
// Sending transactions
// -----------------------------------------------------------------------------

export interface ContractCall {
  address: Hex;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
  /** Explicit gas limit, for calls some gas estimators get wrong (see createLeaseWithPermit). */
  gas?: bigint;
}

/**
 * Simulate (so reverts surface as readable errors before the wallet opens),
 * send, wait for the receipt, then refresh every query.
 */
export function useTx() {
  const config = useConfig();
  const { address, chainId } = useAccount();
  const queryClient = useQueryClient();
  const toast = useToast();
  const setProgress = useContext(ProgressContext);
  const [pending, setPending] = useState<string | null>(null);

  const send = useCallback(
    async (label: string, call: ContractCall): Promise<TransactionReceipt | null> => {
      setPending(label);
      const started = Date.now();
      setProgress({ label, started });
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { request } = await simulateContract(config, { ...call, account: address } as any);
        // Drop the simulated `account`: it's a bare address, which makes viem ask the RPC node to sign
        // (eth_sendTransaction). Public Sepolia nodes refuse that; the connected wallet (or the demo
        // account's in-browser key) must sign instead, and it does when no account is passed.
        const { account: _simulatedAs, ...unsigned } = request;
        const hash = await writeContract(config, unsigned as typeof request);
        setProgress({ label, started, hash, chainId });
        const receipt = await waitForTransactionReceipt(config, { hash, pollingInterval: 1_000 });
        if (receipt.status !== "success") throw new Error("The transaction reverted.");
        await queryClient.invalidateQueries();
        // Public RPCs are load-balanced and a node can still be a block behind the one that mined
        // this transaction, so read again shortly after: balances must catch up while people watch.
        for (const ms of [1_500, 4_000, 8_000]) setTimeout(() => queryClient.invalidateQueries(), ms);
        toast("success", `${label}: done in ${Math.round((Date.now() - started) / 1000)} s.`);
        return receipt;
      } catch (e) {
        toast("error", explainError(e));
        return null;
      } finally {
        setPending(null);
        setProgress(null);
      }
    },
    [config, address, chainId, queryClient, toast, setProgress],
  );

  return { send, pending };
}
