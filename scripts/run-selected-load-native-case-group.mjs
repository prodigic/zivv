#!/usr/bin/env node
import { spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const nativeFile =
  "src/test/ingestion/recovery-gmail-selected-load-next-operator-native.test.ts";
const vitest = join(root, "node_modules/vitest/vitest.mjs");
const escape = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const identity = (path) => {
  const actual = realpathSync(resolve(path));
  return process.platform === "win32" ? actual.toLowerCase() : actual;
};
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Partition collected cases only: no shared mutable fixture and no omitted case. */
export function createNativeCaseGroupPlan(cases, count) {
  if (
    !Array.isArray(cases) ||
    !cases.length ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 32 ||
    count > cases.length
  )
    throw Error("INVALID_NATIVE_CASE_GROUP");
  const names = cases
    .map((item) => {
      if (
        !item ||
        typeof item !== "object" ||
        typeof item.name !== "string" ||
        !item.name.trim() ||
        item.name.length > 1024 ||
        item.projectName !== "ingestion" ||
        typeof item.file !== "string" ||
        identity(item.file) !== identity(join(root, nativeFile))
      )
        throw Error("INVALID_NATIVE_CASE_INVENTORY");
      return item.name;
    })
    .sort();
  if (new Set(names).size !== names.length)
    throw Error("INVALID_NATIVE_CASE_INVENTORY");
  const groups = Array.from({ length: count }, (_, index) => {
    const selected = names.filter((_, i) => i % count === index);
    return {
      group: index + 1,
      total: count,
      names: selected,
      pattern: "^(?:" + selected.map(escape).join("|") + ")$",
    };
  });
  const union = groups.flatMap((group) => group.names);
  if (
    new Set(union).size !== names.length ||
    JSON.stringify([...union].sort()) !== JSON.stringify(names)
  )
    throw Error("INVALID_NATIVE_CASE_INVENTORY");
  return {
    caseCount: names.length,
    groups,
    inventorySha256: hash(JSON.stringify(names)),
  };
}

function checkedHead() {
  const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
  }).trim();
  if (process.env.GITHUB_ACTIONS === "true") {
    if (
      !/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA ?? "") ||
      sourceCommit !== process.env.GITHUB_SHA
    )
      throw Error("NATIVE_CASE_GROUP_HEAD_MISMATCH");
    execFileSync("git", ["diff", "--quiet", "HEAD"], {
      cwd: root,
      windowsHide: true,
      stdio: "pipe",
    });
  }
  return sourceCommit;
}
function collect() {
  const result = spawnSync(
    process.execPath,
    [
      vitest,
      "list",
      "--config",
      "vitest.ingestion.config.ts",
      nativeFile,
      "--json",
    ],
    {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      timeout: 60000,
      maxBuffer: 512 * 1024,
    }
  );
  if (result.status !== 0 || result.signal || result.error)
    throw Error("NATIVE_CASE_INVENTORY_FAILED");
  return JSON.parse(result.stdout);
}
export function main(args) {
  if (args.length !== 2 || !["--plan", "--group"].includes(args[0]))
    throw Error("INVALID_NATIVE_CASE_GROUP");
  const match =
    args[0] === "--group"
      ? /^([1-9][0-9]?)\/([1-9][0-9]?)$/.exec(args[1])
      : /^([1-9][0-9]?)$/.exec(args[1]);
  if (!match) throw Error("INVALID_NATIVE_CASE_GROUP");
  const index = args[0] === "--group" ? Number(match[1]) : null,
    count = Number(match[2] ?? match[1]);
  if (count > 32 || (index !== null && index > count))
    throw Error("INVALID_NATIVE_CASE_GROUP");
  const sourceCommit = checkedHead(),
    plan = createNativeCaseGroupPlan(collect(), count);
  if (index === null) {
    console.log(
      JSON.stringify({
        sourceCommit,
        sourceFileSha256: hash(readFileSync(join(root, nativeFile))),
        ...plan,
      })
    );
    return 0;
  }
  const group = plan.groups[index - 1];
  console.error(
    "ZIVV_NATIVE_CASE_GROUP",
    JSON.stringify({
      sourceCommit,
      inventorySha256: plan.inventorySha256,
      group: index,
      total: count,
      caseCount: group.names.length,
    })
  );
  // Preserve test:ingestion's real pretest compilation in a clean checkout.
  const compiled = spawnSync(
    process.execPath,
    [
      join(root, "node_modules/typescript/bin/tsc"),
      "--project",
      "tsconfig.build.json",
    ],
    { cwd: root, stdio: "inherit", windowsHide: true }
  );
  if (compiled.status !== 0 || compiled.signal || compiled.error) return 1;
  const result = spawnSync(
    process.execPath,
    [
      vitest,
      "run",
      "--config",
      "vitest.ingestion.config.ts",
      nativeFile,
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
            : "NATIVE_CASE_GROUP_FAILED",
      })
    );
    process.exitCode = 1;
  }
}
