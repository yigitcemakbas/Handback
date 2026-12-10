import { useEffect, useRef, useState } from "react";
import { useAccount, useConnect, useConnections, useDisconnect, useSwitchChain } from "wagmi";
import { DEMO_ACCOUNTS, demoRoleOf } from "../lib/demoConnector";
import { shortAddress } from "../lib/format";
import { useHandback } from "../lib/hooks";
import { supportedChainIds } from "../lib/contracts";

export function WalletButton() {
  const { address, connector } = useAccount();
  const { connectors, connect, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const connections = useConnections();
  // "Act as" leaves earlier demo accounts connected; log out of all of them, not just the current one.
  const disconnectAll = () => connections.forEach((c) => disconnect({ connector: c.connector }));
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  // Browser wallets announce themselves (EIP-6963), so MetaMask, Rabby, Coinbase Wallet, Brave etc. each get
  // their own entry. The generic "injected" connector is only a fallback for older wallets that don't announce.
  const announced = connectors.filter((c) => c.type === "injected" && c.id !== "injected");
  const browserWallets = announced.length ? announced : connectors.filter((c) => c.id === "injected");
  const demos = connectors.filter((c) => c.type === "demo");
  const role = demoRoleOf(address);

  const choose = (c: (typeof connectors)[number]) => {
    setOpen(false);
    if (address) disconnect();
    connect({ connector: c });
  };

  return (
    <div className="wallet" ref={ref}>
      <button className={address ? "secondary" : undefined} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {address ? (
          <>
            {role ? `${role} · ` : null}
            {shortAddress(address)}
          </>
        ) : isPending ? (
          "Connecting…"
        ) : (
          "Connect wallet"
        )}
      </button>
      {open ? (
        <div className="menu" role="menu">
          {browserWallets.map((c) => (
            <button key={c.uid} role="menuitem" onClick={() => choose(c)}>
              <span>{c.id === "injected" ? "Browser wallet" : c.name}</span>
            </button>
          ))}
          {demos.length ? (
            <>
              <div className="menu-heading">Demo accounts (keys in this browser)</div>
              {demos.map((c, i) => (
                <button key={c.id} role="menuitem" onClick={() => choose(c)}>
                  <span>{DEMO_ACCOUNTS[i].role}</span>
                  <span className="muted">{shortAddress(DEMO_ACCOUNTS[i].address)}</span>
                </button>
              ))}
            </>
          ) : null}
          {address ? (
            <>
              <a href={`#/passport/${address}`} onClick={() => setOpen(false)}>
                My rental passport
              </a>
              <button
                onClick={() => {
                  setOpen(false);
                  disconnectAll();
                }}
              >
                Disconnect{connector ? ` ${connector.name}` : ""}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function ChainNotice() {
  const { unsupported } = useHandback();
  const { switchChain, chains } = useSwitchChain();
  if (!unsupported) return null;
  const targets = chains.filter((c) => supportedChainIds.includes(c.id));
  return (
    <div className="panel">
      Handback isn't deployed on this network.
      {targets.map((c) => (
        <button key={c.id} className="link" style={{ marginLeft: 8 }} onClick={() => switchChain({ chainId: c.id })}>
          Switch to {c.name}
        </button>
      ))}
    </div>
  );
}
