import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, it } from "vitest";
it("checks the canonical same-run DAG and artifact/summary negative contracts", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--test",
      "--test-concurrency=1",
      resolve("src/test/ci/same-run-pages.test.mjs"),
    ],
    { encoding: "utf8", windowsHide: true, timeout: 30000 }
  );
  expect(result.status, result.stdout + result.stderr).toBe(0);
}, 35000);
