import { useEffect, useRef, useState } from "react";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { DEMO_ACCOUNTS, demoRoleOf } from "../lib/demoConnector";
import { shortAddress } from "../lib/format";
import { useHandback } from "../lib/hooks";
import { supportedChainIds } from "../lib/contracts";

export function WalletButton() {
  const { address, connector } = useAccount();
  const { connectors, connect, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const injected = connectors.find((c) => c.type === "injected");
  const demos = connectors.filter((c) => c.type === "demo");
  const role = demoRoleOf(address);

  const choose = (c: (typeof connectors)[number]) => {
    setOpen(false);
    if (address) disconnect();
    connect({ connector: c });
  };

  return (
    <div className="wallet" ref={ref}>
      <button className={`btn ${address ? "btn-secondary" : "btn-primary"}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {address ? (
          <>
            {role ? <span className="wallet-role">{role}</span> : null}
            <span className="mono">{shortAddress(address)}</span>
          </>
        ) : isPending ? (
          "Connecting…"
        ) : (
          "Connect wallet"
        )}
      </button>
      {open ? (
        <div className="menu" role="menu">
          {injected ? (
            <button className="menu-item" role="menuitem" onClick={() => choose(injected)}>
              <span>Browser wallet</span>
              <span className="menu-note">MetaMask or any injected wallet</span>
            </button>
          ) : null}
          {demos.length ? (
            <>
              <div className="menu-heading">Local demo accounts · Hardhat test keys</div>
              {demos.map((c, i) => (
                <button key={c.id} className="menu-item" role="menuitem" onClick={() => choose(c)}>
                  <span>{DEMO_ACCOUNTS[i].role}</span>
                  <span className="menu-note mono">{shortAddress(DEMO_ACCOUNTS[i].address)}</span>
                </button>
              ))}
            </>
          ) : null}
          {address ? (
            <>
              <div className="menu-rule" />
              <a className="menu-item" href={`#/passport/${address}`} onClick={() => setOpen(false)}>
                My rental passport
              </a>
              <button
                className="menu-item"
                onClick={() => {
                  setOpen(false);
                  disconnect();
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
    <div className="notice notice-warn">
      Handback isn't deployed on this network.
      {targets.map((c) => (
        <button key={c.id} className="link-btn" onClick={() => switchChain({ chainId: c.id })}>
          Switch to {c.name}
        </button>
      ))}
    </div>
  );
}
