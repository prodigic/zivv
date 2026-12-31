import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const eslintRequire = createRequire(require.resolve("eslint/package.json"));
const { load } = eslintRequire("js-yaml") as { load(source: string): unknown };
interface Job {
  "continue-on-error"?: boolean;
  strategy?: {
    "fail-fast"?: boolean;
    matrix?: { partition?: string[] };
  };
  needs?: string | string[];
  if?: string;
  steps: {
    run?: string;
    if?: string;
    "continue-on-error"?: boolean;
    env?: Record<string, string>;
  }[];
}
const workflow = load(readFileSync(".github/workflows/deploy.yml", "utf8")) as {
  on: Record<string, { branches?: string[] } | null>;
  permissions: Record<string, string>;
  jobs: Record<string, Job>;
};
const required = [
  "unit-tests",
  "e2e-tests",
  "performance-tests",
  "lint-and-format",
  "build-test",
  "ingestion-tests",
  "workflow-validation",
];
const bash =
  process.platform === "win32"
    ? "C:/Program Files/Git/bin/bash.exe"
    : "/bin/bash";

describe("PR ingestion and semantic workflow gates", () => {
  it("conserves the complete manual ingestion inventory once and joins every gate before deployment", () => {
    const manual = load(
      readFileSync(".github/workflows/test.yml", "utf8")
    ) as typeof workflow;
    const source = manual.jobs["ingestion-tests"],
      partition = workflow.jobs["ingestion-tests"];
    expect(partition.strategy).toEqual(source.strategy);
    const normalized = partition.steps.map((step) => {
      const copy = structuredClone(step) as Record<string, unknown>;
      if (String(copy.uses).startsWith("actions/checkout@")) {
        expect(copy.with).toEqual({ ref: "${{ github.sha }}" });
        delete copy.with;
      }
      return copy;
    });
    expect(normalized).toEqual(source.steps);
    expect(partition["continue-on-error"]).toBeUndefined();
    expect(partition.if).toBeUndefined();
    expect(partition.needs).toBeUndefined();
    expect(workflow.jobs["build-test"].needs).toBe("publisher-mode");
    expect(
      workflow.jobs["build-test"].steps.some(
        (s) => s.run === "npm run test:run"
      )
    ).toBe(false);
    expect(workflow.jobs["test-summary"].needs).toContain("ingestion-tests");
    expect(workflow.jobs["test-summary"].needs).toContain("artifact-check");
    expect(workflow.jobs.deploy.needs).toEqual([
      "publisher-mode",
      "build-test",
      "artifact-check",
      "test-summary",
      "pages-configuration",
    ]);
    expect(workflow.jobs.deploy.if).toContain(
      "needs.test-summary.result == 'success'"
    );
    expect(workflow.jobs.deploy.if).toContain(
      "needs.artifact-check.result == 'success'"
    );
    expect(Object.keys(manual.on)).toEqual(["workflow_dispatch"]);
  });

  it("runs on stacked PR targets with read-only repository permission", () => {
    expect(Object.hasOwn(workflow.on, "pull_request")).toBe(true);
    expect(workflow.on.pull_request?.branches).toBeUndefined();
    expect(workflow.permissions).toEqual({ contents: "read" });
  });

  it("runs the maintained ingestion command in every shard without tolerating failures", () => {
    const job = workflow.jobs["ingestion-tests"];
    expect(job.if).toBeUndefined();
    const step = job.steps.find((s) =>
      s.run?.includes("npm run test:ingestion --")
    );
    expect(step).toBeDefined();
    expect(step?.if).toBeUndefined();
    expect(step?.["continue-on-error"]).toBeUndefined();
  });

  it(
    "covers the maintained ingestion inventory exactly once across required serial shards",
    { timeout: 120_000 },
    () => {
      const job = workflow.jobs["ingestion-tests"];
      const partitions = job.strategy?.matrix?.partition;
      expect(partitions).toEqual([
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
      ]);
      const policy = JSON.parse(
        readFileSync(".github/ingestion-partitions.json", "utf8")
      ) as { schemaVersion: number; partitions: string[] };
      expect(policy.schemaVersion).toBe(2);
      expect(policy).toEqual({
        schemaVersion: 2,
        topology: "same-run",
        partitions,
      });
      expect(policy.partitions).toEqual(partitions);
      expect(job.strategy?.["fail-fast"]).toBe(false);
      const step = job.steps.find((s) =>
        s.run?.includes("npm run test:ingestion")
      );
      expect(step?.env?.INGESTION_PARTITION).toBe("${{ matrix.partition }}");
      const nativeFile = step?.env?.NATIVE_CLI_TEST;
      expect(nativeFile).toBe(
        "src/test/ingestion/recovery-gmail-selected-load-next-operator-native.test.ts"
      );
      const recoveryFiles = [
        step?.env?.RECOVERY_GAP_TEST,
        step?.env?.RECOVERY_INTENT_TEST,
      ];
      expect(recoveryFiles).toEqual([
        "src/test/ingestion/recovery-gmail-selected-load-next-gap-native.test.ts",
        "src/test/ingestion/recovery-gmail-selected-pending-intent-native.test.ts",
      ]);
      expect(step?.if).toBeUndefined();
      expect(step?.["continue-on-error"]).toBeUndefined();
      const directory = mkdtempSync(join(tmpdir(), "zivv-ci-shards-"));
      if (!resolve(directory).startsWith(resolve(tmpdir(), "zivv-ci-shards-")))
        throw Error("Unexpected shard fixture path");
      try {
        const commandArgs = (partition: string) => {
          const capture = join(directory, `args-${partition}`);
          const result = spawnSync(
            bash,
            [
              "-e",
              "-o",
              "pipefail",
              "-c",
              `npm() { printf '%s\\0' "$@" > "$CAPTURE"; }\nnode() { printf '%s\\0' "$@" > "$CAPTURE"; }\n${step!.run}`,
            ],
            {
              encoding: "utf8",
              windowsHide: true,
              env: {
                ...process.env,
                INGESTION_PARTITION: partition,
                NATIVE_CLI_TEST: nativeFile!,
                RECOVERY_GAP_TEST: recoveryFiles[0]!,
                RECOVERY_INTENT_TEST: recoveryFiles[1]!,
                CAPTURE: capture,
              },
            }
          );
          if (result.error) throw result.error;
          if (partition === "unknown") {
            expect(result.status).not.toBe(0);
            return [];
          }
          expect(result.status, result.stderr).toBe(0);
          const args = readFileSync(capture, "utf8")
            .split("\0")
            .filter(Boolean);
          if (partition.startsWith("native-")) {
            expect(args).toEqual([
              "scripts/run-selected-load-native-case-group.mjs",
              "--group",
              partition.slice("native-".length) + "/4",
            ]);
            return [];
          }
          if (partition.startsWith("recovery-")) {
            expect(args).toEqual([
              "scripts/run-slow-recovery-case-group.mjs",
              "--group",
              partition.slice("recovery-".length) + "/4",
            ]);
            return [];
          }
          expect(args.slice(0, 3)).toEqual(["run", "test:ingestion", "--"]);
          expect(args.slice(-2)).toEqual(["--maxWorkers", "1"]);
          return args.slice(3);
        };
        commandArgs("unknown");
        const list = (partition?: string) => {
          const output = join(directory, `files-${partition ?? "all"}.json`);
          const args = partition ? commandArgs(partition) : [];
          const result = spawnSync(
            process.execPath,
            [
              "--input-type=module",
              "--eval",
              `
                import { createVitest, parseCLI } from "vitest/node";
                import { writeFileSync } from "node:fs";
                const args = JSON.parse(process.argv[2]);
                const parsed = parseCLI(["vitest", "run", "--config", "vitest.ingestion.config.ts", "--configLoader", "runner", ...args]);
                const context = await createVitest("test", parsed.options);
                try {
                  let files = await context.globTestSpecifications(parsed.filter);
                  // Use the configured execution sequencer: Vitest's
                  // --filesOnly listing does not apply shard selection.
                  if (context.config.shard) {
                    const sequencer = new context.config.sequence.sequencer(context);
                    files = await sequencer.shard(files);
                  }
                  if (args.length && context.config.maxWorkers !== 1) throw Error("Partition is not serial");
                  writeFileSync(process.argv[1], JSON.stringify(files.map(spec => ({
                    file: spec.moduleId, projectName: spec.project.name,
                  }))));
                } finally { await context.close(); }
              `,
              output,
              JSON.stringify(args),
            ],
            { encoding: "utf8", windowsHide: true, timeout: 30_000 }
          );
          if (result.error) throw result.error;
          expect(result.status, result.stderr).toBe(0);
          const files = JSON.parse(readFileSync(output, "utf8")) as {
            file: string;
            projectName: string;
          }[];
          expect(files.length).toBeGreaterThan(0);
          return files.map(
            ({ file, projectName }) =>
              `${projectName}:${file.replaceAll("\\", "/")}`
          );
        };
        const full = list();
        const native = full.filter((file) => file.endsWith("/" + nativeFile));
        expect(native).toHaveLength(1);
        const recovery = full.filter((file) =>
          recoveryFiles.some((selected) => file.endsWith("/" + selected))
        );
        expect(recovery).toHaveLength(2);
        const selected = [list("core-1"), list("core-2")].flat();
        expect(new Set(selected).size).toBe(selected.length);
        expect([...selected].sort()).toEqual(
          full
            .filter(
              (file) => !native.includes(file) && !recovery.includes(file)
            )
            .sort()
        );
        const planResult = spawnSync(
          process.execPath,
          [
            resolve("scripts/run-selected-load-native-case-group.mjs"),
            "--plan",
            "4",
          ],
          { encoding: "utf8", windowsHide: true, timeout: 60000 }
        );
        expect(planResult.status, planResult.stderr).toBe(0);
        const plan = JSON.parse(planResult.stdout) as {
          caseCount: number;
          groups: { names: string[]; pattern: string }[];
        };
        const inventory = spawnSync(
          process.execPath,
          [
            resolve("node_modules/vitest/vitest.mjs"),
            "list",
            "--config",
            "vitest.ingestion.config.ts",
            nativeFile!,
            "--json",
          ],
          { encoding: "utf8", windowsHide: true, timeout: 60000 }
        );
        expect(inventory.status, inventory.stderr).toBe(0);
        const names = (JSON.parse(inventory.stdout) as { name: string }[])
          .map((item) => item.name)
          .sort();
        expect(plan.caseCount).toBe(names.length);
        expect(plan.groups).toHaveLength(4);
        const grouped = plan.groups.flatMap((group, index) => {
          commandArgs("native-" + (index + 1));
          expect(
            names.filter((name) => new RegExp(group.pattern).test(name))
          ).toEqual(group.names);
          return group.names;
        });
        expect(new Set(grouped).size).toBe(grouped.length);
        expect(grouped.sort()).toEqual(names);
        const recoveryPlanResult = spawnSync(
          process.execPath,
          [resolve("scripts/run-slow-recovery-case-group.mjs"), "--plan", "4"],
          { encoding: "utf8", windowsHide: true, timeout: 60000 }
        );
        expect(recoveryPlanResult.status, recoveryPlanResult.stderr).toBe(0);
        const recoveryPlan = JSON.parse(recoveryPlanResult.stdout) as {
          inventory: { file: string; name: string }[];
          groups: {
            cases: { file: string; name: string }[];
            pattern: string;
          }[];
        };
        expect(recoveryPlan.groups).toHaveLength(4);
        const recoveryInventory = spawnSync(
          process.execPath,
          [
            resolve("node_modules/vitest/vitest.mjs"),
            "list",
            "--config",
            "vitest.ingestion.config.ts",
            "--configLoader",
            "runner",
            ...(recoveryFiles as string[]),
            "--json",
          ],
          { encoding: "utf8", windowsHide: true, timeout: 60000 }
        );
        expect(recoveryInventory.status, recoveryInventory.stderr).toBe(0);
        const realCases = JSON.parse(recoveryInventory.stdout) as {
          file: string;
          name: string;
        }[];
        const key = (item: { file: string; name: string }) =>
          item.file.replaceAll("\\", "/") + ":" + item.name;
        expect(realCases).toHaveLength(14);
        expect(
          realCases.filter((item) =>
            item.file.replaceAll("\\", "/").endsWith("/" + recoveryFiles[0])
          )
        ).toHaveLength(9);
        expect(
          realCases.filter((item) =>
            item.file.replaceAll("\\", "/").endsWith("/" + recoveryFiles[1])
          )
        ).toHaveLength(5);
        const actualKeys = realCases.map(key).sort();
        const routedKeys = recoveryPlan.groups.flatMap((group, index) => {
          commandArgs("recovery-" + (index + 1));
          const matched = realCases.filter((item) =>
            new RegExp(group.pattern).test(item.name)
          );
          expect(matched.map((item) => item.name).sort()).toEqual(
            group.cases.map((item) => item.name).sort()
          );
          return matched.map(key);
        });
        expect(new Set(routedKeys).size).toBe(routedKeys.length);
        expect(routedKeys.sort()).toEqual(actualKeys);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    }
  );

  it("pins and verifies the semantic validator before executing it", () => {
    const job = workflow.jobs["workflow-validation"];
    expect(job.if).toBeUndefined();
    const install = job.steps.find((s) => s.env?.ACTIONLINT_SHA256);
    expect(install?.env?.ACTIONLINT_SHA256).toBe(
      "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8"
    );
    expect(install?.run).toContain(
      "/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz"
    );
    expect(install?.run).toContain("sha256sum --check --strict");
    expect(job.steps.at(-1)?.run).toBe("actionlint -shellcheck= -pyflakes=");
    expect(job.steps.every((s) => !s.if && !s["continue-on-error"])).toBe(true);
  });

  const allRequired = [
    "publisher-mode",
    ...required,
    "artifact-check",
    "pages-configuration",
  ];
  const outcomes: [string, string, number][] = [
    ...allRequired.map((job): [string, string, number] => [job, "failure", 1]),
    ["ingestion-tests", "cancelled", 1],
    ["workflow-validation", "skipped", 1],
    ["none", "success", 0],
  ];
  it.each(outcomes)(
    "summary enforces %s = %s",
    (affected, status, exitCode) => {
      const job = workflow.jobs["test-summary"];
      expect(job.if).toBe("always()");
      expect(job.needs).toEqual(allRequired);
      const source = {
        source_commit: "a".repeat(40),
        source_tree: "b".repeat(40),
        run_id: "101",
        run_attempt: "1",
        event: "push",
        ref: "refs/heads/main",
      };
      const needs = Object.fromEntries(
        allRequired.map((name) => [
          name,
          {
            result: name === affected ? status : "success",
            outputs: {} as Record<string, string>,
          },
        ])
      );
      needs["publisher-mode"]!.outputs.mode = "legacy";
      const artifact = {
        ...source,
        artifact_id: "501",
        artifact_name: "github-pages-101-1",
        archive_sha256: "c".repeat(64),
      };
      needs["build-test"]!.outputs = {
        ...artifact,
        producer_artifact_id: "502",
      };
      needs["artifact-check"]!.outputs = { ...artifact, verified: "true" };
      const step = job.steps.find((s) =>
        s.run?.endsWith("same-run-pages-proof.mjs summary")
      );
      expect(step).toBeDefined();
      const result = spawnSync(
        process.execPath,
        [resolve("scripts/same-run-pages-proof.mjs"), "summary"],
        {
          encoding: "utf8",
          windowsHide: true,
          env: {
            ...process.env,
            GITHUB_OUTPUT: "",
            GITHUB_SHA: source.source_commit,
            GITHUB_RUN_ID: source.run_id,
            GITHUB_RUN_ATTEMPT: source.run_attempt,
            GITHUB_EVENT_NAME: source.event,
            GITHUB_REF: source.ref,
            SAME_RUN_MODE: "legacy",
            SAME_RUN_NEEDS: JSON.stringify(needs),
          },
        }
      );
      if (result.error) throw result.error;
      expect(result.status, result.stderr).toBe(exitCode);
    }
  );
});
