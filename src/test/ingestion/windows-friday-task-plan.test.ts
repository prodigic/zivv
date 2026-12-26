import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runWindowsPowerShell } from "../../lib/ingestion/windows-current-user-protection.js";

const prefix = "zivv-friday-task-plan-";
const roots: string[] = [];
function fixture(continuation = false) {
  const root = resolve(mkdtempSync(join(tmpdir(), prefix)));
  roots.push(root);
  const checkout = join(root, "checkout with spaces"),
    config = join(root, "private wake.json");
  mkdirSync(join(checkout, "scripts"), { recursive: true });
  mkdirSync(join(checkout, "dist/lib/ingestion"), { recursive: true });
  writeFileSync(
    join(checkout, "scripts/steve-gmail.js"),
    "throw Error('MUST_NOT_EXECUTE');\n"
  );
  writeFileSync(
    join(checkout, "dist/lib/ingestion/steve-gmail-friday-wake.js"),
    "throw Error('MUST_NOT_EXECUTE');\n"
  );
  writeFileSync(
    join(checkout, "dist/lib/ingestion/friday-release-supervised.js"),
    "throw Error('MUST_NOT_EXECUTE');\n"
  );
  writeFileSync(
    join(checkout, "scripts/friday-release-worker.js"),
    "throw Error('MUST_NOT_EXECUTE');\n"
  );
  writeFileSync(
    config,
    JSON.stringify(
      continuation
        ? {
            schemaVersion: 1,
            operatorDirectory: join(root, "operator"),
            accountId: "fixture@example.invalid",
            editionId: "2026-12-25",
            archiveDirectory: join(root, "archive"),
            backupDirectory: join(root, "backups"),
            browserExecutable: process.execPath,
            build: {
              sourceCommit: "a".repeat(40),
              purpose: "release",
              basePath: "/zivv/",
              npmCli: process.execPath,
            },
            publication: { kind: "catalog" },
          }
        : {
            operatorDirectory: join(root, "operator"),
            credentialDirectory: join(root, "credentials"),
            expectedAccountId: "synthetic@example.invalid",
            earlyScanDays: 0,
          }
    )
  );
  return { checkout, config };
}
afterEach(() => {
  for (const root of roots.splice(0)) {
    if (
      dirname(root) !== resolve(tmpdir()) ||
      !basename(root).startsWith(prefix)
    )
      throw Error("UNSAFE_TEST_CLEANUP");
    rmSync(root, { recursive: true, force: true });
  }
});

describe.skipIf(process.platform !== "win32")(
  "unregistered Windows Friday task plan",
  () => {
    it.each(["wake", "continuation"] as const)(
      "emits a disabled limited nonoverlapping %s task accepted by the scheduler schema",
      (phase) => {
        const f = fixture(phase === "continuation");
        const sid = runWindowsPowerShell(
          "[Console]::Out.Write([Security.Principal.WindowsIdentity]::GetCurrent().User.Value)",
          ""
        );
        const input = {
          ...(phase === "continuation" ? { phase } : {}),
          nodeExecutable: process.execPath,
          checkoutRoot: f.checkout,
          privateConfigFile: f.config,
          runAsSid: sid,
          startUtc: "2026-10-16T16:00:00.000Z",
          repeatIntervalMinutes: 15,
          workerBudgetMs: 60000,
          taskExecutionLimitMinutes: 2,
        };
        const planner = resolve("scripts/plan-windows-friday-task.js");
        const run = (value: object) =>
          spawnSync(process.execPath, [planner], {
            input: JSON.stringify(value),
            encoding: "utf8",
            windowsHide: true,
            timeout: 30000,
          });
        const result = run(input);
        expect(result.status).toBe(0);
        expect(result.stderr).toBe("");
        expect(result.stdout.includes("<UserId>" + sid + "</UserId>")).toBe(
          true
        );
        const ps = `$ErrorActionPreference='Stop'; $service=New-Object -ComObject 'Schedule.Service'; $service.Connect(); $task=$service.NewTask(0); $task.XmlText=[Console]::In.ReadToEnd(); $a=$task.Actions.Item(1); $t=$task.Triggers.Item(1); $identity=[Security.Principal.WindowsIdentity]::GetCurrent(); $principal=$task.Principal.UserId; $sidMatch=($principal -eq $identity.User.Value -or [Security.Principal.NTAccount]::new($principal).Translate([Security.Principal.SecurityIdentifier]).Value -eq $identity.User.Value); $r=[ordered]@{enabled=$task.Settings.Enabled; multipleInstances=$task.Settings.MultipleInstances; startWhenAvailable=$task.Settings.StartWhenAvailable; restartCount=$task.Settings.RestartCount; executionTimeLimit=$task.Settings.ExecutionTimeLimit; principalMatchesReader=$sidMatch; logonType=$task.Principal.LogonType; runLevel=$task.Principal.RunLevel; execute=$a.Path; arguments=$a.Arguments; workingDirectory=$a.WorkingDirectory; start=$t.StartBoundary; end=$t.EndBoundary; interval=$t.Repetition.Interval}; [Console]::Out.Write(($r | ConvertTo-Json -Compress))`;
        const task = JSON.parse(runWindowsPowerShell(ps, result.stdout));
        expect(task).toMatchObject({
          enabled: false,
          multipleInstances: 2,
          startWhenAvailable: true,
          restartCount: 0,
          executionTimeLimit: "PT2M",
          principalMatchesReader: true,
          logonType: 1,
          runLevel: 0,
        });
        expect(task.execute.toLowerCase()).toBe(process.execPath.toLowerCase());
        expect(task.workingDirectory.toLowerCase()).toBe(
          f.checkout.toLowerCase()
        );
        expect(task.arguments).toContain(
          phase === "continuation"
            ? "continue-loaded-friday"
            : "run-friday-wake"
        );
        expect(task.arguments).toContain(`"${f.checkout}`);
        expect(task.arguments).toContain(`"${f.config}"`);
        expect(task.arguments).toContain("--worker-budget-ms 60000");
        expect(task.start).toMatch(/^2026-10-16T16:00:00(?:\.000)?Z$/);
        expect(task.interval).toBe("PT15M");
        expect(task.end ?? "").toBe("");
        const refused = run({ ...input, taskExecutionLimitMinutes: 1 });
        expect(refused.status).not.toBe(0);
        expect(refused.stdout).toBe("");
      }
    );
  }
);
