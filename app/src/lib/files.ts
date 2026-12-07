import { keccak256, type Hex } from "viem";

export interface HashedFile {
  file: File;
  hash: Hex;
  previewUrl: string | null;
}

/**
 * Hashes a file entirely in the browser. The file never leaves the device;
 * only its 32-byte fingerprint is published.
 */
export async function hashFile(file: File): Promise<HashedFile> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return {
    file,
    hash: keccak256(bytes),
    previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
  };
}

export function hashFiles(files: FileList | File[]): Promise<HashedFile[]> {
  return Promise.all(Array.from(files).map(hashFile));
}

/** Labels are capped at 96 bytes on-chain. */
export function fileLabel(name: string): string {
  const enc = new TextEncoder();
  let label = name;
  while (enc.encode(label).length > 96) label = label.slice(0, -1);
  return label;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
