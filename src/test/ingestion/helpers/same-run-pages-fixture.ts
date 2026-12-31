import { zipSync, unzipSync } from "fflate";
import { sha256 } from "../../../lib/ingestion/steve-preflight.js";
import { type SameRunPagesBinding } from "../../../lib/ingestion/same-run-pages-authority.js";
/** Synthetic provider records only; never used as live publication evidence. */
export function sameRunFixture(
  binding: SameRunPagesBinding,
  pagesZip: Buffer,
  mutation = ""
) {
  const tree = "b".repeat(40),
    calls: string[] = [];
  const jobSteps: Record<string, string[]> = {
    "Unit & Component Tests": [
      "Run unit/component tests with enforced coverage",
      "Run storybook story tests",
    ],
    "E2E Tests": [
      "Restrict snapshot subset to explicit manual review",
      "Run E2E tests",
    ],
    "Performance Tests": ["Run performance tests"],
    "Lint and Format Check": [
      "Run ESLint",
      "Check Prettier formatting",
      "TypeScript type check",
    ],
    "Build Test": [
      "Bind actual checkout and workflow revision",
      "Compile ETL runtime",
      "Build",
      "Test production build",
      "Upload artifact",
      "Seal exact uploaded Pages archive",
      "Upload producer proof",
    ],
    "Workflow Validation": [
      "Audit exact data-only boundary (does not reuse tests)",
      "Validate all workflow semantics",
    ],
    "Test Summary": ["Require every same-run test and artifact gate"],
    "publisher-mode": ["Select the publication mode"],
    "Pages Configuration": ["Setup Pages"],
    "Pages Artifact Proof": [
      "Download this run and artifact ID only",
      "Verify source run attempt and archive bytes",
    ],
    deploy: ["Deploy to GitHub Pages"],
  };
  for (const p of [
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
  ])
    jobSteps["Ingestion Tests (" + p + ")"] = [
      "Run complete maintained ingestion partition",
    ];
  const run = {
    id: binding.runId,
    run_attempt: binding.runAttempt,
    head_sha: binding.sourceCommit,
    head_branch: "main",
    event: "push",
    path: ".github/workflows/deploy.yml",
    status: "completed",
    conclusion: "success",
    repository: { full_name: "prodigic/zivv" },
  };
  const jobs = Object.entries(jobSteps).map(([name, steps], index) => ({
    id: index + 10,
    name,
    run_id: binding.runId,
    run_attempt: binding.runAttempt,
    head_sha: binding.sourceCommit,
    status: "completed",
    conclusion: "success",
    steps: steps.map((name) => ({
      name,
      status: "completed",
      conclusion: "success",
    })),
  }));
  const record = {
    schemaVersion: 1,
    kind: "same-run-pages",
    publisherMode: "legacy",
    binding: {
      schemaVersion: 1,
      sourceCommit: binding.sourceCommit,
      sourceTree: tree,
      runId: String(binding.runId),
      runAttempt: String(binding.runAttempt),
      event: "push",
      ref: "refs/heads/main",
      artifactId: String(binding.artifactId),
      artifactName: "github-pages-" + binding.runId + "-" + binding.runAttempt,
      archiveSha256: sha256(Buffer.from(unzipSync(pagesZip)["artifact.tar"]!)),
    },
  };
  if (mutation === "publisher") record.publisherMode = "controlled";
  if (mutation === "tree") record.binding.sourceTree = "c".repeat(40);
  if (mutation === "record-attempt") record.binding.runAttempt = "1";
  if (mutation === "record-run") record.binding.runId = "999";
  if (mutation === "record-source")
    record.binding.sourceCommit = "c".repeat(40);
  if (mutation === "record-ref") record.binding.ref = "refs/heads/develop";
  if (mutation === "record-event") record.binding.event = "pull_request";
  if (mutation === "archive-hash")
    record.binding.archiveSha256 = "c".repeat(64);
  const proofZip = Buffer.from(
    zipSync({
      "producer.json": Buffer.from(JSON.stringify(record)),
      ...(mutation === "extra-file" ? { extra: Buffer.from("extra") } : {}),
    })
  );
  const proofId = 801;
  const metadata = (id: number, zip: Buffer, name: string) => ({
    id,
    name,
    expired: false,
    digest: "sha256:" + sha256(zip),
    size_in_bytes: zip.length,
    workflow_run: {
      id: binding.runId,
      head_sha: binding.sourceCommit,
      head_branch: "main",
    },
  });
  const proof = metadata(
    proofId,
    proofZip,
    "pages-proof-" + binding.runId + "-" + binding.runAttempt
  );
  const pages = metadata(
    binding.artifactId,
    pagesZip,
    record.binding.artifactName
  );
  if (mutation === "proof-digest") proof.digest = "sha256:" + "0".repeat(64);
  if (mutation === "proof-run") proof.workflow_run.id = 999;
  if (mutation === "proof-source") proof.workflow_run.head_sha = "c".repeat(40);
  if (mutation === "proof-expired") proof.expired = true;
  if (mutation === "proof-name") proof.name = "pages-proof-old";
  if (mutation === "failed-run") run.conclusion = "failure";
  if (mutation === "cancelled-run") run.conclusion = "cancelled";
  if (mutation === "old-attempt") run.run_attempt++;
  if (mutation === "event") run.event = "pull_request";
  if (mutation === "ref") run.head_branch = "develop";
  if (mutation === "path") run.path = ".github/workflows/test.yml";
  if (mutation === "source") run.head_sha = "c".repeat(40);
  if (mutation === "repository") run.repository.full_name = "other/zivv";
  const summary = jobs.find((j) => j.name === "Test Summary")!;
  if (
    ["summary-failure", "summary-skipped", "summary-cancelled"].includes(
      mutation
    )
  )
    summary.conclusion = mutation.slice(8);
  if (mutation === "summary-missing") jobs.splice(jobs.indexOf(summary), 1);
  if (mutation === "summary-duplicate") jobs.push({ ...summary, id: 999 });
  if (mutation === "step-skipped") summary.steps[0]!.conclusion = "skipped";
  if (mutation === "step-missing") summary.steps = [];
  if (mutation === "step-duplicate")
    summary.steps.push({ ...summary.steps[0]! });
  if (mutation === "job-old-attempt") jobs[0]!.run_attempt++;
  if (mutation === "job-source") jobs[0]!.head_sha = "c".repeat(40);
  if (mutation === "job-duplicate-id") jobs[0]!.id = jobs[1]!.id;
  const artifacts = [pages, proof];
  if (mutation === "proof-missing") artifacts.pop();
  if (mutation === "proof-duplicate") artifacts.push({ ...proof, id: 999 });
  if (mutation === "pages-missing") artifacts.shift();
  if (mutation === "pages-duplicate") artifacts.push({ ...pages, id: 999 });
  let reads = 0;
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    let body: unknown;
    const base = "https://api.github.com/repos/prodigic/zivv/";
    if (url === base + "actions/runs/" + binding.runId) {
      reads++;
      body =
        mutation === "attempt-race" && reads > 1
          ? { ...run, run_attempt: run.run_attempt + 1 }
          : run;
    } else if (
      url ===
      base +
        "actions/runs/" +
        binding.runId +
        "/attempts/" +
        binding.runAttempt +
        "/jobs?per_page=100"
    )
      body = {
        total_count: jobs.length + (mutation === "jobs-page" ? 1 : 0),
        jobs,
      };
    else if (url === base + "git/commits/" + binding.sourceCommit)
      body = { sha: binding.sourceCommit, tree: { sha: tree } };
    else if (
      url ===
      base + "actions/runs/" + binding.runId + "/artifacts?per_page=100"
    )
      body = {
        total_count: artifacts.length + (mutation === "artifacts-page" ? 1 : 0),
        artifacts,
      };
    else if (url === base + "actions/artifacts/801") body = proof;
    else if (url === base + "actions/artifacts/" + binding.artifactId)
      body = pages;
    else throw Error("UNEXPECTED_SYNTHETIC_URL " + url);
    return new Response(JSON.stringify(body), {
      status: mutation === "api-failed" ? 503 : 200,
    });
  };
  return {
    fetcher,
    proofZip,
    record,
    proof,
    pages,
    jobs,
    calls,
    downloadArtifact: (id: number) => {
      if (id === proofId) return proofZip;
      if (id === binding.artifactId) return pagesZip;
      throw Error("UNEXPECTED_SYNTHETIC_ARTIFACT");
    },
  };
}
