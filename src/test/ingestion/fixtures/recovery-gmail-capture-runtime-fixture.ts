import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { vi } from "vitest";
import {
  loadBackupKey,
  secureOperatorDirectory,
} from "../../../lib/ingestion/encrypted-backup.js";
import { bootstrapLedger } from "../../../lib/ingestion/ledger.js";
import { retireAndCaptureOperatorRecovery } from "../../../lib/ingestion/operator-recovery.js";
import { prepareOperatorRecoveryRuntime } from "../../../lib/ingestion/recovery-runtime.js";
import {
  readSqliteLedgerReadOnly,
  writeSqliteLedger,
} from "../../../lib/ingestion/sqlite-store.js";
import {
  createEmptyWeeklyEditionLedger,
  prepareWeeklyEdition,
  markWeeklyEditionPublished,
  serializeWeeklyEditionLedger,
} from "../../../lib/ingestion/weekly.js";
import { createAcknowledgedRecoveryRemoteFixture } from "./recovery-import-remote-fixture.js";
import {
  listRetainedSteveEmailSources,
  prepareSteveEmailCapture,
} from "../../../lib/ingestion/steve-email-intake.js";
import {
  captureSteveGmailWindow,
  readAuthenticatedSteveGmailBatches,
  replaySteveGmailBatch,
} from "../../../lib/ingestion/steve-gmail-handoff.js";
import { WeeklyRunJournal } from "../../../lib/ingestion/weekly-run-journal.js";
import { createRecoveryGmailCaptureProbeControls } from "../../../lib/ingestion/recovery-gmail-capture-probe-controls.js";
import type { RecoveryRuntimeInput } from "../../../lib/ingestion/recovery-runtime.js";

const account = "capture-runtime@fixture.invalid";
const interruption = "CAPTURE_RUNTIME_FIXTURE_PENDING_SOURCE";

export interface RecoveryGmailCaptureRuntimeFixture {
  input: RecoveryRuntimeInput;
  batchIds: string[];
  base: string;
  prepared: boolean;
  sourceReceipts: ReturnType<typeof listRetainedSteveEmailSources>;
  nextReady?: {
    originalBatchId: string;
    nextBatchId: string;
    receipt: ReturnType<
      typeof listRetainedSteveEmailSources
    >[number]["receipt"];
  };
  thirdReady?: {
    batchId: string;
    receipt: ReturnType<
      typeof listRetainedSteveEmailSources
    >[number]["receipt"];
  };
  retainedOriginal?: {
    oldRoot: string;
    oldNpmCli: string;
    authority: Awaited<
      ReturnType<typeof createAcknowledgedRecoveryRemoteFixture>
    >;
  };
  latePending?: {
    batchId: string;
    editionId: string;
    messageId: "e2";
    receiptId: string;
    firstSavedAtEpochMs: number;
  };
  composition?: {
    originalBatchId: string;
    priorBatchId: string;
    ownBatchId: string;
    receiptIds: Record<"a1" | "b1" | "c1" | "d1", string>;
  };
  cleanup(preserve: boolean): void;
}

function write(path: string, bytes: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
}

function nextFriday(now: number): { editionId: string; titleDate: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)!.value;
  const date = new Date(
    Date.UTC(
      Number(part("year")),
      Number(part("month")) - 1,
      Number(part("day")),
      12
    )
  );
  const offset = (5 - date.getUTCDay() + 7) % 7;
  date.setUTCDate(date.getUTCDate() + offset);
  const editionId = date.toISOString().slice(0, 10);
  const titleDate = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(date);
  return { editionId, titleDate };
}

