import { useMemo, useState } from "react";
import { outcomeLabels } from "../lib/contracts";
import { asAddress, formatAmount, formatDate } from "../lib/format";
import { useArbiterStats, useHandback, useToken } from "../lib/hooks";
import { usePassport } from "../lib/passport";
import { navigate } from "../lib/router";
import { AddressTag, Button, Empty } from "../components/ui";
import { svgFromDataUri } from "../lib/svg";

export function Passport({ address: param }: { address?: string }) {
  const { address: me } = useHandback();
  const address = asAddress(param ?? "") ?? me;
  const [lookup, setLookup] = useState("");
  const token = useToken();
  const p = usePassport(address);
  const arbiter = useArbiterStats(address);

  const search = (
    <div className="panel panel-inline">
      <label className="field grow">
        <span className="field-label">Look up any address</span>
        <input
          className="input mono"
          placeholder="0x… a prospective tenant or landlord"
          value={lookup}
          onChange={(e) => setLookup(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && asAddress(lookup) && navigate(`/passport/${asAddress(lookup)}`)}
        />
      </label>
      <Button variant="secondary" disabled={!asAddress(lookup)} onClick={() => navigate(`/passport/${asAddress(lookup)}`)}>
        View passport
      </Button>
    </div>
  );

  if (!address) return <div className="narrow">{search}</div>;

  return (
    <div className="passport">
      <header className="page-head">
        <div>
          <h1>Rental passport</h1>
          <p className="muted">
            <AddressTag address={address} link={false} />
          </p>
          <p className="muted measure">
            Soulbound records issued automatically when a Handback lease closes. They can't be transferred, bought or faked, so a tenant with no credit history
            can still prove they leave places in good order.
          </p>
        </div>
      </header>

      <div className="stats">
        <div className="stat">
          <span className="stat-label">As a tenant</span>
          {p.asTenant ? (
            <>
              <span className="stat-value">{p.asTenant.returnedPct}%</span>
              <span className="stat-note">
                of deposits returned across {p.asTenant.count} lease{p.asTenant.count === 1 ? "" : "s"} ({p.asTenant.fullRefunds} in full)
              </span>
            </>
          ) : (
            <span className="stat-note">No records yet</span>
          )}
        </div>
        <div className="stat">
          <span className="stat-label">As a landlord</span>
          {p.asLandlord ? (
            <>
              <span className="stat-value">{p.asLandlord.returnedPct}%</span>
              <span className="stat-note">
                of deposits returned to tenants across {p.asLandlord.count} lease{p.asLandlord.count === 1 ? "" : "s"}
              </span>
            </>
          ) : (
            <span className="stat-note">No records yet</span>
          )}
        </div>
        <div className="stat">
          <span className="stat-label">As an arbiter</span>
          {arbiter && arbiter.resolved + arbiter.timedOut > 0 ? (
            <>
              <span className="stat-value">{arbiter.resolved}</span>
              <span className="stat-note">
                ruling{arbiter.resolved === 1 ? "" : "s"}
                {arbiter.avgTenantShare !== null ? `, ${arbiter.avgTenantShare.toFixed(0)}% to tenants on average` : ""}, {arbiter.timedOut} missed
              </span>
            </>
          ) : (
            <span className="stat-note">No rulings yet</span>
          )}
        </div>
      </div>

      {p.records.length === 0 && !p.isLoading ? (
        <Empty title="No rental records yet">
          <p className="muted">A record is minted to both parties whenever a lease closes.</p>
        </Empty>
      ) : (
        <div className="records">
          {p.records.map((r) => (
            <article key={r.tokenId.toString()} className="record">
              <RecordArt uri={r.image} tokenId={r.tokenId} />
              <div className="record-meta">
                <a href={`#/lease/${r.leaseId}`}>Lease No. {r.leaseId.toString()}</a>
                <span>
                  {r.role} · {outcomeLabels[r.outcome]}
                </span>
                <span className="muted small">
                  {formatAmount(r.returnedToTenant, token.decimals)} of {formatAmount(r.deposit, token.decimals)} {token.symbol} returned · {formatDate(r.closedAt)}
                </span>
              </div>
            </article>
          ))}
        </div>
      )}

      {search}
    </div>
  );
}

/** On-chain SVG drawn inline (sanitized) so it uses the page's Inter font. */
function RecordArt({ uri, tokenId }: { uri: string; tokenId: bigint }) {
  const svg = useMemo(() => (uri ? svgFromDataUri(uri) : undefined), [uri]);
  if (!svg) return null;
  return <div className="record-art" role="img" aria-label={`Rental record ${tokenId}`} dangerouslySetInnerHTML={{ __html: svg }} />;
}
