import { useRoute } from "./lib/router";
import { useHandback } from "./lib/hooks";
import { explorerUrl } from "./lib/explorer";
import { ChainNotice, WalletButton } from "./components/WalletButton";
import { PresenterBar } from "./components/PresenterBar";
import { Home } from "./pages/Home";
import { NewOffer } from "./pages/NewOffer";
import { ReviewOffer } from "./pages/ReviewOffer";
import { LeasePage } from "./pages/LeasePage";
import { Passport } from "./pages/Passport";
import { How } from "./pages/How";
import { Empty } from "./components/ui";

function Page({ route }: { route: string[] }) {
  const [head, arg] = route;
  switch (head) {
    case undefined:
      return <Home />;
    case "new":
      return <NewOffer />;
    case "offer":
      return arg ? <ReviewOffer encoded={arg} /> : <Empty title="Missing offer" />;
    case "lease":
      return <LeasePage id={arg ?? ""} />;
    case "passport":
      return <Passport address={arg} />;
    case "how":
      return <How />;
    default:
      return <Empty title="Page not found" />;
  }
}

export function App() {
  const route = useRoute();
  const { isConnected } = useHandback();
  const nav = [
    { href: "#/", label: "Leases", active: route.length === 0 || route[0] === "lease" },
    { href: "#/new", label: "New offer", active: route[0] === "new" },
    { href: "#/passport", label: "Passport", active: route[0] === "passport" },
    { href: "#/how", label: "How it works", active: route[0] === "how" },
  ];

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="wordmark" href="#/">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
              <circle cx="8" cy="12" r="5" fill="none" stroke="currentColor" strokeWidth="2" />
              <path d="M13 12h9M18 12v4M21 12v3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            Handback
          </a>
          <nav className="nav">
            {nav
              .filter((n) => isConnected || n.label === "How it works" || n.label === "Passport")
              .map((n) => (
                <a key={n.href} href={n.href} className={n.active ? "active" : undefined}>
                  {n.label}
                </a>
              ))}
          </nav>
          <WalletButton />
        </div>
      </header>
      <main className="main">
        <ChainNotice />
        <Page route={route} />
      </main>
      <footer className="footer">
        <div className="footer-inner">
          <span>Handback · Testnet software, not audited</span>
          <span>
            <ContractLinks />
            <a href="https://github.com/yigitcemakbas/Handback" target="_blank" rel="noreferrer">
              Source on GitHub
            </a>
          </span>
        </div>
      </footer>
      <PresenterBar />
    </>
  );
}

/** On a public network, links to the verified contracts so anyone can read the code that holds the money. */
function ContractLinks() {
  const { chainId, deployment } = useHandback();
  if (!deployment || !explorerUrl(chainId, "address", deployment.escrow)) return null;
  const items = [
    ["Escrow", deployment.escrow],
    ["Rental records", deployment.records],
    ["Test USD", deployment.token],
  ] as const;
  return (
    <span>
      Sepolia:{" "}
      {items.map(([label, address], i) => (
        <span key={label}>
          {i ? " · " : ""}
          <a href={`${explorerUrl(chainId, "address", address)}#code`} target="_blank" rel="noreferrer">
            {label}
          </a>
        </span>
      ))}
      {" · "}
    </span>
  );
}
