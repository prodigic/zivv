#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyReleaseTrees } from "./audit-data-release.mjs";

const repository = "prodigic/zivv",
  repositoryId = 1039315016;
const sha = (value) =>
  typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const fail = (code) => {
  throw Error(code);
};
const parts = [
  "native-1",
  "native-2",
  "native-3",
  "native-4",
  "core-1",
  "core-2",
];
// Closed reviewed historical policies only. New workflow blobs require review.
export const producerPolicies = {
  test: {
    id: 222933469,
    path: ".github/workflows/test.yml",
    blobs: [
      "ccd04814381ab977e6c21b35999452771feab110",
      "f3c4430e26817230524014ec3f5ce7606e21d3ba",
    ],
    jobs: [
      "Unit & Component Tests",
      "E2E Tests",
      "Performance Tests",
      "Lint and Format Check",
      "Build Test",
      "Workflow Validation",
      "Test Summary",
      ...parts.map((p) => `Ingestion Tests (${p})`),
    ],
    nonCheckout: ["Test Summary"],
  },
  pages: {
    id: 182305523,
    path: ".github/workflows/deploy.yml",
    blobs: ["71d3bd7180d457d1e3387cbab5e93ee2901a1746"],
    jobs: [
      "publisher-mode",
      "build",
      "deploy",
      ...parts.map((p) => `Pages ingestion checks (${p})`),
    ],
    nonCheckout: ["publisher-mode", "deploy"],
  },
};
for (const policy of Object.values(producerPolicies)) {
  for (const key of ["blobs", "jobs", "nonCheckout"])
    Object.freeze(policy[key]);
  Object.freeze(policy);
}
Object.freeze(producerPolicies);
function expectation(value) {
  if (
    !value ||
    !positive(value.runId) ||
    !positive(value.attempt) ||
    !positive(value.jobId) ||
    !Object.hasOwn(producerPolicies, value.kind) ||
    ![value.head, value.base, value.checkout, value.candidate].every(sha)
  )
    fail("INVALID_PRODUCER_EXPECTATION");
  return producerPolicies[value.kind];
}
/** A log hint is deliberately NOT promoted to a checkout attestation. */
export function checkoutObservation(log) {
  if (typeof log !== "string" || Buffer.byteLength(log) > 4 * 1024 * 1024)
    fail("INVALID_PRODUCER_LOG");
  const text = log
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/\^\[\[[0-9;]*m/g, "");
  const stamp = "\\d{4}-\\d{2}-\\d{2}T[0-9:.]+Z";
  const matches = [
    ...text.matchAll(
      new RegExp(
        "^" +
          stamp +
          " \\[command\\]/usr/bin/git log -1 --format=%H\\r?\\n" +
          stamp +
          " ([a-f0-9]{40})(?:\\r?$)",
        "gm"
      )
    ),
  ];
  if (matches.length !== 1) fail("AMBIGUOUS_PRODUCER_CHECKOUT");
  return matches[0][1];
}
function inspectEnvelope(expected, record) {
  const policy = expectation(expected);
  if (!record || typeof record !== "object") fail("MISSING_PRODUCER_EVIDENCE");
  for (const run of [record.latest, record.attempt]) {
    if (
      !run ||
      run.id !== expected.runId ||
      run.run_attempt !== expected.attempt ||
      run.workflow_id !== policy.id ||
      run.path !== policy.path ||
      run.event !== "pull_request" ||
      run.head_sha !== expected.head ||
      run.status !== "completed" ||
      run.conclusion !== "success" ||
      run.repository?.full_name !== repository ||
      run.repository?.id !== repositoryId ||
      run.head_repository?.full_name !== repository ||
      run.head_repository?.id !== repositoryId
    )
      fail("PRODUCER_RUN_MISMATCH");
  }
  const jobs = record.jobs?.jobs;
  if (
    !Array.isArray(jobs) ||
    record.jobs.total_count !== jobs.length ||
    jobs.length !== policy.jobs.length ||
    new Set(jobs.map((j) => j?.id)).size !== jobs.length ||
    new Set(jobs.map((j) => j?.name)).size !== jobs.length ||
    jobs.some(
      (j) =>
        !positive(j?.id) ||
        j.run_id !== expected.runId ||
        j.run_attempt !== expected.attempt ||
        !policy.jobs.includes(j.name) ||
        j.status !== "completed" ||
        j.conclusion !==
          (expected.kind === "pages" && j.name === "deploy"
            ? "skipped"
            : "success")
    )
  )
    fail("PRODUCER_JOBS_MISMATCH");
  const selected = jobs.find((j) => j.id === expected.jobId);
  if (!selected || policy.nonCheckout.includes(selected.name))
    fail("INVALID_PRODUCER_JOB");
  return { policy, selected, jobs };
}
/** Pure structural diagnostic. Caller-provided records never establish origin or authority. */
export function inspectProducerRecord(expected, record) {
  const { policy, selected, jobs } = inspectEnvelope(expected, record);
  const producing = record.producingCommit,
    candidate = record.candidateCommit;
  if (
    !producing ||
    producing.sha !== expected.checkout ||
    !sha(producing.tree?.sha) ||
    !Array.isArray(producing.parents) ||
    producing.parents.length !== 2 ||
    producing.parents[0]?.sha !== expected.base ||
    producing.parents[1]?.sha !== expected.head ||
    !candidate ||
    candidate.sha !== expected.candidate ||
    !sha(candidate.tree?.sha)
  )
    fail("PRODUCER_COMMIT_MISMATCH");
  if (checkoutObservation(record.log) !== expected.checkout)
    fail("PRODUCER_CHECKOUT_MISMATCH");
  if (producing.tree.sha !== candidate.tree.sha) fail("PRODUCER_TREE_MISMATCH");
  const tree = record.tree;
  if (
    !tree ||
    tree.sha !== producing.tree.sha ||
    tree.truncated !== false ||
    !Array.isArray(tree.tree) ||
    !tree.tree.length
  )
    fail("PRODUCER_TREE_INCOMPLETE");
  const files = [];
  for (const item of tree.tree) {
    if (!item || !sha(item.sha) || typeof item.path !== "string")
      fail("INVALID_PRODUCER_TREE");
    if (item.type === "tree" && item.mode === "040000") continue;
    if (item.type !== "blob" || !["100644", "100755"].includes(item.mode))
      fail("EXTERNAL_PRODUCER_INPUT");
    files.push({
      path: item.path,
      mode: item.mode,
      type: item.type,
      oid: item.sha,
    });
  }
  const audit = classifyReleaseTrees(files, files);
  const workflow = files.find((f) => f.path === policy.path);
  if (
    !workflow ||
    workflow.mode !== "100644" ||
    !policy.blobs.includes(workflow.oid)
  )
    fail("UNREVIEWED_PRODUCER_WORKFLOW");
  return {
    schemaVersion: 1,
    status: "structurally-consistent-diagnostic",
    recordOriginVerified: false,
    mayReuseTests: false,
    fullTestsRequired: true,
    checkoutAttestationVerified: false,
    runId: expected.runId,
    attempt: expected.attempt,
    workflowId: policy.id,
    workflowPath: policy.path,
    workflowBlob: workflow.oid,
    jobId: selected.id,
    jobName: selected.name,
    requiredJobsObserved: jobs.length,
    checkoutJobsObserved: 1,
    checkoutJobsRequired: policy.jobs.length - policy.nonCheckout.length,
    advertisedHead: expected.head,
    pinnedBase: expected.base,
    observedCheckout: expected.checkout,
    checkoutTree: producing.tree.sha,
    candidateCommit: expected.candidate,
    candidateTree: candidate.tree.sha,
    sameCommit: expected.checkout === expected.candidate,
    sameTree: true,
    nonDataInputsSha256: audit.headInputsSha256,
    trackedFiles: files.length,
    remainingProof: [
      "trusted producer checkout attestation for every executing job",
      "current intended base and policy freshness at consumption",
      "resolved external action/tool/environment inputs",
      "complete deterministic data and artifact validation",
      "reviewed fail-closed consumer; full tests remain required",
    ],
  };
}
function github(path, log = false) {
  const env = { ...process.env, GH_HOST: "github.com" };
  delete env.GH_DEBUG;
  const result = spawnSync(
    "gh",
    [
      "api",
      "--hostname",
      "github.com",
      ...(log ? ["--allow-escape-sequences"] : []),
      "repos/" + repository + "/" + path,
    ],
    {
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
      maxBuffer: 4 * 1024 * 1024,
      env,
    }
  );
  if (result.status !== 0 || result.signal || result.error)
    fail("PRODUCER_API_FAILED");
  return log ? result.stdout : JSON.parse(result.stdout);
}
/** Official authenticated gh transport only. Logs remain hints, never attestations. */
export function observeGitHubProducer(expected) {
  expectation(expected);
  const latest = github("actions/runs/" + expected.runId);
  const attempt = github(
    `actions/runs/${expected.runId}/attempts/${expected.attempt}`
  );
  const jobs = github(
    `actions/runs/${expected.runId}/attempts/${expected.attempt}/jobs?per_page=100`
  );
  inspectEnvelope(expected, { latest, attempt, jobs });
  const producingCommit = github("git/commits/" + expected.checkout);
  const candidateCommit = github("git/commits/" + expected.candidate);
  if (!sha(producingCommit?.tree?.sha)) fail("PRODUCER_COMMIT_MISMATCH");
  const tree = github(`git/trees/${producingCommit.tree.sha}?recursive=1`);
  const log = github(`actions/jobs/${expected.jobId}/logs`, true);
  const latestAfter = github("actions/runs/" + expected.runId);
  const result = inspectProducerRecord(expected, {
    latest: latestAfter,
    attempt,
    jobs,
    producingCommit,
    candidateCommit,
    tree,
    log,
  });
  return {
    ...result,
    recordOriginVerified: true,
    origin: "github.com through existing gh api",
    checkoutAttestationVerified: false,
  };
}
export function parseProducerArguments(args) {
  const allowed = [
      "run",
      "attempt",
      "job",
      "kind",
      "head",
      "base",
      "checkout",
      "candidate",
    ],
    values = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]?.startsWith("--") ? args[i].slice(2) : null;
    if (!allowed.includes(key) || !args[i + 1] || Object.hasOwn(values, key))
      fail("INVALID_PRODUCER_ARGUMENTS");
    values[key] = args[i + 1];
  }
  if (
    Object.keys(values).length !== allowed.length ||
    ["run", "attempt", "job"].some((k) => !/^\d+$/.test(values[k]))
  )
    fail("INVALID_PRODUCER_ARGUMENTS");
  const expected = {
    runId: Number(values.run),
    attempt: Number(values.attempt),
    jobId: Number(values.job),
    kind: values.kind,
    head: values.head,
    base: values.base,
    checkout: values.checkout,
    candidate: values.candidate,
  };
  expectation(expected);
  return expected;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    console.log(
      JSON.stringify(
        observeGitHubProducer(parseProducerArguments(process.argv.slice(2)))
      )
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        error:
          error instanceof Error && /^[A-Z_]{3,80}$/.test(error.message)
            ? error.message
            : "PRODUCER_DIAGNOSTIC_FAILED",
        mayReuseTests: false,
        fullTestsRequired: true,
      })
    );
    process.exitCode = 1;
  }
}
