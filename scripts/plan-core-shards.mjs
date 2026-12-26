#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const nativeFile =
  "src/test/ingestion/recovery-gmail-selected-load-next-operator-native.test.ts";
export const gapFile =
  "src/test/ingestion/recovery-gmail-selected-load-next-gap-native.test.ts";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const canonical = (items) => JSON.stringify([...items].sort());
const fail = () => {
  throw Error("INVALID_CORE_INVENTORY");
};
function validFile(file) {
  return (
    typeof file === "string" &&
    /^src\/test\/[A-Za-z0-9_./-]+\.test\.tsx?$/.test(file) &&
    !file.split("/").some((p) => p === "." || p === ".." || p === "") &&
    file !== nativeFile
  );
}
/** Planning only: preserves complete files and the multiplicity of collected cases. */
export function createCoreShardPlan(files, oldGroups, cases) {
  if (
    !Array.isArray(files) ||
    !files.length ||
    files.some((f) => !validFile(f)) ||
    new Set(files).size !== files.length ||
    !Array.isArray(oldGroups) ||
    oldGroups.length !== 2 ||
    oldGroups.some((g) => !Array.isArray(g) || !g.length) ||
    !Array.isArray(cases)
  )
    fail();
  const old = oldGroups.map((g) => [...g].sort()),
    union = old.flat();
  if (
    new Set(union).size !== files.length ||
    union.length !== files.length ||
    canonical(union) !== canonical(files)
  )
    fail();
  if (!old[0].includes(gapFile) || old[1].includes(gapFile))
    throw Error("CORE_SHARD_BALANCE_ASSUMPTION_CHANGED");
  const groups = [
    old[0].filter((f) => f !== gapFile),
    [...old[1], gapFile].sort(),
  ];
  if (
    groups.some((g) => !g.length) ||
    canonical(groups.flat()) !== canonical(files)
  )
    fail();
  const names = cases.map((c) => {
    if (
      !c ||
      !files.includes(c.file) ||
      typeof c.name !== "string" ||
      !c.name.trim() ||
      c.name.length > 4096
    )
      fail();
    return JSON.stringify([c.file, c.name]);
  });
  const inventory = (assignment) =>
    assignment.map((g) =>
      cases
        .filter((c) => g.includes(c.file))
        .map((c) => JSON.stringify([c.file, c.name]))
    );
  const oldCases = inventory(old),
    newCases = inventory(groups),
    oldHash = hash(canonical(oldCases.flat())),
    newHash = hash(canonical(newCases.flat()));
  if (canonical(names) !== canonical(newCases.flat()) || oldHash !== newHash)
    fail();
  return {
    fileCount: files.length,
    caseCount: cases.length,
    oldGroups: old,
    groups,
    oldCaseCounts: oldCases.map((g) => g.length),
    caseCounts: newCases.map((g) => g.length),
    fileInventorySha256: hash(canonical(files)),
    oldCaseInventorySha256: oldHash,
    newCaseInventorySha256: newHash,
  };
}
function checkedHead() {
  const head = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
  }).trim();
  if (process.env.GITHUB_ACTIONS === "true") {
    if (head !== process.env.GITHUB_SHA || !/^[a-f0-9]{40}$/.test(head))
      throw Error("CORE_SHARD_HEAD_MISMATCH");
    execFileSync("git", ["diff", "--quiet", "HEAD"], {
      cwd: root,
      stdio: "pipe",
      windowsHide: true,
    });
  }
  return head;
}
async function main(args) {
  if (args.length !== 1 || args[0] !== "--plan")
    throw Error("INVALID_CORE_SHARD_ARGUMENTS");
  const sourceCommit = checkedHead(),
    workflow = readFileSync(join(root, ".github/workflows/test.yml"));
  const manifest = workflow.toString();
  const commands = [...manifest.matchAll(/^\s*(core-\d+)\) (.+) ;;\s*$/gm)].map(
    (match) => [match[1], match[2]]
  );
  const expected = [1, 2].map((index) => [
    "core-" + index,
    'npm run test:ingestion -- --exclude "$NATIVE_CLI_TEST" --shard ' +
      index +
      "/2 --maxWorkers 1",
  ]);
  if (
    JSON.stringify(commands) !== JSON.stringify(expected) ||
    /^\s+NATIVE_CLI_TEST: (\S+)\s*$/m.exec(manifest)?.[1] !== nativeFile
  )
    throw Error("CORE_SHARD_WORKFLOW_CHANGED");
  const { createVitest, parseCLI } = await import("vitest/node");
  const parsed = parseCLI([
    "vitest",
    "run",
    "--config",
    "vitest.ingestion.config.ts",
    "--configLoader",
    "runner",
    "--maxWorkers",
    "1",
  ]);
  const context = await createVitest("test", parsed.options);
  let files, oldGroups;
  const local = (file) => relative(root, resolve(file)).replaceAll("\\", "/");
  try {
    const full = await context.globTestSpecifications(parsed.filter);
    if (full.filter((s) => local(s.moduleId) === nativeFile).length !== 1)
      throw Error("INVALID_CORE_INVENTORY");
    const specs = full.filter((s) => local(s.moduleId) !== nativeFile);
    if (specs.some((s) => s.project.name !== "ingestion")) fail();
    files = specs.map((s) => local(s.moduleId));
    oldGroups = [];
    for (const index of [1, 2]) {
      context.config.shard = { index, count: 2 };
      const sequencer = new context.config.sequence.sequencer(context);
      oldGroups.push(
        (await sequencer.shard(specs)).map((s) => local(s.moduleId))
      );
    }
  } finally {
    await context.close();
  }
  const before = files.map((file) => [
    file,
    hash(readFileSync(join(root, file))),
  ]);
  const collected = spawnSync(
    process.execPath,
    [
      join(root, "node_modules/vitest/vitest.mjs"),
      "list",
      "--config",
      "vitest.ingestion.config.ts",
      "--configLoader",
      "runner",
      "--exclude",
      nativeFile,
      "--json",
    ],
    {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      timeout: 60000,
      maxBuffer: 16 * 1024 * 1024,
    }
  );
  if (collected.status !== 0 || collected.error || collected.signal)
    throw Error("CORE_SHARD_CASE_COLLECTION_FAILED");
  const cases = JSON.parse(collected.stdout);
  if (!Array.isArray(cases) || cases.some((c) => c.projectName !== "ingestion"))
    fail();
  const plan = createCoreShardPlan(
    files,
    oldGroups,
    cases.map((c) => ({ file: local(c.file), name: c.name }))
  );
  if (
    hash(readFileSync(join(root, ".github/workflows/test.yml"))) !==
      hash(workflow) ||
    sourceCommit !== checkedHead() ||
    before.some(
      ([file, digest]) => hash(readFileSync(join(root, file))) !== digest
    )
  )
    throw Error("CORE_SHARD_SOURCE_CHANGED");
  console.log(
    JSON.stringify({
      schemaVersion: 1,
      planOnly: true,
      sourceCommit,
      workflowSha256: hash(workflow),
      platform: process.platform,
      files: before,
      ...plan,
    })
  );
}
if (
  process.argv[1] &&
  realpathSync(resolve(process.argv[1])) ===
    realpathSync(fileURLToPath(import.meta.url))
) {
  try {
    await main(process.argv.slice(2));
  } catch (e) {
    console.error(
      JSON.stringify({
        error:
          e instanceof Error && /^[A-Z_]{3,80}$/.test(e.message)
            ? e.message
            : "CORE_SHARD_PLAN_FAILED",
      })
    );
    process.exitCode = 1;
  }
}
