import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import { expect, it } from "vitest";
import { createPagesPublicArchive } from "../../lib/ingestion/pages-candidate-runner.js";
import { inspectLegacyPagesGithub } from "../../lib/ingestion/legacy-pages-github.js";

const sha = "a".repeat(40),
  locator = { sourceCommit: sha, runId: 101, runAttempt: 1 };
const archive = Buffer.from(
  zipSync({
    "artifact.tar": createPagesPublicArchive(
      new Map([
        ["index.html", Buffer.from("fixture")],
        ["data/manifest.json", Buffer.from("{}")],
      ])
    ),
  })
);
const hash = createHash("sha256").update(archive).digest("hex");
function transport(
  change: {
    pending?: boolean;
    expired?: boolean;
    deleted?: boolean;
    newMain?: boolean;
    failedCi?: boolean;
    wrongAttempt?: boolean;
    wrongJob?: boolean;
    badDeployment?: boolean;
    wrongArtifact?: boolean;
    badRedirect?: boolean;
    redirect?: boolean;
    changedArchive?: boolean;
    duplicateCi?: boolean;
    modeEnabled?: boolean;
    malformedVariable?: boolean;
  } = {}
) {
  const calls: { url: string; authorization: string | null }[] = [];
  const run = (path: string, id: number) => ({
    id,
    path,
    run_attempt: 1,
    head_sha: sha,
    head_branch: "main",
    event: "push",
    repository: { full_name: "prodigic/zivv" },
    status: "completed",
    conclusion: "success",
  });
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input),
      path = url.replace("https://api.github.com/repos/prodigic/zivv/", "");
    calls.push({
      url,
      authorization: new Headers(init?.headers).get("authorization"),
    });
    expect(init?.method).toBe("GET");
    let body: unknown;
    if (path === "actions/variables?per_page=100")
      body =
        change.modeEnabled || change.malformedVariable
          ? {
              total_count: 1,
              variables: [
                {
                  name: "ZIVV_CONTROLLED_PUBLISHING",
                  ...(change.malformedVariable ? {} : { value: "enabled" }),
                },
              ],
            }
          : { total_count: 0, variables: [] };
    else if (path === "actions/runs/101")
      body = {
        ...run(".github/workflows/deploy.yml", 101),
        ...(change.pending ? { status: "in_progress", conclusion: null } : {}),
        ...(change.wrongAttempt ? { run_attempt: 2 } : {}),
      };
    else if (path === "git/ref/heads/main")
      body = { object: { sha: change.newMain ? "b".repeat(40) : sha } };
    else if (path.startsWith("actions/runs?")) {
      const workflow_runs = [
        run(".github/workflows/test.yml", 102),
        run(".github/workflows/deploy.yml", 101),
        run(".github/workflows/etl.yml", 103),
        run(".github/workflows/release.yml", 104),
      ];
      if (change.failedCi) workflow_runs[0].conclusion = "failure";
      if (change.duplicateCi) workflow_runs.push(workflow_runs[0]);
      body = { total_count: workflow_runs.length, workflow_runs };
    } else if (path === "actions/runs/101/attempts/1/jobs?per_page=100")
      body = {
        total_count: 3,
        jobs: ["publisher-mode", "build", "deploy"].map((name, index) => ({
          id: 201 + index,
          name,
          run_id: 101,
          run_attempt: change.wrongJob ? 2 : 1,
          head_sha: sha,
          status: "completed",
          conclusion: "success",
        })),
      };
    else if (path.startsWith("deployments?"))
      body = [
        {
          id: 301,
          sha,
          ref: "main",
          environment: "github-pages",
          task: "deploy",
          performed_via_github_app: { slug: "github-actions" },
        },
      ];
    else if (path === "deployments/301/statuses?per_page=100")
      body = [
        {
          id: 401,
          state: change.badDeployment ? "inactive" : "success",
          environment: "github-pages",
          log_url: "https://github.com/prodigic/zivv/actions/runs/101/job/203",
          environment_url: "http://www.prodigic.com/zivv/",
        },
      ];
    else if (path === "actions/runs/101/artifacts?per_page=100")
      body = {
        total_count: change.deleted ? 0 : 1,
        artifacts: change.deleted
          ? []
          : [
              {
                id: 501,
                name: "github-pages",
                expired: change.expired ?? false,
                digest: "sha256:" + hash,
                size_in_bytes: archive.length,
                workflow_run: {
                  id: change.wrongArtifact ? 999 : 101,
                  head_sha: sha,
                  head_branch: "main",
                },
              },
            ],
      };
    else if (path === "actions/artifacts/501/zip") {
      if (change.redirect || change.badRedirect)
        return new Response(null, {
          status: 302,
          headers: {
            location: change.badRedirect
              ? "https://untrusted.invalid/secret"
              : "https://example.blob.core.windows.net/signed",
          },
        });
      return new Response(
        new Uint8Array(
          change.changedArchive ? Buffer.from("different bytes") : archive
        )
      );
    } else if (url === "https://example.blob.core.windows.net/signed")
      return new Response(new Uint8Array(archive));
    else throw Error("UNEXPECTED_TEST_REQUEST");
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { fetcher, calls };
}
it("requires all exact CI, job, deployment and artifact identities", async () => {
  const f = transport(),
    result = await inspectLegacyPagesGithub(locator, {
      ...f,
      token: "synthetic-token",
    });
  expect(result.status).toBe("verified-artifact");
  if (result.status !== "verified-artifact")
    throw Error("Expected genuine fixture envelope");
  expect(result.evidence).toMatchObject({
    locator,
    artifactId: 501,
    archiveSha256: hash,
    deployJobId: 203,
    deploymentId: 301,
    deploymentStatusId: 401,
  });
  expect(result.evidence.workflowRuns).toHaveLength(4);
  expect(result.files.size).toBe(2);
});
it("keeps the original pending run when a newer main exists without querying latest green", async () => {
  const f = transport({ pending: true, newMain: true });
  expect(await inspectLegacyPagesGithub(locator, f)).toEqual({
    status: "pending",
    reason: "INTENDED_MAIN_RUN_SUPERSEDED",
  });
  expect(f.calls).toHaveLength(3);
  expect(f.calls.some((call) => call.url.includes("status=success"))).toBe(
    false
  );
});
it.each([
  [{ modeEnabled: true }, "LEGACY_PAGES_MODE_UNVERIFIED"],
  [{ malformedVariable: true }, "LEGACY_PAGES_MODE_UNVERIFIED"],
  [{ wrongAttempt: true }, "LEGACY_PAGES_RUN_IDENTITY_MISMATCH"],
  [{ wrongJob: true }, "LEGACY_PAGES_DEPLOYMENT_UNVERIFIED"],
  [{ badDeployment: true }, "LEGACY_PAGES_DEPLOYMENT_UNVERIFIED"],
  [{ wrongArtifact: true }, "LEGACY_PAGES_ARTIFACT_INVALID"],
  [{ failedCi: true }, "LEGACY_PAGES_REQUIRED_CI_FAILED"],
  [{ duplicateCi: true }, "LEGACY_PAGES_WORKFLOWS_AMBIGUOUS"],
  [{ badRedirect: true }, "LEGACY_PAGES_ARTIFACT_REDIRECT_INVALID"],
  [{ changedArchive: true }, "LEGACY_PAGES_ARTIFACT_INVALID"],
] as const)("refuses changed external authority %j", async (change, reason) => {
  expect(
    await inspectLegacyPagesGithub(locator, transport(change))
  ).toMatchObject({ status: "attention-required", reason });
});
it("drops credentials on the signed object-storage hop", async () => {
  const f = transport({ redirect: true });
  expect(
    (
      await inspectLegacyPagesGithub(locator, {
        ...f,
        token: "synthetic-token",
      })
    ).status
  ).toBe("verified-artifact");
  expect(f.calls.at(-1)).toEqual({
    url: "https://example.blob.core.windows.net/signed",
    authorization: null,
  });
});

it.each([{ expired: true }, { deleted: true }])(
  "resumes retained bytes with fresh exact authority after provider retention %j",
  async (change) => {
    const fresh = await inspectLegacyPagesGithub(locator, transport());
    if (fresh.status !== "verified-artifact") throw Error("fixture failed");
    const retained = {
      archive: fresh.archive,
      evidence: JSON.parse(JSON.stringify(fresh.evidence)),
    };
    const f = transport(change);
    expect(
      (await inspectLegacyPagesGithub(locator, { ...f, retained })).status
    ).toBe("verified-artifact");
    expect(f.calls.some((c) => c.url.includes("/zip"))).toBe(false);
    expect(
      (await inspectLegacyPagesGithub(locator, transport(change))).status
    ).toBe("attention-required");
    expect(
      (
        await inspectLegacyPagesGithub(locator, {
          ...transport({ ...change, badDeployment: true }),
          retained,
        })
      ).status
    ).toBe("attention-required");
    expect(
      (
        await inspectLegacyPagesGithub(locator, {
          ...transport(change),
          retained: { ...retained, archive: Buffer.from("tampered") },
        })
      ).status
    ).toBe("attention-required");
  }
);
