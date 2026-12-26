import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promotionDigest } from "../../../lib/ingestion/promotion-control.js";
import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import { expect, vi } from "vitest";
import { createPagesPublicArchive } from "../../../lib/ingestion/pages-candidate-runner.js";
import type { ReleaseCandidate } from "../../../lib/ingestion/release-candidate.js";
import type { WeeklyLegacyPublicationOptions } from "../../../lib/ingestion/legacy-weekly-delivery.js";
import type { verifyLiveInventory } from "../../../lib/ingestion/release-live-inventory.js";
import type { verifyReleaseBrowser } from "../../../lib/ingestion/release-browser.js";
const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

/** Offline provider envelopes only. All current candidate bytes come from real ETL/sealing. */
export function legacyPagesTransportFixture(input: {
  candidate: ReleaseCandidate;
  currentFiles: ReadonlyMap<string, Buffer>;
  sourceFiles: ReadonlyMap<string, Buffer>;
  priorCutoff: number;
  priorDirectory: string;
}) {
  const candidate = input.candidate,
    currentSha = "c".repeat(40),
    priorSha = "d".repeat(40);
  const priorFiles = new Map(
    [...input.currentFiles].map(([name, bytes]) => [name, Buffer.from(bytes)])
  );
  const priorManifest = JSON.parse(
    priorFiles.get("data/manifest.json")!.toString()
  );
  priorManifest.datasetVersion = "synthetic-prior";
  priorManifest.weeklyEdition = {
    editionId: "2026-10-02",
    startEpochMs: 0,
    endEpochMs: input.priorCutoff,
    eventIds: [],
  };
  priorFiles.set(
    "data/manifest.json",
    Buffer.from(JSON.stringify(priorManifest))
  );
  const currentZip = Buffer.from(
      zipSync({ "artifact.tar": createPagesPublicArchive(input.currentFiles) })
    ),
    priorZip = Buffer.from(
      zipSync({ "artifact.tar": createPagesPublicArchive(priorFiles) })
    );
  const state = {
    pending: false,
    failed: false,
    newMain: false,
    replaced: false,
    badSource: false,
    expired: false,
  };
  const requests: { url: string; method: string }[] = [];
  const binding = { sourceCommit: currentSha, runId: 101, runAttempt: 1 },
    prior = {
      directory: input.priorDirectory,
      inventorySha256: promotionDigest(
        [...priorFiles]
          .map(([path, bytes]) => ({
            path,
            size: bytes.length,
            sha256: hash(bytes),
          }))
          .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      ),
      manifestSha256: hash(priorFiles.get("data/manifest.json")!),
    };
  for (const [name, bytes] of priorFiles) {
    const path = join(input.priorDirectory, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  }
  const fetcher: typeof fetch = async (url, init) => {
    const parsed = new URL(String(url));
    expect(parsed.origin).toBe("https://api.github.com");
    const path = parsed.pathname.replace("/repos/prodigic/zivv/", "");
    requests.push({ url: String(url), method: init?.method ?? "GET" });
    expect(init?.method).toBe("GET");
    const number = /^(?:actions\/runs|deployments)\/(\d+)/.exec(path)?.[1];
    let selected = number === "91" || number === "1091" ? 91 : 101;
    if (
      parsed.searchParams.get("head_sha") === priorSha ||
      parsed.searchParams.get("sha") === priorSha
    )
      selected = 91;
    const sha = selected === 101 ? currentSha : priorSha,
      archive = selected === 101 ? currentZip : priorZip;
    const run = (name: string, id: number) => ({
      id,
      path: ".github/workflows/" + name,
      run_attempt: 1,
      head_sha: sha,
      head_branch: "main",
      event: "push",
      repository: { full_name: "prodigic/zivv" },
      status: "completed",
      conclusion: "success",
    });
    let body: unknown;
    if (path === "actions/variables") body = { total_count: 0, variables: [] };
    else if (path === "git/ref/heads/main")
      body = { object: { sha: state.newMain ? "e".repeat(40) : currentSha } };
    else if (path === `actions/runs/${selected}`)
      body = {
        ...run("deploy.yml", selected),
        ...(selected === 101 && state.pending
          ? { status: "in_progress", conclusion: null }
          : {}),
        ...(selected === 101 && state.failed ? { conclusion: "failure" } : {}),
      };
    else if (path === "actions/runs")
      body = {
        total_count: 4,
        workflow_runs: [
          run("deploy.yml", selected),
          run("test.yml", selected + 1000),
          run("etl.yml", selected + 2000),
          run("release.yml", selected + 3000),
        ],
      };
    else if (path === `actions/runs/${selected}/attempts/1/jobs`)
      body = {
        total_count: 3,
        jobs: ["publisher-mode", "build", "deploy"].map((name, index) => ({
          id: selected * 10 + index + 1,
          name,
          run_id: selected,
          run_attempt: 1,
          head_sha: sha,
          status: "completed",
          conclusion: "success",
        })),
      };
    else if (path === "deployments")
      body = [
        {
          id: selected + 1000,
          sha,
          ref: "main",
          environment: "github-pages",
          task: "deploy",
          performed_via_github_app: { slug: "github-actions" },
        },
      ];
    else if (path === `deployments/${selected + 1000}/statuses`)
      body = [
        {
          id: selected + 2000,
          state: selected === 101 && state.replaced ? "inactive" : "success",
          environment: "github-pages",
          log_url: `https://github.com/prodigic/zivv/actions/runs/${selected}/job/${selected * 10 + 3}`,
          environment_url: "http://www.prodigic.com/zivv/",
        },
      ];
    else if (path === `actions/runs/${selected}/artifacts`)
      body = {
        total_count: 1,
        artifacts: [
          {
            id: selected + 4000,
            name: "github-pages",
            expired: selected === 101 && state.expired,
            size_in_bytes: archive.length,
            digest: "sha256:" + hash(archive),
            workflow_run: { id: selected, head_sha: sha, head_branch: "main" },
          },
        ],
      };
    else if (path.startsWith("actions/artifacts/")) {
      if (state.expired) return new Response(null, { status: 410 });
      return new Response(
        new Uint8Array(path.includes("4091/") ? priorZip : currentZip)
      );
    } else if (path === `compare/${candidate.sourceCommit}...${currentSha}`)
      body = {
        base_commit: { sha: candidate.sourceCommit },
        merge_base_commit: { sha: candidate.sourceCommit },
        behind_by: 0,
        status: "ahead",
      };
    else if (path === `git/trees/${currentSha}`)
      body = {
        truncated: false,
        tree: [...input.sourceFiles].map(([path, bytes]) => ({
          path,
          type: "blob",
          mode: "100644",
          sha: "b".repeat(40),
          size: bytes.length,
        })),
      };
    else if (path.startsWith("contents/")) {
      expect(parsed.searchParams.get("ref")).toBe(currentSha);
      expect(new Headers(init?.headers).get("Accept")).toBe(
        "application/vnd.github.raw+json"
      );
      const name = path.slice("contents/".length),
        bytes = input.sourceFiles.get(name);
      if (!bytes) throw Error("UNEXPECTED_SYNTHETIC_SOURCE");
      return new Response(
        new Uint8Array(
          state.badSource && name === "data/ingestion/weekly-editions.json"
            ? Buffer.from("changed frozen config")
            : bytes
        )
      );
    } else throw Error("UNEXPECTED_LEGACY_FIXTURE_ENDPOINT");
    return new Response(JSON.stringify(body));
  };
  const liveInventory: typeof verifyLiveInventory = vi.fn(async (options) => ({
    inventorySha256: options.expectedInventorySha256,
    manifestSha256: candidate.manifestSha256,
    fileCount: candidate.files.filter((file) => file.path !== ".nojekyll")
      .length,
    retainedFileCount: candidate.files.length,
  }));
  const browser: typeof verifyReleaseBrowser = vi.fn(
    async (
      options: Parameters<typeof verifyReleaseBrowser>[0]
    ): Promise<Awaited<ReturnType<typeof verifyReleaseBrowser>>> => {
      expect(options.baseUrl).toBe("https://www.prodigic.com/zivv/");
      expect(options.prior.files).toEqual(priorFiles);
      expect(
        options.routes.some((route) => route.path === "newsletter/sfmusic")
      ).toBe(true);
      expect(
        options.routes.some((route) => route.path === "newsletter/bay-area")
      ).toBe(true);
      return {
        freshClient: true,
        cachedClient: true,
        routes: true,
        priorDatasetVersion: "synthetic-prior",
        observations: [
          {
            client: "fresh",
            viewport: "desktop",
            path: "shows",
            datasetVersion: candidate.datasetVersion,
            manifestSha256: candidate.manifestSha256,
            expectedText: ["Fixture Band"],
          },
        ],
      };
    }
  );
  const publication = (bytes: Buffer): WeeklyLegacyPublicationOptions => ({
    candidate: bytes,
    binding,
    prior,
    browserExecutable: process.execPath,
    githubToken: "synthetic-legacy-token",
    testTransport: { fetcher, liveInventory, browser },
  });
  return {
    binding,
    prior,
    requests,
    state,
    fetcher,
    publication,
    browser,
    liveInventory,
    priorFiles,
  };
}
