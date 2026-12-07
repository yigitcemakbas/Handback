import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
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
import { errorMessages, tokenAbi } from "./contracts";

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

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((kind: ToastKind, text: string) => {
    const id = ++toastId;
    setToasts((t) => [...t.filter((x) => x.kind !== "info"), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 9000 : 4500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

// -----------------------------------------------------------------------------
// Errors
// -----------------------------------------------------------------------------

export function explainError(e: unknown): string {
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError)) return "Request rejected in your wallet.";
    const reverted = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (reverted) {
      let name = reverted.data?.errorName;
      // Errors bubbling up from the token aren't in the escrow ABI: try the token ABI.
      if (!name && reverted.raw) {
        try {
          name = decodeErrorResult({ abi: tokenAbi, data: reverted.raw as Hex }).errorName;
        } catch {
          /* unknown */
        }
      }
      if (name) return errorMessages[name] ?? `The contract rejected this (${name}).`;
      return reverted.shortMessage;
    }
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
}

/**
 * Simulate (so reverts surface as readable errors before the wallet opens),
 * send, wait for the receipt, then refresh every query.
 */
export function useTx() {
  const config = useConfig();
  const { address } = useAccount();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState<string | null>(null);

  const send = useCallback(
    async (label: string, call: ContractCall): Promise<TransactionReceipt | null> => {
      setPending(label);
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { request } = await simulateContract(config, { ...call, account: address } as any);
        toast("info", `${label}: confirm in your wallet…`);
        const hash = await writeContract(config, request);
        toast("info", `${label}: waiting for the block…`);
        const receipt = await waitForTransactionReceipt(config, { hash });
        if (receipt.status !== "success") throw new Error("The transaction reverted.");
        await queryClient.invalidateQueries();
        toast("success", `${label}: done.`);
        return receipt;
      } catch (e) {
        toast("error", explainError(e));
        return null;
      } finally {
        setPending(null);
      }
    },
    [config, address, queryClient, toast],
  );

  return { send, pending };
}