function fixtureMessage(
  id: string,
  receivedAtEpochMs: number,
  bodyText: string,
  mimeType = "text/plain"
) {
  const date = new Date(receivedAtEpochMs).toUTCString();
  const headers = [
    "From: Steve Fixture <skoepke@stevelist.com>",
    "Sender: noreply@sp.eocampaign1.com",
    `Date: ${date}`,
    "Subject: Steve's List fixture",
    `Message-ID: <${id}@fixture.invalid>`,
    "Authentication-Results: mx.google.com; dkim=pass header.i=@sp.eocampaign1.com; spf=pass smtp.mailfrom=bounce@sp.eocampaign1.com",
    "DKIM-Signature: v=1; a=rsa-sha256; d=sp.eocampaign1.com; s=fixture; h=from:sender:subject:date; bh=c3ludGhldGlj; b=c3ludGhldGlj",
    "MIME-Version: 1.0",
    `Content-Type: ${mimeType}; charset=UTF-8`,
    "Content-Transfer-Encoding: 7bit",
  ];
  const body = Buffer.from(bodyText.replace(/\r?\n/g, "\r\n"));
  const raw = Buffer.concat([
    Buffer.from(`${headers.join("\r\n")}\r\n\r\n`),
    body,
  ]);
  return {
    id,
    raw: { id, raw: raw.toString("base64url") },
    full: {
      id,
      internalDate: String(receivedAtEpochMs),
      payload: {
        mimeType,
        filename: "",
        headers: headers.map((header) => {
          const separator = header.indexOf(":");
          return {
            name: header.slice(0, separator),
            value: header.slice(separator + 1).trim(),
          };
        }),
        body: { size: body.length, data: body.toString("base64url") },
      },
    },
  };
}

function fakeGmail(
  messages: ReturnType<typeof fixtureMessage>[]
): typeof fetch {
  return async (request) => {
    const url = new URL(
      typeof request === "string"
        ? request
        : request instanceof URL
          ? request.href
          : request.url
    );
    const root = "/gmail/v1/users/me";
    if (url.origin !== "https://gmail.googleapis.com")
      throw new Error("Unexpected synthetic Gmail origin");
    if (url.pathname === `${root}/profile`)
      return Response.json({ emailAddress: account });
    if (url.pathname === `${root}/messages`)
      return Response.json({ messages: messages.map(({ id }) => ({ id })) });
    const item = messages.find(
      ({ id }) => url.pathname === `${root}/messages/${id}`
    );
    if (!item) throw new Error("Unexpected synthetic Gmail message");
    return Response.json(
      url.searchParams.get("format") === "FULL" ? item.full : item.raw
    );
  };
}

function cleanupFixture(base: string, preserve: boolean): void {
  if (preserve) return;
  const suffix = relative(resolve(tmpdir()), resolve(base));
  if (
    !suffix.startsWith("zivv-recovery-gmail-capture-runtime-") ||
    suffix.includes("..") ||
    suffix.includes("\\") ||
    suffix.includes("/")
  )
    throw new Error("Unsafe recovery Gmail capture fixture cleanup");
  rmSync(base, { recursive: true, force: true });
}

function assertOwnedDirectory(base: string, target: string): string {
  const root = resolve(base);
  const path = resolve(target);
  const suffix = relative(root, path);
  if (
    !suffix ||
    suffix === ".." ||
    suffix.startsWith(`..${sep}`) ||
    isAbsolute(suffix)
  )
    throw new Error("Unsafe recovery Gmail capture fixture removal");
  return path;
}

/** Prepare an offline retained worker, normally with one captured and one pending
 * message. The optional review mode normally replays the second message before
 * retirement so recovery can exercise explicit approval of an existing receipt. */
