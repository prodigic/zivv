import { parsePagesValidationPolicy } from "./pages-validation-policy.js";
import { verifySingleRunPagesAuthority } from "./same-run-pages-authority.js";
import { isReleasePublicPath } from "./release-candidate.js";
import {
  verifySteveWebAdmission,
  type SteveWebAdmission,
} from "./steve-web-admission.js";
import { withIngestionLock } from "./lock.js";
import {
  downloadWebPagesArtifact,
  readWebPagesArtifactZip,
  verifyWebArtifactMetadata,
} from "./web-pages-artifact.js";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DataManifest } from "../../types/data.js";
import {
  canonicalJson,
  ledgerDigest,
  readSqliteLedger,
} from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";
import {
  activeWebEdition,
  guardWebRelease,
  readWebReleaseFile,
  retainWebReleaseFile,
  webWeeklySummary,
} from "./web-site-edition.js";
import {
  observeExactLegacyMainRun,
  type LegacyMainBinding,
} from "./legacy-main-observation.js";
import {
  promotionDigest,
  PROMOTION_DESTINATIONS,
} from "./promotion-control.js";
import {
  buildReleaseBrowserPlan,
  verifyReleaseBrowser,
} from "./release-browser.js";
import { verifyLiveInventory } from "./release-live-inventory.js";
import { synchronizeEncryptedSnapshot } from "./encrypted-backup.js";
import { webSourceLabel } from "../../utils/web-source.js";

