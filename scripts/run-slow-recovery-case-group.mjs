#!/usr/bin/env node
import { spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const recoveryFiles = [
  "src/test/ingestion/recovery-gmail-selected-load-next-gap-native.test.ts",
  "src/test/ingestion/recovery-gmail-selected-pending-intent-native.test.ts",
];
const vitest = join(root, "node_modules/vitest/vitest.mjs");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const escape = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const identity = (file) => {
  const actual = realpathSync(resolve(file));
  return process.platform === "win32" ? actual.toLowerCase() : actual;
};

/** Partition the complete two-file collection; each group gets an isolated job. */
export function createRecoveryCaseGroupPlan(cases, count) {
  if (
    !Array.isArray(cases) ||
    !cases.length ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 32 ||
    count > cases.length
  )
    throw Error("INVALID_RECOVERY_CASE_GROUP");
  const allowed = recoveryFiles.map((file) => identity(join(root, file)));
  const inventory = cases
    .map((item) => {
      if (
        !item ||
        typeof item !== "object" ||
        item.projectName !== "ingestion" ||
        typeof item.name !== "string" ||
        !item.name.trim() ||
        item.name.length > 1024 ||
        typeof item.file !== "string"
      )
        throw Error("INVALID_RECOVERY_CASE_INVENTORY");
      const index = allowed.indexOf(identity(item.file));
      if (index < 0) throw Error("INVALID_RECOVERY_CASE_INVENTORY");
      return { file: recoveryFiles[index], name: item.name };
    })
    .sort((a, b) =>
      a.file < b.file
        ? -1
        : a.file > b.file
          ? 1
          : a.name < b.name
            ? -1
            : a.name > b.name
              ? 1
              : 0
    );
  // A name pattern is applied to both files: duplicate names would select twice.
  if (
    new Set(inventory.map((item) => item.name)).size !== inventory.length ||
    recoveryFiles.some((file) => !inventory.some((item) => item.file === file))
  )
    throw Error("INVALID_RECOVERY_CASE_INVENTORY");
  const groups = Array.from({ length: count }, (_, index) => {
    const selected = inventory.filter((_, i) => i % count === index);
    return {
      group: index + 1,
      total: count,
      cases: selected,
      pattern:
        "^(?:" + selected.map((item) => escape(item.name)).join("|") + ")$",
    };
  });
  const union = groups.flatMap((group) => group.cases);
  if (
    union.length !== inventory.length ||
    inventory.some(
      (item) =>
        groups.filter((group) => new RegExp(group.pattern).test(item.name))
          .length !== 1
    )
  )
    throw Error("INVALID_RECOVERY_CASE_INVENTORY");
  return {
    caseCount: inventory.length,
    inventory,
    groups,
    inventorySha256: hash(JSON.stringify(inventory)),
  };
}
function checkedHead() {
  const head = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
  }).trim();
  if (process.env.GITHUB_ACTIONS === "true") {
    if (
      !/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA ?? "") ||
      head !== process.env.GITHUB_SHA
    )
      throw Error("RECOVERY_CASE_GROUP_HEAD_MISMATCH");
    execFileSync("git", ["diff", "--quiet", "HEAD"], {
      cwd: root,
      windowsHide: true,
      stdio: "pipe",
    });
  }
  return head;
}
function sourceFiles() {
  return recoveryFiles.map((file) => ({
    file,
    sha256: hash(readFileSync(join(root, file))),
  }));
}
export function main(args) {
  if (args.length !== 2 || !["--plan", "--group"].includes(args[0]))
    throw Error("INVALID_RECOVERY_CASE_GROUP");
  const match =
    args[0] === "--group"
      ? /^([1-9][0-9]?)\/([1-9][0-9]?)$/.exec(args[1])
      : /^([1-9][0-9]?)$/.exec(args[1]);
  if (!match) throw Error("INVALID_RECOVERY_CASE_GROUP");
  const index = args[0] === "--group" ? Number(match[1]) : null;
  const count = Number(match[2] ?? match[1]);
  if (count > 32 || (index !== null && index > count))
    throw Error("INVALID_RECOVERY_CASE_GROUP");
  const sourceCommit = checkedHead(),
    files = sourceFiles();
  // Clean runners need the real pretest build before Vitest imports native fixtures.
  const compiled = spawnSync(
    process.execPath,
    [
      join(root, "node_modules/typescript/bin/tsc"),
      "--project",
      "tsconfig.build.json",
    ],
    { cwd: root, encoding: "utf8", windowsHide: true }
  );
  if (compiled.status !== 0 || compiled.signal || compiled.error) {
    process.stderr.write((compiled.stdout ?? "").slice(-8192));
    process.stderr.write((compiled.stderr ?? "").slice(-8192));
    throw Error("RECOVERY_CASE_BUILD_FAILED");
  }
  const collected = spawnSync(
    process.execPath,
    [
      vitest,
      "list",
      "--config",
      "vitest.ingestion.config.ts",
      "--configLoader",
      "runner",
      ...recoveryFiles,
      "--json",
    ],
    {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      timeout: 60000,
      maxBuffer: 1024 * 1024,
    }
  );
  if (collected.status !== 0 || collected.signal || collected.error)
    throw Error("RECOVERY_CASE_INVENTORY_FAILED");
  const plan = createRecoveryCaseGroupPlan(JSON.parse(collected.stdout), count);
  if (
    checkedHead() !== sourceCommit ||
    JSON.stringify(sourceFiles()) !== JSON.stringify(files)
  )
    throw Error("RECOVERY_CASE_SOURCE_CHANGED");
  const proof = { sourceCommit, platform: process.platform, files, ...plan };
  if (index === null) {
    console.log(JSON.stringify(proof));
    return 0;
  }
  const group = plan.groups[index - 1];
  console.error(
    "ZIVV_RECOVERY_CASE_GROUP",
    JSON.stringify({
      sourceCommit,
      files,
      inventorySha256: plan.inventorySha256,
      group: index,
      total: count,
      caseCount: group.cases.length,
    })
  );
  const result = spawnSync(
    process.execPath,
    [
      vitest,
      "run",
      "--config",
      "vitest.ingestion.config.ts",
      "--configLoader",
      "runner",
      ...recoveryFiles,
      "--testNamePattern",
      group.pattern,
      "--maxWorkers",
      "1",
    ],
    { cwd: root, stdio: "inherit", windowsHide: true }
  );
  return result.status === 0 && !result.signal && !result.error ? 0 : 1;
}
if (
  process.argv[1] &&
  realpathSync(resolve(process.argv[1])) ===
    realpathSync(fileURLToPath(import.meta.url))
) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(
      JSON.stringify({
        error:
          error instanceof Error && /^[A-Z_]{3,80}$/.test(error.message)
            ? error.message
            : "RECOVERY_CASE_GROUP_FAILED",
      })
    );
    process.exitCode = 1;
  }
}
