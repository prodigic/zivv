import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const eslintRequire = createRequire(require.resolve("eslint/package.json"));
const { load } = eslintRequire("js-yaml") as { load(source: string): unknown };
interface Step {
  id?: string;
  run?: string;
  uses?: string;
  if?: string;
  env?: Record<string, string>;
  "continue-on-error"?: boolean;
}
interface Job {
  needs?: string | string[];
  if?: string;
  env?: Record<string, string>;
  permissions?: Record<string, string>;
  outputs?: Record<string, string>;
  concurrency?: { group: string; "cancel-in-progress": boolean };
  steps: Step[];
}
interface Workflow {
  permissions: Record<string, string>;
  concurrency?: { group: string; "cancel-in-progress": boolean };
  jobs: Record<string, Job>;
}
const workflow = load(
  readFileSync(".github/workflows/deploy.yml", "utf8")
) as Workflow;
const controlled = load(
  readFileSync(".github/workflows/publish-candidate.yml", "utf8")
) as Workflow;
const gateId = "publisher-mode";
const bash =
  process.platform === "win32"
    ? "C:/Program Files/Git/bin/bash.exe"
    : "/bin/bash";
const dependencies = (job: Job) =>
  typeof job.needs === "string" ? [job.needs] : (job.needs ?? []);

function gateJob(): Job {
  const job = workflow.jobs[gateId];
  if (!job) throw new Error("Missing fail-closed publisher-mode job");
  return job;
}
function expression(value: string): string {
  return value
    .replace(/^\s*\$\{\{\s*/, "")
    .replace(/\s*\}\}\s*$/, "")
    .trim();
}

// Interpret only the explicit conjunctions supported by the checked workflow.
// Unknown syntax fails the fixture rather than assuming a permissive job result.
function condition(
  job: Job,
  mode: string | undefined,
  event: "push" | "pull_request",
  ingestionResult = "success"
) {
  if (!job.if) throw new Error("Legacy effect job lacks a mode condition");
  const values: Record<string, string | undefined> = {
    [`needs.${gateId}.outputs.mode`]: mode,
    [`needs.${gateId}.result`]: "success",
    "needs.build-test.result": "success",
    "needs.pages-configuration.result": "success",
    "needs.artifact-check.result": "success",
    "needs.test-summary.result": ingestionResult,
    "needs.test-summary.outputs.verified": "true",
    "needs.test-summary.outputs.source_commit": "sha",
    "needs.test-summary.outputs.run_id": "101",
    "needs.test-summary.outputs.run_attempt": "1",
    "github.sha": "sha",
    "github.run_id": "101",
    "github.run_attempt": "1",
    "github.ref": event === "push" ? "refs/heads/main" : "refs/pull/1/merge",
    "github.event_name": event,
  };
  return expression(job.if)
    .split(/\s*&&\s*/)
    .every((term) => {
      if (term === "success()") return true;
      const match = term.match(
        /^([\w.-]+)\s*==\s*(?:['"]([^'"]*)['"]|([\w.-]+))$/
      );
      if (
        !match ||
        !Object.hasOwn(values, match[1]) ||
        (match[3] && !Object.hasOwn(values, match[3]))
      )
        throw new Error(`Unsupported legacy condition: ${term}`);
      return values[match[1]] === (match[2] ?? values[match[3]]);
    });
}