export interface WebSiteBinding extends LegacyMainBinding {
  artifactId: number;
  testRunId: number;
  testRunAttempt: number;
}
const fail = (): never => {
  throw Error("WEB_SITE_ACK_REFUSED");
};
export function webReleaseInventory(files: ReadonlyMap<string, Buffer>) {
  if (
    !files.has("index.html") ||
    !files.has("data/manifest.json") ||
    files.size > 5000
  )
    return fail();
  let total = 0;
  return [...files]
    .map(([path, bytes]) => {
      total += bytes.length;
      if (
        total > 128 * 1024 * 1024 ||
        !path ||
        path.includes("\\") ||
        /[?#%]/.test(path) ||
        [...path].some(
          (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127
        ) ||
        path.split("/").some((x) => !x || x === "." || x === "..") ||
        !isReleasePublicPath(path)
      )
        return fail();
      return { path, size: bytes.length, sha256: sha256(bytes) };
    })
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
async function json(response: Response): Promise<Record<string, unknown>> {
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
  return JSON.parse(Buffer.concat(parts).toString()) as Record<string, unknown>;
}
/** Exact runs and all required partitions, never a latest-green lookup. */
export async function verifyWebMainAuthority(
  binding: WebSiteBinding,
  manifest: Buffer,
  fetcher: typeof fetch = fetch,
  downloadArtifact: (id: number) => Buffer = downloadWebPagesArtifact
) {
  const { testRunId, testRunAttempt, artifactId, ...legacy } = binding;
  if (
    !Number.isSafeInteger(artifactId) ||
    artifactId < 1 ||
    !Number.isSafeInteger(testRunId) ||
    testRunId < 1 ||
    !Number.isSafeInteger(testRunAttempt) ||
    testRunAttempt < 1
  )
    return fail();
  const observed = await observeExactLegacyMainRun(legacy, { fetcher });
  if (observed.status !== "verification-required" || observed.mainAdvanced)
    return fail();
  const get = async (path: string) =>
    json(
      await fetcher("https://api.github.com/repos/prodigic/zivv/" + path, {
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: { Accept: "application/vnd.github+json" },
      })
    );
  const policyResponse = await fetcher(
    "https://raw.githubusercontent.com/prodigic/zivv/" +
      binding.sourceCommit +
      "/.github/ingestion-partitions.json",
    { redirect: "error", signal: AbortSignal.timeout(15000) }
  );
  let policy;
  try {
    policy = parsePagesValidationPolicy(
      policyResponse.status,
      policyResponse.status === 200 ? await json(policyResponse) : undefined
    );
  } catch {
    return fail();
  }
  const partitions = policy.partitions;
  let singleRun:
    | Awaited<ReturnType<typeof verifySingleRunPagesAuthority>>
    | undefined;
  if (policy.kind === "same-run-v2")
    singleRun = await verifySingleRunPagesAuthority(
      binding,
      fetcher,
      downloadArtifact
    );
  else {
    const test = await get("actions/runs/" + testRunId);
    if (
      test.id !== testRunId ||
      test.run_attempt !== testRunAttempt ||
      test.head_sha !== binding.sourceCommit ||
      test.head_branch !== "main" ||
      test.event !== "push" ||
      test.path !== ".github/workflows/test.yml" ||
      test.status !== "completed" ||
      test.conclusion !== "success" ||
      (test.repository as { full_name?: string })?.full_name !== "prodigic/zivv"
    )
      return fail();
    for (const [id, prefix] of [
      [binding.runId, "Pages ingestion checks"],
      [testRunId, "Ingestion Tests"],
    ] as const) {
      const result = await get("actions/runs/" + id + "/jobs?per_page=100"),
        jobs = result.jobs as {
          name: string;
          status: string;
          conclusion: string;
        }[];
      if (
        !Array.isArray(jobs) ||
        jobs.length !== result.total_count ||
        jobs.some((j) => j.status !== "completed" || j.conclusion !== "success")
      )
        return fail();
      for (const part of partitions) {
        if (
          jobs.filter((j) => j.name === prefix + " (" + part + ")").length !== 1
        )
          return fail();
      }
      if (
        id === binding.runId &&
        ["build", "deploy", "publisher-mode"].some(
          (name) => jobs.filter((j) => j.name === name).length !== 1
        )
      )
        return fail();
    }
  }
  const response = await fetcher(
    "https://raw.githubusercontent.com/prodigic/zivv/" +
      binding.sourceCommit +
      "/public/data/manifest.json",
    { redirect: "error", signal: AbortSignal.timeout(15000) }
  );
  // Reuse the bounded JSON reader; compare canonical content as GitHub can normalize transport.
  if (
    canonicalJson(await json(response)) !==
      canonicalJson(JSON.parse(manifest.toString())) ||
    sha256(manifest) !== binding.manifestSha256
  )
    return fail();
  return singleRun ?? { format: "legacy" as const };
}
/** Record publication of only this separate web view; no canonical weekly write exists here.
 * Test dependencies emulate the same closed remote authorities; the CLI exposes none. */
export async function acknowledgeSteveWebSite(
  input: {
    root: string;
    binding: WebSiteBinding;
    files: ReadonlyMap<string, Buffer>;
    priorFiles: ReadonlyMap<string, Buffer>;
  },
  dependencies: {
    fetcher?: typeof fetch;
    downloadArtifact?: (id: number) => Buffer;
    inventory?: typeof verifyLiveInventory;
    browser?: typeof verifyReleaseBrowser;
    onProgress?: (phase: "intent" | "verified" | "acknowledged") => void;
  } = {}
) {
  const root = input.root,
    location = guardWebRelease(root),
    binding = structuredClone(input.binding);
  const files = new Map([...input.files].map(([p, b]) => [p, Buffer.from(b)])),
    priorFiles = new Map(
      [...input.priorFiles].map(([p, b]) => [p, Buffer.from(b)])
    );
  const inventory = webReleaseInventory(files),
    priorInventory = webReleaseInventory(priorFiles),
    manifestBytes = files.get("data/manifest.json")!;
  const manifest = JSON.parse(manifestBytes.toString()) as DataManifest,
    weeklyPath = join(root, "data/ingestion/weekly-editions.json"),
    weekly = readWebReleaseFile(weeklyPath),
    frozen = readWebReleaseFile(join(root, "data/ingestion/web-edition.json"));
  const ledger = readSqliteLedger(location.path);
  const web = activeWebEdition(JSON.parse(frozen.toString()), ledger, weekly);
  if (
    !web ||
    manifest.sourceLedgerRevision !== web.ledgerRevision ||
    canonicalJson(manifest.webSourceEdition) !== canonicalJson(web) ||
    canonicalJson(manifest.weeklyEdition) !==
      canonicalJson(webWeeklySummary(web)) ||
    binding.manifestSha256 !== sha256(manifestBytes) ||
    binding.candidateId !==
      sha256(
        canonicalJson({
          frozenSha256: sha256(frozen),
          manifestSha256: binding.manifestSha256,
        })
      )
  )
    return fail();
  const sourceDirectory = join(
      location.directory,
      "web-source-admissions",
      web.decisionSha256
    ),
    decision = JSON.parse(
      readWebReleaseFile(join(sourceDirectory, "decision.json")).toString()
    ) as SteveWebAdmission;
  const batch = verifySteveWebAdmission(
    readWebReleaseFile(join(sourceDirectory, "source.txt"), 2 * 1024 * 1024),
    readWebReleaseFile(join(sourceDirectory, "batch.json")),
    decision
  );
  if (
    sha256(canonicalJson(decision)) !== web.decisionSha256 ||
    batch.runId !== web.runId ||
    decision.sourceDate !== web.sourceDate ||
    decision.releaseDate !== web.releaseDate ||
    decision.sourceId !== web.sourceId ||
    decision.sourceUrl !== web.sourceUrl ||
    decision.sourceSha256 !== web.sourceSha256 ||
    decision.batchSha256 !== web.batchSha256 ||
    decision.expectedPublishedCutoffEpochMs !== web.publishedCutoffEpochMs ||
    canonicalJson([...decision.eventIds].sort()) !==
      canonicalJson([...web.eventIds].sort()) ||
    !readWebReleaseFile(join(sourceDirectory, "freeze.json")).equals(frozen)
  )
    return fail();
  const directory = join(
      location.directory,
      "web-source-admissions",
      web.decisionSha256,
      "releases",
      binding.candidateId
    ),
    intent = Buffer.from(
      canonicalJson({
        kind: "web-site-publication-intent",
        binding,
        frozenSha256: sha256(frozen),
        weeklySha256: sha256(weekly),
        inventory,
        priorInventory,
      }) + "\n"
    );
  await synchronizeEncryptedSnapshot(root);
  // Private rollback bytes are durable before verification and never deployed by this command.
  for (const [p, b] of priorFiles)
    retainWebReleaseFile(join(directory, "prior", p), b);
  for (const [p, b] of files)
    retainWebReleaseFile(join(directory, "site", p), b);
  retainWebReleaseFile(join(directory, "intent.json"), intent);
  dependencies.onProgress?.("intent");
  const context = () => {
    guardWebRelease(root);
    if (
      !readWebReleaseFile(weeklyPath).equals(weekly) ||
      !readWebReleaseFile(join(root, "data/ingestion/web-edition.json")).equals(
        frozen
      ) ||
      ledgerDigest(readSqliteLedger(location.path)) !== web.ledgerRevision
    )
      return fail();
  };
  context();
  const authority = await verifyWebMainAuthority(
    binding,
    manifestBytes,
    dependencies.fetcher,
    dependencies.downloadArtifact
  );
  const zip = (dependencies.downloadArtifact ?? downloadWebPagesArtifact)(
    binding.artifactId
  );
  const metadata = await json(
    await (dependencies.fetcher ?? fetch)(
      "https://api.github.com/repos/prodigic/zivv/actions/artifacts/" +
        binding.artifactId,
      { redirect: "error", signal: AbortSignal.timeout(15000) }
    )
  );
  const artifact = verifyWebArtifactMetadata(
      metadata,
      binding,
      zip,
      authority.format === "same-run-v2" ? "same-run-v2" : undefined
    ),
    artifactFiles = readWebPagesArtifactZip(
      zip,
      authority.format === "same-run-v2" ? authority.archiveSha256 : undefined
    );
  if (
    canonicalJson(webReleaseInventory(artifactFiles)) !==
    canonicalJson(inventory)
  )
    return fail();
  retainWebReleaseFile(join(directory, "pages-artifact.zip"), zip);
  retainWebReleaseFile(
    join(directory, "artifact-proof.json"),
    Buffer.from(canonicalJson(artifact) + "\n")
  );
  const check = dependencies.inventory ?? verifyLiveInventory,
    options = {
      destination: "production" as const,
      files,
      expectedInventorySha256: promotionDigest(inventory),
    };
  const before = await check(options),
    planEpochMs = Date.now(),
    plan = buildReleaseBrowserPlan(files, planEpochMs);
  for (const route of plan.routes) route.expectedText.push(webSourceLabel(web));
  const browser = await (dependencies.browser ?? verifyReleaseBrowser)({
    ...plan,
    destination: "production",
    baseUrl: PROMOTION_DESTINATIONS.production.liveUrl,
    prior: { files: priorFiles },
  });
  const after = await check(options);
  context();
  const afterAuthority = await verifyWebMainAuthority(
    binding,
    manifestBytes,
    dependencies.fetcher,
    dependencies.downloadArtifact
  );
  if (canonicalJson(afterAuthority) !== canonicalJson(authority)) return fail();
  const evidencePath = join(directory, "verification.json");
  if (!existsSync(evidencePath))
    retainWebReleaseFile(
      evidencePath,
      Buffer.from(
        canonicalJson({
          binding,
          ...(authority.format === "same-run-v2" ? { authority } : {}),
          observedAtEpochMs: Date.now(),
          planEpochMs,
          plan,
          before,
          browser,
          after,
        }) + "\n"
      )
    );
  const evidence = readWebReleaseFile(evidencePath, 16 * 1024 * 1024),
    saved = JSON.parse(evidence.toString());
  const savedPlan = buildReleaseBrowserPlan(files, saved.planEpochMs);
  for (const route of savedPlan.routes)
    route.expectedText.push(webSourceLabel(web));
  if (
    canonicalJson(saved.binding) !== canonicalJson(binding) ||
    (authority.format === "same-run-v2" &&
      canonicalJson(saved.authority) !== canonicalJson(authority)) ||
    !Number.isSafeInteger(saved.planEpochMs) ||
    saved.planEpochMs > saved.observedAtEpochMs ||
    saved.observedAtEpochMs > Date.now() ||
    canonicalJson(saved.plan) !== canonicalJson(savedPlan) ||
    canonicalJson(saved.before) !== canonicalJson(before) ||
    canonicalJson(saved.after) !== canonicalJson(after) ||
    saved.browser?.freshClient !== true ||
    saved.browser?.cachedClient !== true ||
    saved.browser?.routes !== true ||
    saved.browser.priorDatasetVersion !==
      JSON.parse(priorFiles.get("data/manifest.json")!.toString())
        .datasetVersion
  )
    return fail();
  const expectedObservations = savedPlan.routes.flatMap((route) =>
    ["fresh", "cached"].flatMap((client) =>
      ["desktop", "mobile"].map((viewport) => ({
        client,
        viewport,
        path: route.path,
        datasetVersion: manifest.datasetVersion,
        manifestSha256: binding.manifestSha256,
        expectedText: route.expectedText,
        ...(route.expectedLinks ? { expectedLinks: route.expectedLinks } : {}),
      }))
    )
  );
  const sorted = (items: unknown[]) =>
    items.map((x) => canonicalJson(x)).sort();
  if (
    !Array.isArray(saved.browser.observations) ||
    canonicalJson(sorted(saved.browser.observations)) !==
      canonicalJson(sorted(expectedObservations))
  )
    return fail();
  dependencies.onProgress?.("verified");
  context();
  await synchronizeEncryptedSnapshot(root);
  context();
  const receipt = {
    kind: "verified-web-site-publication",
    binding,
    sourceDate: web.sourceDate,
    releaseDate: web.releaseDate,
    eventCount: web.eventIds.length,
    ledgerRevision: web.ledgerRevision,
    frozenSha256: sha256(frozen),
    verificationSha256: sha256(evidence),
    publicInventorySha256: promotionDigest(inventory),
    priorInventorySha256: promotionDigest(priorInventory),
    canonicalEmailCutoffEpochMs: web.publishedCutoffEpochMs,
    cutoffUnchanged: true,
  };
  const receiptPath = join(directory, "acknowledgement.json"),
    replay = existsSync(receiptPath);
  await withIngestionLock(root, async () => {
    context();
    retainWebReleaseFile(
      receiptPath,
      Buffer.from(canonicalJson(receipt) + "\n")
    );
    context();
  });
  dependencies.onProgress?.("acknowledged");
  context();
  return { receipt, replay };
}
