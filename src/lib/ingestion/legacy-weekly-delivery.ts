import { createHmac, timingSafeEqual } from "node:crypto";
import {
  closeSync,
  existsSync,
  readdirSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { canonicalJson } from "./sqlite-store.js";
import { loadBackupKey, writeDurableFile } from "./encrypted-backup.js";
import { withIngestionLock } from "./lock.js";
import { sha256 } from "./steve-preflight.js";
import { parseReleaseCandidate } from "./release-candidate.js";
import {
  parseWeeklyEditionLedger,
  markWeeklyEditionPublished,
  serializeWeeklyEditionLedger,
} from "./weekly.js";
import { resolvePrivateCandidateDirectory } from "./private-artifacts.js";
import {
  transitionWeeklyRun,
  type WeeklyRunState,
  type StageEvidence,
} from "./weekly-run-state.js";
import type { WeeklyRunJournal, WeeklyRunLease } from "./weekly-run-journal.js";
import {
  inspectLegacyPagesGithub,
  type LegacyPagesRunLocator,
  type LegacyPagesArtifactEvidence,
} from "./legacy-pages-github.js";
import { verifyLegacyArtifactCandidate } from "./legacy-pages-artifact.js";
import { verifyLiveInventory } from "./release-live-inventory.js";
import type { verifyReleaseBrowser } from "./release-browser.js";
import {
  PROMOTION_DESTINATIONS,
  promotionDigest,
} from "./promotion-control.js";

export interface WeeklyLegacyPublicationOptions {
  candidate: Buffer;
  binding: LegacyPagesRunLocator;
  prior: { directory: string; inventorySha256: string; manifestSha256: string };
  browserExecutable: string;
  githubToken?: string;
  /** Internal offline seams. Never accepted in native configuration. */
  testTransport?: {
    fetcher: typeof fetch;
    liveInventory?: typeof verifyLiveInventory;
    browser?: typeof verifyReleaseBrowser;
  };
}
const same = (a: unknown, b: unknown) => {
  if (canonicalJson(a) !== canonicalJson(b))
    throw Error("LEGACY_WEEKLY_AUTHORITY_CHANGED");
};
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("LEGACY_WEEKLY_AUTHORITY_INVALID");
  return value as Record<string, unknown>;
}
function regular(path: string) {
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.nlink !== 1 ||
    stat.size > 64 * 1024 * 1024
  )
    throw Error("LEGACY_WEEKLY_FILE_INVALID");
  return readFileSync(path);
}
function once(path: string, bytes: Buffer) {
  let fd: number | undefined;
  try {
    fd = openSync(path, "wx", 0o600);
    writeFileSync(fd, bytes);
    fsyncSync(fd);
  } catch (error) {
    if (
      !(
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "EEXIST"
      )
    )
      throw error;
    if (!regular(path).equals(bytes)) throw Error("LEGACY_WEEKLY_FILE_CHANGED");
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
function decode(value: unknown) {
  if (typeof value !== "string") throw Error("LEGACY_WEEKLY_AUTHORITY_INVALID");
  const bytes = Buffer.from(value, "base64");
  if (bytes.toString("base64") !== value)
    throw Error("LEGACY_WEEKLY_AUTHORITY_INVALID");
  return bytes;
}

export function readAuthenticatedLegacyWeeklyArtifact(
  bytes: Buffer,
  key: Buffer,
  scope: { stage: string; runId: string; candidateId: string }
) {
  if (bytes.length > 8 * 1024 * 1024 || key.length !== 32)
    throw Error("LEGACY_WEEKLY_AUTHORITY_INVALID");
  const envelope = object(JSON.parse(bytes.toString("utf8")));
  same(Object.keys(envelope).sort(), ["body", "mac"]);
  const body = object(envelope.body),
    expected = createHmac("sha256", key)
      .update("zivv-legacy-weekly-v1\n")
      .update(canonicalJson(body))
      .digest();
  if (
    typeof envelope.mac !== "string" ||
    !/^[a-f0-9]{64}$/.test(envelope.mac) ||
    !timingSafeEqual(expected, Buffer.from(envelope.mac, "hex"))
  )
    throw Error("LEGACY_WEEKLY_AUTHORITY_INVALID");
  same(bytes.toString("utf8"), canonicalJson(envelope) + "\n");
  if (
    body.schemaVersion !== 1 ||
    body.authority !== "legacy-pages" ||
    body.stage !== scope.stage ||
    body.runId !== scope.runId ||
    body.candidateId !== scope.candidateId
  )
    throw Error("LEGACY_WEEKLY_AUTHORITY_INVALID");
  return body;
}

/** Distinct legacy authority: genuine exact GitHub deployment + complete artifact
 * and fresh live proof. Never fabricates or changes controlled publisher history. */
export async function continueLegacyWeeklyDelivery(
  input: WeeklyLegacyPublicationOptions & {
    root: string;
    operatorDirectory: string;
    state: WeeklyRunState;
    journal: WeeklyRunJournal;
    lease: WeeklyRunLease;
    verifyContext(): void;
    heartbeatMs: number;
    stopAfter: "verify" | "acknowledge";
    onProgress(
      stage: "deploy" | "verify" | "acknowledge",
      phase: "started" | "artifact-saved" | "effect-committed" | "completed"
    ): Promise<void>;
  }
): Promise<{
  state: WeeklyRunState;
  status: "pending" | "completed";
  reason?: string;
}> {
  const candidate = parseReleaseCandidate(input.candidate),
    key = loadBackupKey(input.operatorDirectory, false);
  if (
    input.lease.scope !== "prodigic/zivv/production" ||
    candidate.basePath !== "/zivv/" ||
    candidate.applicationProvenanceSha256 === null
  )
    throw Error("LEGACY_WEEKLY_INPUT_INVALID");
  let state = input.journal.loadOwned(input.state.runId, input.lease);
  same(state, input.state);
  same(state.stages.find((s) => s.stage === "validate")?.evidence, {
    candidateId: candidate.candidateId,
    manifestSha256: candidate.manifestSha256,
  });
  if (state.stages.find((s) => s.stage === "validate")?.status !== "succeeded")
    throw Error("LEGACY_WEEKLY_VALIDATION_REQUIRED");
  let heartbeatError: unknown;
  const timer = setInterval(() => {
    try {
      input.verifyContext();
    } catch (error) {
      heartbeatError = error;
    }
  }, input.heartbeatMs);
  timer.unref();
  const guard = () => {
    if (heartbeatError) throw heartbeatError;
    input.verifyContext();
  };
  const item = (stage: "deploy" | "verify" | "acknowledge") =>
    state.stages.find((s) => s.stage === stage)!;
  const signed = (body: Record<string, unknown>) =>
    Buffer.from(
      canonicalJson({
        body,
        mac: createHmac("sha256", key)
          .update("zivv-legacy-weekly-v1\n")
          .update(canonicalJson(body))
          .digest("hex"),
      }) + "\n"
    );
  const readProof = (bytes: Buffer, stage: string) =>
    readAuthenticatedLegacyWeeklyArtifact(bytes, key, {
      stage,
      runId: state.runId,
      candidateId: candidate.candidateId,
    });
  const base = (stage: string) => ({
    schemaVersion: 1,
    authority: "legacy-pages",
    stage,
    runId: state.runId,
    candidateId: candidate.candidateId,
  });
  const transition = (
    stage: "deploy" | "verify" | "acknowledge",
    evidence: StageEvidence | null
  ) => {
    guard();
    state = input.journal.save(
      transitionWeeklyRun(
        state,
        state.revision,
        stage,
        evidence ? { status: "succeeded", evidence } : { status: "running" },
        Date.now()
      ),
      state.revision,
      input.lease
    );
  };
  const start = async (stage: "deploy" | "verify" | "acknowledge") => {
    if (item(stage).status === "pending") transition(stage, null);
    if (!["running", "succeeded"].includes(item(stage).status))
      throw Error("LEGACY_WEEKLY_STATE_INVALID");
    await input.onProgress(stage, "started");
    guard();
  };
  const evidence = (deploymentId: number) => ({
    candidateId: candidate.candidateId,
    manifestSha256: candidate.manifestSha256,
    deploymentId: String(deploymentId),
    destination: "production",
  });
  const saved = (stage: "deploy" | "verify" | "acknowledge") =>
    input.journal.readArtifact(state.runId, stage, item(stage).attempt);
  const published = (bytes: Buffer, after: Buffer) => {
    const current = parseWeeklyEditionLedger(
        JSON.parse(bytes.toString("utf8"))
      ),
      original = parseWeeklyEditionLedger(JSON.parse(after.toString("utf8")));
    if (
      current.publishedCutoffEpochMs === null ||
      current.publishedCutoffEpochMs < candidate.cutoffEpochMs
    )
      return false;
    return original.editions.every(
      (edition) =>
        canonicalJson(
          current.editions.find((e) => e.editionId === edition.editionId) ??
            null
        ) === canonicalJson(edition)
    );
  };
  try {
    guard();
    await start("deploy");
    const deploymentIntent = {
      ...base("deploy"),
      binding: input.binding,
      prior: input.prior,
    };
    let deployBytes = saved("deploy");
    if (!deployBytes) {
      if (item("deploy").status === "succeeded")
        throw Error("LEGACY_WEEKLY_PROOF_MISSING");
      deployBytes = signed(deploymentIntent);
      input.journal.writeArtifact(
        state.runId,
        "deploy",
        deployBytes,
        input.lease
      );
      await input.onProgress("deploy", "artifact-saved");
    }
    same(readProof(deployBytes, "deploy"), deploymentIntent);
    const weeklyPath = join(input.root, "data/ingestion/weekly-editions.json");
    let ackBytes = saved("acknowledge");
    if (ackBytes) {
      const ack = readProof(ackBytes, "acknowledge"),
        intent = object(ack.intent),
        after = decode(intent.after);
      validateIntent(intent);
      if (published(regular(weeklyPath), after)) {
        if (item("acknowledge").status !== "succeeded")
          transition("acknowledge", {
            candidateId: candidate.candidateId,
            editionId: candidate.editionId,
            cutoffEpochMs: candidate.cutoffEpochMs,
          });
        return { state, status: "completed" };
      }
      if (item("acknowledge").status === "succeeded")
        throw Error("LEGACY_WEEKLY_PUBLISHED_STATE_CHANGED");
    }
    const directory = resolvePrivateCandidateDirectory(
      join(
        input.operatorDirectory,
        "weekly-publication",
        state.runId,
        "legacy-pages"
      )
    );
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const archiveReceiptPath = join(directory, "archive-receipt.json");
    let retained:
      | { archive: Buffer; evidence: LegacyPagesArtifactEvidence }
      | undefined;
    if (existsSync(archiveReceiptPath)) {
      const proof = readProof(regular(archiveReceiptPath), "archive");
      same(proof.deploymentIntentSha256, sha256(deployBytes));
      const evidence = object(
        proof.deployment
      ) as unknown as LegacyPagesArtifactEvidence;
      if (!/^[a-f0-9]{64}$/.test(evidence.archiveSha256))
        throw Error("LEGACY_WEEKLY_AUTHORITY_INVALID");
      retained = {
        evidence,
        archive: regular(join(directory, evidence.archiveSha256 + ".zip")),
      };
    }
    const options = {
      token: input.githubToken,
      fetcher: input.testTransport?.fetcher,
      candidate,
      retained,
    };
    const current = await inspectLegacyPagesGithub(input.binding, options);
    guard();
    if (current.status === "attention-required") throw Error(current.reason);
    if (current.status === "pending")
      return { state, status: "pending", reason: current.reason };
    verifyLegacyArtifactCandidate(current.files, candidate);
    if (retained) same(retained.evidence, current.evidence);
    once(
      join(directory, current.evidence.archiveSha256 + ".zip"),
      current.archive
    );
    once(
      archiveReceiptPath,
      signed({
        ...base("archive"),
        deploymentIntentSha256: sha256(deployBytes),
        deployment: current.evidence,
      })
    );
    options.retained = { archive: current.archive, evidence: current.evidence };
    const old = readRetainedLegacyPrior(input.prior);
    const oldManifest = old.files.get("data/manifest.json");
    if (!oldManifest || sha256(oldManifest) !== input.prior.manifestSha256)
      throw Error("LEGACY_WEEKLY_PRIOR_RELEASE_UNVERIFIED");
    const before = regular(weeklyPath);
    if (
      sha256(before) !==
      candidate.configuration.find(
        (file) => file.path === "ingestion/weekly-editions.json"
      )?.sha256
    )
      throw Error("LEGACY_WEEKLY_PREIMAGE_CHANGED");
    const weekly = parseWeeklyEditionLedger(
        JSON.parse(before.toString("utf8"))
      ),
      priorManifest = object(JSON.parse(oldManifest.toString("utf8")));
    if (
      weekly.publishedCutoffEpochMs === null ||
      object(priorManifest.weeklyEdition).endEpochMs !==
        weekly.publishedCutoffEpochMs
    )
      throw Error("LEGACY_WEEKLY_PRIOR_CUTOFF_MISMATCH");
    if (item("deploy").status === "succeeded")
      same(item("deploy").evidence, evidence(current.evidence.deploymentId));
    else {
      transition("deploy", evidence(current.evidence.deploymentId));
      await input.onProgress("deploy", "completed");
    }
    await start("verify");
    const inventorySha256 = promotionDigest(candidate.files),
      live = input.testTransport?.liveInventory ?? verifyLiveInventory;
    const liveInput = {
      destination: "production" as const,
      files: current.files,
      expectedInventorySha256: inventorySha256,
      timeoutMs: 180000,
    };
    const inventoryBefore = await live(liveInput);
    guard();
    const { buildReleaseBrowserPlan, verifyReleaseBrowser } =
      await import("./release-browser.js");
    guard();
    const plan = buildReleaseBrowserPlan(current.files, Date.now());
    const heading = new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    }).format(new Date(candidate.editionId + "T12:00:00Z"));
    plan.routes.push(
      {
        path: "newsletter/sfmusic",
        expectedText: [
          "Week of " + heading,
          "San Francisco Events",
          "Nearby Events",
        ],
      },
      {
        path: "newsletter/bay-area",
        expectedText: ["Week of " + heading, "This week’s shows on The List"],
      }
    );
    const browser = await (
      input.testTransport?.browser ?? verifyReleaseBrowser
    )(
      {
        destination: "production",
        baseUrl: PROMOTION_DESTINATIONS.production.liveUrl,
        ...plan,
        prior: { files: old.files },
        timeoutMs: 300000,
      },
      {
        launchBrowser: async () => {
          const { chromium } = await import("playwright");
          return chromium.launch({
            headless: true,
            executablePath: input.browserExecutable,
          });
        },
      }
    );
    guard();
    if (
      browser.freshClient !== true ||
      browser.cachedClient !== true ||
      browser.routes !== true ||
      !browser.observations.length
    )
      throw Error("LEGACY_WEEKLY_BROWSER_UNVERIFIED");
    const inventoryAfter = await live(liveInput);
    guard();
    for (const observed of [inventoryBefore, inventoryAfter])
      if (
        observed.inventorySha256 !== inventorySha256 ||
        observed.manifestSha256 !== candidate.manifestSha256 ||
        observed.retainedFileCount !== candidate.files.length
      )
        throw Error("LEGACY_WEEKLY_LIVE_MISMATCH");
    const rechecked = await inspectLegacyPagesGithub(input.binding, options);
    guard();
    if (rechecked.status !== "verified-artifact")
      throw Error("LEGACY_WEEKLY_DEPLOYMENT_CHANGED");
    same(rechecked.evidence, current.evidence);
    verifyLegacyArtifactCandidate(rechecked.files, candidate);
    let verifyBytes = saved("verify");
    if (verifyBytes) {
      const proof = readProof(verifyBytes, "verify");
      same(proof.deployment, current.evidence);
      same(proof.prior, old.evidence);
      same(proof.deploymentIntentSha256, sha256(deployBytes));
    } else {
      if (item("verify").status === "succeeded")
        throw Error("LEGACY_WEEKLY_PROOF_MISSING");
      verifyBytes = signed({
        ...base("verify"),
        deploymentIntentSha256: sha256(deployBytes),
        deployment: current.evidence,
        prior: old.evidence,
        inventoryBefore,
        inventoryAfter,
        browser,
        verifiedAt: new Date().toISOString(),
      });
      input.journal.writeArtifact(
        state.runId,
        "verify",
        verifyBytes,
        input.lease
      );
      await input.onProgress("verify", "artifact-saved");
    }
    if (item("verify").status === "succeeded")
      same(item("verify").evidence, evidence(current.evidence.deploymentId));
    else {
      transition("verify", evidence(current.evidence.deploymentId));
      await input.onProgress("verify", "completed");
    }
    if (input.stopAfter === "verify") return { state, status: "completed" };
    await start("acknowledge");
    if (!ackBytes) {
      const after = Buffer.from(
        serializeWeeklyEditionLedger(
          markWeeklyEditionPublished(weekly, candidate.editionId).ledger
        )
      );
      const intent = {
        schemaVersion: 1,
        runId: state.runId,
        candidateId: candidate.candidateId,
        verificationReceiptId: sha256(verifyBytes),
        before: before.toString("base64"),
        after: after.toString("base64"),
        createdAt: new Date().toISOString(),
      };
      validateIntent(intent);
      ackBytes = signed({ ...base("acknowledge"), intent });
      input.journal.writeArtifact(
        state.runId,
        "acknowledge",
        ackBytes,
        input.lease
      );
      await input.onProgress("acknowledge", "artifact-saved");
    }
    const intent = object(readProof(ackBytes, "acknowledge").intent);
    validateIntent(intent);
    await input.journal.guardOperation(input.lease, () =>
      withIngestionLock(input.root, async () => {
        guard();
        const currentBytes = regular(weeklyPath),
          after = decode(intent.after);
        if (!published(currentBytes, after)) {
          if (!currentBytes.equals(decode(intent.before)))
            throw Error("LEGACY_WEEKLY_PREIMAGE_CHANGED");
          writeDurableFile(weeklyPath, after);
        }
        guard();
        if (!published(regular(weeklyPath), after))
          throw Error("LEGACY_WEEKLY_ACK_READBACK_FAILED");
      })
    );
    await input.onProgress("acknowledge", "effect-committed");
    guard();
    transition("acknowledge", {
      candidateId: candidate.candidateId,
      editionId: candidate.editionId,
      cutoffEpochMs: candidate.cutoffEpochMs,
    });
    await input.onProgress("acknowledge", "completed");
    return { state, status: "completed" };
  } finally {
    clearInterval(timer);
  }
  function validateIntent(intent: Record<string, unknown>) {
    if (
      intent.schemaVersion !== 1 ||
      intent.runId !== state.runId ||
      intent.candidateId !== candidate.candidateId
    )
      throw Error("LEGACY_WEEKLY_AUTHORITY_INVALID");
    const proof = saved("verify");
    if (!proof || sha256(proof) !== intent.verificationReceiptId)
      throw Error("LEGACY_WEEKLY_PROOF_MISSING");
    const verified = readProof(proof, "verify");
    const deployed = saved("deploy");
    if (!deployed || verified.deploymentIntentSha256 !== sha256(deployed))
      throw Error("LEGACY_WEEKLY_AUTHORITY_CHANGED");
    const before = decode(intent.before),
      after = decode(intent.after);
    if (
      sha256(before) !==
      candidate.configuration.find(
        (file) => file.path === "ingestion/weekly-editions.json"
      )?.sha256
    )
      throw Error("LEGACY_WEEKLY_PREIMAGE_CHANGED");
    const weekly = parseWeeklyEditionLedger(
        JSON.parse(before.toString("utf8"))
      ),
      edition = weekly.editions.find(
        (e) => e.editionId === candidate.editionId
      );
    if (
      !edition ||
      edition.endEpochMs !== candidate.cutoffEpochMs ||
      sha256(canonicalJson(edition.eventIds)) !== candidate.membershipSha256
    )
      throw Error("LEGACY_WEEKLY_FROZEN_STATE_CHANGED");
    same(
      after.toString("base64"),
      Buffer.from(
        serializeWeeklyEditionLedger(
          markWeeklyEditionPublished(weekly, candidate.editionId).ledger
        )
      ).toString("base64")
    );
  }
}

