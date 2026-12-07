import { parseUnits } from "viem";
import { escrowAbi, tokenAbi } from "../lib/contracts";
import { useHandback, useToken, useWithdrawable } from "../lib/hooks";
import { useTx } from "../lib/tx";
import { Amount, Button } from "./ui";

/** Balance, test faucet and the pull-payment withdraw button. */
export function WalletStrip() {
  const { address, deployment, chainId } = useHandback();
  const token = useToken();
  const owed = useWithdrawable(address);
  const { send, pending } = useTx();
  if (!deployment || !address) return null;
  const isTestnet = chainId === 31337 || chainId === 11155111;

  return (
    <div className="walletstrip">
      <div className="walletstrip-cell">
        <span className="walletstrip-label">Wallet balance</span>
        <Amount value={token.balance} decimals={token.decimals} symbol={token.symbol} strong />
        {isTestnet ? (
          <Button
            variant="ghost"
            busy={pending === "Get test tUSD"}
            onClick={() =>
              send("Get test tUSD", {
                address: deployment.token,
                abi: tokenAbi,
                functionName: "faucet",
                args: [parseUnits("5000", token.decimals)],
              })
            }
          >
            + 5,000 test {token.symbol}
          </Button>
        ) : null}
      </div>
      <div className={`walletstrip-cell${owed ? " walletstrip-owed" : ""}`}>
        <span className="walletstrip-label">Ready to withdraw from escrow</span>
        <Amount value={owed ?? 0n} decimals={token.decimals} symbol={token.symbol} strong />
        {owed ? (
          <Button
            busy={pending === "Withdraw"}
            onClick={() => send("Withdraw", { address: deployment.escrow, abi: escrowAbi, functionName: "withdraw", args: [deployment.token] })}
          >
            Withdraw
          </Button>
        ) : null}
      </div>
    </div>
  );
}
