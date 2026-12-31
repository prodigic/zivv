import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  runContext,
  sealArchive,
  verifyArchive,
  verifySummary,
  summaryJobs,
} from "../../../scripts/same-run-pages-proof.mjs";
const require = createRequire(import.meta.url),
  yaml = createRequire(require.resolve("eslint/package.json"))("js-yaml");
const repo = fileURLToPath(new URL("../../../", import.meta.url));
const load = (name) =>
  yaml.load(readFileSync(join(repo, ".github/workflows", name), "utf8"));
function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), "zivv-same-run-"));
  const git = (args) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  try {
    mkdirSync(join(root, "hooks"));
    git(["init", "-q"]);
    writeFileSync(join(root, "source.txt"), "source\n");
    git(["add", "source.txt"]);
    git([
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=" + join(root, "hooks"),
      "commit",
      "-qm",
      "fixture",
    ]);
    const env = {
      GITHUB_SHA: git(["rev-parse", "HEAD"]),
      GITHUB_RUN_ID: "101",
      GITHUB_RUN_ATTEMPT: "1",
      GITHUB_EVENT_NAME: "push",
      GITHUB_REF: "refs/heads/main",
    };
    const context = runContext(env),
      archive = join(root, "archive.tar"),
      directory = join(root, "download");
    mkdirSync(directory);
    writeFileSync(archive, "fixture archive bytes");
    writeFileSync(join(directory, "artifact.tar"), "fixture archive bytes");
    const binding = sealArchive(root, archive, "501", context);
    return run({ root, env, context, archive, directory, binding, git });
  } finally {
    if (!resolve(root).startsWith(resolve(tmpdir(), "zivv-same-run-")))
      throw Error("UNSAFE_FIXTURE_CLEANUP");
    rmSync(root, { recursive: true, force: true });
  }
}
function needs(context, tree, mode = "legacy") {
  const n = Object.fromEntries(
    summaryJobs.map((k) => [k, { result: "success", outputs: {} }])
  );
  const source = {
    source_commit: context.sourceCommit,
    source_tree: tree,
    run_id: context.runId,
    run_attempt: context.runAttempt,
    event: context.event,
    ref: context.ref,
  };
  n["publisher-mode"].outputs.mode = mode;
  n["build-test"].outputs = {
    ...source,
    artifact_id: "501",
    producer_artifact_id: "502",
    artifact_name: `github-pages-${context.runId}-${context.runAttempt}`,
    archive_sha256: "a".repeat(64),
  };
  if (mode === "controlled") n["pages-configuration"].result = "skipped";
  n["artifact-check"] =
    mode === "controlled"
      ? { result: "skipped", outputs: {} }
      : {
          result: "success",
          outputs: {
            ...source,
            verified: "true",
            artifact_id: "501",
            artifact_name: `github-pages-${context.runId}-${context.runAttempt}`,
            archive_sha256: "a".repeat(64),
          },
        };
  return n;
}
test("seals and verifies only the same source/run/attempt/artifact archive", () =>
  fixture((f) => {
    const p = verifyArchive(f.root, f.directory, f.binding, "501", f.context);
    assert.equal(p.verified, "true");
    assert.equal(p.source_commit, f.context.sourceCommit);
    mkdirSync(join(f.directory, f.binding.artifactName));
    writeFileSync(
      join(f.directory, f.binding.artifactName, "artifact.tar"),
      readFileSync(f.archive)
    );
    rmSync(join(f.directory, "artifact.tar"));
    assert.equal(
      verifyArchive(f.root, f.directory, f.binding, "501", f.context)
        .artifact_id,
      "501"
    );
  }));
