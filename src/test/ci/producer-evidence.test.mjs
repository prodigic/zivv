import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkoutObservation,
  inspectProducerRecord,
  parseProducerArguments,
  producerPolicies,
} from "../../../scripts/inspect-ci-producer.mjs";
const id = (n) => n.toString(16).repeat(40);
// Synthetic fixtures exercise shape and refusal only; they are not CI attestations.
function fixture(kind = "test") {
  const expected = {
    runId: 41,
    attempt: 1,
    jobId: 100,
    kind,
    head: id(1),
    base: id(2),
    checkout: id(3),
    candidate: id(4),
  };
  const policy = producerPolicies[kind];
  const run = {
    id: 41,
    run_attempt: 1,
    workflow_id: policy.id,
    path: policy.path,
    event: "pull_request",
    head_sha: expected.head,
    status: "completed",
    conclusion: "success",
    repository: { full_name: "prodigic/zivv", id: 1039315016 },
    head_repository: { full_name: "prodigic/zivv", id: 1039315016 },
  };
  const jobs = policy.jobs.map((name, i) => ({
    id: 100 + i,
    name,
    run_id: 41,
    run_attempt: 1,
    status: "completed",
    conclusion: kind === "pages" && name === "deploy" ? "skipped" : "success",
  }));
  expected.jobId = jobs.find((j) => !policy.nonCheckout.includes(j.name)).id;
  const record = {
    latest: structuredClone(run),
    attempt: structuredClone(run),
    jobs: { total_count: jobs.length, jobs },
    producingCommit: {
      sha: expected.checkout,
      tree: { sha: id(5) },
      parents: [{ sha: expected.base }, { sha: expected.head }],
    },
    candidateCommit: { sha: expected.candidate, tree: { sha: id(5) } },
    tree: {
      sha: id(5),
      truncated: false,
      tree: [
        {
          path: policy.path,
          sha: policy.blobs[0],
          mode: "100644",
          type: "blob",
        },
        ...[
          "package.json",
          "package-lock.json",
          "vitest.ingestion.config.ts",
          "src/test/fixture.test.ts",
        ].map((path) => ({ path, sha: id(6), mode: "100644", type: "blob" })),
      ],
    },
    log: `2026-12-31T01:00:00.000Z [command]/usr/bin/git log -1 --format=%H\n2026-12-31T01:00:00.001Z ${expected.checkout}\n`,
  };
  return { expected, record };
}
test("different commit identities with the identical full tree stay diagnostic only", () => {
  const { expected, record } = fixture(),
    result = inspectProducerRecord(expected, record);
  assert.equal(result.sameCommit, false);
  assert.equal(result.sameTree, true);
  assert.equal(result.requiredJobsObserved, 13);
  assert.equal(result.checkoutJobsObserved, 1);
  assert.equal(result.recordOriginVerified, false);
  assert.equal(result.checkoutAttestationVerified, false);
  assert.equal(result.mayReuseTests, false);
  assert.equal(result.fullTestsRequired, true);
  assert(result.remainingProof.length >= 5);
});
test("accepts exact same commit/tree without conferring reuse authority", () => {
  const { expected, record } = fixture();
  expected.candidate = expected.checkout;
  record.candidateCommit.sha = expected.checkout;
  const r = inspectProducerRecord(expected, record);
  assert.equal(r.sameCommit, true);
  assert.equal(r.mayReuseTests, false);
});
test("Pages PR deploy skip is explicit; required execution jobs may never skip", () => {
  const { expected, record } = fixture("pages");
  assert.equal(inspectProducerRecord(expected, record).requiredJobsObserved, 9);
  record.jobs.jobs.find((j) => j.name.includes("core-1")).conclusion =
    "skipped";
  assert.throws(
    () => inspectProducerRecord(expected, record),
    /PRODUCER_JOBS_MISMATCH/
  );
});
for (const [name, change, error] of [
  [
    "same advertised head with changed intended base",
    (e) => (e.base = id(7)),
    "COMMIT",
  ],
  [
    "same advertised head with different checked-out tree",
    (_, r) => (r.producingCommit.tree.sha = id(7)),
    "TREE",
  ],
  [
    "candidate tree mismatch",
    (_, r) => (r.candidateCommit.tree.sha = id(7)),
    "TREE",
  ],
  [
    "stale successful attempt superseded by later attempt",
    (_, r) => (r.latest.run_attempt = 2),
    "RUN",
  ],
  ["failed run", (_, r) => (r.attempt.conclusion = "failure"), "RUN"],
  ["cancelled run", (_, r) => (r.latest.conclusion = "cancelled"), "RUN"],
  ["running run", (_, r) => (r.latest.status = "in_progress"), "RUN"],
  ["wrong workflow identity", (_, r) => (r.latest.workflow_id = 9), "RUN"],
  [
    "foreign repository",
    (_, r) => (r.latest.repository.full_name = "other/repo"),
    "RUN",
  ],
  ["fork head", (_, r) => (r.latest.head_repository.id = 9), "RUN"],
  ["different advertised head", (_, r) => (r.latest.head_sha = id(7)), "RUN"],
  [
    "missing successful job",
    (_, r) => {
      r.jobs.jobs.pop();
      r.jobs.total_count--;
    },
    "JOBS",
  ],
  ["failed job", (_, r) => (r.jobs.jobs[0].conclusion = "failure"), "JOBS"],
  [
    "cancelled job",
    (_, r) => (r.jobs.jobs[0].conclusion = "cancelled"),
    "JOBS",
  ],
  ["wrong job attempt", (_, r) => (r.jobs.jobs[0].run_attempt = 2), "JOBS"],
  [
    "duplicate job name",
    (_, r) => (r.jobs.jobs[1].name = r.jobs.jobs[0].name),
    "JOBS",
  ],
  ["truncated jobs page", (_, r) => r.jobs.total_count++, "JOBS"],
  ["missing selected job", (e) => (e.jobId = 999), "JOB"],
  ["ambiguous checkout logs", (_, r) => (r.log += r.log), "CHECKOUT"],
  ["missing checkout logs", (_, r) => (r.log = "none"), "CHECKOUT"],
  [
    "wrong observed checkout",
    (_, r) => (r.log = r.log.replaceAll(id(3), id(7))),
    "CHECKOUT",
  ],
  ["truncated recursive tree", (_, r) => (r.tree.truncated = true), "TREE"],
  ["wrong recursive tree", (_, r) => (r.tree.sha = id(7)), "TREE"],
  [
    "unreviewed immutable workflow",
    (_, r) => (r.tree.tree[0].sha = id(7)),
    "WORKFLOW",
  ],
  [
    "submodule input",
    (_, r) =>
      r.tree.tree.push({
        path: "external",
        mode: "160000",
        type: "commit",
        sha: id(7),
      }),
    "INPUT",
  ],
  [
    "symlink input",
    (_, r) =>
      r.tree.tree.push({
        path: "linked",
        mode: "120000",
        type: "blob",
        sha: id(7),
      }),
    "INPUT",
  ],
  [
    "invalid traversal input",
    (_, r) =>
      r.tree.tree.push({
        path: "../escape",
        mode: "100644",
        type: "blob",
        sha: id(7),
      }),
    "TREE",
  ],
])
  test("refuses " + name, () => {
    const { expected, record } = fixture();
    change(expected, record);
    assert.throws(
      () => inspectProducerRecord(expected, record),
      new RegExp(error)
    );
  });