/** Pinned last-good bytes seed cached clients, never confer current publication authority. */
export function readRetainedLegacyPrior(
  prior: WeeklyLegacyPublicationOptions["prior"]
) {
  if (
    !/^[a-f0-9]{64}$/.test(prior.inventorySha256) ||
    !/^[a-f0-9]{64}$/.test(prior.manifestSha256)
  )
    throw Error("LEGACY_WEEKLY_PRIOR_RELEASE_UNVERIFIED");
  const directory = resolvePrivateCandidateDirectory(prior.directory);
  const files = new Map<string, Buffer>();
  let total = 0,
    visited = 0;
  const walk = (parent: string, prefix: string) => {
    const stat = lstatSync(parent);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw Error("LEGACY_WEEKLY_PRIOR_RELEASE_UNVERIFIED");
    for (const name of readdirSync(parent).sort()) {
      if (
        ++visited > 10000 ||
        /[\\?#%\p{Cc}]/u.test(name) ||
        [".", ".."].includes(name)
      )
        throw Error("LEGACY_WEEKLY_PRIOR_RELEASE_UNVERIFIED");
      const path = join(parent, name),
        relative = prefix + name,
        item = lstatSync(path);
      if (item.isSymbolicLink())
        throw Error("LEGACY_WEEKLY_PRIOR_RELEASE_UNVERIFIED");
      if (item.isDirectory()) walk(path, relative + "/");
      else {
        if (!item.isFile() || item.nlink !== 1 || item.size > 32 * 1024 * 1024)
          throw Error("LEGACY_WEEKLY_PRIOR_RELEASE_UNVERIFIED");
        total += item.size;
        if (total > 128 * 1024 * 1024)
          throw Error("LEGACY_WEEKLY_PRIOR_RELEASE_UNVERIFIED");
        files.set(relative, regular(path));
      }
    }
  };
  walk(directory, "");
  const inventory = [...files]
    .map(([path, bytes]) => ({
      path,
      size: bytes.length,
      sha256: sha256(bytes),
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (
    !files.has("index.html") ||
    !files.has("data/manifest.json") ||
    promotionDigest(inventory) !== prior.inventorySha256 ||
    sha256(files.get("data/manifest.json")!) !== prior.manifestSha256
  )
    throw Error("LEGACY_WEEKLY_PRIOR_RELEASE_UNVERIFIED");
  return {
    files,
    evidence: {
      inventorySha256: prior.inventorySha256,
      manifestSha256: prior.manifestSha256,
    },
  };
}