for (const [name, mutate] of [
  ["wrong SHA", (f) => (f.binding.sourceCommit = "b".repeat(40))],
  ["wrong tree", (f) => (f.binding.sourceTree = "b".repeat(40))],
  ["wrong run", (f) => (f.binding.runId = "102")],
  ["wrong attempt", (f) => (f.binding.runAttempt = "2")],
  ["wrong event", (f) => (f.binding.event = "pull_request")],
  ["wrong ref", (f) => (f.binding.ref = "refs/heads/develop")],
  ["wrong artifact ID", (f) => (f.binding.artifactId = "502")],
  ["wrong artifact name", (f) => (f.binding.artifactName = "github-pages-old")],
  ["wrong digest", (f) => (f.binding.archiveSha256 = "b".repeat(64))],
  [
    "changed artifact bytes",
    (f) => writeFileSync(join(f.directory, "artifact.tar"), "wrong bytes"),
  ],
  ["missing artifact", (f) => rmSync(join(f.directory, "artifact.tar"))],
  [
    "extra payload",
    (f) => writeFileSync(join(f.directory, "extra"), "unexpected"),
  ],
  ["extra binding field", (f) => (f.binding.extra = "unexpected")],
  [
    "dirty checkout",
    (f) => writeFileSync(join(f.root, "source.txt"), "modified"),
  ],
])
  test("artifact proof refuses " + name, () =>
    fixture((f) => {
      mutate(f);
      assert.throws(() =>
        verifyArchive(f.root, f.directory, f.binding, "501", f.context)
      );
    })
  );
test("rejects a symlink payload", () =>
  fixture((f) => {
    rmSync(join(f.directory, "artifact.tar"));
    if (process.platform === "win32") {
      const target = join(f.root, "junction-target");
      mkdirSync(target);
      symlinkSync(target, join(f.directory, "artifact.tar"), "junction");
    } else symlinkSync(f.archive, join(f.directory, "artifact.tar"), "file");
    assert.throws(() =>
      verifyArchive(f.root, f.directory, f.binding, "501", f.context)
    );
  }));
test("legacy and controlled modes have explicit complete summary requirements", () =>
  fixture((f) => {
    for (const mode of ["legacy", "controlled"])
      assert.equal(
        verifySummary(
          needs(f.context, f.binding.sourceTree, mode),
          mode,
          f.context
        ).verified,
        "true"
      );
  }));
for (const key of summaryJobs)
  for (const result of ["failure", "cancelled", "skipped"])
    test("summary blocks " + key + "=" + result, () =>
      fixture((f) => {
        const n = needs(f.context, f.binding.sourceTree);
        n[key].result = result;
        assert.throws(() => verifySummary(n, "legacy", f.context));
      })
    );
for (const [name, mutate] of [
  [
    "missing producer proof",
    (n) => delete n["build-test"].outputs.producer_artifact_id,
  ],
  [
    "same producer and Pages ID",
    (n) => (n["build-test"].outputs.producer_artifact_id = "501"),
  ],
  ["missing required result", (n) => delete n["ingestion-tests"]],
  ["missing publisher mode", (n) => delete n["publisher-mode"].outputs.mode],
  [
    "inconsistent publisher mode",
    (n) => (n["publisher-mode"].outputs.mode = "controlled"),
  ],
  [
    "missing artifact verification",
    (n) => delete n["artifact-check"].outputs.verified,
  ],
  [
    "wrong summary source",
    (n) => (n["build-test"].outputs.source_commit = "b".repeat(40)),
  ],
  [
    "wrong summary attempt",
    (n) => (n["artifact-check"].outputs.run_attempt = "2"),
  ],
  [
    "wrong artifact identity",
    (n) => (n["artifact-check"].outputs.artifact_id = "999"),
  ],
  [
    "wrong artifact hash",
    (n) => (n["artifact-check"].outputs.archive_sha256 = "b".repeat(64)),
  ],
])
  test("summary refuses " + name, () =>
    fixture((f) => {
      const n = needs(f.context, f.binding.sourceTree);
      mutate(n);
      assert.throws(() => verifySummary(n, "legacy", f.context));
    })
  );
test("actual CLI emits runner outputs and fails a wrong event without network effects", () =>
  fixture((f) => {
    const script = join(repo, "scripts/same-run-pages-proof.mjs"),
      output = join(f.root, "outputs");
    const invoke = (env) =>
      spawnSync(process.execPath, [script, "source"], {
        cwd: f.root,
        encoding: "utf8",
        windowsHide: true,
        env: { ...process.env, ...f.env, ...env, GITHUB_OUTPUT: output },
      });
    assert.equal(invoke({}).status, 0);
    assert(
      readFileSync(output, "utf8").includes(
        "source_commit=" + f.context.sourceCommit
      )
    );
    assert.notEqual(invoke({ GITHUB_EVENT_NAME: "workflow_run" }).status, 0);
  }));
