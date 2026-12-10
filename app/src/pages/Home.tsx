import { useState } from "react";
import { useReadContract, useReadContracts } from "wagmi";
import { escrowAbi } from "../lib/contracts";
import { sameAddress } from "../lib/format";
import { useChainNow, useHandback, useToken, type LeaseData } from "../lib/hooks";
import { extractEncodedOffer } from "../lib/offer";
import { navigate } from "../lib/router";
import { describeStage } from "../lib/stage";
import { WalletButton } from "../components/WalletButton";
import { AddressTag, Amount, Button, PageHead } from "../components/ui";

function LeaseRow({ id, lease, me, now }: { id: bigint; lease: LeaseData; me?: string; now: bigint }) {
  const token = useToken();
  const role = sameAddress(me, lease.landlord) ? "Landlord" : sameAddress(me, lease.tenant) ? "Tenant" : "Arbiter";
  return (
    <tr className="clickable" onClick={() => navigate(`/lease/${id}`)}>
      <td>{id.toString()}</td>
      <td>{role}</td>
      <td onClick={(e) => e.stopPropagation()}>
        <AddressTag address={role === "Tenant" ? lease.landlord : lease.tenant} />
      </td>
      <td>
        <Amount value={lease.deposit} decimals={token.decimals} symbol={token.symbol} />
      </td>
      <td>
        <span className="tag">{describeStage(lease, now).label}</span>
      </td>
    </tr>
  );
}

export function Home() {
  const { address, deployment, isConnected } = useHandback();
  const now = useChainNow();
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState("");

  const ids = useReadContract({
    address: deployment?.escrow,
    abi: escrowAbi,
    functionName: "leasesOf",
    args: address ? [address] : undefined,
    query: { enabled: !!address && !!deployment },
  }).data;
  const uniqueIds = [...new Set(ids ?? [])].reverse();
  const leases = useReadContracts({
    allowFailure: false,
    contracts: uniqueIds.map((id) => ({ address: deployment?.escrow, abi: escrowAbi, functionName: "getLease", args: [id] }) as const),
    query: { enabled: uniqueIds.length > 0 },
  }).data as LeaseData[] | undefined;

  if (!isConnected) {
    return (
      <>
        <section className="panel hero">
          <h1>A rental deposit the landlord never holds.</h1>
          <p>
            Handback keeps the tenant's deposit in a smart contract. Deadlines, evidence and refunds are enforced by code, and silence always defaults to a
            full refund.
          </p>
          <div className="row">
            <WalletButton />
            <a className="button" href="#/how">
              How it works
            </a>
          </div>
        </section>
        <div className="steps">
          {[
            ["Sign", "The landlord signs the terms for free and sends a link. The tenant pays the deposit into escrow."],
            ["Live", "Both sides anchor move-in photos. Only their fingerprints go on-chain, so nothing can be swapped later."],
            ["Hand back", "After move-out the landlord has 14 days to claim. Disputes go to an arbiter who can't keep any of it."],
          ].map(([title, text], i) => (
            <div key={title} className="panel">
              <span className="step-no">Step {i + 1}</span>
              <h2>{title}</h2>
              <p className="muted" style={{ margin: 0 }}>
                {text}
              </p>
            </div>
          ))}
        </div>
      </>
    );
  }

  const openLink = () => {
    const encoded = extractEncodedOffer(link);
    if (!encoded) return setLinkError("Not a Handback offer link.");
    navigate(`/offer/${encoded}`);
  };

  return (
    <>
      <PageHead
        title="Your leases"
        sub="Every lease where you are the landlord, tenant or arbiter."
        action={<Button onClick={() => navigate("/new")}>New offer</Button>}
      />

      <section className="panel table-wrap">
      {uniqueIds.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          No leases yet. Landlords start with a new offer; tenants open the link their landlord sent.
        </p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>No.</th>
              <th>Role</th>
              <th>Other party</th>
              <th>Deposit</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {leases ? uniqueIds.map((id, i) => <LeaseRow key={id.toString()} id={id} lease={leases[i]} me={address} now={now} />) : null}
          </tbody>
        </table>
      )}
      </section>

      <section className="panel">
        <h2>Received an offer link?</h2>
        <div className="row">
          <input
            placeholder="Paste an offer link"
            value={link}
            onChange={(e) => {
              setLink(e.target.value);
              setLinkError("");
            }}
            onKeyDown={(e) => e.key === "Enter" && openLink()}
          />
          <Button variant="secondary" onClick={openLink} disabled={!link}>
            Open
          </Button>
        </div>
        {linkError ? <p className="error small">{linkError}</p> : null}
      </section>
    </>
  );
}
