import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  openSync,
  closeSync,
  fsyncSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  inspectRetainedSteveEmailContinuation,
  requireConfiguredSteveEmailLoadOperator,
} from "./steve-email-load.js";
import { archiveRetainedSteveEmails } from "./steve-text-archive.js";
import { runWeeklyImport } from "./weekly-import-runner.js";
import {
  WeeklyRunJournal,
  validateWeeklyJournalRecoverySnapshot,
} from "./weekly-run-journal.js";
import {
  parseWeeklyRunState,
  type WeeklyRunState,
} from "./weekly-run-state.js";
import { parseWeeklyEditionLedger, fridayDeliveryTimes } from "./weekly.js";
import { canonicalJson, ledgerDigest } from "./sqlite-store.js";
import { sha256 } from "./steve-preflight.js";
import {
  loadBackupKey,
  decryptLedgerSnapshot,
  writeDurableFile,
} from "./encrypted-backup.js";
import { resolvePrivateCandidateDirectory } from "./private-artifacts.js";
import { readPublishableCandidate } from "./reviewed-candidate.js";
import {
  createAuthoritativePromotionControlTransport,
  createRemotePromotionControlStore,
} from "./promotion-control-git.js";
import {
  parsePromotionControl,
  validatePromotionAppend,
} from "./promotion-control.js";
import {
  readAuthenticatedLegacyWeeklyArtifact,
  type WeeklyLegacyPublicationOptions,
} from "./legacy-weekly-delivery.js";
import type { WeeklyPublicationOptions } from "./weekly-publication.js";
import type { WeeklyCandidateBuildOptions } from "./weekly-candidate-runner.js";
import {
  captureOperatorRecoveryCheckpoint,
  encryptOperatorRecovery,
  decryptOperatorRecovery,
} from "./operator-recovery.js";
import { captureFridayReleaseDrafts } from "./friday-release-drafts.js";
import {
  observeExactLegacyMainRun,
  parseLegacyMainBinding,
  type LegacyMainBinding,
} from "./legacy-main-observation.js";

