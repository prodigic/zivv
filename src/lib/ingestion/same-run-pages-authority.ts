import { unzipSync } from "fflate";
import {
  CURRENT_PARTITIONS,
  sameRunPagesArtifactName,
  sameRunProducerArtifactName,
} from "./pages-validation-policy.js";
import {
  downloadWebPagesArtifact,
  verifyProducerArtifactMetadata,
} from "./web-pages-artifact.js";
export interface SameRunPagesBinding {
  sourceCommit: string;
  runId: number;
  runAttempt: number;
  testRunId: number;
  testRunAttempt: number;
  artifactId: number;
}
export const SINGLE_RUN_JOBS = Object.freeze([
  "Unit & Component Tests",
  "E2E Tests",
  "Performance Tests",
  "Lint and Format Check",
  "Build Test",
  "Workflow Validation",
  "Test Summary",
  "publisher-mode",
  "Pages Artifact Proof",
  "Pages Configuration",
  "deploy",
  ...CURRENT_PARTITIONS.map((p) => `Ingestion Tests (${p})`),
]);
export const SINGLE_RUN_STEPS: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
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
    "Pages Artifact Proof": [
      "Download this run and artifact ID only",
      "Verify source run attempt and archive bytes",
    ],
    "publisher-mode": ["Select the publication mode"],
    "Pages Configuration": ["Setup Pages"],
    deploy: ["Deploy to GitHub Pages"],
    ...Object.fromEntries(
      CURRENT_PARTITIONS.map((p) => [
        `Ingestion Tests (${p})`,
        ["Run complete maintained ingestion partition"],
      ])
    ),
  });
const fail = (): never => {
  throw Error("SAME_RUN_PAGES_AUTHORITY_REFUSED");
};
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail();
  return value as Record<string, unknown>;
};
const hex = (value: unknown, size: number) =>
  typeof value === "string" && new RegExp(`^[a-f0-9]{${size}}$`).test(value);
