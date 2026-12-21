import { createHash } from "node:crypto";
import { TextDecoder } from "node:util";
import type { ReleaseCandidate } from "./release-candidate.js";

const maxArchiveBytes = 64 * 1024 * 1024;
const maxTarBytes = 128 * 1024 * 1024;
const digest = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const invalid = (): never => {
  throw Error("LEGACY_PAGES_ARTIFACT_INVALID");
};
function text(bytes: Uint8Array) {
  const end = bytes.indexOf(0);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      end < 0 ? bytes : bytes.subarray(0, end)
    );
  } catch {
    return invalid();
  }
}
function octal(bytes: Uint8Array) {
  const value = text(bytes).trim();
  if (!/^[0-7]+$/.test(value)) return invalid();
  const result = Number.parseInt(value, 8);
  if (!Number.isSafeInteger(result) || result < 0) return invalid();
  return result;
}

/** Decode bounded Pages archives in memory. Links, extensions and collisions fail closed. */
export async function readLegacyPagesArchive(
  zip: Buffer,
  expectedZipSha256: string
) {
  if (
    !zip.length ||
    zip.length > maxArchiveBytes ||
    !/^[a-f0-9]{64}$/.test(expectedZipSha256) ||
    digest(zip) !== expectedZipSha256
  )
    return invalid();
  // Lazy loading keeps existing offline ingestion/recovery workers independent
  // of ZIP parsing unless the deliberately selected legacy verifier invokes it.
  const { unzipSync } = await import("fflate");
  let entries: Record<string, Uint8Array>;
  try {
    let count = 0;
    entries = unzipSync(zip, {
      filter: (entry) => {
        count++;
        if (
          count !== 1 ||
          entry.name !== "artifact.tar" ||
          entry.originalSize < 1024 ||
          entry.originalSize > maxTarBytes
        )
          return invalid();
        return true;
      },
    });
    if (Object.keys(entries).join(",") !== "artifact.tar") return invalid();
  } catch {
    return invalid();
  }
  const tar = entries["artifact.tar"];
  if (tar.length % 512 !== 0 || tar.length > maxTarBytes) return invalid();
  const files = new Map<string, Buffer>();
  let offset = 0,
    headers = 0,
    ended = false;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      if (
        offset + 1024 > tar.length ||
        !tar.subarray(offset).every((byte) => byte === 0)
      )
        return invalid();
      ended = true;
      break;
    }
    if (++headers > 10000) return invalid();
    let checksum = 0;
    for (let index = 0; index < 512; index++)
      checksum += index >= 148 && index < 156 ? 32 : header[index];
    if (checksum !== octal(header.subarray(148, 156))) return invalid();
    const prefix = text(header.subarray(345, 500));
    const raw = (prefix ? prefix + "/" : "") + text(header.subarray(0, 100));
    const name = raw.replace(/^(?:\.\/)+/, "").replace(/\/$/, "");
    const kind = header[156],
      size = octal(header.subarray(124, 136));
    if (
      ![0, 48, 53].includes(kind) ||
      text(header.subarray(157, 257)) !== "" ||
      size > 32 * 1024 * 1024
    )
      return invalid();
    offset += 512;
    if (offset + Math.ceil(size / 512) * 512 > tar.length) return invalid();
    if (name === "" || name === ".") {
      if (kind !== 53 || size !== 0) return invalid();
    } else {
      if (
        name.startsWith("/") ||
        /[\\?#%\p{Cc}]/u.test(name) ||
        /^[A-Za-z]:/.test(name) ||
        name.split("/").some((part) => !part || part === "." || part === "..")
      )
        return invalid();
      if (kind === 53) {
        if (size !== 0) return invalid();
      } else {
        if (files.has(name)) return invalid();
        files.set(name, Buffer.from(tar.subarray(offset, offset + size)));
      }
    }
    offset += Math.ceil(size / 512) * 512;
  }
  if (!ended || !files.has("index.html") || !files.has("data/manifest.json"))
    return invalid();
  return files;
}

/** A green workflow cannot substitute for the sealed candidate's complete bytes. */
export function verifyLegacyArtifactCandidate(
  files: ReadonlyMap<string, Buffer>,
  candidate: ReleaseCandidate
) {
  if (
    candidate.basePath !== "/zivv/" ||
    candidate.applicationProvenanceSha256 === null ||
    files.size !== candidate.files.length
  )
    throw Error("LEGACY_PAGES_CANDIDATE_MISMATCH");
  for (const file of candidate.files) {
    const bytes = files.get(file.path);
    if (!bytes || bytes.length !== file.size || digest(bytes) !== file.sha256)
      throw Error("LEGACY_PAGES_CANDIDATE_MISMATCH");
  }
  const manifest = files.get("data/manifest.json");
  if (!manifest || digest(manifest) !== candidate.manifestSha256)
    throw Error("LEGACY_PAGES_CANDIDATE_MISMATCH");
}
