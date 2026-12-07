import { useState } from "react";
import { escrowAbi, evidenceKinds, Status } from "../lib/contracts";
import { fileLabel, formatBytes, type HashedFile } from "../lib/files";
import { formatDate, sameAddress, shortAddress } from "../lib/format";
import { useHandback, type LeaseData, type TimedLeaseEvent } from "../lib/hooks";
import { useTx } from "../lib/tx";
import { FileDrop } from "./FileDrop";
import { Button } from "./ui";

type EvidenceEvent = Extract<TimedLeaseEvent, { kind: "evidence" }>;

/**
 * Evidence locker. Photos stay on the user's device; only their keccak-256 fingerprints
 * go on-chain. Later, anyone can drop the original file to prove it hasn't been altered.
 */
export function EvidencePanel({ leaseId, lease, events }: { leaseId: bigint; lease: LeaseData; events: TimedLeaseEvent[] }) {
  const { address, deployment } = useHandback();
  const { send, pending } = useTx();
  const [staged, setStaged] = useState<HashedFile[]>([]);
  const [kind, setKind] = useState(lease.status === Status.Active ? 0 : 1);
  const [checks, setChecks] = useState<{ file: HashedFile; match?: EvidenceEvent }[]>([]);

  const recorded = events.filter((e): e is EvidenceEvent => e.kind === "evidence");
  const isParty = [lease.landlord, lease.tenant, lease.arbiter].some((a) => sameAddress(a, address));

  const anchor = async () => {
    if (!deployment || !staged.length) return;
    const ok = await send(`Anchor ${staged.length} file${staged.length > 1 ? "s" : ""}`, {
      address: deployment.escrow,
      abi: escrowAbi,
      functionName: "recordEvidence",
      args: [leaseId, kind, staged.map((f) => f.hash), staged.map((f) => fileLabel(f.file.name))],
    });
    if (ok) setStaged([]);
  };

  const author = (a: string) =>
    sameAddress(a, lease.landlord) ? "Landlord" : sameAddress(a, lease.tenant) ? "Tenant" : sameAddress(a, lease.arbiter) ? "Arbiter" : shortAddress(a);

  return (
    <section className="panel">
      <header className="panel-head">
        <h3>Evidence locker</h3>
        <p className="muted">Files never leave your device. Only a 32-byte fingerprint is published, so nobody can swap a photo later.</p>
      </header>

      {recorded.length ? (
        <table className="ledger">
          <thead>
            <tr>
              <th>File</th>
              <th>Type</th>
              <th>By</th>
              <th>Anchored</th>
              <th>Fingerprint</th>
            </tr>
          </thead>
          <tbody>
            {recorded.map((e) => (
              <tr key={`${e.txHash}-${e.logIndex}`}>
                <td>{e.label || "—"}</td>
                <td>{evidenceKinds[e.evidenceKind]}</td>
                <td>{author(e.author)}</td>
                <td className="mono">{formatDate(e.timestamp, true)}</td>
                <td className="mono muted" title={e.contentHash}>
                  {e.contentHash.slice(0, 10)}…
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">No evidence anchored yet. Move-in photos are the single best protection for both sides.</p>
      )}

      <div className="evidence-grid">
        {isParty ? (
          <div>
            <h4>Add evidence</h4>
            <FileDrop onFiles={(f) => setStaged((s) => [...s, ...f].slice(0, 20))}>
              <strong>Drop photos or documents</strong>
              <span className="muted">or click to choose · up to 20 per batch</span>
            </FileDrop>
            {staged.length ? (
              <>
                <ul className="staged">
                  {staged.map((f, i) => (
                    <li key={f.hash + i}>
                      {f.previewUrl ? <img src={f.previewUrl} alt="" /> : <span className="staged-icon">DOC</span>}
                      <span className="staged-name">{f.file.name}</span>
                      <span className="muted">{formatBytes(f.file.size)}</span>
                      <button className="link-btn" onClick={() => setStaged((s) => s.filter((_, j) => j !== i))}>
                        remove
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="row">
                  <select value={kind} onChange={(e) => setKind(Number(e.target.value))} aria-label="Evidence type">
                    {evidenceKinds.map((k, i) => (
                      <option key={k} value={i}>
                        {k}
                      </option>
                    ))}
                  </select>
                  <Button onClick={anchor} busy={!!pending}>
                    Anchor {staged.length} fingerprint{staged.length > 1 ? "s" : ""}
                  </Button>
                </div>
              </>
            ) : null}
          </div>
        ) : null}

        <div>
          <h4>Verify a file</h4>
          <FileDrop
            onFiles={(files) =>
              setChecks(files.map((file) => ({ file, match: recorded.find((e) => e.contentHash === file.hash) })))
            }
          >
            <strong>Drop a file to check it</strong>
            <span className="muted">Is this exactly the file that was anchored?</span>
          </FileDrop>
          {checks.map((c, i) => (
            <div key={i} className={`verify ${c.match ? "verify-ok" : "verify-bad"}`}>
              <strong>{c.file.file.name}</strong>
              {c.match ? (
                <span>
                  Matches evidence anchored by {author(c.match.author)} on {formatDate(c.match.timestamp, true)}. Unaltered.
                </span>
              ) : (
                <span>No match. This file differs from everything anchored for this lease.</span>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