function runGate(publishing: string, joined: string) {
  const job = gateJob();
  const directory = mkdtempSync(join(tmpdir(), "zivv-publisher-mode-"));
  if (!resolve(directory).startsWith(resolve(tmpdir(), "zivv-publisher-mode-")))
    throw new Error("Unsafe publisher mode fixture cleanup");
  const outputs = new Map<string, string>();
  let status = 0;
  const resolveEnv = (env: Record<string, string> = {}) =>
    Object.fromEntries(
      Object.entries(env).map(([key, value]) => [
        key,
        value
          .replaceAll("${{ vars.ZIVV_CONTROLLED_PUBLISHING }}", publishing)
          .replaceAll("${{ vars.ZIVV_MANUAL_PUBLISHER_JOINED }}", joined),
      ])
    );
  try {
    for (const [index, step] of job.steps.entries()) {
      if (status !== 0) break;
      if (!step.run || step.uses || step.if || step["continue-on-error"])
        throw new Error(
          "Mode gate must contain unconditional fail-closed shell steps"
        );
      const output = join(directory, `output-${index}`);
      const result = spawnSync(bash, ["-e", "-o", "pipefail", "-c", step.run], {
        cwd: directory,
        encoding: "utf8",
        windowsHide: true,
        env: {
          ...process.env,
          ...resolveEnv(job.env),
          ...resolveEnv(step.env),
          GITHUB_OUTPUT: output,
        },
      });
      if (result.error) throw result.error;
      status = result.status ?? 1;
      if (result.signal || ![0, 1].includes(status))
        throw new Error(
          `Publisher gate shell failed before a valid policy result: ${result.status} ${result.stderr}`
        );
      if (step.id && existsSync(output))
        outputs.set(step.id, readFileSync(output, "utf8"));
    }
    const binding = job.outputs?.mode?.match(
      /^\$\{\{ steps\.([\w-]+)\.outputs\.mode \}\}$/
    );
    if (!binding)
      throw new Error("Mode output must bind the actual gate step output");
    const modes = (outputs.get(binding[1]) ?? "")
      .split(/\r?\n/)
      .filter((line) => line.startsWith("mode="))
      .map((line) => line.slice(5));
    if (modes.length > 1) throw new Error("Ambiguous publisher mode output");
    return { status, mode: modes[0] };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
function effectTrace(
  result: ReturnType<typeof runGate>,
  event: "push" | "pull_request"
) {
  const trace: string[] = [];
  if (result.status !== 0) return trace;
  if (condition(workflow.jobs["pages-configuration"], result.mode, event))
    trace.push(
      ...workflow.jobs["pages-configuration"].steps.flatMap((step) =>
        step.uses ? [step.uses] : []
      )
    );
  if (condition(workflow.jobs["build-test"], result.mode, event)) {
    trace.push("build-test");
    trace.push(
      ...workflow.jobs["build-test"].steps.flatMap((step) =>
        step.uses &&
        /configure-pages|upload-pages-artifact/.test(step.uses) &&
        step.if &&
        condition({ steps: [], if: step.if }, result.mode, event)
          ? [step.uses]
          : []
      )
    );
    if (condition(workflow.jobs.deploy, result.mode, event))
      trace.push(
        ...workflow.jobs.deploy.steps.flatMap((step) =>
          step.uses ? [step.uses] : []
        )
      );
  }
  return trace;
}

describe("legacy Pages publisher mode isolation", () => {
  it("makes mode classification an unprivileged prerequisite of every legacy effect job", () => {
    const gate = gateJob();
    expect(
      gate.permissions === undefined ? workflow.permissions : gate.permissions
    ).toSatisfy((permissions: Record<string, string>) =>
      Object.entries(permissions).every(
        ([key, value]) => key === "contents" && value === "read"
      )
    );
    expect(
      gate.steps.every(
        (step) => !step.uses && !step.if && !step["continue-on-error"]
      )
    ).toBe(true);
    expect(gate.outputs?.mode).toBe("${{ steps.mode.outputs.mode }}");
    for (const name of [
      "build-test",
      "artifact-check",
      "pages-configuration",
      "deploy",
    ]) {
      const job = workflow.jobs[name];
      expect(dependencies(job)).toContain(gateId);
      if (name !== "build-test")
        expect(expression(job.if ?? "")).toMatch(
          /needs\.publisher-mode\.outputs\.mode\s*==\s*['"]legacy['"]/
        );
      expect(job.if).not.toMatch(/always\(|failure\(|cancelled\(|\|\|/);
    }
    expect(dependencies(workflow.jobs.deploy)).toContain("build-test");
    expect(workflow.jobs.deploy.if).toContain(
      "github.ref == 'refs/heads/main'"
    );
    expect(workflow.jobs.deploy.if).toContain("github.event_name == 'push'");
  });

  it("reserves production concurrency for admitted legacy deployment jobs", () => {
    expect(workflow.concurrency?.group).not.toBe("pages");
    expect(workflow.concurrency?.["cancel-in-progress"]).toBe(false);
    expect(workflow.concurrency?.group).toContain("legacy-pages-build-pr-{0}");
    expect(workflow.concurrency?.group).toContain(
      "github.ref == 'refs/heads/main'"
    );
    expect(workflow.concurrency?.group).toContain("'legacy-pages-build'");
    expect(workflow.jobs.deploy.concurrency).toEqual({
      group: controlled.concurrency?.group,
      "cancel-in-progress": false,
    });
    expect(workflow.jobs.deploy.concurrency?.group).toBe("pages");
  });

  it("prepares only legacy artifacts in parallel and requires every ingestion gate before deployment", () => {
    const steps = workflow.jobs["build-test"].steps,
      ingestion = workflow.jobs["ingestion-tests"];
    expect(dependencies(workflow.jobs["build-test"])).toEqual([
      "publisher-mode",
    ]);
    expect(dependencies(workflow.jobs["test-summary"])).toContain(
      "ingestion-tests"
    );
    expect(dependencies(workflow.jobs["test-summary"])).toContain(
      "artifact-check"
    );
    expect(dependencies(workflow.jobs.deploy)).toContain("test-summary");
    expect(workflow.jobs.deploy.if).toContain(
      "needs.test-summary.result == 'success'"
    );
    const check = ingestion.steps.find((step) =>
      step.run?.includes("npm run test:ingestion")
    );
    expect(check).toBeDefined();
    expect(check?.if).toBeUndefined();
    expect(check?.["continue-on-error"]).toBeUndefined();
    const build = steps.findIndex((step) =>
      step.run?.includes("NODE_ENV=production")
    );
    expect(build).toBeGreaterThanOrEqual(0);
    expect(steps[build].if).toBeUndefined();
    expect(steps[build]["continue-on-error"]).toBeUndefined();
    expect(workflow.jobs["build-test"].permissions).toEqual({
      contents: "read",
    });
    expect(workflow.jobs["pages-configuration"].steps).toEqual([
      { name: "Setup Pages", uses: "actions/configure-pages@v5" },
    ]);
    expect(dependencies(workflow.jobs["test-summary"])).toContain(
      "pages-configuration"
    );
    for (const action of ["upload-pages-artifact@"]) {
      const step = steps.find((step) => step.uses?.includes(action));
      expect(step).toBeDefined();
      expect(step?.if).toBe("needs.publisher-mode.outputs.mode == 'legacy'");
      expect(step?.["continue-on-error"]).toBeUndefined();
    }
  });

  const publishingValues = [
    "",
    "disabled",
    "enabled",
    "true",
    "false",
    "ENABLED",
    "enabled ",
    "unknown",
  ];
  const joinedValues = [
    "",
    "false",
    "true",
    "disabled",
    "TRUE",
    "true ",
    "unknown",
  ];
  const matrix = publishingValues.flatMap((publishing) =>
    joinedValues.map((joined) => [publishing, joined] as const)
  );
  it.each(matrix)(
    "classifies publishing=%j joined=%j before any Pages effects",
    (publishing, joined) => {
      const result = runGate(publishing, joined);
      const legacy =
        ["", "disabled"].includes(publishing) && ["", "false"].includes(joined);
      const enabled = publishing === "enabled" && joined === "true";
      if (legacy) {
        expect(result).toEqual({ status: 0, mode: "legacy" });
        const effects = effectTrace(result, "push");
        expect(effects).toContain("build-test");
        expect(
          effects.some((effect) => effect.includes("configure-pages"))
        ).toBe(true);
        expect(
          effects.some((effect) => effect.includes("upload-pages-artifact"))
        ).toBe(true);
        expect(effects.some((effect) => effect.includes("deploy-pages"))).toBe(
          true
        );
        const prEffects = effectTrace(result, "pull_request");
        expect(prEffects).toContain("build-test");
        expect(
          prEffects.some((effect) => effect.includes("deploy-pages"))
        ).toBe(false);
      } else {
        expect(result.status === 0).toBe(enabled);
        if (enabled) expect(result.mode).toBe("controlled");
        else expect(result.mode).not.toBe("legacy");
        expect(effectTrace(result, "push")).toEqual(
          enabled ? ["build-test"] : []
        );
        expect(effectTrace(result, "pull_request")).toEqual(
          enabled ? ["build-test"] : []
        );
      }
    }
  );
});

describe("Pages ingestion join", () => {
  it.each(["success", "failure", "cancelled", "skipped"])(
    "allows deployment only after ingestion %s, while build preparation remains parallel",
    (result) => {
      expect(dependencies(workflow.jobs["build-test"])).toEqual([
        "publisher-mode",
      ]);
      expect(
        condition(workflow.jobs["build-test"], "legacy", "push", result)
      ).toBe(true);
      expect(
        condition(workflow.jobs["build-test"], "controlled", "push", result)
      ).toBe(true);
      expect(condition(workflow.jobs.deploy, "legacy", "push", result)).toBe(
        result === "success"
      );
      expect(
        condition(workflow.jobs.deploy, "controlled", "push", result)
      ).toBe(false);
    }
  );
});

it("keeps every effective controlled-mode job read-only and excludes the Pages-write configuration role", () => {
  const result = runGate("enabled", "true");
  expect(result).toEqual({ status: 0, mode: "controlled" });
  for (const job of Object.values(workflow.jobs)) {
    if (job.if && job.if !== "always()" && !condition(job, result.mode, "push"))
      continue;
    const permissions = job.permissions ?? workflow.permissions;
    expect(Object.values(permissions).every((value) => value === "read")).toBe(
      true
    );
  }
});