test("canonical automatic DAG conserves validation and manual snapshots with ten partitions once", () => {
  const candidate = load("deploy.yml"),
    old = load("test.yml");
  assert.deepEqual(candidate.on, {
    push: { branches: ["main", "develop"] },
    pull_request: null,
  });
  assert.deepEqual(Object.keys(old.on), ["workflow_dispatch"]);
  assert.equal(old.on.workflow_dispatch.inputs.update_snapshots.default, false);
  assert(
    !Object.values(old.jobs).some((j) =>
      j.steps.some((s) =>
        /configure-pages|upload-pages-artifact|deploy-pages/.test(s.uses ?? "")
      )
    )
  );
  for (const job of [
    "unit-tests",
    "e2e-tests",
    "performance-tests",
    "lint-and-format",
    "ingestion-tests",
    "workflow-validation",
  ]) {
    const normalized = structuredClone(candidate.jobs[job]);
    for (const step of normalized.steps)
      if (step.uses?.startsWith("actions/checkout@")) {
        assert.equal(step.with.ref, "${{ github.sha }}");
        delete step.with.ref;
        if (!Object.keys(step.with).length) delete step.with;
      }
    if (job === "e2e-tests") {
      assert.equal(
        normalized.steps.find((s) => s.name === "Run E2E tests").run,
        "npm run test:e2e"
      );
      assert.equal(
        normalized.steps.find(
          (s) => s.name === "Restrict snapshot subset to explicit manual review"
        ).env.SNAPSHOT_REVIEW,
        "false"
      );
      assert(
        !normalized.steps.some(
          (s) => s.name === "Upload Linux screenshots for review"
        )
      );
      normalized.steps = normalized.steps.filter(
        (s) => s.name !== "Restrict snapshot subset to explicit manual review"
      );
      normalized.steps.find((s) => s.name === "Run E2E tests").run = old.jobs[
        job
      ].steps.find((s) => s.name === "Run E2E tests").run;
      normalized.steps.push(
        old.jobs[job].steps.find(
          (s) => s.name === "Upload Linux screenshots for review"
        )
      );
    }
    assert.deepEqual(normalized, old.jobs[job]);
  }
  assert.deepEqual(
    candidate.jobs["ingestion-tests"].strategy.matrix.partition,
    [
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
    ]
  );
  assert.equal(
    Object.values(candidate.jobs).filter((j) => j.strategy?.matrix?.partition)
      .length,
    1
  );
  assert.deepEqual(candidate.jobs["publisher-mode"], {
    "runs-on": "ubuntu-24.04",
    permissions: { contents: "read" },
    outputs: { mode: "${{ steps.mode.outputs.mode }}" },
    env: {
      ZIVV_CONTROLLED_PUBLISHING: "${{ vars.ZIVV_CONTROLLED_PUBLISHING }}",
      ZIVV_MANUAL_PUBLISHER_JOINED: "${{ vars.ZIVV_MANUAL_PUBLISHER_JOINED }}",
    },
    steps: [
      {
        name: "Select the publication mode",
        id: "mode",
        shell: "bash",
        run: "case \"${ZIVV_CONTROLLED_PUBLISHING:-}:${ZIVV_MANUAL_PUBLISHER_JOINED:-}\" in\n  :|:false|disabled:|disabled:false)\n    printf 'mode=legacy\\n' >> \"$GITHUB_OUTPUT\"\n    echo 'Legacy publication is active.'\n    ;;\n  enabled:true)\n    printf 'mode=controlled\\n' >> \"$GITHUB_OUTPUT\"\n    echo 'Controlled publication is active; legacy Pages effects are skipped.'\n    ;;\n  *)\n    echo '::error::Publisher flags are inconsistent; legacy Pages publication is blocked.' >&2\n    exit 1\n    ;;\nesac\n",
      },
    ],
  });
  assert.deepEqual(
    [...candidate.jobs["test-summary"].needs].sort(),
    [...summaryJobs].sort()
  );
  assert.equal(candidate.jobs["test-summary"].if, "always()");
  const build = candidate.jobs["build-test"];
  assert.deepEqual(build.permissions, { contents: "read" });
  const configuration = candidate.jobs["pages-configuration"];
  assert.deepEqual(configuration.permissions, {
    contents: "read",
    pages: "write",
  });
  assert.equal(
    configuration.if,
    "needs.publisher-mode.result == 'success' && needs.publisher-mode.outputs.mode == 'legacy'"
  );
  assert.deepEqual(configuration.steps, [
    { name: "Setup Pages", uses: "actions/configure-pages@v5" },
  ]);
  assert.equal(build.needs, "publisher-mode");
  assert(!build.needs.includes("ingestion"));
  assert.equal(
    build.steps.find((s) => s.name === "Build").run,
    'echo "Node version: $(node -v)"\necho "NPM version: $(npm -v)"\necho "Checking vite binary..."\nls -la node_modules/.bin/vite || true\nif [ "${{ github.ref }}" = "refs/heads/main" ]; then\n  NODE_ENV=production ./node_modules/.bin/vite build\nelse\n  ./node_modules/.bin/tsc -b && NODE_ENV=production ./node_modules/.bin/vite build\nfi\n'
  );
  for (const step of build.steps)
    if (/configure-pages|upload-pages-artifact/.test(step.uses ?? ""))
      assert.equal(step.if, "needs.publisher-mode.outputs.mode == 'legacy'");
  assert(
    !build.steps.some(
      (s) =>
        s.run === "npm run test:run" ||
        s.run === "npm run lint" ||
        s.run === "npm run format:check"
    )
  );
  assert.deepEqual(candidate.jobs.deploy.permissions, {
    contents: "read",
    pages: "write",
    "id-token": "write",
  });
  assert.deepEqual(candidate.jobs.deploy.concurrency, {
    group: "pages",
    "cancel-in-progress": false,
  });
  const producerUpload = build.steps.find(
    (s) => s.name === "Upload producer proof"
  );
  assert.equal(
    producerUpload.with.name,
    "pages-proof-${{ github.run_id }}-${{ github.run_attempt }}"
  );
  assert.equal(
    producerUpload.if,
    "needs.publisher-mode.outputs.mode == 'legacy'"
  );
  assert.equal(producerUpload.with["if-no-files-found"], "error");
  const download = candidate.jobs["artifact-check"].steps.find((s) =>
    s.uses?.startsWith("actions/download-artifact@")
  );
  assert.equal(
    download.with["artifact-ids"],
    "${{ needs.build-test.outputs.artifact_id }}"
  );
  assert.equal(download.with["run-id"], undefined);
  assert.equal(download.with["github-token"], undefined);
  assert.equal(
    candidate.jobs.deploy.steps[0].with.artifact_name,
    "${{ needs.build-test.outputs.artifact_name }}"
  );
  assert.equal(
    build.steps.find((s) => s.id === "upload").with.name,
    "github-pages-${{ github.run_id }}-${{ github.run_attempt }}"
  );
  assert(
    candidate.concurrency.group.includes("github.ref == 'refs/heads/main'")
  );
  const gate = candidate.jobs.deploy.if;
  for (const clause of [
    "needs.test-summary.result == 'success'",
    "needs.artifact-check.result == 'success'",
    "needs.test-summary.outputs.verified == 'true'",
    "needs.test-summary.outputs.source_commit == github.sha",
    "needs.test-summary.outputs.run_id == github.run_id",
    "needs.test-summary.outputs.run_attempt == github.run_attempt",
    "github.ref == 'refs/heads/main'",
    "github.event_name == 'push'",
  ])
    assert(gate.includes(clause), clause);
  assert.deepEqual(candidate.permissions, { contents: "read" });
});