test("records immutable dependency/test/config changes in the complete input digest", () => {
  const a = fixture(),
    b = fixture();
  b.record.tree.tree.find((f) => f.path === "package-lock.json").sha = id(7);
  // These are synthetic API records: changing both claims cannot establish origin.
  const x = inspectProducerRecord(a.expected, a.record),
    y = inspectProducerRecord(b.expected, b.record);
  assert.notEqual(x.nonDataInputsSha256, y.nonDataInputsSha256);
  assert.equal(y.recordOriginVerified, false);
});
test("literal single checkout observation cannot become a producer attestation", () => {
  const { record } = fixture();
  assert.equal(checkoutObservation(record.log), id(3));
  assert.throws(
    () => checkoutObservation(record.log + record.log),
    /AMBIGUOUS/
  );
});
test("CLI parser requires exact explicit tuple and refuses unknown/missing/duplicate inputs before I/O", () => {
  const args = [
    "--run",
    "41",
    "--attempt",
    "1",
    "--job",
    "100",
    "--kind",
    "test",
    "--head",
    id(1),
    "--base",
    id(2),
    "--checkout",
    id(3),
    "--candidate",
    id(4),
  ];
  assert.equal(parseProducerArguments(args).runId, 41);
  for (const bad of [
    [],
    args.slice(2),
    [...args, "--run", "42"],
    [...args, "--latest", "true"],
    args.map((x) => (x === "41" ? "../evil" : x)),
  ])
    assert.throws(() => parseProducerArguments(bad), /INVALID_PRODUCER/);
});

test("closed reviewed policy cannot be changed by a caller", () => {
  assert.throws(
    () => producerPolicies.test.blobs.push("unreviewed"),
    TypeError
  );
  assert.throws(() => producerPolicies.test.jobs.pop(), TypeError);
  assert.throws(() => (producerPolicies.test.id = 1), TypeError);
});
