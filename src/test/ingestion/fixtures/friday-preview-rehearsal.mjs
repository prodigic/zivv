import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readPublishableCandidate } from "../../../../dist/lib/ingestion/reviewed-candidate.js";
import {
  decryptLedgerSnapshot,
  encryptLedgerSnapshot,
  loadBackupKey,
} from "../../../../dist/lib/ingestion/encrypted-backup.js";
import { bootstrapLedger } from "../../../../dist/lib/ingestion/ledger.js";
import { captureExportConfiguration } from "../../../../dist/lib/ingestion/export-configuration.js";
import { capturedExportCatalog } from "../../../../dist/lib/ingestion/export-catalog.js";
import {
  canonicalJson,
  ledgerDigest,
  readCanonicalSqliteLedgerReadOnly,
  writeSqliteLedger,
} from "../../../../dist/lib/ingestion/sqlite-store.js";
import { captureSteveEmail } from "../../../../dist/lib/ingestion/steve-email-intake.js";
import { loadRetainedSteveEmailSources } from "../../../../dist/lib/ingestion/steve-email-load.js";
import {
  readWeeklyJournalRecoverySnapshotReadOnly,
  validateWeeklyJournalRecoverySnapshot,
} from "../../../../dist/lib/ingestion/weekly-run-journal.js";
import { createEmptyWeeklyEditionLedger } from "../../../../dist/lib/ingestion/weekly.js";

const sourceRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const [npmCli, mode, browserExecutable, ...extra] = process.argv.slice(2);
const faults = mode === "continue-release-faults";
const continuation = mode === "continue-release" || faults;
assert(
  npmCli &&
    isAbsolute(npmCli) &&
    !extra.length &&
    (mode === undefined ||
      (continuation && browserExecutable && isAbsolute(browserExecutable))),
  "Supply absolute npm-cli.js, optionally continue-release and an absolute browser executable"
);
const inherited = new Set([
  "PATH",
  "SYSTEMROOT",
  "COMSPEC",
  "TEMP",
  "TMP",
  "HOME",
  "USERPROFILE",
  "LOCALAPPDATA",
]);
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) =>
    inherited.has(key.toUpperCase())
  )
);
const work = mkdtempSync(
  join(realpathSync(tmpdir()), "zivv-friday-preview-rehearsal-")
);
console.error("Private rehearsal directory " + work);
const root = join(work, "checkout");
const operatorDirectory = join(work, "operator");
const archiveDirectory = join(work, "archive");
const git = (cwd, ...args) =>
  execFileSync(
    "git",
    ["-c", "core.hooksPath=" + join(work, "hooks"), ...args],
    {
      cwd,
      env,
      encoding: "utf8",
      windowsHide: true,
    }
  ).trim();
const applicationParent = git(sourceRoot, "rev-parse", "HEAD");
git(
  sourceRoot,
  "clone",
  "--shared",
  "--no-checkout",
  "--no-tags",
  sourceRoot,
  root
);
git(
  root,
  "remote",
  "set-url",
  "origin",
  "https://github.com/prodigic/zivv.git"
);
git(root, "checkout", "--quiet", "--detach", applicationParent);
assert.equal(git(root, "rev-parse", "HEAD"), applicationParent);
const redirectsPath = "data/event-slug-redirects.json";
writeFileSync(join(root, redirectsPath), "[]\n");
git(root, "add", "--", redirectsPath);
git(
  root,
  "-c",
  "user.name=Friday Preview Rehearsal",
  "-c",
  "user.email=fixture@example.invalid",
  "commit",
  "--quiet",
  "-m",
  "Scope redirect configuration to the synthetic preview catalog"
);
const sourceCommit = git(root, "rev-parse", "HEAD");
// This cloned fixture alone has synthetic reviewed main authority. No remote push or fetch.
if (continuation)
  git(root, "update-ref", "refs/remotes/origin/main", sourceCommit);