function deployCondition(overrides = {}) {
  const expression = load("deploy.yml").jobs.deploy.if;
  const values = {
    "needs.publisher-mode.result": "success",
    "needs.pages-configuration.result": "success",
    "needs.publisher-mode.outputs.mode": "legacy",
    "needs.build-test.result": "success",
    "needs.artifact-check.result": "success",
    "needs.test-summary.result": "success",
    "needs.test-summary.outputs.verified": "true",
    "needs.test-summary.outputs.source_commit": "sha",
    "github.sha": "sha",
    "needs.test-summary.outputs.run_id": "101",
    "github.run_id": "101",
    "needs.test-summary.outputs.run_attempt": "1",
    "github.run_attempt": "1",
    "github.ref": "refs/heads/main",
    "github.event_name": "push",
    ...overrides,
  };
  return expression.split(/\s*&&\s*/).every((term) => {
    const m = /^([\w.-]+)\s*(==|!=)\s*(?:'([^']*)'|(true)|([\w.-]+))$/.exec(
      term
    );
    assert(m, "Unknown deployment expression " + term);
    assert(Object.hasOwn(values, m[1]));
    const right = m[3] ?? (m[4] ? true : values[m[5]]);
    if (m[5]) assert(Object.hasOwn(values, m[5]));
    return m[2] === "==" ? values[m[1]] === right : values[m[1]] !== right;
  });
}
test("actual deploy expression accepts only the full same-run main-push proof", () =>
  assert.equal(deployCondition(), true));
