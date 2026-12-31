import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createCoreShardPlan,
  auditCoreShardPlan,
  coreWorkflowContract,
  intentFile,
  gapFile,
  nativeFile,
} from "../../../scripts/plan-core-shards.mjs";
const a = "src/test/ingestion/a.test.ts",
  b = "src/test/ingestion/b.test.ts";
const files = [a, b, gapFile];
const cases = [
  { file: a, name: "one" },
  { file: gapFile, name: "gap Windows case" },
  { file: gapFile, name: "duplicate label" },
  { file: gapFile, name: "duplicate label" },
];
test("moves only the measured gap file and conserves the case multiset", () => {
  const p = createCoreShardPlan(files, [[a, gapFile], [b]], cases);
  assert.deepEqual(p.groups, [[a], [b, gapFile].sort()]);
  assert.deepEqual(p.caseCounts, [1, 3]);
  assert.equal(p.caseCount, 4);
  assert.equal(p.oldCaseInventorySha256, p.newCaseInventorySha256);
  assert.equal(p.fileCount, 3);
});
test("collection order does not change the plan", () => {
  assert.deepEqual(
    createCoreShardPlan(files, [[a, gapFile], [b]], cases),
    createCoreShardPlan(
      [...files].reverse(),
      [[gapFile, a], [b]],
      [...cases].reverse()
    )
  );
});
test("keeps files with no runnable platform cases and retains an added Windows case", () => {
  const p = createCoreShardPlan(files, [[a, gapFile], [b]], cases.slice(0, 1));
  assert.equal(p.fileCount, 3);
  assert.deepEqual(p.caseCounts, [1, 0]);
  const q = createCoreShardPlan(
    files,
    [[a, gapFile], [b]],
    [...cases, { file: b, name: "Windows only" }]
  );
  assert.deepEqual(q.caseCounts, [1, 4]);
});
test("refuses dropped, duplicated or foreign old assignments", () => {
  for (const old of [
    [[a, gapFile], []],
    [
      [a, gapFile],
      [b, a],
    ],
    [
      [a, gapFile],
      [b, "elsewhere"],
    ],
  ])
    assert.throws(() => createCoreShardPlan(files, old, cases), /INVALID_CORE/);
  assert.throws(
    () => createCoreShardPlan([...files, a], [[a, gapFile], [b]], cases),
    /INVALID_CORE/
  );
  assert.throws(
    () =>
      createCoreShardPlan(
        [...files, nativeFile],
        [
          [a, gapFile],
          [b, nativeFile],
        ],
        cases
      ),
    /INVALID_CORE/
  );
});
test("refuses foreign cases, path traversal and changed balancing assumption", () => {
  assert.throws(
    () =>
      createCoreShardPlan(
        files,
        [[a, gapFile], [b]],
        [...cases, { file: "elsewhere", name: "foreign" }]
      ),
    /INVALID_CORE/
  );
  assert.throws(
    () => createCoreShardPlan([a, "../escape"], [[a], ["../escape"]], []),
    /INVALID_CORE/
  );
  assert.throws(
    () => createCoreShardPlan(files, [[a], [b, gapFile]], cases),
    /CORE_SHARD_BALANCE_ASSUMPTION_CHANGED/
  );
});

test("CLI refuses execution mode and wrong GitHub head before collecting", async () => {
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const entry = fileURLToPath(
    new URL("../../../scripts/plan-core-shards.mjs", import.meta.url)
  );
  for (const [args, env, expected] of [
    [["--run"], process.env, "INVALID_CORE_SHARD_ARGUMENTS"],
    [
      ["--plan"],
      { ...process.env, GITHUB_ACTIONS: "true", GITHUB_SHA: "0".repeat(40) },
      "CORE_SHARD_HEAD_MISMATCH",
    ],
  ]) {
    const r = spawnSync(process.execPath, [entry, ...args], {
      env,
      encoding: "utf8",
      windowsHide: true,
      timeout: 10000,
    });
    assert.notEqual(r.status, 0);
    assert(r.stderr.includes(expected));
  }
});

test("audits current core shards without moving a dedicated recovery file or dropping platform cases", () => {
  const current = [
    { file: a, name: "Linux" },
    { file: b, name: "Windows only" },
    { file: b, name: "Windows only" },
  ];
  const p = auditCoreShardPlan([a, b], [[a], [b]], current);
  assert.deepEqual(p.groups, p.oldGroups);
  assert.equal(p.caseCount, 3);
  assert.equal(p.oldCaseInventorySha256, p.newCaseInventorySha256);
  for (const dedicated of [nativeFile, gapFile, intentFile])
    assert.throws(() =>
      auditCoreShardPlan([a, b, dedicated], [[a], [b, dedicated]], current)
    );
});
test("selects only the closed current canonical workflow contract", () => {
  const policy = {
    schemaVersion: 2,
    topology: "same-run",
    partitions: [
      "native-1",
      "native-2",
      "native-3",
      "native-4",
      "recovery-1",
      "recovery-2",
      "recovery-3",
      "recovery-4",
      "core-1",
      "core-2",
    ],
  };
  assert.deepEqual(coreWorkflowContract(policy), {
    workflowPath: ".github/workflows/deploy.yml",
    excludes: [nativeFile, gapFile, intentFile],
  });
  for (const changed of [
    { ...policy, schemaVersion: 1 },
    { ...policy, topology: "dual" },
    { ...policy, partitions: policy.partitions.slice(1) },
    { ...policy, extra: true },
    null,
  ])
    assert.throws(() => coreWorkflowContract(changed));
});
