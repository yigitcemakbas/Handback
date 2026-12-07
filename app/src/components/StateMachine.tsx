/**
 * The lease lifecycle as the contract enforces it (`HandbackEscrow.Status`).
 * Every arrow is a function call or a deadline; Closed is terminal.
 */
export function StateMachine() {
  const down = [
    { x: 260, lines: ["landlord releases", "or no claim in 14 days"] },
    { x: 490, lines: ["tenant accepts all", "or no answer in 7 days", "or claim withdrawn"] },
    { x: 720, lines: ["settled or ruled", "or 50/50 after 14 days"] },
  ];
  return (
    <figure className="state-machine">
      <svg viewBox="0 0 800 330" role="img" aria-labelledby="sm-title">
        <title id="sm-title">
          Lease lifecycle: offer signed, then Active, Claimed, Disputed and Closed. Closed is terminal.
        </title>
        <defs>
          <marker id="sm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" className="sm-arrowhead" />
          </marker>
        </defs>

        {/* Off-chain start */}
        <rect x="2" y="40" width="108" height="56" rx="6" className="sm-node sm-start" />
        <text x="56" y="64" className="sm-label" textAnchor="middle">Offer signed</text>
        <text x="56" y="82" className="sm-sub" textAnchor="middle">off-chain, free</text>

        {[
          { x: 190, name: "Active", sub: "deposit held" },
          { x: 420, name: "Claimed", sub: "claim part held" },
          { x: 650, name: "Disputed", sub: "disputed part held" },
        ].map((n) => (
          <g key={n.name}>
            <rect x={n.x} y="40" width="140" height="56" rx="6" className="sm-node" />
            <text x={n.x + 70} y="64" className="sm-label" textAnchor="middle">{n.name}</text>
            <text x={n.x + 70} y="82" className="sm-sub" textAnchor="middle">{n.sub}</text>
          </g>
        ))}

        {[
          { x1: 110, x2: 190, label: "deposit paid" },
          { x1: 330, x2: 420, label: "claim filed" },
          { x1: 560, x2: 650, label: "disputed" },
        ].map((e) => (
          <g key={e.label}>
            <line x1={e.x1} y1="68" x2={e.x2 - 2} y2="68" className="sm-edge" markerEnd="url(#sm-arrow)" />
            <text x={(e.x1 + e.x2) / 2} y="58" className="sm-edge-label" textAnchor="middle">{e.label}</text>
          </g>
        ))}

        {down.map((d) => (
          <g key={d.x}>
            <line x1={d.x} y1="96" x2={d.x} y2="228" className="sm-edge" markerEnd="url(#sm-arrow)" />
            {d.lines.map((l, i) => (
              <text key={l} x={d.x - 10} y={136 + i * 17} className="sm-edge-label" textAnchor="end">{l}</text>
            ))}
          </g>
        ))}

        <rect x="190" y="230" width="600" height="64" rx="6" className="sm-node sm-final" />
        <text x="490" y="257" className="sm-label" textAnchor="middle">Closed</text>
        <text x="490" y="277" className="sm-sub" textAnchor="middle">terminal: payouts credited, rental records minted to both sides</text>
      </svg>
      <figcaption className="muted small">
        Each arrow is a contract call or a deadline that anyone can enforce with <span className="mono">finalize()</span>. A closed lease can never be reopened, and
        every call on it reverts.
      </figcaption>
    </figure>
  );
}
