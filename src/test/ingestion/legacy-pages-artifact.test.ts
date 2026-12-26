import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import { expect, it } from "vitest";
import { createPagesPublicArchive } from "../../lib/ingestion/pages-candidate-runner.js";
import {
  readLegacyPagesArchive,
  verifyLegacyArtifactCandidate,
} from "../../lib/ingestion/legacy-pages-artifact.js";
import type { ReleaseCandidate } from "../../lib/ingestion/release-candidate.js";

const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const files = new Map([
  [".nojekyll", Buffer.alloc(0)],
  ["assets/app.js", Buffer.from("console.log('isolated')")],
  [
    "data/manifest.json",
    Buffer.from('{"weeklyEdition":{"editionId":"2026-12-25"}}'),
  ],
  ["index.html", Buffer.from("<!doctype html><main>fixture</main>")],
]);
const candidate: ReleaseCandidate = {
  schemaVersion: 1,
  candidateId: "c".repeat(64),
  sourceCommit: "a".repeat(40),
  basePath: "/zivv/",
  ledgerRevision: "d".repeat(64),
  snapshotSha256: "e".repeat(64),
  configSha256: "f".repeat(64),
  configuration: [],
  editionId: "2026-12-25",
  cutoffEpochMs: 1798243200000,
  membershipSha256: "1".repeat(64),
  datasetVersion: "fixture",
  manifestSha256: hash(files.get("data/manifest.json")!),
  applicationBuildSha256: "2".repeat(64),
  applicationProvenanceSha256: "3".repeat(64),
  files: [...files].map(([path, bytes]) => ({
    path,
    size: bytes.length,
    sha256: hash(bytes),
  })),
};
const zip = (tar: Buffer) => Buffer.from(zipSync({ "artifact.tar": tar }));
function headerChange(name?: string, kind?: string) {
  const tar = createPagesPublicArchive(files);
  if (name !== undefined) {
    tar.fill(0, 0, 100);
    tar.write(name, 0, 100);
  }
  if (kind !== undefined) tar.write(kind, 156, 1);
  tar.fill(32, 148, 156);
  const sum = tar.subarray(0, 512).reduce((a, b) => a + b, 0);
  tar.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "ascii");
  return tar;
}

it("decodes the existing Pages USTAR writer and verifies all sealed candidate bytes", async () => {
  const archive = zip(createPagesPublicArchive(files));
  const restored = await readLegacyPagesArchive(archive, hash(archive));
  expect(restored).toEqual(files);
  expect(() =>
    verifyLegacyArtifactCandidate(restored, candidate)
  ).not.toThrow();
});
it("rejects a changed archive before decompression", async () => {
  const archive = zip(createPagesPublicArchive(files));
  await expect(readLegacyPagesArchive(archive, "0".repeat(64))).rejects.toThrow(
    "LEGACY_PAGES_ARTIFACT_INVALID"
  );
});
it.each([
  "../index.html",
  "/index.html",
  "C:/index.html",
  "data/../index.html",
  "data\\index.html",
  "data/%2e/index.html",
])("refuses unsafe authenticated tar path %s", async (path) => {
  const archive = zip(headerChange(path));
  await expect(readLegacyPagesArchive(archive, hash(archive))).rejects.toThrow(
    "LEGACY_PAGES_ARTIFACT_INVALID"
  );
});
it.each(["1", "2", "x", "L"])(
  "refuses links and unsupported tar extensions %s",
  async (kind) => {
    const archive = zip(headerChange(undefined, kind));
    await expect(
      readLegacyPagesArchive(archive, hash(archive))
    ).rejects.toThrow("LEGACY_PAGES_ARTIFACT_INVALID");
  }
);
it("refuses duplicate tar files and missing terminators", async () => {
  const one = createPagesPublicArchive(
    new Map([["index.html", Buffer.from("first")]])
  );
  const duplicate = zip(Buffer.concat([one.subarray(0, 1024), one]));
  await expect(
    readLegacyPagesArchive(duplicate, hash(duplicate))
  ).rejects.toThrow("LEGACY_PAGES_ARTIFACT_INVALID");
  const tar = createPagesPublicArchive(files),
    truncated = zip(tar.subarray(0, -512));
  await expect(
    readLegacyPagesArchive(truncated, hash(truncated))
  ).rejects.toThrow("LEGACY_PAGES_ARTIFACT_INVALID");
});
it("refuses unexpected ZIP entries and damaged tar checksums", async () => {
  const extra = Buffer.from(
    zipSync({
      "artifact.tar": createPagesPublicArchive(files),
      surprise: Buffer.from("x"),
    })
  );
  await expect(readLegacyPagesArchive(extra, hash(extra))).rejects.toThrow(
    "LEGACY_PAGES_ARTIFACT_INVALID"
  );
  const tar = createPagesPublicArchive(files);
  tar[4] ^= 1;
  const damaged = zip(tar);
  await expect(readLegacyPagesArchive(damaged, hash(damaged))).rejects.toThrow(
    "LEGACY_PAGES_ARTIFACT_INVALID"
  );
});
it("rejects different application bytes, missing files and preview provenance", () => {
  const changed = new Map(files);
  changed.set("assets/app.js", Buffer.from("newer main"));
  expect(() => verifyLegacyArtifactCandidate(changed, candidate)).toThrow(
    "LEGACY_PAGES_CANDIDATE_MISMATCH"
  );
  changed.delete("assets/app.js");
  expect(() => verifyLegacyArtifactCandidate(changed, candidate)).toThrow(
    "LEGACY_PAGES_CANDIDATE_MISMATCH"
  );
  expect(() =>
    verifyLegacyArtifactCandidate(files, {
      ...candidate,
      basePath: "/zivv-test/",
    })
  ).toThrow("LEGACY_PAGES_CANDIDATE_MISMATCH");
  expect(() =>
    verifyLegacyArtifactCandidate(files, {
      ...candidate,
      applicationProvenanceSha256: null,
    })
  ).toThrow("LEGACY_PAGES_CANDIDATE_MISMATCH");
});
