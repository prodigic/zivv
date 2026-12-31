import { spawnSync } from "node:child_process";
import { unzipSync } from "fflate";
import { sha256 } from "./steve-preflight.js";
import {
  sameRunPagesArtifactName,
  sameRunProducerArtifactName,
} from "./pages-validation-policy.js";
const fail = (): never => {
  throw Error("WEB_PAGES_ARTIFACT_REFUSED");
};
const maxBytes = 128 * 1024 * 1024;
/** Read regular public tar members in memory; never extract paths onto disk. */
export function readWebPagesArtifactZip(
  zip: Buffer,
  expectedArchiveSha256?: string
): Map<string, Buffer> {
  if (zip.length > 32 * 1024 * 1024) return fail();
  let count = 0;
  const entries = unzipSync(zip, {
    filter: (file) => {
      if (
        ++count > 1 ||
        file.name !== "artifact.tar" ||
        file.originalSize > maxBytes
      )
        return fail();
      return true;
    },
  });
  const tar = Buffer.from(entries["artifact.tar"] ?? []);
  if (count !== 1 || !tar.length || tar.length > maxBytes || tar.length % 512)
    return fail();
  if (
    expectedArchiveSha256 !== undefined &&
    (!/^[a-f0-9]{64}$/.test(expectedArchiveSha256) ||
      sha256(tar) !== expectedArchiveSha256)
  )
    return fail();
  const files = new Map<string, Buffer>(),
    paths = new Set<string>();
  let offset = 0,
    pending: string | undefined,
    total = 0,
    ended = false;
  const text = (b: Buffer) =>
    new TextDecoder("utf-8", { fatal: true }).decode(b).split("\0")[0];
  const octal = (b: Buffer) => {
    const s = text(b).trim();
    if (!/^[0-7]+$/.test(s)) return fail();
    const n = Number.parseInt(s, 8);
    if (!Number.isSafeInteger(n) || n > maxBytes) return fail();
    return n;
  };
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    offset += 512;
    if (header.every((x) => x === 0)) {
      if (
        offset + 512 > tar.length ||
        tar.subarray(offset).some((x) => x !== 0) ||
        pending
      )
        return fail();
      ended = true;
      break;
    }
    const checksum = octal(header.subarray(148, 156)),
      copy = Buffer.from(header);
    copy.fill(32, 148, 156);
    if (copy.reduce((a, b) => a + b, 0) !== checksum) return fail();
    const size = octal(header.subarray(124, 136)),
      type = String.fromCharCode(header[156]),
      prefix = text(header.subarray(345, 500));
    let name = (prefix ? prefix + "/" : "") + text(header.subarray(0, 100));
    if (offset + Math.ceil(size / 512) * 512 > tar.length) return fail();
    const bytes = tar.subarray(offset, offset + size);
    offset += Math.ceil(size / 512) * 512;
    if (type === "x") {
      if (pending || size > 16384) return fail();
      let p = 0;
      while (p < bytes.length) {
        const space = bytes.indexOf(32, p);
        if (space < 0) return fail();
        const lengthText = bytes.subarray(p, space).toString("ascii");
        if (!/^[1-9][0-9]*$/.test(lengthText)) return fail();
        const length = Number(lengthText),
          end = p + length;
        if (
          end > bytes.length ||
          length <= space - p + 1 ||
          bytes[end - 1] !== 10
        )
          return fail();
        const row = text(bytes.subarray(space + 1, end - 1)),
          equal = row.indexOf("=");
        if (equal < 1) return fail();
        const key = row.slice(0, equal),
          value = row.slice(equal + 1);
        if (key === "path") {
          if (pending) return fail();
          pending = value;
        } else if (!["mtime", "atime", "ctime"].includes(key)) return fail();
        p = end;
      }
      continue;
    }
    if (type === "L") {
      if (pending || size > 4096) return fail();
      pending = text(bytes);
      continue;
    }
    if (pending) {
      name = pending;
      pending = undefined;
    }
    if (type === "5") {
      if (
        size ||
        !(
          name === "./" ||
          name === "." ||
          /^(?:\.\/)?[A-Za-z0-9_./-]+\/$/.test(name)
        )
      )
        return fail();
      continue;
    }
    if (type !== "0" && type !== "\0") return fail();
    if (name.startsWith("./")) name = name.slice(2);
    if (
      !name ||
      name.includes("\\") ||
      /[?#%]/.test(name) ||
      name.split("/").some((x) => !x || x === "." || x === "..") ||
      [...name].some((x) => x.charCodeAt(0) < 32 || x.charCodeAt(0) === 127) ||
      paths.has(name.toLowerCase()) ||
      ++total > 5000
    )
      return fail();
    paths.add(name.toLowerCase());
    files.set(name, Buffer.from(bytes));
  }
  if (!ended || !files.has("index.html") || !files.has("data/manifest.json"))
    return fail();
  return files;
}
/** Use the installed supported gh client; credentials never leave its own process. */
export function downloadWebPagesArtifact(artifactId: number): Buffer {
  if (!Number.isSafeInteger(artifactId) || artifactId < 1) return fail();
  const result = spawnSync(
    "gh",
    [
      "api",
      "--hostname",
      "github.com",
      "repos/prodigic/zivv/actions/artifacts/" + artifactId + "/zip",
    ],
    {
      windowsHide: true,
      timeout: 120000,
      maxBuffer: 32 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
  if (result.status !== 0 || !result.stdout.length) return fail();
  return result.stdout;
}
function verifyArtifactMetadata(
  value: unknown,
  binding: { artifactId: number; runId: number; sourceCommit: string },
  zip: Buffer,
  expectedName: string
) {
  const a = value as {
    id?: number;
    name?: string;
    expired?: boolean;
    digest?: string;
    size_in_bytes?: number;
    workflow_run?: { id?: number; head_sha?: string; head_branch?: string };
  };
  if (
    !a ||
    a.id !== binding.artifactId ||
    a.name !== expectedName ||
    a.expired !== false ||
    a.digest !== "sha256:" + sha256(zip) ||
    a.size_in_bytes !== zip.length ||
    a.workflow_run?.id !== binding.runId ||
    a.workflow_run.head_sha !== binding.sourceCommit ||
    a.workflow_run.head_branch !== "main"
  )
    return fail();
  return {
    artifactId: binding.artifactId,
    zipSha256: sha256(zip),
    runId: binding.runId,
    sourceCommit: binding.sourceCommit,
  };
}

export function verifyWebArtifactMetadata(
  value: unknown,
  binding: {
    artifactId: number;
    runId: number;
    sourceCommit: string;
    runAttempt?: number;
  },
  zip: Buffer,
  format?: "same-run-v2"
) {
  if (format !== undefined && format !== "same-run-v2") return fail();
  const name =
    format === "same-run-v2"
      ? sameRunPagesArtifactName(binding.runId, binding.runAttempt!)
      : "github-pages";
  return verifyArtifactMetadata(value, binding, zip, name);
}
export function verifyProducerArtifactMetadata(
  value: unknown,
  binding: { runId: number; runAttempt: number; sourceCommit: string },
  artifactId: number,
  zip: Buffer
) {
  return verifyArtifactMetadata(
    value,
    { ...binding, artifactId },
    zip,
    sameRunProducerArtifactName(binding.runId, binding.runAttempt)
  );
}
