import { expect, it } from "vitest";
import { zipSync } from "fflate";
import {
  CURRENT_PARTITIONS,
  parsePagesValidationPolicy,
} from "../../lib/ingestion/pages-validation-policy.js";
import {
  verifySingleRunPagesAuthority,
  SINGLE_RUN_JOBS,
} from "../../lib/ingestion/same-run-pages-authority.js";
import {
  readWebPagesArtifactZip,
  verifyWebArtifactMetadata,
} from "../../lib/ingestion/web-pages-artifact.js";
import { createPagesPublicArchive } from "../../lib/ingestion/pages-candidate-runner.js";
import { sameRunFixture } from "./helpers/same-run-pages-fixture.js";
const binding = {
  sourceCommit: "a".repeat(40),
  runId: 700,
  runAttempt: 2,
  testRunId: 700,
  testRunAttempt: 2,
  artifactId: 800,
};
const zip = Buffer.from(
  zipSync({
    "artifact.tar": createPagesPublicArchive(
      new Map([
        ["index.html", Buffer.from("fixture")],
        ["data/manifest.json", Buffer.from("{}")],
      ])
    ),
  })
);
it("selects only source-versioned absent/six, schema1/ten and closed schema2/same-run contracts", () => {
  expect(parsePagesValidationPolicy(404).partitions).toHaveLength(6);
  expect(
    parsePagesValidationPolicy(200, {
      schemaVersion: 1,
      partitions: CURRENT_PARTITIONS,
    }).kind
  ).toBe("dual-ten");
  expect(
    parsePagesValidationPolicy(200, {
      schemaVersion: 2,
      topology: "same-run",
      partitions: CURRENT_PARTITIONS,
    }).kind
  ).toBe("same-run-v2");
  for (const value of [
    { schemaVersion: 2, partitions: CURRENT_PARTITIONS },
    {
      schemaVersion: 2,
      topology: "same-run",
      partitions: CURRENT_PARTITIONS,
      unknown: true,
    },
    { schemaVersion: 2, topology: "dual", partitions: CURRENT_PARTITIONS },
    {
      schemaVersion: 2,
      topology: "same-run",
      partitions: CURRENT_PARTITIONS.slice(1),
    },
    { schemaVersion: 3, topology: "same-run", partitions: CURRENT_PARTITIONS },
  ])
    expect(() => parsePagesValidationPolicy(200, value)).toThrow();
  expect(() => parsePagesValidationPolicy(503)).toThrow();
});
it("authenticates the exact source/tree/attempt and durable producer archive digest", async () => {
  const f = sameRunFixture(binding, zip);
  expect(f.jobs.map((j) => j.name).sort()).toEqual([...SINGLE_RUN_JOBS].sort());
  const proof = await verifySingleRunPagesAuthority(
    binding,
    f.fetcher,
    f.downloadArtifact
  );
  expect(proof.format).toBe("same-run-v2");
  expect(proof.producerArtifactId).toBe(801);
  expect(
    verifyWebArtifactMetadata(f.pages, binding, zip, proof.format).artifactId
  ).toBe(800);
  expect(
    readWebPagesArtifactZip(zip, proof.archiveSha256)
      .get("index.html")
      ?.toString()
  ).toBe("fixture");
  expect(f.calls.filter((s) => s.endsWith("actions/runs/700"))).toHaveLength(2);
});
for (const mutation of [
  "publisher",
  "tree",
  "record-attempt",
  "record-run",
  "record-source",
  "record-ref",
  "record-event",
  "extra-file",
  "proof-digest",
  "proof-run",
  "proof-source",
  "proof-expired",
  "proof-name",
  "failed-run",
  "cancelled-run",
  "old-attempt",
  "event",
  "ref",
  "path",
  "source",
  "repository",
  "summary-failure",
  "summary-skipped",
  "summary-cancelled",
  "summary-missing",
  "summary-duplicate",
  "step-skipped",
  "step-missing",
  "step-duplicate",
  "job-old-attempt",
  "job-source",
  "job-duplicate-id",
  "proof-missing",
  "proof-duplicate",
  "pages-missing",
  "pages-duplicate",
  "attempt-race",
  "jobs-page",
  "artifacts-page",
  "api-failed",
])
  it("refuses " + mutation, async () => {
    const f = sameRunFixture(binding, zip, mutation);
    await expect(
      verifySingleRunPagesAuthority(binding, f.fetcher, f.downloadArtifact)
    ).rejects.toThrow();
  });
for (const changed of [
  { testRunId: 701 },
  { testRunAttempt: 1 },
  { runAttempt: 0 },
  { runId: NaN },
])
  it(
    "refuses split or invalid run bindings " + JSON.stringify(changed),
    async () => {
      const f = sameRunFixture(binding, zip);
      await expect(
        verifySingleRunPagesAuthority(
          { ...binding, ...changed },
          f.fetcher,
          f.downloadArtifact
        )
      ).rejects.toThrow();
    }
  );
it("refuses receipt/archive mismatch and an old artifact name even when ZIP metadata matches", async () => {
  const f = sameRunFixture(binding, zip, "archive-hash");
  const proof = await verifySingleRunPagesAuthority(
    binding,
    f.fetcher,
    f.downloadArtifact
  );
  expect(() => readWebPagesArtifactZip(zip, proof.archiveSha256)).toThrow();
  expect(() =>
    verifyWebArtifactMetadata(
      { ...f.pages, name: "github-pages" },
      binding,
      zip,
      proof.format
    )
  ).toThrow();
});

for (const jobName of SINGLE_RUN_JOBS)
  for (const outcome of ["failure", "skipped", "cancelled"])
    it("blocks required job " + jobName + "=" + outcome, async () => {
      const f = sameRunFixture(binding, zip);
      f.jobs.find((j) => j.name === jobName)!.conclusion = outcome;
      await expect(
        verifySingleRunPagesAuthority(binding, f.fetcher, f.downloadArtifact)
      ).rejects.toThrow();
    });

for (const job of sameRunFixture(binding, zip).jobs)
  for (const step of job.steps)
    it(
      "refuses skipped critical step " + job.name + ": " + step.name,
      async () => {
        const f = sameRunFixture(binding, zip);
        f.jobs
          .find((j) => j.name === job.name)!
          .steps.find((s) => s.name === step.name)!.conclusion = "skipped";
        await expect(
          verifySingleRunPagesAuthority(binding, f.fetcher, f.downloadArtifact)
        ).rejects.toThrow();
      }
    );
