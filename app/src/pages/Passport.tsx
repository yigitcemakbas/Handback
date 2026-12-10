import { useMemo, useState } from "react";
import { outcomeLabels } from "../lib/contracts";
import { asAddress, formatAmount, formatDate } from "../lib/format";
import { useArbiterStats, useHandback, useToken } from "../lib/hooks";
import { usePassport } from "../lib/passport";
import { navigate } from "../lib/router";
import { AddressTag, Button, Empty, PageHead } from "../components/ui";
import { svgFromDataUri } from "../lib/svg";

export function Passport({ address: param }: { address?: string }) {
  const { address: me } = useHandback();
  const address = asAddress(param ?? "") ?? me;
  const [lookup, setLookup] = useState("");
  const token = useToken();
  const p = usePassport(address);
  const arbiter = useArbiterStats(address);

  const search = (
    <section className="panel row">
      <input
        placeholder="Look up an address (0x…)"
        value={lookup}
        onChange={(e) => setLookup(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && asAddress(lookup) && navigate(`/passport/${asAddress(lookup)}`)}
      />
      <Button variant="secondary" disabled={!asAddress(lookup)} onClick={() => navigate(`/passport/${asAddress(lookup)}`)}>
        Look up
      </Button>
    </section>
  );

  const head = (
    <PageHead
      title="Rental passport"
      sub="Soulbound records minted to both parties whenever a lease closes. They can't be transferred or faked."
    />
  );

  if (!address)
    return (
      <>
        {head}
        {search}
        <p className="muted small">Connect a wallet to see your own records.</p>
      </>
    );

  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

  return (
    <>
      {head}

      <section className="panel">
        <dl>
          <dt>Address</dt>
          <dd>
            <AddressTag address={address} link={false} />
          </dd>
          <dt>As tenant</dt>
          <dd>{p.asTenant ? `${p.asTenant.returnedPct}% of deposits returned over ${plural(p.asTenant.count, "lease")}` : "No records"}</dd>
          <dt>As landlord</dt>
          <dd>{p.asLandlord ? `${p.asLandlord.returnedPct}% returned to tenants over ${plural(p.asLandlord.count, "lease")}` : "No records"}</dd>
          <dt>As arbiter</dt>
          <dd>
            {arbiter && arbiter.resolved + arbiter.timedOut > 0
              ? `${plural(arbiter.resolved, "ruling")}, ${arbiter.timedOut} missed`
              : "No rulings"}
          </dd>
        </dl>
      </section>

      {p.records.length === 0 && !p.isLoading ? (
        <Empty title="No rental records yet." />
      ) : (
        <div className="records" style={{ marginBottom: 16 }}>
          {p.records.map((r) => (
            <div key={r.tokenId.toString()} className="panel" style={{ margin: 0 }}>
              <RecordArt uri={r.image} tokenId={r.tokenId} />
              <p className="small" style={{ margin: "10px 0 0" }}>
                <a href={`#/lease/${r.leaseId}`}>Lease {r.leaseId.toString()}</a> · {r.role} · {outcomeLabels[r.outcome]}
                <br />
                <span className="muted">
                  {formatAmount(r.returnedToTenant, token.decimals)} of {formatAmount(r.deposit, token.decimals)} {token.symbol} returned · {formatDate(r.closedAt)}
                </span>
              </p>
            </div>
          ))}
        </div>
      )}

      {search}
    </>
  );
}

/** On-chain SVG drawn inline (sanitized) so it uses the page's Inter font. */
function RecordArt({ uri, tokenId }: { uri: string; tokenId: bigint }) {
  const svg = useMemo(() => (uri ? svgFromDataUri(uri) : undefined), [uri]);
  if (!svg) return null;
  return <div className="record-art" role="img" aria-label={`Rental record ${tokenId}`} dangerouslySetInnerHTML={{ __html: svg }} />;
}
