#!/usr/bin/env node
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  readdirSync,
  appendFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const reject = () => {
  throw Error("SAME_RUN_PAGES_PROOF_INVALID");
};
const sha = (value) =>
  typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
const digest = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const id = (value) =>
  typeof value === "string" &&
  /^[1-9][0-9]*$/.test(value) &&
  Number.isSafeInteger(Number(value));
export const summaryJobs = Object.freeze([
  "publisher-mode",
  "unit-tests",
  "e2e-tests",
  "performance-tests",
  "lint-and-format",
  "build-test",
  "ingestion-tests",
  "workflow-validation",
  "artifact-check",
  "pages-configuration",
]);
export function runContext(env) {
  const p = {
    sourceCommit: env.GITHUB_SHA,
    runId: env.GITHUB_RUN_ID,
    runAttempt: env.GITHUB_RUN_ATTEMPT,
    event: env.GITHUB_EVENT_NAME,
    ref: env.GITHUB_REF,
  };
  if (
    !sha(p.sourceCommit) ||
    !id(p.runId) ||
    !id(p.runAttempt) ||
    !["push", "pull_request", "workflow_dispatch"].includes(p.event) ||
    typeof p.ref !== "string" ||
    !/^refs\/(?:heads\/[A-Za-z0-9_./-]+|pull\/[1-9][0-9]*\/merge)$/.test(p.ref)
  )
    reject();
  return p;
}
function source(root, context) {
  const git = (args) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  if (git(["rev-parse", "HEAD"]) !== context.sourceCommit) reject();
  git(["diff", "--quiet", "HEAD"]);
  const tree = git(["rev-parse", "HEAD^{tree}"]);
  if (!sha(tree)) reject();
  return tree;
}
function stableFileDigest(path) {
  const before = lstatSync(path, { bigint: true });
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.nlink !== 1n ||
    before.size < 1n ||
    before.size > 256n * 1024n * 1024n
  )
    reject();
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  const same = (s) =>
    s.isFile() &&
    s.nlink === 1n &&
    s.dev === before.dev &&
    s.ino === before.ino &&
    s.size === before.size &&
    s.mtimeNs === before.mtimeNs &&
    s.ctimeNs === before.ctimeNs;
  try {
    if (!same(fstatSync(fd, { bigint: true }))) reject();
    const hash = createHash("sha256"),
      buffer = Buffer.alloc(64 * 1024);
    let count,
      total = 0n;
    while ((count = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, count));
      total += BigInt(count);
    }
    if (
      total !== before.size ||
      !same(fstatSync(fd, { bigint: true })) ||
      !same(lstatSync(path, { bigint: true }))
    )
      reject();
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}
function outputs(context, sourceTree) {
  return {
    source_commit: context.sourceCommit,
    source_tree: sourceTree,
    run_id: context.runId,
    run_attempt: context.runAttempt,
    event: context.event,
    ref: context.ref,
  };
}
export function sealArchive(root, path, artifactId, context) {
  if (!id(artifactId)) reject();
  const sourceTree = source(root, context);
  return {
    schemaVersion: 1,
    ...context,
    sourceTree,
    artifactId,
    artifactName: `github-pages-${context.runId}-${context.runAttempt}`,
    archiveSha256: stableFileDigest(path),
  };
}
function readBinding(binding, artifactId, context) {
  const fields = [
    "schemaVersion",
    "sourceCommit",
    "sourceTree",
    "runId",
    "runAttempt",
    "event",
    "ref",
    "artifactId",
    "artifactName",
    "archiveSha256",
  ];
  if (
    !binding ||
    typeof binding !== "object" ||
    Array.isArray(binding) ||
    Object.keys(binding).length !== fields.length ||
    fields.some((k) => !Object.hasOwn(binding, k)) ||
    binding.schemaVersion !== 1 ||
    !sha(binding.sourceTree) ||
    !digest(binding.archiveSha256) ||
    !id(artifactId) ||
    binding.artifactId !== artifactId ||
    binding.artifactName !==
      `github-pages-${context.runId}-${context.runAttempt}` ||
    Object.entries(context).some(([k, v]) => binding[k] !== v)
  )
    reject();
  return binding;
}
export function verifyArchive(root, directory, value, artifactId, context) {
  const binding = readBinding(value, artifactId, context);
  if (source(root, context) !== binding.sourceTree) reject();
  const files = [];
  const walk = (dir, depth) => {
    const stat = lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink() || depth > 1) reject();
    for (const name of readdirSync(dir)) {
      const path = join(dir, name),
        entry = lstatSync(path);
      if (
        entry.isDirectory() &&
        !entry.isSymbolicLink() &&
        name === binding.artifactName &&
        depth === 0
      )
        walk(path, depth + 1);
      else if (
        entry.isFile() &&
        !entry.isSymbolicLink() &&
        name === "artifact.tar"
      )
        files.push(path);
      else reject();
    }
  };
  walk(resolve(directory), 0);
  if (
    files.length !== 1 ||
    stableFileDigest(files[0]) !== binding.archiveSha256
  )
    reject();
  return {
    ...outputs(context, binding.sourceTree),
    verified: "true",
    artifact_id: artifactId,
    artifact_name: binding.artifactName,
    archive_sha256: binding.archiveSha256,
  };
}
export function verifySummary(needs, mode, context) {
  if (
    !["legacy", "controlled"].includes(mode) ||
    !needs ||
    typeof needs !== "object" ||
    Array.isArray(needs) ||
    Object.keys(needs).length !== summaryJobs.length ||
    summaryJobs.some((k) => !Object.hasOwn(needs, k))
  )
    reject();
  for (const key of summaryJobs) {
    const expected =
      ["artifact-check", "pages-configuration"].includes(key) &&
      mode === "controlled"
        ? "skipped"
        : "success";
    if (needs[key]?.result !== expected) reject();
  }
  if (needs["publisher-mode"].outputs?.mode !== mode) reject();
  const build = needs["build-test"].outputs;
  if (
    !build ||
    !sha(build.source_tree) ||
    Object.entries(outputs(context, build.source_tree)).some(
      ([k, v]) => build[k] !== v
    )
  )
    reject();
  if (mode === "legacy") {
    const artifact = needs["artifact-check"].outputs;
    if (
      !artifact ||
      artifact.verified !== "true" ||
      !id(build.artifact_id) ||
      !id(build.producer_artifact_id) ||
      build.producer_artifact_id === build.artifact_id ||
      !digest(build.archive_sha256) ||
      build.artifact_name !==
        `github-pages-${context.runId}-${context.runAttempt}` ||
      Object.entries({
        ...outputs(context, build.source_tree),
        artifact_id: build.artifact_id,
        artifact_name: build.artifact_name,
        archive_sha256: build.archive_sha256,
      }).some(([k, v]) => artifact[k] !== v)
    )
      reject();
  }
  return { ...outputs(context, build.source_tree), verified: "true" };
}
export function main(args, env = process.env, root = process.cwd()) {
  const context = runContext(env);
  let result;
  if (args.length === 1 && args[0] === "source")
    result = outputs(context, source(root, context));
  else if (
    args.length === 5 &&
    args[0] === "seal" &&
    args[1] === "--archive" &&
    args[3] === "--artifact-id"
  ) {
    const binding = sealArchive(root, args[2], args[4], context);
    if (env.PAGES_PROOF_FILE) {
      if (env.PAGES_PUBLISHER_MODE !== "legacy") reject();
      writeFileSync(
        env.PAGES_PROOF_FILE,
        JSON.stringify({
          schemaVersion: 1,
          kind: "same-run-pages",
          publisherMode: "legacy",
          binding,
        }),
        { flag: "wx", mode: 0o600 }
      );
    }
    result = {
      ...outputs(context, binding.sourceTree),
      binding: JSON.stringify(binding),
      artifact_id: binding.artifactId,
      artifact_name: binding.artifactName,
      archive_sha256: binding.archiveSha256,
    };
  } else if (
    args.length === 3 &&
    args[0] === "check" &&
    args[1] === "--directory"
  )
    result = verifyArchive(
      root,
      args[2],
      JSON.parse(env.PAGES_BUILD_BINDING ?? "null"),
      env.PAGES_ARTIFACT_ID,
      context
    );
  else if (args.length === 1 && args[0] === "summary")
    result = verifySummary(
      JSON.parse(env.SAME_RUN_NEEDS ?? "null"),
      env.SAME_RUN_MODE,
      context
    );
  else reject();
  if (env.GITHUB_OUTPUT)
    for (const [key, value] of Object.entries(result))
      appendFileSync(env.GITHUB_OUTPUT, key + "=" + value + "\n");
  console.log(JSON.stringify(result));
  return result;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    main(process.argv.slice(2));
  } catch {
    console.error(JSON.stringify({ error: "SAME_RUN_PAGES_PROOF_INVALID" }));
    process.exitCode = 1;
  }
}