assert.equal(
  git(root, "diff", "--name-only", applicationParent, sourceCommit),
  redirectsPath
);

const weeklyPath = join(root, "data/ingestion/weekly-editions.json");
writeFileSync(
  weeklyPath,
  canonicalJson(createEmptyWeeklyEditionLedger()) + "\n"
);
mkdirSync(operatorDirectory);
mkdirSync(archiveDirectory);
process.env.ZIVV_LEDGER_HOME = operatorDirectory;
const cliEnv = {
  ...env,
  ZIVV_LEDGER_HOME: operatorDirectory,
  ZIVV_STEVE_ARCHIVE_DIR: archiveDirectory,
  ZIVV_CONTROLLED_PUBLISHING: "disabled",
};
const key = loadBackupKey(operatorDirectory, true);
const ledgerPath = join(operatorDirectory, "ledger.sqlite");
const venues = JSON.parse(
  readFileSync(join(root, "public/data/venues.json"), "utf8")
).map((venue) => ({
  ...venue,
  upcomingEventCount: 0,
  totalEventCount: 0,
  upcomingEvents: [],
}));
const initial = bootstrapLedger({ events: [], artists: [], venues }, 1000);
capturedExportCatalog(initial, captureExportConfiguration(root));
await writeSqliteLedger(ledgerPath, initial, true);
const backupDirectory = join(root, "data/ingestion/backups");
mkdirSync(backupDirectory, { recursive: true });
writeFileSync(
  join(backupDirectory, "ledger.snapshot.enc"),
  encryptLedgerSnapshot(initial, key)
);

const accountId = "synthetic-account@fixture.invalid";
const editionId = "2026-10-16";
const observedAt = Date.parse("2026-10-16T17:05:00Z");
const cutoff = Date.parse("2026-10-16T18:00:00Z");
const body = Buffer.from(
  "THE LIST\r\nfunk-punk-thrash-ska Upcoming shows of Interest October 16, 2026\r\n" +
    "oct 23 fri Fixture Band at Test Room, Oakland a/a $20 8pm\r\n---\r\n" +
    "Please feel free to forward The List on to your friends.\r\n"
);
const headers = [
  { name: "From", value: "Steve Fixture <skoepke@stevelist.com>" },
  { name: "Sender", value: "noreply@sp.eocampaign1.com" },
  { name: "Date", value: "Fri, 16 Oct 2026 10:00:00 -0700" },
  { name: "Subject", value: "Steve's List 10/16/2026" },
  { name: "Message-ID", value: "<a1@fixture.invalid>" },
  {
    name: "Authentication-Results",
    value:
      "mx.google.com; dkim=pass header.i=@sp.eocampaign1.com; spf=pass smtp.mailfrom=bounce@sp.eocampaign1.com",
  },
  {
    name: "DKIM-Signature",
    value:
      "v=1; a=rsa-sha256; d=sp.eocampaign1.com; s=fixture; h=from:sender:subject:date; bh=c3ludGhldGlj; b=c3ludGhldGlj",
  },
  { name: "MIME-Version", value: "1.0" },
  { name: "Content-Type", value: "text/plain; charset=UTF-8" },
  { name: "Content-Transfer-Encoding", value: "7bit" },
];
const raw = Buffer.concat([
  Buffer.from(
    headers.map(({ name, value }) => name + ": " + value).join("\r\n") +
      "\r\n\r\n"
  ),
  body,
]);
const now = Date.now;
try {
  Date.now = () => observedAt;
  const captured = await captureSteveEmail({
    operatorDirectory,
    accountId,
    expectedEditionId: editionId,
    observedAtEpochMs: observedAt,
    rawMessage: { id: "a1", raw: raw.toString("base64url") },
    fullMessage: {
      id: "a1",
      internal_date: String(observedAt - 300_000),
      payload: {
        mime_type: "text/plain",
        filename: "",
        headers,
        body: {
          size: body.length,
          base64_url_content: body.toString("base64url"),
        },
      },
    },
  });
  assert.equal(captured.disposition, "ready");
  const load = await loadRetainedSteveEmailSources({
    root,
    operatorDirectory,
    accountId,
    expectedEditionId: editionId,
    archiveDirectory,
  });
  assert.equal(
    load.counts.loaded,
    1,
    JSON.stringify(
      load.entries.map(({ disposition, errorCode }) => ({
        disposition,
        errorCode,
      }))
    )
  );
  assert.equal(load.archive?.status, "created");
} finally {
  Date.now = now;
}