export interface FridayReleaseConfig {
  schemaVersion: 1;
  operatorDirectory: string;
  accountId: string;
  editionId: string;
  archiveDirectory: string;
  backupDirectory: string;
  browserExecutable: string;
  build: WeeklyCandidateBuildOptions;
  publication:
    | { kind: "catalog" }
    | { kind: "controlled"; workflowCommit: string }
    | { kind: "legacy-main"; binding: LegacyMainBinding }
    | {
        kind: "legacy-verified";
        binding: LegacyMainBinding;
        prior: WeeklyLegacyPublicationOptions["prior"];
      };
}
export interface FridayReleaseReport {
  editionId: string;
  status: "pending" | "prepared" | "completed" | "attention-required";
  stage: "load" | "archive" | "candidate" | "drafts" | "publication" | "backup";
  runId?: string;
  candidateId?: string;
  reason?: string;
  draftsSha256?: string;
  backupScope?: "operator-capsule" | "catalog-weekly";
  recoveryGap?: string;
  archiveAttention?: string;
  draftsAttention?: "FRIDAY_DRAFT_BROWSER_UNAVAILABLE";
}
export interface FridayReleaseDependencies {
  now?: () => number;
  /** Internal fixture seam; never accepted in the scheduler configuration. */
  publication?: (candidate: Buffer) => WeeklyPublicationOptions;
  drafts?: typeof captureFridayReleaseDrafts;
  legacyFetch?: typeof fetch;
  legacyPublication?: (candidate: Buffer) => WeeklyLegacyPublicationOptions;
  onProgress?: Parameters<typeof runWeeklyImport>[0]["onProgress"];
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("FRIDAY_RELEASE_CONFIG_INVALID");
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, fields: string[]) {
  if (
    Object.keys(value).length !== fields.length ||
    fields.some((field) => !Object.hasOwn(value, field))
  )
    throw Error("FRIDAY_RELEASE_CONFIG_INVALID");
}
function privatePath(value: unknown): string {
  if (typeof value !== "string" || value.length > 4096 || !isAbsolute(value))
    throw Error("FRIDAY_RELEASE_CONFIG_INVALID");
  return resolve(value);
}
/** Parse a secret-free, explicitly edition-bound native continuation profile. */
export function parseFridayReleaseConfig(bytes: Buffer): FridayReleaseConfig {
  try {
    if (!Buffer.isBuffer(bytes) || bytes.length < 1 || bytes.length > 16384)
      throw Error();
    const value = record(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
    );
    keys(value, [
      "schemaVersion",
      "operatorDirectory",
      "accountId",
      "editionId",
      "archiveDirectory",
      "backupDirectory",
      "browserExecutable",
      "build",
      "publication",
    ]);
    if (
      value.schemaVersion !== 1 ||
      typeof value.accountId !== "string" ||
      value.accountId.length > 320 ||
      !/^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+$/u.test(value.accountId) ||
      typeof value.editionId !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value.editionId)
    )
      throw Error();
    const date = new Date(value.editionId + "T12:00:00Z");
    if (
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value.editionId ||
      date.getUTCDay() !== 5
    )
      throw Error();
    const build = record(value.build);
    keys(build, ["sourceCommit", "purpose", "basePath", "npmCli"]);
    if (
      typeof build.sourceCommit !== "string" ||
      !/^[a-f0-9]{40}$/.test(build.sourceCommit) ||
      build.purpose !== "release" ||
      build.basePath !== "/zivv/"
    )
      throw Error();
    const publication = record(value.publication);
    let selected: FridayReleaseConfig["publication"];
    if (publication.kind === "catalog") {
      keys(publication, ["kind"]);
      selected = { kind: "catalog" };
    } else if (publication.kind === "controlled") {
      keys(publication, ["kind", "workflowCommit"]);
      if (
        typeof publication.workflowCommit !== "string" ||
        !/^[a-f0-9]{40}$/.test(publication.workflowCommit)
      )
        throw Error();
      selected = {
        kind: "controlled",
        workflowCommit: publication.workflowCommit,
      };
    } else if (publication.kind === "legacy-main") {
      keys(publication, ["kind", "binding"]);
      selected = {
        kind: "legacy-main",
        binding: parseLegacyMainBinding(publication.binding),
      };
    } else if (publication.kind === "legacy-verified") {
      keys(publication, ["kind", "binding", "prior"]);
      const prior = record(publication.prior);
      keys(prior, ["directory", "inventorySha256", "manifestSha256"]);
      if (
        typeof prior.manifestSha256 !== "string" ||
        !/^[a-f0-9]{64}$/.test(prior.manifestSha256) ||
        typeof prior.inventorySha256 !== "string" ||
        !/^[a-f0-9]{64}$/.test(prior.inventorySha256)
      )
        throw Error();
      selected = {
        kind: "legacy-verified",
        binding: parseLegacyMainBinding(publication.binding),
        prior: {
          directory: privatePath(prior.directory),
          inventorySha256: prior.inventorySha256,
          manifestSha256: prior.manifestSha256,
        },
      };
    } else throw Error();
    return {
      schemaVersion: 1,
      operatorDirectory: privatePath(value.operatorDirectory),
      accountId: value.accountId,
      editionId: value.editionId,
      archiveDirectory: privatePath(value.archiveDirectory),
      backupDirectory: privatePath(value.backupDirectory),
      browserExecutable: privatePath(value.browserExecutable),
      build: {
        sourceCommit: build.sourceCommit,
        purpose: "release",
        basePath: "/zivv/",
        npmCli: privatePath(build.npmCli),
      },
      publication: selected,
    };
  } catch {
    throw Error("FRIDAY_RELEASE_CONFIG_INVALID");
  }
}
function regular(path: string, max = 256 * 1024 * 1024) {
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.nlink !== 1 ||
    stat.size > max
  )
    throw Error("FRIDAY_RELEASE_FILE_INVALID");
  return readFileSync(path);
}
function bindOnce(path: string, bytes: Buffer) {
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
    if (!regular(path).equals(bytes))
      throw Error("FRIDAY_RELEASE_LEGACY_BINDING_CHANGED");
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
function journalState(home: string, runId: string) {
  const journal = new WeeklyRunJournal(home);
  try {
    const state = journal.load(runId);
    if (!state) throw Error("FRIDAY_RELEASE_RUN_MISSING");
    return state;
  } finally {
    journal.close();
  }
}
function artifact(
  home: string,
  state: WeeklyRunState,
  stage: "freeze" | "export" | "acknowledge"
) {
  const entry = state.stages.find((item) => item.stage === stage)!;
  const journal = new WeeklyRunJournal(home);
  try {
    return journal.readArtifact(state.runId, stage, entry.attempt);
  } finally {
    journal.close();
  }
}
async function validatedBundle(
  home: string,
  state: WeeklyRunState,
  config: FridayReleaseConfig
) {
  const checked = state.stages.find((item) => item.stage === "validate");
  if (checked?.status !== "succeeded" || !checked.evidence)
    throw Error("FRIDAY_RELEASE_VALIDATION_MISSING");
  const saved = artifact(home, state, "export");
  if (!saved) throw Error("FRIDAY_RELEASE_EXPORT_MISSING");
  const intent = record(JSON.parse(saved.toString("utf8")));
  if (typeof intent.workDirectory !== "string")
    throw Error("FRIDAY_RELEASE_EXPORT_INVALID");
  const parent = resolvePrivateCandidateDirectory(
    join(home, "weekly-candidates")
  );
  const work = resolvePrivateCandidateDirectory(intent.workDirectory),
    child = relative(parent, work);
  if (
    !child ||
    child === ".." ||
    child.startsWith(".." + sep) ||
    isAbsolute(child) ||
    lstatSync(work).isSymbolicLink()
  )
    throw Error("FRIDAY_RELEASE_EXPORT_INVALID");
  const directories = readdirSync(work, { withFileTypes: true }).filter(
    (entry) =>
      entry.name.startsWith("candidate-") &&
      entry.isDirectory() &&
      !entry.isSymbolicLink()
  );
  if (directories.length !== 1) throw Error("FRIDAY_RELEASE_EXPORT_INVALID");
  const bundle = await readPublishableCandidate({
    directory: join(work, directories[0].name),
    recoveryKey: loadBackupKey(home),
    expectedCandidateId: String(checked.evidence.candidateId),
    expectedSourceCommit: config.build.sourceCommit,
    purpose: "release",
    basePath: "/zivv/",
  });
  if (
    bundle.candidate.editionId !== config.editionId ||
    bundle.candidate.manifestSha256 !== checked.evidence.manifestSha256 ||
    bundle.candidate.ledgerRevision !==
      state.stages.find((item) => item.stage === "freeze")?.evidence
        ?.ledgerRevision
  )
    throw Error("FRIDAY_RELEASE_CANDIDATE_CHANGED");
  return bundle;
}
function nativePublication(
  root: string,
  candidate: Buffer,
  workflowCommit: string
): WeeklyPublicationOptions {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw Error("FRIDAY_RELEASE_GITHUB_CREDENTIAL_REQUIRED");
  const transport = createAuthoritativePromotionControlTransport(root, {
    token,
  });
  const store = createRemotePromotionControlStore({
    repositoryRoot: root,
    destination: "production",
    transport,
    validateState: (bytes, destination) => {
      const state = parsePromotionControl(bytes);
      if (state.destination !== destination)
        throw Error("FRIDAY_RELEASE_DESTINATION_INVALID");
      return state.completionRoot;
    },
    validateTransition: validatePromotionAppend,
  });
  return { store, transport, candidate, workflowCommit, githubToken: token };
}

async function backupRelease(
  root: string,
  config: FridayReleaseConfig,
  state: WeeklyRunState,
  bundle: Awaited<ReturnType<typeof validatedBundle>>
) {
  const home = config.operatorDirectory,
    candidate = bundle.candidate,
    key = loadBackupKey(home);
  const saved = artifact(home, state, "acknowledge");
  if (!saved) throw Error("FRIDAY_RELEASE_ACK_PROOF_MISSING");
  const raw = record(JSON.parse(saved.toString("utf8")));
  const ack = Object.hasOwn(raw, "mac")
    ? readAuthenticatedLegacyWeeklyArtifact(saved, key, {
        stage: "acknowledge",
        runId: state.runId,
        candidateId: candidate.candidateId,
      })
    : raw;
  const intent = record(ack.intent);
  if (
    intent.runId !== state.runId ||
    intent.candidateId !== candidate.candidateId ||
    typeof intent.after !== "string"
  )
    throw Error("FRIDAY_RELEASE_ACK_PROOF_INVALID");
  const weekly = Buffer.from(intent.after, "base64");
  if (weekly.toString("base64") !== intent.after)
    throw Error("FRIDAY_RELEASE_ACK_PROOF_INVALID");
  const parsed = parseWeeklyEditionLedger(JSON.parse(weekly.toString("utf8"))),
    edition = parsed.editions.find(
      (item) => item.editionId === candidate.editionId
    );
  if (
    edition?.status !== "published" ||
    parsed.publishedCutoffEpochMs !== candidate.cutoffEpochMs ||
    sha256(canonicalJson(edition.eventIds)) !== candidate.membershipSha256
  )
    throw Error("FRIDAY_RELEASE_ACK_PROOF_INVALID");
  const directory = resolvePrivateCandidateDirectory(config.backupDirectory),
    within = relative(home, directory);
  if (!within || (!within.startsWith(".." + sep) && !isAbsolute(within)))
    throw Error("FRIDAY_RELEASE_BACKUP_LOCATION_INVALID");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(
    directory,
    state.runId + "-" + candidate.candidateId + ".json"
  );
  const verify = (bytes: Buffer) => {
    const value = record(JSON.parse(bytes.toString("utf8")));
    if (
      value.schemaVersion !== 1 ||
      value.runId !== state.runId ||
      value.candidateId !== candidate.candidateId ||
      value.ledgerRevision !== candidate.ledgerRevision ||
      value.weeklySha256 !== sha256(weekly)
    )
      throw Error("FRIDAY_RELEASE_BACKUP_CHANGED");
    if (
      value.scope === "operator-capsule" &&
      typeof value.capsule === "string"
    ) {
      keys(value, [
        "schemaVersion",
        "runId",
        "candidateId",
        "ledgerRevision",
        "weeklySha256",
        "scope",
        "capsule",
      ]);
      const capsule = decryptOperatorRecovery(
        Buffer.from(value.capsule, "base64"),
        key
      );
      const journal = validateWeeklyJournalRecoverySnapshot(
        JSON.parse(Buffer.from(capsule.journal, "base64").toString("utf8"))
      );
      const row = journal.runState.find((item) => item.id === state.runId);
      const captured = row
        ? parseWeeklyRunState(JSON.parse(row.payload))
        : null;
      const file = capsule.files.find(
        (item) =>
          item.area === "checkout" &&
          item.path === "data/ingestion/weekly-editions.json"
      );
      if (
        capsule.ledgerRevision !== candidate.ledgerRevision ||
        captured?.stages.find((item) => item.stage === "acknowledge")?.evidence
          ?.candidateId !== candidate.candidateId ||
        !file ||
        typeof file.bytes !== "string" ||
        sha256(Buffer.from(file.bytes, "base64")) !== sha256(weekly)
      )
        throw Error("FRIDAY_RELEASE_BACKUP_CHANGED");
      return { backupScope: "operator-capsule" as const };
    }
    if (
      value.scope !== "catalog-weekly" ||
      typeof value.snapshot !== "string" ||
      typeof value.weekly !== "string" ||
      typeof value.recoveryGap !== "string" ||
      !/^[A-Z][A-Z0-9_]{2,95}$/.test(value.recoveryGap)
    )
      throw Error("FRIDAY_RELEASE_BACKUP_CHANGED");
    keys(value, [
      "schemaVersion",
      "runId",
      "candidateId",
      "ledgerRevision",
      "weeklySha256",
      "scope",
      "snapshot",
      "weekly",
      "recoveryGap",
    ]);
    const snapshot = Buffer.from(value.snapshot, "base64");
    if (
      sha256(snapshot) !== candidate.snapshotSha256 ||
      ledgerDigest(decryptLedgerSnapshot(snapshot, key)) !==
        candidate.ledgerRevision ||
      !Buffer.from(value.weekly, "base64").equals(weekly)
    )
      throw Error("FRIDAY_RELEASE_BACKUP_CHANGED");
    return {
      backupScope: "catalog-weekly" as const,
      recoveryGap: value.recoveryGap,
    };
  };
  if (existsSync(path)) return verify(regular(path));
  const common = {
    schemaVersion: 1,
    runId: state.runId,
    candidateId: candidate.candidateId,
    ledgerRevision: candidate.ledgerRevision,
    weeklySha256: sha256(weekly),
  };
  let bytes: Buffer;
  try {
    const checkpoint = await captureOperatorRecoveryCheckpoint(root);
    bytes = Buffer.from(
      canonicalJson({
        ...common,
        scope: "operator-capsule",
        capsule: encryptOperatorRecovery(checkpoint, key).toString("base64"),
      }) + "\n"
    );
    verify(bytes);
  } catch (error) {
    const recoveryGap =
      error instanceof Error && /^[A-Z][A-Z0-9_]{2,95}$/.test(error.message)
        ? error.message
        : "FULL_RECOVERY_CAPTURE_BLOCKED";
    bytes = Buffer.from(
      canonicalJson({
        ...common,
        scope: "catalog-weekly",
        snapshot: bundle.snapshot.toString("base64"),
        weekly: weekly.toString("base64"),
        recoveryGap,
      }) + "\n"
    );
  }
  const result = verify(bytes);
  writeDurableFile(path, bytes);
  verify(regular(path));
  return result;
}

/** One bounded resume. The existing journal remains the only import/release state machine. */
export async function continueFridayRelease(
  root: string,
  value: FridayReleaseConfig,
  dependencies: FridayReleaseDependencies = {}
): Promise<FridayReleaseReport> {
  const config = parseFridayReleaseConfig(Buffer.from(JSON.stringify(value)));
  let stage: FridayReleaseReport["stage"] = "load";
  const report: FridayReleaseReport = {
    editionId: config.editionId,
    status: "pending",
    stage,
  };
  try {
    const home = requireConfiguredSteveEmailLoadOperator(
      root,
      config.operatorDirectory
    );
    const request = {
      root,
      operatorDirectory: home,
      accountId: config.accountId,
      expectedEditionId: config.editionId,
    };
    const found = inspectRetainedSteveEmailContinuation(request);
    if (found.status !== "continuation-found")
      return {
        ...report,
        reason:
          found.status === "no-retained-source"
            ? "NO_RETAINED_SOURCE"
            : "LOAD_INCOMPLETE",
      };
    const assertCurrentSource = () => {
      try {
        const current = inspectRetainedSteveEmailContinuation(request);
        if (
          current.status !== "continuation-found" ||
          current.runId !== found.runId
        )
          throw Error();
      } catch {
        throw Error("FRIDAY_RELEASE_SOURCE_CHANGED");
      }
    };
    report.runId = found.runId;
    if (
      (dependencies.now ?? Date.now)() <
      fridayDeliveryTimes(config.editionId).publicationNotBeforeEpochMs
    )
      return { ...report, reason: "FRIDAY_PUBLICATION_NOT_OPEN" };
    assertCurrentSource();
    stage = "candidate";
    const original = journalState(home, found.runId),
      frozen = artifact(home, original, "freeze");
    const weeklyPath = join(root, "data/ingestion/weekly-editions.json");
    const existing = existsSync(weeklyPath)
      ? parseWeeklyEditionLedger(
          JSON.parse(regular(weeklyPath).toString("utf8"))
        ).editions.find((item) => item.editionId === config.editionId)
      : undefined;
    const state = await runWeeklyImport({
      root,
      runId: found.runId,
      stopAfter: "validate",
      ...(frozen
        ? {}
        : {
            freezeCutoffEpochMs:
              existing?.endEpochMs ?? (dependencies.now ?? Date.now)(),
          }),
      reuseFrozen: !!existing,
      candidateBuild: config.build,
      onProgress: dependencies.onProgress,
    });
    const bundle = await validatedBundle(home, state, config),
      candidate = bundle.candidate;
    report.candidateId = candidate.candidateId;
    stage = "drafts";
    let draftFailure: { error: unknown } | undefined;
    try {
      const drafts = await (dependencies.drafts ?? captureFridayReleaseDrafts)({
        operatorDirectory: home,
        runId: state.runId,
        candidate,
        files: bundle.publicFiles,
        browserExecutable: config.browserExecutable,
      });
      report.draftsSha256 = drafts.receiptSha256;
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "FRIDAY_DRAFT_BROWSER_UNAVAILABLE"
      )
        report.draftsAttention = "FRIDAY_DRAFT_BROWSER_UNAVAILABLE";
      else draftFailure = { error };
    }
    assertCurrentSource();
    try {
      const archive = await archiveRetainedSteveEmails({
        operatorDirectory: home,
        accountId: config.accountId,
        expectedEditionId: config.editionId,
        archiveDirectory: config.archiveDirectory,
      });
      if (archive.status === "needs-attention")
        report.archiveAttention =
          archive.reason && /^ARCHIVE_[A-Z_]+$/.test(archive.reason)
            ? archive.reason
            : "FRIDAY_RELEASE_ARCHIVE_REQUIRED";
    } catch {
      report.archiveAttention = "FRIDAY_RELEASE_ARCHIVE_REQUIRED";
    }
    assertCurrentSource();
    if (draftFailure) throw draftFailure.error;
    if (config.publication.kind === "catalog")
      return report.draftsAttention
        ? {
            ...report,
            status: "attention-required",
            stage,
            reason: report.draftsAttention,
          }
        : { ...report, status: "prepared", stage };
    stage = "publication";
    if (["legacy-main", "legacy-verified"].includes(config.publication.kind)) {
      if (
        config.publication.kind !== "legacy-main" &&
        config.publication.kind !== "legacy-verified"
      )
        throw Error("FRIDAY_RELEASE_CONFIG_INVALID");
      const binding = config.publication.binding;
      if (
        binding.candidateId !== candidate.candidateId ||
        binding.manifestSha256 !== candidate.manifestSha256
      )
        throw Error("FRIDAY_RELEASE_CANDIDATE_CHANGED");
      const path = join(
          home,
          "weekly-publication",
          state.runId,
          "legacy-main-binding.json"
        ),
        bytes = Buffer.from(
          canonicalJson({ runId: state.runId, binding }) + "\n"
        );
      mkdirSync(
        resolvePrivateCandidateDirectory(
          join(home, "weekly-publication", state.runId)
        ),
        { recursive: true, mode: 0o700 }
      );
      bindOnce(path, bytes);
      const observed = await observeExactLegacyMainRun(binding, {
        fetcher: dependencies.legacyFetch,
        token: process.env.GITHUB_TOKEN,
      });
      if (
        config.publication.kind === "legacy-main" ||
        observed.status !== "verification-required"
      )
        return {
          ...report,
          status:
            observed.status === "pending" ? "pending" : "attention-required",
          stage,
          reason: observed.reason,
        };
    }
    const bytes = Buffer.from(canonicalJson(candidate) + "\n");
    const progress: Parameters<
      typeof runWeeklyImport
    >[0]["onProgress"] = async (event) => {
      if (
        ["deploy", "verify", "acknowledge"].includes(event.stage) &&
        event.phase === "started"
      )
        assertCurrentSource();
      await dependencies.onProgress?.(event);
    };
    let completed: WeeklyRunState;
    if (config.publication.kind === "legacy-verified") {
      if (
        ![undefined, "disabled"].includes(
          process.env.ZIVV_CONTROLLED_PUBLISHING
        ) ||
        ![undefined, "false"].includes(process.env.ZIVV_MANUAL_PUBLISHER_JOINED)
      )
        throw Error("LEGACY_DELIVERY_NOT_ENABLED");
      const binding = {
        sourceCommit: config.publication.binding.sourceCommit,
        runId: config.publication.binding.runId,
        runAttempt: config.publication.binding.runAttempt,
      };
      const publication = dependencies.legacyPublication
        ? dependencies.legacyPublication(bytes)
        : {
            candidate: bytes,
            binding,
            prior: config.publication.prior,
            browserExecutable: config.browserExecutable,
            githubToken: process.env.GITHUB_TOKEN,
          };
      if (
        !publication.candidate.equals(bytes) ||
        canonicalJson(publication.binding) !== canonicalJson(binding) ||
        canonicalJson(publication.prior) !==
          canonicalJson(config.publication.prior)
      )
        throw Error("FRIDAY_RELEASE_PUBLICATION_CHANGED");
      completed = await runWeeklyImport({
        root,
        runId: state.runId,
        stopAfter: "acknowledge",
        assertSourceCurrent: assertCurrentSource,
        legacyPublication: publication,
        controlledPublishing: process.env.ZIVV_CONTROLLED_PUBLISHING,
        manualPublisherJoined: process.env.ZIVV_MANUAL_PUBLISHER_JOINED,
        onProgress: progress,
      });
    } else {
      if (config.publication.kind !== "controlled")
        throw Error("FRIDAY_RELEASE_CONFIG_INVALID");
      if (
        process.env.ZIVV_CONTROLLED_PUBLISHING !== "enabled" ||
        process.env.ZIVV_MANUAL_PUBLISHER_JOINED !== "true"
      )
        return {
          ...report,
          status: "attention-required",
          stage,
          reason: "CONTROLLED_DELIVERY_NOT_ENABLED",
        };
      const publication = dependencies.publication
        ? dependencies.publication(bytes)
        : nativePublication(root, bytes, config.publication.workflowCommit);
      if (
        !publication.candidate.equals(bytes) ||
        publication.workflowCommit !== config.publication.workflowCommit
      )
        throw Error("FRIDAY_RELEASE_PUBLICATION_CHANGED");
      completed = await runWeeklyImport({
        root,
        runId: state.runId,
        stopAfter: "acknowledge",
        assertSourceCurrent: assertCurrentSource,
        publication,
        controlledPublishing: process.env.ZIVV_CONTROLLED_PUBLISHING,
        manualPublisherJoined: process.env.ZIVV_MANUAL_PUBLISHER_JOINED,
        onProgress: progress,
      });
    }
    if (
      completed.stages.find((item) => item.stage === "acknowledge")?.status !==
      "succeeded"
    )
      return { ...report, stage, reason: "EXACT_NATIVE_VERIFICATION_PENDING" };
    stage = "backup";
    const backup = await backupRelease(root, config, completed, bundle);
    return { ...report, status: "completed", stage, ...backup };
  } catch (error) {
    const reason =
      error instanceof Error && /^[A-Z][A-Z0-9_]{2,95}$/.test(error.message)
        ? error.message
        : "FRIDAY_RELEASE_CONTINUATION_FAILED";
    return { ...report, status: "attention-required", stage, reason };
  }
}