async function json(response: Response) {
  if (response.status !== 200 || response.redirected || !response.body)
    return fail();
  const reader = response.body.getReader(),
    parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const p = await reader.read();
      if (p.done) break;
      size += p.value.length;
      if (size > 1024 * 1024) return fail();
      parts.push(p.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return object(
    JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts))
    )
  );
}
export function readSameRunProducerRecord(
  zip: Buffer,
  binding: SameRunPagesBinding,
  sourceTree: string
) {
  if (zip.length > 64 * 1024 || !hex(sourceTree, 40)) return fail();
  let count = 0;
  const entries = unzipSync(zip, {
    filter: (file) => {
      if (
        ++count !== 1 ||
        file.name !== "producer.json" ||
        file.originalSize > 16 * 1024
      )
        return fail();
      return true;
    },
  });
  if (count !== 1 || !entries["producer.json"]) return fail();
  const record = object(
    JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(entries["producer.json"])
    )
  );
  if (
    Object.keys(record).sort().join(",") !==
      "binding,kind,publisherMode,schemaVersion" ||
    record.schemaVersion !== 1 ||
    record.kind !== "same-run-pages" ||
    record.publisherMode !== "legacy"
  )
    return fail();
  const producer = object(record.binding),
    fields = [
      "schemaVersion",
      "sourceCommit",
      "sourceTree",
      "runId",
      "runAttempt",
      "event",
      "ref",
      "artifactId",
      "artifactName",
      "archiveSha256",
    ];
  if (
    Object.keys(producer).length !== fields.length ||
    fields.some((k) => !Object.hasOwn(producer, k)) ||
    producer.schemaVersion !== 1 ||
    producer.sourceCommit !== binding.sourceCommit ||
    producer.sourceTree !== sourceTree ||
    producer.runId !== String(binding.runId) ||
    producer.runAttempt !== String(binding.runAttempt) ||
    producer.event !== "push" ||
    producer.ref !== "refs/heads/main" ||
    producer.artifactId !== String(binding.artifactId) ||
    producer.artifactName !==
      sameRunPagesArtifactName(binding.runId, binding.runAttempt) ||
    !hex(producer.archiveSha256, 64)
  )
    return fail();
  return { sourceTree, archiveSha256: producer.archiveSha256 as string };
}
/** Provider records plus a reviewed same-run producer receipt; never a free-standing JSON attestation. */
export async function verifySingleRunPagesAuthority(
  binding: SameRunPagesBinding,
  fetcher: typeof fetch = fetch,
  downloadArtifact: (id: number) => Buffer = downloadWebPagesArtifact
) {
  if (
    !Number.isSafeInteger(binding.runId) ||
    binding.runId < 1 ||
    !Number.isSafeInteger(binding.runAttempt) ||
    binding.runAttempt < 1 ||
    !hex(binding.sourceCommit, 40) ||
    binding.runId !== binding.testRunId ||
    binding.runAttempt !== binding.testRunAttempt ||
    !Number.isSafeInteger(binding.artifactId) ||
    binding.artifactId < 1
  )
    return fail();
  const get = async (path: string) =>
    json(
      await fetcher("https://api.github.com/repos/prodigic/zivv/" + path, {
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: { Accept: "application/vnd.github+json" },
      })
    );
  const checkRun = (run: Record<string, unknown>) => {
    if (
      run.id !== binding.runId ||
      run.run_attempt !== binding.runAttempt ||
      run.head_sha !== binding.sourceCommit ||
      run.head_branch !== "main" ||
      run.event !== "push" ||
      run.path !== ".github/workflows/deploy.yml" ||
      run.status !== "completed" ||
      run.conclusion !== "success" ||
      object(run.repository).full_name !== "prodigic/zivv"
    )
      return fail();
  };
  checkRun(await get("actions/runs/" + binding.runId));
  const list = await get(
    `actions/runs/${binding.runId}/attempts/${binding.runAttempt}/jobs?per_page=100`
  );
  if (
    !Array.isArray(list.jobs) ||
    list.total_count !== list.jobs.length ||
    list.jobs.length !== SINGLE_RUN_JOBS.length
  )
    return fail();
  const jobs = list.jobs.map(object),
    ids = new Set<unknown>(),
    names = new Set<unknown>();
  for (const job of jobs) {
    if (
      !Number.isSafeInteger(job.id) ||
      Number(job.id) < 1 ||
      ids.has(job.id) ||
      names.has(job.name) ||
      typeof job.name !== "string" ||
      !SINGLE_RUN_JOBS.includes(job.name) ||
      job.run_id !== binding.runId ||
      job.run_attempt !== binding.runAttempt ||
      job.head_sha !== binding.sourceCommit ||
      job.status !== "completed" ||
      job.conclusion !== "success"
    )
      return fail();
    ids.add(job.id);
    names.add(job.name);
    const required = SINGLE_RUN_STEPS[job.name];
    if (required) {
      if (!Array.isArray(job.steps)) return fail();
      const steps = job.steps.map(object);
      for (const name of required)
        if (
          steps.filter(
            (s) =>
              s.name === name &&
              s.status === "completed" &&
              s.conclusion === "success"
          ).length !== 1 ||
          steps.filter((s) => s.name === name).length !== 1
        )
          return fail();
    }
  }
  const commit = await get("git/commits/" + binding.sourceCommit),
    tree = object(commit.tree);
  if (commit.sha !== binding.sourceCommit || !hex(tree.sha, 40)) return fail();
  const artifacts = await get(
    `actions/runs/${binding.runId}/artifacts?per_page=100`
  );
  if (
    !Array.isArray(artifacts.artifacts) ||
    artifacts.total_count !== artifacts.artifacts.length
  )
    return fail();
  const pages = artifacts.artifacts
    .map(object)
    .filter(
      (a) =>
        a.name === sameRunPagesArtifactName(binding.runId, binding.runAttempt)
    );
  if (pages.length !== 1 || pages[0].id !== binding.artifactId) return fail();
  const matches = artifacts.artifacts
    .map(object)
    .filter(
      (a) =>
        a.name ===
        sameRunProducerArtifactName(binding.runId, binding.runAttempt)
    );
  if (
    matches.length !== 1 ||
    !Number.isSafeInteger(matches[0].id) ||
    Number(matches[0].id) < 1 ||
    matches[0].id === binding.artifactId
  )
    return fail();
  const proofId = Number(matches[0].id),
    metadata = await get("actions/artifacts/" + proofId),
    zip = downloadArtifact(proofId);
  const artifactProof = verifyProducerArtifactMetadata(
    metadata,
    binding,
    proofId,
    zip
  );
  const producer = readSameRunProducerRecord(zip, binding, tree.sha as string);
  checkRun(await get("actions/runs/" + binding.runId));
  return {
    format: "same-run-v2" as const,
    ...producer,
    producerArtifactId: proofId,
    producerZipSha256: artifactProof.zipSha256,
  };
}