for (const [key, value] of [
  ...["failure", "skipped", "cancelled", undefined].map((v) => [
    "needs.test-summary.result",
    v,
  ]),
  ["needs.test-summary.outputs.verified", undefined],
  ["needs.test-summary.outputs.source_commit", "other"],
  ["needs.test-summary.outputs.run_id", "102"],
  ["needs.test-summary.outputs.run_attempt", "2"],
  ["needs.artifact-check.result", "failure"],
  ["needs.pages-configuration.result", "failure"],
  ["needs.build-test.result", "skipped"],
  ["needs.publisher-mode.outputs.mode", "controlled"],
  ["needs.publisher-mode.result", "failure"],
  ["github.event_name", "pull_request"],
  ["github.event_name", "workflow_run"],
  ["github.ref", "refs/heads/develop"],
  ["github.event_name", "workflow_dispatch"],
])
  test("actual deploy gate rejects " + key + "=" + value, () =>
    assert.equal(deployCondition({ [key]: value }), false)
  );
test("snapshot-only automatic input is rejected by the actual workflow shell", () => {
  const step = load("deploy.yml").jobs["e2e-tests"].steps.find(
    (s) => s.name === "Restrict snapshot subset to explicit manual review"
  );
  assert.equal(step.if, undefined);
  assert.equal(step["continue-on-error"], undefined);
  const bash =
    process.platform === "win32"
      ? "C:/Program Files/Git/bin/bash.exe"
      : "/bin/bash";
  for (const [flag, event, expected] of [
    ["true", "push", 1],
    ["true", "pull_request", 1],
    ["true", "workflow_dispatch", 0],
    ["false", "push", 0],
  ]) {
    const r = spawnSync(bash, ["-e", "-o", "pipefail", "-c", step.run], {
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, SNAPSHOT_REVIEW: flag, SOURCE_EVENT: event },
    });
    assert.equal(r.status, expected, r.stderr);
  }
});

test("actual seal CLI emits a durable exact producer record and refuses overwrite or controlled mode", () =>
  fixture((f) => {
    const script = join(repo, "scripts/same-run-pages-proof.mjs"),
      proof = join(f.root, "producer.json");
    const invoke = (mode) =>
      spawnSync(
        process.execPath,
        [script, "seal", "--archive", f.archive, "--artifact-id", "501"],
        {
          cwd: f.root,
          encoding: "utf8",
          windowsHide: true,
          env: {
            ...process.env,
            ...f.env,
            GITHUB_OUTPUT: "",
            PAGES_PROOF_FILE: proof,
            PAGES_PUBLISHER_MODE: mode,
          },
        }
      );
    assert.notEqual(invoke("controlled").status, 0);
    assert.equal(invoke("legacy").status, 0);
    const record = JSON.parse(readFileSync(proof, "utf8"));
    assert.deepEqual(record, {
      schemaVersion: 1,
      kind: "same-run-pages",
      publisherMode: "legacy",
      binding: f.binding,
    });
    assert.notEqual(invoke("legacy").status, 0);
  }));
