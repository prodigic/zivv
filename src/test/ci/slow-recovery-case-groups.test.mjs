import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  createRecoveryCaseGroupPlan,
  recoveryFiles,
} from "../../../scripts/run-slow-recovery-case-group.mjs";
const files = recoveryFiles.map((file) =>
  fileURLToPath(new URL("../../../" + file, import.meta.url))
);
const cases = files.flatMap((file, i) =>
  Array.from({ length: i ? 5 : 9 }, (_, n) => ({
    file,
    name: `file${i} case${n} [a](b).*? $^+|\\`,
    projectName: "ingestion",
  }))
);
test("conserves all 14 cases exactly once with literal anchored patterns", () => {
  const plan = createRecoveryCaseGroupPlan(cases, 4);
  assert.equal(plan.caseCount, 14);
  assert.deepEqual(
    plan.groups.map((g) => g.cases.length),
    [4, 4, 3, 3]
  );
  assert.equal(plan.inventorySha256.length, 64);
  assert.deepEqual(createRecoveryCaseGroupPlan([...cases].reverse(), 4), plan);
  for (const group of plan.groups) {
    const pattern = new RegExp(group.pattern);
    assert.deepEqual(
      cases.filter((c) => pattern.test(c.name)).map((c) => c.name),
      group.cases.map((c) => c.name)
    );
    for (const item of group.cases) {
      assert(!pattern.test("prefix " + item.name));
      assert(!pattern.test(item.name + " suffix"));
    }
  }
  assert.equal(
    new Set(plan.groups.flatMap((g) => g.cases.map((c) => c.name))).size,
    cases.length
  );
});
test("retains newly collected platform-specific cases instead of a fixed-count skip", () => {
  const added = { ...cases[0], name: "Windows-only extra" };
  assert.equal(createRecoveryCaseGroupPlan([...cases, added], 4).caseCount, 15);
});
test("rejects missing files, duplicate names across files, foreign files and projects", () => {
  for (const input of [
    cases.slice(0, 9),
    [...cases, cases[0]],
    [...cases, { ...cases[9], name: cases[0].name }],
    [...cases, { ...cases[0], file: import.meta.filename }],
    cases.map((c) => ({ ...c, projectName: "other" })),
    cases.map((c) => ({ ...c, name: "" })),
  ])
    assert.throws(
      () => createRecoveryCaseGroupPlan(input, 4),
      /INVALID_RECOVERY_CASE_INVENTORY/
    );
});
test("rejects invalid counts and refuses invalid CLI or mismatched actual checkout", () => {
  for (const count of [0, 33, 15, 1.5, NaN])
    assert.throws(
      () => createRecoveryCaseGroupPlan(cases, count),
      /INVALID_RECOVERY_CASE_GROUP/
    );
  const entry = fileURLToPath(
    new URL(
      "../../../scripts/run-slow-recovery-case-group.mjs",
      import.meta.url
    )
  );
  for (const [args, env, expected] of [
    [["--group", "0/4"], process.env, "INVALID_RECOVERY_CASE_GROUP"],
    [["--group", "5/4"], process.env, "INVALID_RECOVERY_CASE_GROUP"],
    [["--plan", "33"], process.env, "INVALID_RECOVERY_CASE_GROUP"],
    [["--plan", "4", "extra"], process.env, "INVALID_RECOVERY_CASE_GROUP"],
    [
      ["--plan", "4"],
      { ...process.env, GITHUB_ACTIONS: "true", GITHUB_SHA: "0".repeat(40) },
      "RECOVERY_CASE_GROUP_HEAD_MISMATCH",
    ],
  ]) {
    const r = spawnSync(process.execPath, [entry, ...args], {
      env,
      encoding: "utf8",
      windowsHide: true,
      timeout: 10000,
    });
    assert.notEqual(r.status, 0);
    assert(r.stderr.includes(expected), r.stderr);
  }
});
