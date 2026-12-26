import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const windowsOnlyCase =
  "finishes an interrupted backup continuation through the exact next fence";
const allNativeCases = [
  "adopts an exact flushed backup, survives a second stop and replays completion",
  "executes the next fence of an acquired third rollback",
  "executes the signed successor of an expired third retry",
  "finishes a committed third rollback after its signed successor",
  "finishes a committed third rollback without a second import",
  "finishes an interrupted backup continuation through the exact next fence",
  "inspects a committed third rollback interruption",
  "inspects a third load rolled back before catalog commit",
  "inspects an acquired third rollback without reusing its fence",
  "prepares a continuation for a committed third rollback",
  "prepares the exact successor of an acquired third rollback",
  "prepares, installs, loads and replays one distinct retained receipt through the operator CLI",
  "recovers a partial third completion intent",
  "recovers a third completion before its intent",
  "recovers a third completion prefix after its owner expires",
  "recovers a third postcommit interruption through both staged retry crashes",
  "recovers staged third rollback intent across worker stops",
  "resumes the exact third precommit rollback",
  "reuses an installed backup and replays continuation completion",
];
const expectedCases = allNativeCases.filter(
  (name) => process.platform === "win32" || name !== windowsOnlyCase
);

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
  expect(plan.caseCount).toBe(expectedCases.length);
  expect(plan.groups).toHaveLength(4);
  const names = plan.groups.flatMap((group) => group.names);
  expect(names).toHaveLength(expectedCases.length);
  expect(new Set(names).size).toBe(expectedCases.length);
  expect([...names].sort()).toEqual([...expectedCases].sort());
  expect(names.includes(windowsOnlyCase)).toBe(process.platform === "win32");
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