export async function createRecoveryGmailCaptureRuntimeFixture(
  options: {
    reviewSecondMessage?: boolean;
    composedBatches?: boolean;
    latePendingEdition?: boolean;
    mondayPending?: boolean;
    retainPublishedOriginalForPreflight?: boolean;
    invalidPendingMime?: boolean;
    withoutSelectedLoadInspector?: boolean;
    withoutSelectedLoadFraming?: boolean;
    seedAuthorityControls?: boolean;
    loadableSource?: boolean;
    additionalReadyEdition?: boolean;
    thirdReadyEdition?: boolean;
  } = {}
): Promise<RecoveryGmailCaptureRuntimeFixture> {
  if (
    options.retainPublishedOriginalForPreflight &&
    (!options.composedBatches || !options.loadableSource)
  )
    throw new Error("Retained preflight requires composed loadable batches");
  if (options.thirdReadyEdition && !options.additionalReadyEdition)
    throw new Error(
      "Third ready edition requires the additional ready edition"
    );
  if (
    options.additionalReadyEdition &&
    (options.composedBatches ||
      options.reviewSecondMessage ||
      options.invalidPendingMime ||
      !options.loadableSource)
  )
    throw new Error(
      "Additional ready edition requires the ordinary loadable fixture"
    );
  if (
    options.invalidPendingMime &&
    (options.composedBatches || options.reviewSecondMessage)
  )
    throw new Error("Invalid MIME fixture requires the ordinary pending batch");
  if (
    options.mondayPending &&
    (options.composedBatches ||
      options.reviewSecondMessage ||
      options.invalidPendingMime ||
      options.additionalReadyEdition ||
      options.loadableSource)
  )
    throw new Error("Monday fixture requires a single pending batch");
  if (options.composedBatches && options.reviewSecondMessage)
    throw new Error(
      "Composed pending batches cannot pre-review the second message"
    );
  const timingEnabled = process.env.ZIVV_PROFILE_SELECTED_LOAD === "1";
  let timingStart = performance.now();
  const timed = (phase: string) => {
    const now = performance.now();
    if (timingEnabled)
      console.error(
        "ZIVV_TEST_TIMING",
        JSON.stringify({
          schemaVersion: 1,
          area: "capture-runtime-fixture",
          phase,
          elapsedMs: Math.round(now - timingStart),
        })
      );
    timingStart = now;
  };
  const base = mkdtempSync(
    join(tmpdir(), "zivv-recovery-gmail-capture-runtime-")
  );
  const root = join(base, "original checkout");
  const operator = join(base, "original operator");
  const tool = join(base, "original npm");
  const npmCli = join(tool, "bin/npm-cli.js");
  mkdirSync(root, { recursive: true });
  mkdirSync(operator, { recursive: true });
  mkdirSync(tool, { recursive: true });

  try {
    vi.stubEnv("ZIVV_LEDGER_HOME", operator);
    for (const path of [
      "package.json",
      "package-lock.json",
      "dist/lib",
      "dist/types",
      "dist/utils",
    ])
      cpSync(resolve(path), join(root, path), { recursive: true });
    if (options.withoutSelectedLoadInspector) {
      // Omit the feature BEFORE capture/retirement. Never patch a prepared or
      // retained worker to manufacture an older compatible capsule.
      rmSync(
        join(
          root,
          "dist/lib/ingestion/recovery-gmail-selected-load-inspector.js"
        )
      );
    }
    if (options.withoutSelectedLoadFraming) {
      rmSync(
        join(root, "dist/lib/ingestion/recovery-gmail-selected-load-framing.js")
      );
    }
    write(
      join(root, "data/ingestion/store.json"),
      '{"schemaVersion":1,"backend":"sqlite","namespace":"zivv"}'
    );
    await writeSqliteLedger(
      join(operator, "ledger.sqlite"),
      bootstrapLedger({ events: [], artists: [], venues: [] }, Date.now()),
      true
    );
    timed("worker-copy-and-empty-store");
    const recoveryKey = loadBackupKey(operator, true);
    // Synthetic fixture evidence remains decryptable if a failed test preserves
    // this private directory after deleting the original operator installation.
    secureOperatorDirectory(base);
    writeFileSync(
      join(base, "fixture-recovery-key.base64"),
      recoveryKey.toString("base64") + "\n",
      { mode: 0o600, flag: "wx" }
    );

    cpSync(
      resolve("node_modules/postal-mime"),
      join(tool, "node_modules/postal-mime"),
      { recursive: true }
    );
    write(
      join(tool, "package.json"),
      '{"name":"npm","version":"11.6.0","type":"module"}\n'
    );
    write(
      npmCli,
      `import {cpSync,mkdirSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
if(process.argv[2]==='--version') console.log('11.6.0'); else {
 const modules=join(process.cwd(),'node_modules'); mkdirSync(modules);
 cpSync(resolve(dirname(fileURLToPath(import.meta.url)),'../node_modules/postal-mime'),join(modules,'postal-mime'),{recursive:true});
}\n`
    );

    const now = Date.now();
    // A completed Monday keeps signed evidence before the retained worker's real clock.
    const today = new Date(now);
    const mondayOffset = ((today.getUTCDay() + 6) % 7) + 7;
    const monday = Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate() - mondayOffset,
      20
    );
    const { editionId, titleDate } = nextFriday(
      options.mondayPending ? monday - 7 * 86_400_000 : now
    );
    const firstReceived = options.mondayPending ? monday : now - 60_000;
    const secondReceived = now - 30_000;
    const showDate = new Date(
      Date.parse(editionId + "T12:00:00Z") + 7 * 86_400_000
    );
    const showLine = `${showDate.toLocaleString("en-US", { month: "short", timeZone: "UTC" }).toLowerCase()} ${showDate.getUTCDate()} ${showDate.getUTCFullYear()} Fixture Band at Test Room, Oakland a/a $20 8pm`;
    const body = (label: string, title = titleDate) =>
      `THE LIST\nfunk-punk-thrash-ska Upcoming shows of Interest ${title}\n${options.loadableSource ? showLine.replace("Fixture Band", label === "completed" ? "Fixture Band" : label === "pending" ? "Another Fixture Band" : label === "own parent" ? "Third Fixture Band" : "Fourth Fixture Band") : `Synthetic ${label} capture fixture`}\n`;
    const messages = [
      fixtureMessage("a1", firstReceived, body("completed")),
      fixtureMessage(
        "b1",
        secondReceived,
        body("pending"),
        options.invalidPendingMime ? "application/octet-stream" : "text/plain"
      ),
    ];
    const nextEdition = nextFriday(
      Date.parse(editionId + "T12:00:00Z") + 7 * 86_400_000
    );
    const ownMessages = options.composedBatches
      ? [
          fixtureMessage(
            "c1",
            now - 20_000,
            body("own parent", nextEdition.titleDate)
          ),
          fixtureMessage(
            "d1",
            now - 10_000,
            body("own correction", nextEdition.titleDate)
          ),
        ]
      : [];
    async function captureWindow(
      selected: ReturnType<typeof fixtureMessage>[],
      expectedEditionId: string,
      pendingIds: string[]
    ): Promise<void> {
      const originalSave = WeeklyRunJournal.prototype.saveIntakeEvidence;
      let interrupted = false;
      const hook = vi
        .spyOn(WeeklyRunJournal.prototype, "saveIntakeEvidence")
        .mockImplementation(function (
          this: WeeklyRunJournal,
          kind,
          id,
          bytes,
          lease
        ) {
          if (
            kind === "source" &&
            pendingIds.includes(
              (JSON.parse(bytes.toString("utf8")) as { messageId: string })
                .messageId
            )
          ) {
            interrupted = true;
            throw new Error(interruption);
          }
          return originalSave.call(this, kind, id, bytes, lease);
        });
      try {
        await captureSteveGmailWindow({
          operatorDirectory: operator,
          expectedAccountId: account,
          expectedEditionId,
          startEpochMs:
            Math.min(...selected.map((m) => Number(m.full.internalDate))) -
            1_000,
          endEpochMs: now,
          getAccessToken: async () => "synthetic_fixture_token",
          fetcher: fakeGmail(selected),
        });
      } catch (error) {
        if (
          options.mondayPending &&
          error instanceof Error &&
          error.message === "SOURCE_WINDOW_REQUIRES_REVIEW"
        ) {
          // Ordinary acquisition signed the batch before intake refused it.
        } else if (
          options.invalidPendingMime &&
          error instanceof Error &&
          error.message === "AMBIGUOUS_STEVE_TEXT"
        ) {
          // Normal acquisition saved the signed RAW/FULL batch before ordinary
          // intake refused the second message. No signed batch is rewritten.
        } else if (
          !(error instanceof Error) ||
          !error.message.includes(interruption)
        )
          throw error;
      } finally {
        hook.mockRestore();
      }
      if (interrupted !== pendingIds.length > 0)
        throw new Error("Unexpected pending Gmail source interruption");
    }
    if (options.mondayPending) {
      await captureWindow([messages[0]!], editionId, []);
    } else if (options.composedBatches) {
      await captureWindow([messages[0]!], editionId, []);
      await captureWindow([messages[1]!], editionId, ["b1"]);
      // Normal acquisition replays pending work for the SAME edition first.
      // A subsequent edition permits a second genuinely pending signed batch,
      // without mocking replay or rewriting authenticated retained snapshots.
      await captureWindow(ownMessages, nextEdition.editionId, ["c1"]);
    } else {
      await captureWindow(
        messages,
        editionId,
        options.invalidPendingMime ? [] : ["b1"]
      );
    }

    if (options.additionalReadyEdition) {
      await captureWindow(
        [
          fixtureMessage(
            "e1",
            now - 15_000,
            body("next edition", nextEdition.titleDate)
          ),
        ],
        nextEdition.editionId,
        []
      );
    }

    const thirdEdition = nextFriday(
      Date.parse(nextEdition.editionId + "T12:00:00Z") + 7 * 86_400_000
    );
    if (options.thirdReadyEdition) {
      const thirdShow = new Date(showDate.getTime() + 14 * 86_400_000);
      const thirdLine = `${thirdShow.toLocaleString("en-US", { month: "short", timeZone: "UTC" }).toLowerCase()} ${thirdShow.getUTCDate()} ${thirdShow.getUTCFullYear()} Fifth Fixture Band at Test Room, Oakland a/a $20 8pm`;
      const thirdBody = `THE LIST\nfunk-punk-thrash-ska Upcoming shows of Interest ${thirdEdition.titleDate}\n${thirdLine}\n`;
      await captureWindow(
        [fixtureMessage("f1", now - 12_000, thirdBody)],
        thirdEdition.editionId,
        []
      );
    }

    if (options.reviewSecondMessage) {
      // Replay the authenticated saved batch through ordinary intake without a
      // correction choice. Its second body is genuinely retained for review;
      // recovery can later approve it while preserving its original source row.
      const batch = readAuthenticatedSteveGmailBatches({
        operatorDirectory: operator,
      })[0];
      if (!batch) throw new Error("Expected retained Gmail batch");
      const replay = await replaySteveGmailBatch({
        operatorDirectory: operator,
        batchId: batch.batchId,
        expectedAccountId: account,
        expectedEditionId: editionId,
      });
      if (replay.status !== "captured")
        throw new Error("Expected normal capture of the review-only message");
    }

    const sourceReceipts = listRetainedSteveEmailSources({
      operatorDirectory: operator,
      accountId: account,
      expectedEditionId: editionId,
    });
    if (
      sourceReceipts.length !==
        (options.mondayPending ? 0 : options.reviewSecondMessage ? 2 : 1) ||
      (!options.mondayPending &&
        !sourceReceipts.some(({ receipt }) => receipt.messageId === "a1")) ||
      (options.reviewSecondMessage &&
        !sourceReceipts.some(
          ({ receipt }) =>
            receipt.messageId === "b1" &&
            receipt.disposition === "review-required"
        ))
    )
      throw new Error("Unexpected captured/review-only Gmail fixture sources");
    const batchDirectory = join(operator, "email-acquisition/batches");
    const batchIds = readdirSync(batchDirectory)
      .filter((name) => /^[a-f0-9]{64}\.json$/.test(name))
      .map((name) => name.slice(0, -5));

    let nextReady: RecoveryGmailCaptureRuntimeFixture["nextReady"];
    if (options.additionalReadyEdition) {
      const receipts = listRetainedSteveEmailSources({
        operatorDirectory: operator,
        accountId: account,
        expectedEditionId: nextEdition.editionId,
      });
      const receipt = receipts.find(
        (item) => item.receipt.messageId === "e1"
      )?.receipt;
      const batches = readAuthenticatedSteveGmailBatches({
        operatorDirectory: operator,
      });
      const uniqueBatch = (id: string) => {
        const matches = batches.filter((batch) =>
          batch.snapshots.some((item) => item.rawMessage.id === id)
        );
        if (matches.length !== 1)
          throw new Error("Missing unique ready edition batch");
        return matches[0]!.batchId;
      };
      if (!receipt || receipts.length !== 1 || receipt.disposition !== "ready")
        throw new Error("Missing next ready edition receipt");
      nextReady = {
        originalBatchId: uniqueBatch("a1"),
        nextBatchId: uniqueBatch("e1"),
        receipt,
      };
    }

    let thirdReady: RecoveryGmailCaptureRuntimeFixture["thirdReady"];
    if (options.thirdReadyEdition) {
      const receipts = listRetainedSteveEmailSources({
        operatorDirectory: operator,
        accountId: account,
        expectedEditionId: thirdEdition.editionId,
      });
      const receipt = receipts.find(
        (item) => item.receipt.messageId === "f1"
      )?.receipt;
      const batches = readAuthenticatedSteveGmailBatches({
        operatorDirectory: operator,
      });
      const matched = batches.filter((batch) =>
        batch.snapshots.some((item) => item.rawMessage.id === "f1")
      );
      if (
        !receipt ||
        receipts.length !== 1 ||
        receipt.disposition !== "ready" ||
        receipt.editionId !== thirdEdition.editionId ||
        receipt.editionId === nextEdition.editionId ||
        receipt.receiptId === nextReady?.receipt.receiptId ||
        matched.length !== 1 ||
        matched[0]!.batchId === nextReady?.nextBatchId ||
        matched[0]!.batchId === nextReady?.originalBatchId
      )
        throw new Error("Missing distinct third ready edition receipt");
      const journal = new WeeklyRunJournal(operator);
      try {
        if (
          journal
            .listRuns("prodigic/zivv/production")
            .some(
              (run) =>
                run.source.deliveryId === receipt.deliveryId &&
                run.stages.find((stage) => stage.stage === "load")?.status ===
                  "succeeded"
            )
        )
          throw new Error("Third ready receipt was already loaded");
      } finally {
        journal.close();
      }
      thirdReady = { batchId: matched[0]!.batchId, receipt };
    }

    let composition: RecoveryGmailCaptureRuntimeFixture["composition"];
    if (options.composedBatches) {
      const batches = readAuthenticatedSteveGmailBatches({
        operatorDirectory: operator,
      });
      const batchFor = (messageId: string) => {
        const matches = batches.filter((b) =>
          b.snapshots.some((m) => m.rawMessage.id === messageId)
        );
        if (matches.length !== 1)
          throw new Error("Missing unique composition batch");
        return matches[0]!.batchId;
      };
      const expected: Partial<Record<"a1" | "b1" | "c1" | "d1", string>> = {};
      for (const batch of batches)
        for (const snapshot of batch.snapshots) {
          const prepared = await prepareSteveEmailCapture({
            accountId: account,
            expectedEditionId: batch.expectedEditionId,
            observedAtEpochMs: Date.now(),
            rawMessage: snapshot.rawMessage,
            fullMessage: snapshot.fullMessage,
          });
          const id = snapshot.rawMessage.id;
          if (!["a1", "b1", "c1", "d1"].includes(id))
            throw new Error("Unexpected composition message");
          expected[id as "a1" | "b1" | "c1" | "d1"] = prepared.receiptId;
        }
      if (
        !expected.a1 ||
        !expected.b1 ||
        !expected.c1 ||
        !expected.d1 ||
        batches.length !== 3
      )
        throw new Error("Incomplete three-batch composition");
      composition = {
        originalBatchId: batchFor("a1"),
        priorBatchId: batchFor("b1"),
        ownBatchId: batchFor("c1"),
        receiptIds: {
          a1: expected.a1,
          b1: expected.b1,
          c1: expected.c1,
          d1: expected.d1,
        },
      };
      if (
        batchFor("d1") !== composition.ownBatchId ||
        sourceReceipts[0]!.receipt.receiptId !== expected.a1
      )
        throw new Error("Unexpected original/prospective receipt identity");
    }

    let latePending: RecoveryGmailCaptureRuntimeFixture["latePending"];
    if (options.latePendingEdition) {
      // Use an actual old Friday and actual current acquisition time. The
      // handoff must durably save the signed batch before ordinary intake
      // refuses its new admission; no clock or journal writer is mocked here.
      const lateEdition = nextFriday(
        Date.parse(editionId + "T12:00:00Z") - 14 * 86_400_000
      );
      const receivedAt = Date.parse(lateEdition.editionId + "T20:00:00Z");
      const lateMessage = fixtureMessage(
        "e2",
        receivedAt,
        body("late", lateEdition.titleDate)
      );
      const started = Date.now();
      let refused = false;
      try {
        await captureSteveGmailWindow({
          operatorDirectory: operator,
          expectedAccountId: account,
          expectedEditionId: lateEdition.editionId,
          startEpochMs: receivedAt - 1_000,
          endEpochMs: now,
          getAccessToken: async () => "synthetic_fixture_token",
          fetcher: fakeGmail([lateMessage]),
        });
      } catch (error) {
        if (
          !(error instanceof Error) ||
          error.message !== "SOURCE_WINDOW_REQUIRES_REVIEW"
        )
          throw error;
        refused = true;
      }
      if (!refused) throw new Error("Expected late admission refusal");
      const batches = readAuthenticatedSteveGmailBatches({
        operatorDirectory: operator,
      });
      const matches = batches.filter(
        (batch) =>
          batch.expectedEditionId === lateEdition.editionId &&
          batch.snapshots.some((snapshot) => snapshot.rawMessage.id === "e2")
      );
      if (
        matches.length !== 1 ||
        matches[0]!.snapshots.length !== 1 ||
        matches[0]!.firstSavedAtEpochMs < started ||
        matches[0]!.firstSavedAtEpochMs > Date.now()
      )
        throw new Error("Missing genuine late pending batch");
      const batch = matches[0]!;
      const snapshot = batch.snapshots[0]!;
      const prepared = await prepareSteveEmailCapture({
        accountId: account,
        expectedEditionId: lateEdition.editionId,
        observedAtEpochMs: snapshot.observedAtEpochMs,
        rawMessage: snapshot.rawMessage,
        fullMessage: snapshot.fullMessage,
      });
      if (
        listRetainedSteveEmailSources({
          operatorDirectory: operator,
          accountId: account,
          expectedEditionId: lateEdition.editionId,
        }).length !== 0
      )
        throw new Error("Late source unexpectedly admitted");
      latePending = {
        batchId: batch.batchId,
        editionId: lateEdition.editionId,
        messageId: "e2",
        receiptId: prepared.receiptId,
        firstSavedAtEpochMs: batch.firstSavedAtEpochMs,
      };
      batchIds.push(batch.batchId);
    }

    if (options.seedAuthorityControls) {
      // Ordinary production journal APIs establish the valid running control
      // before retirement. The retained probe may refuse its next transition;
      // it must not pass merely because the run or artifact attempt is invalid.
      const controls = createRecoveryGmailCaptureProbeControls();
      const journal = new WeeklyRunJournal(operator);
      try {
        const lease = journal.acquire("prodigic/zivv/production", 60_000);
        try {
          journal.create(
            controls.seed.initialState,
            lease,
            controls.seed.rawSource
          );
          journal.save(
            controls.seed.runningState,
            controls.seed.initialState.revision,
            lease
          );
        } finally {
          journal.release(lease);
        }
      } finally {
        journal.close();
      }
    }

    let retainedOriginal: RecoveryGmailCaptureRuntimeFixture["retainedOriginal"];
    if (options.retainPublishedOriginalForPreflight) {
      const draft = prepareWeeklyEdition(createEmptyWeeklyEditionLedger(), [], {
        editionId: "2026-10-16",
        cutoffEpochMs: Date.parse("2026-10-16T19:00:00Z"),
        datasetVersion: "recovery-fixture",
      }).ledger;
      write(
        join(root, "data/ingestion/weekly-editions.json"),
        serializeWeeklyEditionLedger(
          markWeeklyEditionPublished(draft, "2026-10-16").ledger
        )
      );
      const authority = await createAcknowledgedRecoveryRemoteFixture({
        directory: join(base, "authority"),
        ledger: readSqliteLedgerReadOnly(join(operator, "ledger.sqlite")),
        recoveryKey,
      });
      retainedOriginal = { oldRoot: root, oldNpmCli: npmCli, authority };
    }
    timed("tool-source-capture-and-ready-receipts");
    const out = join(base, "retired-operator.enc");
    await retireAndCaptureOperatorRecovery({ root, out, npmCli });
    timed("retire-and-capture");
    const archive = readFileSync(out);
    const retirementReceipt = readFileSync(`${out}.retirement.json`);
    const replacement = join(base, "relocated npm");
    cpSync(tool, replacement, { recursive: true });
    const ownedRoot = assertOwnedDirectory(base, root);
    const ownedOperator = assertOwnedDirectory(base, operator);
    const ownedTool = assertOwnedDirectory(base, tool);
    if (!options.retainPublishedOriginalForPreflight) {
      rmSync(ownedRoot, { recursive: true, force: true });
      rmSync(ownedOperator, { recursive: true, force: true });
      rmSync(ownedTool, { recursive: true, force: true });
    }

    const input: RecoveryRuntimeInput = {
      archive,
      retirementReceipt,
      recoveryKey,
      destination: join(base, "prepared runtime"),
      npmCli: join(replacement, "bin/npm-cli.js"),
    };
    // A missing-feature archive is intentionally left unprepared: current host
    // runtime identity must not be used to prepare a different archived worker.
    if (
      !options.withoutSelectedLoadInspector &&
      !options.withoutSelectedLoadFraming
    )
      await prepareOperatorRecoveryRuntime(input);
    timed("relocate-and-prepare-runtime");
    return {
      input,
      batchIds,
      base,
      prepared:
        !options.withoutSelectedLoadInspector &&
        !options.withoutSelectedLoadFraming,
      sourceReceipts,
      ...(composition ? { composition } : {}),
      ...(latePending ? { latePending } : {}),
      ...(retainedOriginal ? { retainedOriginal } : {}),
      ...(nextReady ? { nextReady } : {}),
      ...(thirdReady ? { thirdReady } : {}),
      cleanup: (preserve) => cleanupFixture(base, preserve),
    };
  } catch (error) {
    throw new Error(
      `Recovery Gmail capture runtime fixture failed; retained artifacts at ${base}`,
      { cause: error }
    );
  } finally {
    vi.unstubAllEnvs();
  }
}