function nodeCli(script, args, input, expectedStatus = 0) {
  const result = spawnSync(
    process.execPath,
    [join(sourceRoot, "scripts", script), ...args],
    {
      input,
      env: cliEnv,
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      stdio: ["pipe", "pipe", "inherit"],
    }
  );
  if (result.error) throw result.error;
  assert.equal(result.status, expectedStatus, result.stdout);
  return JSON.parse(result.stdout);
}
const handoff = nodeCli(
  "steve-gmail.js",
  ["inspect-loaded-friday", "--root", root],
  JSON.stringify({
    operatorDirectory,
    expectedAccountId: accountId,
    expectedEditionId: editionId,
  })
);
assert.equal(handoff.status, "continuation-found");
assert.equal(handoff.editionId, editionId);
assert.match(handoff.runId, /^[a-f0-9]{64}$/);
const resume = ["--root", root, "--run-id", handoff.runId];
const frozen = nodeCli("run-weekly-import.js", [
  ...resume,
  "--through",
  "freeze",
  "--freeze-cutoff",
  new Date(cutoff).toISOString(),
]);
assert.equal(frozen.runId, handoff.runId);
assert.equal(
  frozen.stages.find((item) => item.stage === "freeze")?.status,
  "succeeded"
);
const frozenWeekly = JSON.parse(readFileSync(weeklyPath, "utf8"));
assert.equal(frozenWeekly.publishedCutoffEpochMs, null);
assert.equal(frozenWeekly.editions.length, 1);
assert.equal(frozenWeekly.editions[0].eventIds.length, 1);
const loadedLedger = readCanonicalSqliteLedgerReadOnly(ledgerPath).ledger;
assert.equal(loadedLedger.runs.length, 1);

let continuationReport;
if (continuation) {
  const configFile = join(work, "release-continuation.json");
  const archiveTarget = faults
    ? join(work, "blocked-archive")
    : archiveDirectory;
  if (faults) writeFileSync(archiveTarget, "not a directory");
  writeFileSync(
    configFile,
    JSON.stringify({
      schemaVersion: 1,
      operatorDirectory,
      accountId,
      editionId,
      archiveDirectory: archiveTarget,
      backupDirectory: join(work, "release-backups"),
      browserExecutable: faults
        ? join(work, "missing-browser.exe")
        : browserExecutable,
      build: { sourceCommit, purpose: "release", basePath: "/zivv/", npmCli },
      publication: { kind: "catalog" },
    })
  );
  const args = [
    "continue-loaded-friday",
    "--root",
    root,
    "--worker-budget-ms",
    "600000",
    "--config-file",
    configFile,
  ];
  continuationReport = nodeCli(
    "steve-gmail.js",
    args,
    undefined,
    faults ? 1 : 0
  );
  if (faults) {
    assert.equal(
      continuationReport.status,
      "attention-required",
      JSON.stringify(continuationReport)
    );
    assert.equal(continuationReport.reason, "FRIDAY_DRAFT_BROWSER_UNAVAILABLE");
    assert.equal(
      continuationReport.draftsAttention,
      "FRIDAY_DRAFT_BROWSER_UNAVAILABLE"
    );
    assert.match(continuationReport.archiveAttention, /^[A-Z_]+$/);
    assert.equal(continuationReport.draftsSha256, undefined);
    const recoveredConfig = JSON.parse(readFileSync(configFile, "utf8"));
    recoveredConfig.browserExecutable = browserExecutable;
    writeFileSync(configFile, JSON.stringify(recoveredConfig));
    continuationReport = nodeCli("steve-gmail.js", args);
    assert.match(continuationReport.archiveAttention, /^[A-Z_]+$/);
  }
  assert.equal(
    continuationReport.status,
    "prepared",
    JSON.stringify(continuationReport)
  );
  const repeated = nodeCli("steve-gmail.js", args);
  assert.deepEqual(repeated, continuationReport);
}
const build = continuation
  ? JSON.parse(
      validateWeeklyJournalRecoverySnapshot(
        readWeeklyJournalRecoverySnapshotReadOnly(
          join(operatorDirectory, "weekly-runs.sqlite")
        )
      ).runState[0].payload
    )
  : nodeCli("run-weekly-import.js", [
      ...resume,
      "--through",
      "validate",
      "--source-commit",
      sourceCommit,
      "--purpose",
      "preview",
      "--base",
      "/zivv-test/",
      "--npm-cli",
      npmCli,
    ]);
