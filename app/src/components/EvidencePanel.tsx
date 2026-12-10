import { useEffect, useState } from "react";
import { escrowAbi, evidenceKinds, Status } from "../lib/contracts";
import { useDemo } from "../lib/demoConnector";
import { fileLabel, hashFile, type HashedFile } from "../lib/files";
import { formatDate, sameAddress, shortAddress } from "../lib/format";
import { useHandback, type LeaseData, type TimedLeaseEvent } from "../lib/hooks";
import { useTx } from "../lib/tx";
import { FileDrop } from "./FileDrop";
import { Button } from "./ui";

type EvidenceEvent = Extract<TimedLeaseEvent, { kind: "evidence" }>;

/** Sample photos shipped with the app (public/demo), so a demo needs no files of its own.
 *  The edited copy differs by one byte: it looks identical but has a different fingerprint. */
const SAMPLES = ["kitchen.jpg", "kitchen-edited.jpg"];

async function loadSample(name: string): Promise<HashedFile> {
  const blob = await (await fetch(`${import.meta.env.BASE_URL}demo/${name}`)).blob();
  return hashFile(new File([blob], name, { type: blob.type || "image/jpeg" }));
}

/**
 * Evidence. Photos stay on the user's device; only their keccak-256 fingerprints go on-chain.
 * One drop zone does both jobs: a file already on record is confirmed, a new one can be anchored.
 */
export function EvidencePanel({ leaseId, lease, events, now }: { leaseId: bigint; lease: LeaseData; events: TimedLeaseEvent[]; now: bigint }) {
  const { address, deployment } = useHandback();
  const { send, pending } = useTx();
  const demo = useDemo();
  const [dropped, setDropped] = useState<HashedFile[]>([]);
  useEffect(() => setDropped([]), [address]);

  const recorded = events.filter((e): e is EvidenceEvent => e.kind === "evidence");
  const isParty = [lease.landlord, lease.tenant].some((a) => sameAddress(a, address));
  const kind = lease.status === Status.Active && now < BigInt(lease.endsAt) ? 0 : 1; // move-in while the lease runs, move-out after
  const matchOf = (f: HashedFile) => recorded.find((e) => e.contentHash === f.hash);
  const fresh = dropped.filter((f) => !matchOf(f));

  const author = (a: string) => (sameAddress(a, lease.landlord) ? "landlord" : sameAddress(a, lease.tenant) ? "tenant" : shortAddress(a));

  const anchor = async () => {
    if (!deployment || !fresh.length) return;
    const ok = await send(`Anchor ${fresh.length} file${fresh.length > 1 ? "s" : ""}`, {
      address: deployment.escrow,
      abi: escrowAbi,
      functionName: "recordEvidence",
      args: [leaseId, kind, fresh.map((f) => f.hash), fresh.map((f) => fileLabel(f.file.name))],
    });
    if (ok) setDropped([]);
  };

  return (
    <section className="panel">
      <h2>Evidence</h2>
      <p className="muted small">Only a fingerprint of each file goes on-chain. Drop a file to anchor it, or to check it against the record.</p>

      {recorded.length ? (
        <ul className="plain small">
          {recorded.map((e) => (
            <li key={`${e.txHash}-${e.logIndex}`} title={e.contentHash}>
              {e.label || "File"} <span className="muted">· {evidenceKinds[e.evidenceKind]} · {author(e.author)} · {formatDate(e.timestamp, true)}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <FileDrop onFiles={(f) => setDropped(f.slice(0, 20))}>Drop files here</FileDrop>
      {demo.active ? (
        <p className="row small" style={{ marginTop: 8 }}>
          <span className="muted">Sample files:</span>
          {SAMPLES.map((name) => (
            <button
              key={name}
              type="button"
              className="link"
              onClick={async () => {
                const f = await loadSample(name);
                setDropped((d) => (d.some((x) => x.hash === f.hash) ? d : [...d, f]));
              }}
            >
              {name}
            </button>
          ))}
        </p>
      ) : null}

      {dropped.length ? (
        <ul className="plain small">
          {dropped.map((f, i) => {
            const m = matchOf(f);
            return (
              <li key={f.hash + i} className={m ? "ok" : undefined}>
                {f.file.name}: {m ? `on record, anchored by the ${author(m.author)} on ${formatDate(m.timestamp, true)}.` : "not on record."}
              </li>
            );
          })}
        </ul>
      ) : null}

      {fresh.length && isParty ? (
        <Button onClick={anchor} busy={!!pending}>
          Anchor {fresh.length} file{fresh.length > 1 ? "s" : ""} as {evidenceKinds[kind].toLowerCase()}
        </Button>
      ) : null}
    </section>
  );
}
