import { createHash } from "node:crypto";
import type { ReleaseCandidate } from "./release-candidate.js";
import { readLegacyPagesArchive } from "./legacy-pages-artifact.js";

export interface LegacyPagesRunLocator {
  sourceCommit: string;
  runId: number;
  runAttempt: number;
}
export interface LegacyPagesArtifactEvidence {
  locator: LegacyPagesRunLocator;
  artifactId: number;
  archiveSha256: string;
  deployJobId: number;
  deploymentId: number;
  deploymentStatusId: number;
  workflowRuns: { path: string; id: number; attempt: number }[];
}
export type LegacyPagesGithubObservation =
  | { status: "pending"; reason: string }
  | { status: "attention-required"; reason: string }
  | {
      status: "verified-artifact";
      evidence: LegacyPagesArtifactEvidence;
      archive: Buffer;
      files: Map<string, Buffer>;
    };
const workflows = ["test.yml", "deploy.yml", "etl.yml", "release.yml"].map(
  (name) => ".github/workflows/" + name
);
const repo = "https://api.github.com/repos/prodigic/zivv/";
const object = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw Error("LEGACY_PAGES_RESPONSE_INVALID");
  return v as Record<string, unknown>;
};
const id = (v: unknown): number => {
  if (!Number.isSafeInteger(v) || Number(v) < 1)
    throw Error("LEGACY_PAGES_RESPONSE_INVALID");
  return Number(v);
};
const hash = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
async function bounded(response: Response, maximum: number) {
  if (!response.body || response.redirected)
    throw Error("LEGACY_PAGES_RESPONSE_INVALID");
  const reader = response.body.getReader(),
    chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximum) throw Error("LEGACY_PAGES_RESPONSE_INVALID");
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, total);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
function sameRun(
  value: unknown,
  locator: LegacyPagesRunLocator,
  exactAttempt = true
) {
  const run = object(value);
  if (
    id(run.id) !== locator.runId ||
    (exactAttempt && id(run.run_attempt) !== locator.runAttempt) ||
    run.head_sha !== locator.sourceCommit ||
    run.head_branch !== "main" ||
    run.event !== "push" ||
    run.path !== ".github/workflows/deploy.yml" ||
    object(run.repository).full_name !== "prodigic/zivv"
  )
    throw Error("LEGACY_PAGES_RUN_IDENTITY_MISMATCH");
  return run;
}

