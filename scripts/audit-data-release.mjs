#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const hash = (x) => createHash("sha256").update(x).digest("hex");
const globals = new Set([
  "manifest.json",
  "artists.json",
  "venues.json",
  "indexes.json",
  "recent-additions.json",
  "search-documents.json",
  "search-terms.json",
  "local-artists.json",
  "local-artist-exclude.json",
]);
export function releaseDataPath(path) {
  if (
    [
      "data/ingestion/weekly-editions.json",
      "data/ingestion/web-edition.json",
      "data/ingestion/backups/ledger.snapshot.enc",
    ].includes(path)
  )
    return true;
  if (!path.startsWith("public/data/")) return false;
  const name = path.slice(12);
  return (
    globals.has(name) || /^events-\d{4}-(?:0[1-9]|1[0-2])\.json$/.test(name)
  );
}
function inventory(entries) {
  if (!Array.isArray(entries)) throw Error("INVALID_RELEASE_TREE");
  const seen = new Set();
  return entries
    .map((e) => {
      if (
        !e ||
        typeof e.path !== "string" ||
        !e.path ||
        e.path.includes("\\") ||
        e.path.split("/").some((x) => !x || x === "." || x === "..") ||
        [...e.path].some(
          (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127
        ) ||
        seen.has(e.path.toLowerCase()) ||
        !["100644", "100755", "120000", "160000"].includes(e.mode) ||
        !["blob", "commit"].includes(e.type) ||
        !/^([a-f0-9]{40}|[a-f0-9]{64})$/.test(e.oid)
      )
        throw Error("INVALID_RELEASE_TREE");
      seen.add(e.path.toLowerCase());
      return { path: e.path, mode: e.mode, type: e.type, oid: e.oid };
    })
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
/** Audit evidence only: no successful classification grants permission to reuse tests. */
export function classifyReleaseTrees(baseEntries, headEntries) {
  const base = inventory(baseEntries),
    head = inventory(headEntries),
    before = new Map(base.map((e) => [e.path, e])),
    after = new Map(head.map((e) => [e.path, e]));
  const changed = [...new Set([...before.keys(), ...after.keys()])]
    .sort()
    .filter(
      (p) => JSON.stringify(before.get(p)) !== JSON.stringify(after.get(p))
    );
  const unknown = changed.filter(
    (p) =>
      !releaseDataPath(p) ||
      [before.get(p), after.get(p)]
        .filter(Boolean)
        .some((e) => e.type !== "blob" || e.mode !== "100644")
  );
  const inputs = (items) =>
    hash(JSON.stringify(items.filter((e) => !releaseDataPath(e.path))));
  const unchangedInputs = inputs(base) === inputs(head),
    candidate = changed.length > 0 && unknown.length === 0 && unchangedInputs;
  return {
    schemaVersion: 1,
    classification: candidate
      ? "data-only-candidate"
      : changed.length
        ? "full-required"
        : "no-change",
    changedPaths: changed,
    unknownPaths: unknown,
    baseInputsSha256: inputs(base),
    headInputsSha256: inputs(head),
    unchangedNonDataInputs: unchangedInputs,
    fullTestsRequired: true,
    mayReuseTests: false,
    remainingProof: [
      "authoritative exact tested merge-tree and workflow/run evidence",
      "complete deterministic data and artifact validation",
      "reviewed consumer policy with fail-closed full fallback",
    ],
  };
}
function git(root, args) {
  return execFileSync("git", args, {
    cwd: root,
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
}
function commit(root, value) {
  if (!/^[a-f0-9]{40}$/.test(value)) throw Error("EXACT_COMMIT_REQUIRED");
  const result = git(root, ["rev-parse", "--verify", value + "^{commit}"])
    .toString()
    .trim();
  if (result !== value) throw Error("COMMIT_MISMATCH");
  return result;
}
function tree(root, sha) {
  return git(root, ["ls-tree", "-r", "-z", sha])
    .toString("utf8")
    .split("\0")
    .filter(Boolean)
    .map((row) => {
      const match = /^(\d{6}) (blob|commit) ([a-f0-9]+)\t(.+)$/.exec(row);
      if (!match) throw Error("INVALID_RELEASE_TREE");
      return { mode: match[1], type: match[2], oid: match[3], path: match[4] };
    });
}
export function auditDataRelease(root, base, head, tested) {
  root = resolve(root);
  base = commit(root, base);
  head = commit(root, head);
  if (tested) tested = commit(root, tested);
  const result = classifyReleaseTrees(tree(root, base), tree(root, head)),
    headTree = git(root, ["rev-parse", head + "^{tree}"])
      .toString()
      .trim(),
    testedTree = tested
      ? git(root, ["rev-parse", tested + "^{tree}"])
          .toString()
          .trim()
      : null;
  return {
    ...result,
    baseCommit: base,
    headCommit: head,
    headTree,
    testedCommit: tested ?? null,
    testedTree,
    testedTreeMatches: testedTree === null ? null : testedTree === headTree,
  };
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const options = {},
      args = process.argv.slice(2);
    for (let i = 0; i < args.length; i += 2) {
      if (
        !["--root", "--base", "--head", "--tested"].includes(args[i]) ||
        !args[i + 1] ||
        options[args[i]]
      )
        throw Error("INVALID_RELEASE_AUDIT_ARGUMENTS");
      options[args[i]] = args[i + 1];
    }
    if (!options["--root"] || !options["--base"] || !options["--head"])
      throw Error("INVALID_RELEASE_AUDIT_ARGUMENTS");
    console.log(
      JSON.stringify(
        auditDataRelease(
          options["--root"],
          options["--base"],
          options["--head"],
          options["--tested"]
        )
      )
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        error: /^[A-Z_]+$/.test(error.message)
          ? error.message
          : "RELEASE_AUDIT_FAILED",
      })
    );
    process.exitCode = 1;
  }
}
