import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve, dirname, basename } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classifyReleaseTrees,
  releaseDataPath,
} from "../../../scripts/audit-data-release.mjs";
const entry = (path, oid = "a".repeat(40), mode = "100644") => ({
  path,
  oid,
  mode,
  type: "blob",
});
const code = entry("src/main.tsx"),
  snapshot = entry("data/ingestion/backups/ledger.snapshot.enc");
test("recognizes complete release scope including web metadata and encrypted snapshot without granting skip authority", () => {
  const result = classifyReleaseTrees(
    [code, snapshot],
    [
      code,
      { ...snapshot, oid: "b".repeat(40) },
      entry("data/ingestion/web-edition.json"),
      entry("public/data/manifest.json"),
    ]
  );
  assert.equal(result.classification, "data-only-candidate");
  assert.equal(result.unchangedNonDataInputs, true);
  assert.equal(result.mayReuseTests, false);
  assert.equal(result.fullTestsRequired, true);
});
test("every code/dependency/config/workflow/unknown change requires full tests", () => {
  for (const path of [
    "src/main.tsx",
    "package-lock.json",
    "vite.config.ts",
    ".github/workflows/test.yml",
    "data/line-corrections.json",
    "data/web-source-admissions/2026-12-24.json",
    "public/data/unknown.json",
    "public/data/events-2027-13.json",
  ]) {
    const result = classifyReleaseTrees(
      [code],
      [code, entry(path, "b".repeat(40))].filter(
        (e, i, a) => a.findLastIndex((x) => x.path === e.path) === i
      )
    );
    assert.equal(result.classification, "full-required", path);
    assert.equal(result.fullTestsRequired, true);
  }
});
test("complete input digest includes mode and contents, not just filenames", () => {
  for (const change of [{ oid: "b".repeat(40) }, { mode: "100755" }]) {
    const result = classifyReleaseTrees(
      [code],
      [{ ...code, ...change }, entry("public/data/manifest.json")]
    );
    assert.notEqual(result.baseInputsSha256, result.headInputsSha256);
  }
});
test("addition/removal and rename are accounted, only closed data paths qualify", () => {
  assert.equal(
    classifyReleaseTrees(
      [code, entry("public/data/events-2027-01.json")],
      [code]
    ).classification,
    "data-only-candidate"
  );
  assert.equal(
    classifyReleaseTrees(
      [code, entry("public/data/events-2027-01.json")],
      [code, entry("public/data/archive.json")]
    ).classification,
    "full-required"
  );
});
test("no-op is explicit, collection order is deterministic", () => {
  assert.equal(
    classifyReleaseTrees([code], [code]).classification,
    "no-change"
  );
  assert.deepEqual(
    classifyReleaseTrees([code, snapshot], [code]),
    classifyReleaseTrees([snapshot, code], [code])
  );
});
test("links and executable data cannot enter data-only lane", () => {
  for (const mode of ["100755", "120000"]) {
    assert.equal(
      classifyReleaseTrees(
        [code],
        [code, entry("public/data/manifest.json", "a".repeat(40), mode)]
      ).classification,
      "full-required"
    );
  }
});
test("invalid and case-colliding inventories refuse rather than classify optimistically", () => {
  for (const entries of [
    [code, code],
    [entry("../escape")],
    [entry("a\\b")],
    [entry("A"), entry("a")],
    [{ ...code, oid: "wrong" }],
  ])
    assert.throws(
      () => classifyReleaseTrees([], entries),
      /INVALID_RELEASE_TREE/
    );
});
test("closed data scope excludes raw sources, keys and private receipts", () => {
  for (const path of [
    "data/ingestion/ledger.json",
    "data/ingestion/backups/key.bin",
    "public/data/source.txt",
    "email-intake/a",
    "data/ingestion/reports/run.json",
  ])
    assert.equal(releaseDataPath(path), false);
});

test("actual CLI binds exact Git trees, detects a differing tested tree and refuses symbolic refs", () => {
  const root = mkdtempSync(join(tmpdir(), "zivv-release-audit-"));
  const git = (args) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
    });
  try {
    git(["init", "--quiet"]);
    writeFileSync(join(root, "app.txt"), "code");
    git(["add", "."]);
    git([
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.test",
      "commit",
      "-qm",
      "base",
    ]);
    const base = git(["rev-parse", "HEAD"]).trim();
    mkdirSync(join(root, "public/data"), { recursive: true });
    writeFileSync(join(root, "public/data/manifest.json"), "{}");
    git(["add", "."]);
    git([
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.test",
      "commit",
      "-qm",
      "data",
    ]);
    const head = git(["rev-parse", "HEAD"]).trim();
    const command = (baseRef, tested) =>
      spawnSync(
        process.execPath,
        [
          resolve("scripts/audit-data-release.mjs"),
          "--root",
          root,
          "--base",
          baseRef,
          "--head",
          head,
          "--tested",
          tested,
        ],
        { encoding: "utf8", windowsHide: true, timeout: 10000 }
      );
    const good = command(base, head);
    assert.equal(good.status, 0, good.stderr);
    const value = JSON.parse(good.stdout);
    assert.equal(value.classification, "data-only-candidate");
    assert.equal(value.testedTreeMatches, true);
    assert.equal(value.mayReuseTests, false);
    const other = command(base, base);
    assert.equal(other.status, 0, other.stderr);
    assert.equal(JSON.parse(other.stdout).testedTreeMatches, false);
    assert.notEqual(command("HEAD", head).status, 0);
  } finally {
    assert.equal(dirname(root), resolve(tmpdir()));
    assert(basename(root).startsWith("zivv-release-audit-"));
    rmSync(root, { recursive: true, force: true });
  }
});