/** Read exact legacy authority from GitHub. Never deploys or acknowledges. */
export async function inspectLegacyPagesGithub(
  locator: LegacyPagesRunLocator,
  options: {
    token?: string;
    fetcher?: typeof fetch;
    historical?: boolean;
    candidate?: ReleaseCandidate;
    /** Internal authenticated retention only; never native configuration. */
    retained?: { archive: Buffer; evidence: LegacyPagesArtifactEvidence };
  } = {}
): Promise<LegacyPagesGithubObservation> {
  try {
    if (!/^[a-f0-9]{40}$/.test(locator.sourceCommit))
      throw Error("LEGACY_PAGES_BINDING_INVALID");
    id(locator.runId);
    id(locator.runAttempt);
    if (
      options.token &&
      (options.token.length > 8192 || /\s/.test(options.token))
    )
      throw Error("LEGACY_PAGES_CREDENTIAL_INVALID");
    const request = options.fetcher ?? fetch;
    const headers = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.token ? { Authorization: "Bearer " + options.token } : {}),
    };
    const get = async (path: string) => {
      const response = await request(repo + path, {
        method: "GET",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      });
      if (response.status !== 200)
        throw Error("LEGACY_PAGES_OBSERVATION_UNAVAILABLE");
      return JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(
          await bounded(response, 2 * 1024 * 1024)
        )
      ) as unknown;
    };
    if (!options.historical) {
      const modes = object(await get("actions/variables?per_page=100"));
      if (
        !Array.isArray(modes.variables) ||
        modes.variables.length >= 100 ||
        modes.total_count !== modes.variables.length
      )
        throw Error("LEGACY_PAGES_MODE_UNVERIFIED");
      const variables = modes.variables.map(object);
      const value = (name: string) => {
        const found = variables.filter((item) => item.name === name);
        if (found.length > 1) throw Error("LEGACY_PAGES_MODE_UNVERIFIED");
        if (found.length && typeof found[0].value !== "string")
          throw Error("LEGACY_PAGES_MODE_UNVERIFIED");
        return found[0]?.value;
      };
      if (
        ![undefined, "disabled"].includes(
          value("ZIVV_CONTROLLED_PUBLISHING") as string | undefined
        ) ||
        ![undefined, "false"].includes(
          value("ZIVV_MANUAL_PUBLISHER_JOINED") as string | undefined
        )
      )
        throw Error("LEGACY_PAGES_MODE_UNVERIFIED");
    }
    const run = sameRun(await get("actions/runs/" + locator.runId), locator);
    const current = object(object(await get("git/ref/heads/main")).object).sha;
    if (typeof current !== "string" || !/^[a-f0-9]{40}$/.test(current))
      throw Error("LEGACY_PAGES_RESPONSE_INVALID");
    const pendingReason =
      current === locator.sourceCommit
        ? "INTENDED_MAIN_RUN_PENDING"
        : "INTENDED_MAIN_RUN_SUPERSEDED";
    if (run.status !== "completed") {
      if (
        !["queued", "pending", "in_progress", "waiting", "requested"].includes(
          String(run.status)
        )
      )
        throw Error("LEGACY_PAGES_RESPONSE_INVALID");
      return { status: "pending", reason: pendingReason };
    }
    if (run.conclusion !== "success")
      return {
        status: "attention-required",
        reason:
          current === locator.sourceCommit
            ? "INTENDED_MAIN_RUN_NOT_SUCCESSFUL"
            : "INTENDED_MAIN_RUN_SUPERSEDED",
      };
    const listed = object(
      await get(
        "actions/runs?head_sha=" +
          locator.sourceCommit +
          "&event=push&per_page=100"
      )
    );
    if (
      !Array.isArray(listed.workflow_runs) ||
      listed.workflow_runs.length >= 100 ||
      listed.total_count !== listed.workflow_runs.length
    )
      throw Error("LEGACY_PAGES_WORKFLOWS_AMBIGUOUS");
    const workflowRuns: LegacyPagesArtifactEvidence["workflowRuns"] = [];
    for (const path of workflows) {
      const matches = listed.workflow_runs
        .map(object)
        .filter((item) => item.path === path);
      if (matches.length !== 1) throw Error("LEGACY_PAGES_WORKFLOWS_AMBIGUOUS");
      const item = matches[0];
      if (
        item.head_sha !== locator.sourceCommit ||
        item.head_branch !== "main" ||
        item.event !== "push" ||
        object(item.repository).full_name !== "prodigic/zivv"
      )
        throw Error("LEGACY_PAGES_RUN_IDENTITY_MISMATCH");
      if (item.status !== "completed")
        return { status: "pending", reason: pendingReason };
      if (item.conclusion !== "success")
        throw Error("LEGACY_PAGES_REQUIRED_CI_FAILED");
      workflowRuns.push({
        path,
        id: id(item.id),
        attempt: id(item.run_attempt),
      });
    }
    const pages = workflowRuns.find(
      (item) => item.path === ".github/workflows/deploy.yml"
    )!;
    if (pages.id !== locator.runId || pages.attempt !== locator.runAttempt)
      throw Error("LEGACY_PAGES_RUN_IDENTITY_MISMATCH");
    const jobList = object(
      await get(
        "actions/runs/" +
          locator.runId +
          "/attempts/" +
          locator.runAttempt +
          "/jobs?per_page=100"
      )
    );
    if (
      !Array.isArray(jobList.jobs) ||
      jobList.jobs.length >= 100 ||
      jobList.total_count !== jobList.jobs.length
    )
      throw Error("LEGACY_PAGES_RESPONSE_INVALID");
    let deployJobId = 0;
    for (const name of ["publisher-mode", "build", "deploy"]) {
      const matches = jobList.jobs
        .map(object)
        .filter((job) => job.name === name);
      if (matches.length !== 1)
        throw Error("LEGACY_PAGES_DEPLOYMENT_UNVERIFIED");
      const job = matches[0];
      if (
        job.run_id !== locator.runId ||
        job.run_attempt !== locator.runAttempt ||
        job.head_sha !== locator.sourceCommit ||
        job.status !== "completed" ||
        job.conclusion !== "success"
      )
        throw Error("LEGACY_PAGES_DEPLOYMENT_UNVERIFIED");
      if (name === "deploy") deployJobId = id(job.id);
    }
    const deployments = await get(
      "deployments?sha=" +
        locator.sourceCommit +
        "&environment=github-pages&per_page=100"
    );
    if (!Array.isArray(deployments) || deployments.length > 10)
      throw Error("LEGACY_PAGES_DEPLOYMENT_UNVERIFIED");
    const logUrl =
      "https://github.com/prodigic/zivv/actions/runs/" +
      locator.runId +
      "/job/" +
      deployJobId;
    const successes: { deploymentId: number; deploymentStatusId: number }[] =
      [];
    for (const raw of deployments) {
      const deployment = object(raw);
      if (
        deployment.sha !== locator.sourceCommit ||
        deployment.ref !== "main" ||
        deployment.environment !== "github-pages" ||
        deployment.task !== "deploy" ||
        object(deployment.performed_via_github_app).slug !== "github-actions"
      )
        continue;
      const statuses = await get(
        "deployments/" + id(deployment.id) + "/statuses?per_page=100"
      );
      if (
        !Array.isArray(statuses) ||
        !statuses.length ||
        statuses.length >= 100
      )
        throw Error("LEGACY_PAGES_DEPLOYMENT_UNVERIFIED");
      const matches = (
        options.historical ? statuses.map(object) : [object(statuses[0])]
      ).filter(
        (status) =>
          status.state === "success" &&
          status.log_url === logUrl &&
          status.environment === "github-pages"
      );
      if (matches.length !== 1) continue;
      const status = matches[0],
        url = new URL(String(status.environment_url));
      // This is provider metadata only. All live verification uses fixed HTTPS policy.
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.host !== "www.prodigic.com" ||
        url.pathname !== "/zivv/" ||
        url.search ||
        url.hash ||
        url.username ||
        url.password
      )
        throw Error("LEGACY_PAGES_DEPLOYMENT_UNVERIFIED");
      successes.push({
        deploymentId: id(deployment.id),
        deploymentStatusId: id(status.id),
      });
    }
    if (successes.length !== 1)
      throw Error("LEGACY_PAGES_DEPLOYMENT_UNVERIFIED");
    const artifactList = object(
      await get("actions/runs/" + locator.runId + "/artifacts?per_page=100")
    );
    if (
      !Array.isArray(artifactList.artifacts) ||
      artifactList.artifacts.length >= 100 ||
      artifactList.total_count !== artifactList.artifacts.length
    )
      throw Error("LEGACY_PAGES_ARTIFACT_INVALID");
    const artifacts = artifactList.artifacts
      .map(object)
      .filter((item) => item.name === "github-pages");
    const retained = options.retained;
    if (
      retained &&
      (hash(retained.archive) !== retained.evidence.archiveSha256 ||
        retained.evidence.locator.sourceCommit !== locator.sourceCommit ||
        retained.evidence.locator.runId !== locator.runId ||
        retained.evidence.locator.runAttempt !== locator.runAttempt)
    )
      throw Error("LEGACY_PAGES_ARTIFACT_INVALID");
    if (artifacts.length > 1 || (!artifacts.length && !retained))
      throw Error("LEGACY_PAGES_ARTIFACT_INVALID");
    const artifact = artifacts[0] ?? {
        id: retained!.evidence.artifactId,
        expired: true,
        digest: "sha256:" + retained!.evidence.archiveSha256,
        size_in_bytes: retained!.archive.length,
        workflow_run: {
          id: locator.runId,
          head_sha: locator.sourceCommit,
          head_branch: "main",
        },
      },
      owner = object(artifact.workflow_run);
    if (
      (artifact.expired !== false &&
        !(retained && artifact.expired === true)) ||
      owner.id !== locator.runId ||
      owner.head_sha !== locator.sourceCommit ||
      owner.head_branch !== "main" ||
      typeof artifact.digest !== "string" ||
      !/^sha256:[a-f0-9]{64}$/.test(artifact.digest) ||
      typeof artifact.size_in_bytes !== "number" ||
      artifact.size_in_bytes < 1 ||
      artifact.size_in_bytes > 64 * 1024 * 1024
    )
      throw Error("LEGACY_PAGES_ARTIFACT_INVALID");
    if (options.candidate) {
      const candidate = options.candidate;
      if (
        !/^[a-f0-9]{40}$/.test(candidate.sourceCommit) ||
        candidate.configuration.length > 64
      )
        throw Error("LEGACY_PAGES_CANDIDATE_MISMATCH");
      const comparison = object(
        await get(
          "compare/" + candidate.sourceCommit + "..." + locator.sourceCommit
        )
      );
      if (
        object(comparison.base_commit).sha !== candidate.sourceCommit ||
        object(comparison.merge_base_commit).sha !== candidate.sourceCommit ||
        comparison.behind_by !== 0 ||
        !["ahead", "identical"].includes(String(comparison.status))
      )
        throw Error("LEGACY_PAGES_SOURCE_NOT_REVIEWED");
      const tree = object(
        await get("git/trees/" + locator.sourceCommit + "?recursive=1")
      );
      if (tree.truncated !== false || !Array.isArray(tree.tree))
        throw Error("LEGACY_PAGES_SOURCE_UNVERIFIED");
      const entries = tree.tree.map(object);
      const expected = [
        ...candidate.configuration.map((file) => ({
          path: "data/" + file.path,
          sha256: file.sha256,
        })),
        {
          path: "data/ingestion/backups/ledger.snapshot.enc",
          sha256: candidate.snapshotSha256,
        },
      ];
      for (const file of expected) {
        if (
          file.path
            .split("/")
            .some((part) => !part || part === "." || part === "..") ||
          /[\\?#%\p{Cc}]/u.test(file.path)
        )
          throw Error("LEGACY_PAGES_SOURCE_UNVERIFIED");
        const found = entries.filter((entry) => entry.path === file.path);
        if (file.sha256 === null) {
          if (found.length) throw Error("LEGACY_PAGES_SOURCE_MISMATCH");
          continue;
        }
        if (
          found.length !== 1 ||
          found[0].type !== "blob" ||
          !["100644", "100755"].includes(String(found[0].mode))
        )
          throw Error("LEGACY_PAGES_SOURCE_MISMATCH");
        const response = await request(
          repo + "contents/" + file.path + "?ref=" + locator.sourceCommit,
          {
            method: "GET",
            headers: { ...headers, Accept: "application/vnd.github.raw+json" },
            redirect: "error",
            signal: AbortSignal.timeout(30000),
          }
        );
        if (
          response.status !== 200 ||
          hash(await bounded(response, 32 * 1024 * 1024)) !== file.sha256
        )
          throw Error("LEGACY_PAGES_SOURCE_MISMATCH");
      }
    }
    const artifactId = id(artifact.id),
      archiveSha256 = artifact.digest.slice(7);
    let archive: Buffer;
    if (retained) {
      if (
        retained.evidence.artifactId !== artifactId ||
        retained.evidence.archiveSha256 !== archiveSha256
      )
        throw Error("LEGACY_PAGES_ARTIFACT_INVALID");
      archive = retained.archive;
    } else {
      const response = await request(
        repo + "actions/artifacts/" + artifactId + "/zip",
        {
          method: "GET",
          headers,
          redirect: "manual",
          signal: AbortSignal.timeout(30000),
        }
      );
      let download = response;
      if (response.status === 302) {
        const redirect = new URL(response.headers.get("location") ?? "");
        if (
          redirect.protocol !== "https:" ||
          redirect.username ||
          redirect.password ||
          redirect.port ||
          ![
            ".blob.core.windows.net",
            ".s3.amazonaws.com",
            ".actions.githubusercontent.com",
          ].some((suffix) => redirect.hostname.endsWith(suffix))
        )
          throw Error("LEGACY_PAGES_ARTIFACT_REDIRECT_INVALID");
        // Never forward repository credentials to signed object-storage URLs.
        download = await request(redirect.href, {
          method: "GET",
          redirect: "error",
          signal: AbortSignal.timeout(30000),
        });
      }
      if (download.status !== 200)
        throw Error("LEGACY_PAGES_ARTIFACT_UNAVAILABLE");
      archive = await bounded(download, 64 * 1024 * 1024);
      if (hash(archive) !== archiveSha256)
        throw Error("LEGACY_PAGES_ARTIFACT_INVALID");
    }
    const files = await readLegacyPagesArchive(archive, archiveSha256);
    return {
      status: "verified-artifact",
      archive,
      files,
      evidence: {
        locator: { ...locator },
        artifactId,
        archiveSha256,
        deployJobId,
        ...successes[0],
        workflowRuns,
      },
    };
  } catch (error) {
    return {
      status: "attention-required",
      reason:
        error instanceof Error && /^LEGACY_PAGES_[A-Z_]+$/.test(error.message)
          ? error.message
          : "LEGACY_PAGES_OBSERVATION_UNAVAILABLE",
    };
  }
}
