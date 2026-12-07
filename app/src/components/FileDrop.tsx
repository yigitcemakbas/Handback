import { useRef, useState, type ReactNode } from "react";
import { hashFiles, type HashedFile } from "../lib/files";

/** Drop zone that hashes files locally. Nothing is uploaded anywhere. */
export function FileDrop({
  onFiles,
  multiple = true,
  accept,
  children,
  compact,
}: {
  onFiles: (files: HashedFile[]) => void;
  multiple?: boolean;
  accept?: string;
  children: ReactNode;
  compact?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [hashing, setHashing] = useState(false);

  const handle = async (list: FileList | null) => {
    if (!list?.length) return;
    setHashing(true);
    try {
      onFiles(await hashFiles(multiple ? list : [list[0]]));
    } finally {
      setHashing(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div
      className={`drop${over ? " drop-over" : ""}${compact ? " drop-compact" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        handle(e.dataTransfer.files);
      }}
      onClick={() => input.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
    >
      <input ref={input} type="file" hidden multiple={multiple} accept={accept} onChange={(e) => handle(e.target.files)} />
      {hashing ? <span className="muted">Fingerprinting…</span> : children}
    </div>
  );
}