assert.equal(build.runId, handoff.runId);
assert.deepEqual(
  build.stages.slice(0, 8).map(({ status }) => status),
  Array(8).fill("succeeded")
);
assert.deepEqual(
  build.stages.slice(8).map(({ status }) => status),
  Array(3).fill("pending")
);
const snapshot = validateWeeklyJournalRecoverySnapshot(
  readWeeklyJournalRecoverySnapshotReadOnly(
    join(operatorDirectory, "weekly-runs.sqlite")
  )
);
assert.equal(snapshot.runState.length, 1);
const state = JSON.parse(snapshot.runState[0].payload);
const { candidateId } = state.stages.find(
  ({ stage }) => stage === "validate"
).evidence;
const exportStage = state.stages.find(({ stage }) => stage === "export");
const intent = snapshot.stageArtifacts.find(
  ({ stage, attempt }) => stage === "export" && attempt === exportStage.attempt
);
const { workDirectory } = JSON.parse(
  Buffer.from(intent.bytes, "base64").toString("utf8")
);
const directories = readdirSync(workDirectory).filter((entry) =>
  entry.startsWith("candidate-")
);
assert.equal(directories.length, 1);
const bundle = await readPublishableCandidate({
  directory: join(workDirectory, directories[0]),
  recoveryKey: key,
  expectedCandidateId: candidateId,
  expectedSourceCommit: sourceCommit,
  purpose: continuation ? "release" : "preview",
  basePath: continuation ? "/zivv/" : "/zivv-test/",
});
assert.equal(bundle.candidate.editionId, editionId);
assert.equal(bundle.candidate.cutoffEpochMs, cutoff);
const revision = state.stages.find(({ stage }) => stage === "freeze").evidence
  .ledgerRevision;
assert.equal(bundle.candidate.ledgerRevision, revision);
assert.equal(
  ledgerDigest(decryptLedgerSnapshot(bundle.snapshot, key)),
  revision
);
assert.deepEqual(
  readCanonicalSqliteLedgerReadOnly(ledgerPath).ledger,
  loadedLedger
);
assert.deepEqual(JSON.parse(readFileSync(weeklyPath, "utf8")), frozenWeekly);
console.log(
  JSON.stringify({
    sourceCommit,
    applicationParent,
    editionId,
    runId: handoff.runId,
    candidateId,
    manifestSha256: bundle.candidate.manifestSha256,
    ledgerRevision: revision,
    snapshotSha256: bundle.candidate.snapshotSha256,
    publicFiles: bundle.publicFiles.size,
    ...(continuation
      ? {
          continuationReport,
          draftsDirectory: join(
            operatorDirectory,
            "weekly-publication",
            handoff.runId,
            "newsletters",
            candidateId
          ),
        }
      : {}),
    publishedCutoffEpochMs: frozenWeekly.publishedCutoffEpochMs,
  })
);
