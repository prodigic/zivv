import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("plans every real native operator case in exactly one serial group", () => {
  const result = spawnSync(
    process.execPath,
    [resolve("scripts/run-selected-load-native-case-group.mjs"), "--plan", "4"],
    { encoding: "utf8", windowsHide: true, timeout: 90000 }
  );
  expect(result.status, result.stderr).toBe(0);
  const plan = JSON.parse(result.stdout) as {
    sourceCommit: string;
    sourceFileSha256: string;
    caseCount: number;
    groups: { names: string[]; pattern: string }[];
  };
  expect(plan.sourceCommit).toMatch(/^[a-f0-9]{40}$/);
  expect(plan.sourceFileSha256).toMatch(/^[a-f0-9]{64}$/);
  expect(plan.caseCount).toBe(19);
  expect(plan.groups).toHaveLength(4);
  const names = plan.groups.flatMap((group) => group.names);
  expect(names).toHaveLength(19);
  expect(new Set(names).size).toBe(19);
  for (const group of plan.groups) {
    expect(group.names.length).toBeGreaterThan(0);
    const matcher = new RegExp(group.pattern);
    expect(names.filter((name) => matcher.test(name))).toEqual(group.names);
  }
}, 120000);
it("refuses invalid groups and a mismatched GitHub checkout before collecting or running tests", () => {
  const invoke = (args: string[], env = process.env) =>
    spawnSync(
      process.execPath,
      [resolve("scripts/run-selected-load-native-case-group.mjs"), ...args],
      { encoding: "utf8", windowsHide: true, timeout: 30000, env }
    );
  for (const args of [
    ["--group", "0/4"],
    ["--group", "5/4"],
    ["--plan", "33"],
    ["--group", "1/4", "--extra"],
  ]) {
    const result = invoke(args);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("INVALID_NATIVE_CASE_GROUP");
  }
  const result = invoke(["--plan", "4"], {
    ...process.env,
    GITHUB_ACTIONS: "true",
    GITHUB_SHA: "0".repeat(40),
  });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("NATIVE_CASE_GROUP_HEAD_MISMATCH");
});
