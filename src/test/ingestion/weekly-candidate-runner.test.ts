import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadBackupKey } from "../../lib/ingestion/encrypted-backup.js";
import { bootstrapLedger } from "../../lib/ingestion/ledger.js";
import { importSteveContent } from "../../lib/ingestion/imports.js";
import {
  canonicalJson,
  ledgerDigest,
  readSqliteLedger,
  writeSqliteLedger,
} from "../../lib/ingestion/sqlite-store.js";
import { runWeeklyImport } from "../../lib/ingestion/weekly-import-runner.js";
import {
  continueFridayRelease,
  type FridayReleaseConfig,
} from "../../lib/ingestion/friday-release-continuation.js";
import {
  captureSteveGmailWindow,
  readSteveGmailHandoffStatus,
} from "../../lib/ingestion/steve-gmail-handoff.js";
import { loadRetainedSteveEmailSources } from "../../lib/ingestion/steve-email-load.js";
import {
  createEmptyWeeklyEditionLedger,
  prepareWeeklyEdition,
  markWeeklyEditionPublished,
  serializeWeeklyEditionLedger,
} from "../../lib/ingestion/weekly.js";
import { legacyPagesTransportFixture } from "./fixtures/legacy-pages-transport-fixture.js";
import { WeeklyRunJournal } from "../../lib/ingestion/weekly-run-journal.js";
import type { WeeklyRunState } from "../../lib/ingestion/weekly-run-state.js";
import type { WeeklyCandidateBuildOptions } from "../../lib/ingestion/weekly-candidate-runner.js";
import {
  buildCandidateBundle,
  readVerifiedCandidateBundle,
} from "../../lib/ingestion/candidate-bundle.js";
import { captureExportConfiguration } from "../../lib/ingestion/export-configuration.js";
import {
  captureReviewedSource,
  type ApplicationBuildReceipt,
} from "../../lib/ingestion/source-build.js";
import { buildReviewedWeeklyCandidate } from "../../lib/ingestion/reviewed-candidate.js";
import type { ReleaseCandidate } from "../../lib/ingestion/release-candidate.js";
import {
  createLocalPromotionControlStore,
  createBareTestPromotionControlTransport,
} from "../../lib/ingestion/promotion-control-git.js";
import {
  applyPromotionTransition,
  candidatePublicReleaseId,
  claimPromotion,
  createCompletionProof,
  createPromotionControl,
  parsePromotionControl,
  promotionAttemptId,
  promotionDigest,
  serializePromotionControl,
  validatePromotionAppend,
  type PromotionEvent,
} from "../../lib/ingestion/promotion-control.js";
import {
  PROMOTION_FIXTURE_CHECKS,
  syntheticLegacyPublicSnapshot,
} from "./fixtures/promotion-control-fixture.js";
import { findCanonicalWeeklyVerification } from "../../lib/ingestion/weekly-delivery.js";

type Capture =
  typeof import("../../lib/ingestion/source-build.js").captureReviewedSource;
type Build =
  typeof import("../../lib/ingestion/reviewed-candidate.js").buildReviewedWeeklyCandidate;
// Preserve live export bindings across the recovery module graph; async partial
// mocks can re-enter importOriginal and leak the real capture implementation.
vi.mock("../../lib/ingestion/source-build.js", { spy: true });
vi.mock("../../lib/ingestion/reviewed-candidate.js", { spy: true });
const doubles = {
  capture: vi.mocked(captureReviewedSource),
  build: vi.mocked(buildReviewedWeeklyCandidate),
};

// Source capture and compilation are covered by source-build.test.ts. Here only
// those expensive boundaries are replaced; ETL, sealing, authenticated snapshot,
// bundle loading and publication-purpose verification remain real.
vi.setConfig({ testTimeout: 45_000, hookTimeout: 15_000 });
const observedAt = Date.parse("2026-10-09T20:00:00Z");
const cutoff = Date.parse("2026-10-09T21:00:00Z");
const source = {
  editionId: "2026-10-09",
  deliveryId: "candidate-fixture",
  importObservedAtEpochMs: observedAt,
  raw: Buffer.from(
    "THE LIST\nfunk-punk-thrash-ska Upcoming shows of Interest October 9, 2026\noct 23 fri Fixture Band at Test Room, Oakland a/a $20 8pm\n"
  ),
};
const hash = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

describe("weekly candidate stages with real sealed bundles", () => {
  let directory: string, root: string, home: string, sqlitePath: string;
  let build: WeeklyCandidateBuildOptions;
  let receiptPurpose: "preview" | "release" | undefined;
  let delayMs: number;
  let bundles: Awaited<ReturnType<typeof buildCandidateBundle>>[];
  function catalogDigest() {
    return ledgerDigest(readSqliteLedger(sqlitePath));
  }
  function journalState(): WeeklyRunState {
    const db = new DatabaseSync(join(home, "weekly-runs.sqlite"), {
      readOnly: true,
    });
    try {
      const row = db.prepare("SELECT payload FROM run_state").get();
      if (!row) throw new Error("Missing fixture run");
      return JSON.parse(String(row.payload)) as WeeklyRunState;
    } finally {
      db.close();
    }
  }
  function stage(
    state: WeeklyRunState,
    name: "freeze" | "enrich" | "export" | "validate"
  ) {
    const item = state.stages.find((value) => value.stage === name);
    if (!item) throw new Error("Missing fixture stage");
    return item;
  }
  function artifact(state: WeeklyRunState, name: "export") {
    const db = new DatabaseSync(join(home, "weekly-runs.sqlite"), {
      readOnly: true,
    });
    try {
      const row = db
        .prepare(
          "SELECT bytes FROM stage_artifact WHERE run_id=? AND stage=? AND attempt=?"
        )
        .get(state.runId, name, stage(state, name).attempt);
      if (!row) throw new Error("Missing fixture artifact");
      return JSON.parse(Buffer.from(row.bytes as Uint8Array).toString()) as {
        workDirectory: string;
      };
    } finally {
      db.close();
    }
  }
  function validationBytes(state: WeeklyRunState): Buffer | null {
    const db = new DatabaseSync(join(home, "weekly-runs.sqlite"), {
      readOnly: true,
    });
    try {
      const row = db
        .prepare(
          "SELECT bytes FROM stage_artifact WHERE run_id=? AND stage='validate' AND attempt=?"
        )
        .get(state.runId, stage(state, "validate").attempt);
      return row ? Buffer.from(row.bytes as Uint8Array) : null;
    } finally {
      db.close();
    }
  }
  function initializeControl() {
    const env = { ...process.env };
    for (const key of Object.keys(env))
      if (key.startsWith("GIT_")) delete env[key];
    execFileSync("git", ["init", "--quiet", "--object-format=sha1"], {
      cwd: root,
      env,
      windowsHide: true,
    });
    execFileSync(
      "git",
      ["remote", "add", "origin", "https://github.com/prodigic/zivv.git"],
      { cwd: root, env, windowsHide: true }
    );
    return createLocalPromotionControlStore({
      repositoryRoot: root,
      destination: "production",
      validateState(bytes, destination) {
        const control = parsePromotionControl(bytes);
        if (control.destination !== destination)
          throw new Error("Wrong fixture control destination");
        return control.completionRoot;
      },
      validateTransition: validatePromotionAppend,
    });
  }
  function seedVerifiedControl(
    candidate: ReleaseCandidate,
    wrongCandidate = false,
    bindings: {
      requestId?: string;
      sourceCommit?: string;
      publicInventorySha256?: string;
    } = {}
  ) {
    const store = initializeControl();
    const createdAt = "2026-10-14T18:00:00.000Z";
    let control = createPromotionControl(syntheticLegacyPublicSnapshot());
    let head: string | null = null;
    const save = () => {
      const result = store.compareAndAppend({
        expectedHead: head,
        bytes: serializePromotionControl(control),
        createdAt,
      });
      expect(result.status).toBe("appended");
      head = result.attemptedHead;
    };
    const step = (event: PromotionEvent) => {
      control = applyPromotionTransition(control, event);
      save();
    };
    save();
    control = claimPromotion(control, {
      requestId: "sealed-weekly-fixture",
      payloadCommit: "e".repeat(40),
      candidateId: wrongCandidate ? "f".repeat(64) : candidate.candidateId,
      sourceCommit: candidate.sourceCommit,
      basePath: "/zivv/",
      purpose: "release",
      publicInventorySha256: promotionDigest(candidate.files),
      expectedVerifiedReleaseId: control.lastVerified.releaseId,
      ...bindings,
    });
    save();
    const workflowCommit = "b".repeat(40),
      operationId = control.active!.operationId;
    const owner = {
      operationId,
      mode: "promote" as const,
      attemptId: promotionAttemptId(
        operationId,
        "promote",
        1,
        workflowCommit,
        1
      ),
    };
    step({
      type: "dispatch-intent",
      ...owner,
      attemptNumber: 1,
      workflowCommit,
      expectedRunAttempt: 1,
    });
    const admission = { workflowCommit, runId: "101", runAttempt: 1 };
    step({ type: "admit-run", ...owner, admission });
    const deployment = { admission, artifactId: "201", deploymentId: "301" };
    step({ type: "deployed", ...owner, deployment });
    const deployed = control,
      deployedHead = head!;
    const body = {
      destination: "production" as const,
      liveUrl: "https://www.prodigic.com/zivv/",
      releaseId: candidatePublicReleaseId(
        "production",
        control.active!.request
      ),
      inventorySha256: control.active!.request.publicInventorySha256,
      deployment,
      verifiedAt: createdAt,
      checks: PROMOTION_FIXTURE_CHECKS,
    };
    step({
      type: "verified",
      ...owner,
      verification: { ...body, receiptId: promotionDigest(body) },
      replayProof: null,
    });
    return { store, control, deployed, deployedHead, createdAt, owner };
  }
  async function deliveryFixture(
    wrongCandidate = false,
    purpose: "release" | "preview" = "release",
    bindings: { sourceCommit?: string; publicInventorySha256?: string } = {},
    bindRunId = false
  ) {
    const validated = await runWeeklyImport({
      root,
      source,
      stopAfter: "validate",
      freezeCutoffEpochMs: cutoff,
      candidateBuild: { ...build, purpose },
    });
    const bundle = await readVerifiedCandidateBundle(
      bundles[0].directory,
      loadBackupKey(home),
      String(stage(validated, "export").evidence!.candidateId)
    );
    const native = seedVerifiedControl(bundle.candidate, wrongCandidate, {
      ...bindings,
      ...(bindRunId ? { requestId: validated.runId } : {}),
    });
    const candidate = Buffer.from(canonicalJson(bundle.candidate) + "\n");
    const run = (
      through: "verify" | "acknowledge",
      onProgress?: Parameters<typeof runWeeklyImport>[0]["onProgress"]
    ) =>
      runWeeklyImport({
        root,
        runId: validated.runId,
        stopAfter: through,
        verifiedDelivery: { store: native.store, candidate },
        controlledPublishing: "enabled",
        manualPublisherJoined: "true",
        onProgress,
      });
    return { ...native, validated, candidate, run };
  }
  async function publicationFixture(retainedRunId?: string) {
    const validated = await runWeeklyImport({
      root,
      ...(retainedRunId ? { runId: retainedRunId } : { source }),
      stopAfter: "validate",
      freezeCutoffEpochMs: cutoff,
      candidateBuild: { ...build, purpose: "release" },
    });
    const bundle = await readVerifiedCandidateBundle(
      bundles[0].directory,
      loadBackupKey(home),
      String(stage(validated, "export").evidence!.candidateId)
    );
    const store = initializeControl(),
      createdAt = "2026-10-14T18:00:00.000Z";
    const bootstrap = store.compareAndAppend({
      expectedHead: null,
      bytes: serializePromotionControl(
        createPromotionControl(syntheticLegacyPublicSnapshot())
      ),
      createdAt,
    });
    expect(bootstrap.status).toBe("appended");
    const bare = join(directory, "publication.git");
    execFileSync(
      "git",
      ["init", "--bare", "--quiet", "--object-format=sha1", bare],
      { cwd: root, windowsHide: true }
    );
    const nativeTransport = createBareTestPromotionControlTransport(root, bare);
    const publicationDirectory = join(
      home,
      "weekly-publication",
      validated.runId
    );
    const planPath = join(publicationDirectory, "claim-plan.json");
    const dispatchPath = join(
      publicationDirectory,
      "dispatch/pages-dispatch.json"
    );
    const requests: { url: string; method: string }[] = [];
    const workflowCommit = "b".repeat(40),
      githubToken = "ghp_isolated_publication_fixture";
    let lostResponse = false,
      provideRun = true,
      retainWrites = 0,
      interruptClaim = false;
    const response = (value: unknown) =>
      new Response(JSON.stringify(value), { status: 200 });
    const fetcher: typeof fetch = async (url, options) => {
      const method = options?.method ?? "GET";
      requests.push({ url: String(url), method });
      if (String(url).includes("/git/ref/"))
        return response({
          ref: `refs/tags/zivv-workflows/${workflowCommit}`,
          object: { type: "commit", sha: workflowCommit },
        });
      if (method === "POST") {
        expect(existsSync(planPath)).toBe(true);
        expect(existsSync(dispatchPath)).toBe(true);
        const control = parsePromotionControl(store.read().bytes!);
        expect(control.active!.phase).toBe("dispatch-planned");
        const payloadCommit = control.active!.request.payloadCommit;
        expect(
          nativeTransport.readHead(
            `refs/heads/zivv-candidate-artifacts/${payloadCommit}`
          )
        ).toBe(payloadCommit);
        if (lostResponse) throw new Error("Lost accepted dispatch response");
        return response({
          workflow_run_id: 101,
          run_url:
            "https://api.github.com/repos/prodigic/zivv/actions/runs/101",
          html_url: "https://github.com/prodigic/zivv/actions/runs/101",
        });
      }
      const saved = JSON.parse(readFileSync(dispatchPath, "utf8"));
      const run = {
        id: 101,
        event: "workflow_dispatch",
        head_sha: workflowCommit,
        head_branch: saved.intent.ref,
        display_title: saved.intent.runName,
        path: ".github/workflows/publish-candidate.yml",
        run_attempt: 1,
        repository: { full_name: "prodigic/zivv" },
        url: "https://api.github.com/repos/prodigic/zivv/actions/runs/101",
        html_url: "https://github.com/prodigic/zivv/actions/runs/101",
        inputs: {
          ...saved.intent.inputs,
          control_head: saved.pendingAppend.attemptedHead,
        },
      };
      return String(url).includes("/actions/runs/101")
        ? response(run)
        : response({
            total_count: provideRun ? 1 : 0,
            workflow_runs: provideRun ? [run] : [],
          });
    };
    const transport = {
      ...nativeTransport,
      append(ref: string, commit: string, expected: string | null) {
        retainWrites++;
        expect(existsSync(planPath)).toBe(true);
        expect(JSON.parse(readFileSync(planPath, "utf8")).payloadCommit).toBe(
          commit
        );
        nativeTransport.append(ref, commit, expected);
      },
    };
    const compare = store.compareAndAppend.bind(store);
    vi.spyOn(store, "compareAndAppend").mockImplementation((input) => {
      const control = parsePromotionControl(input.bytes);
      if (control.lastTransition.event.type === "claim") {
        const payloadCommit = control.active!.request.payloadCommit;
        expect(
          nativeTransport.readHead(
            `refs/heads/zivv-candidate-artifacts/${payloadCommit}`
          )
        ).toBe(payloadCommit);
        expect(JSON.parse(readFileSync(planPath, "utf8")).claim.bytes).toBe(
          input.bytes.toString("base64")
        );
      }
      const result = compare(input);
      if (interruptClaim && control.lastTransition.event.type === "claim") {
        interruptClaim = false;
        throw new Error("Crash after accepted native claim");
      }
      return result;
    });
    const publication = {
      store,
      transport,
      candidate: Buffer.from(canonicalJson(bundle.candidate) + "\n"),
      workflowCommit,
      githubToken,
      testTransport: {
        kind: "local-test" as const,
        apiBaseUrl: "http://127.0.0.1:4567",
        fetch: fetcher,
      },
    };
    const run = (
      through: "dispatch" | "verify" | "acknowledge",
      onProgress?: Parameters<typeof runWeeklyImport>[0]["onProgress"]
    ) =>
      runWeeklyImport({
        root,
        runId: validated.runId,
        stopAfter: through,
        publication,
        controlledPublishing: "enabled",
        manualPublisherJoined: "true",
        onProgress,
      });
    const finishNative = (runId = "101") => {
      let current = store.read(),
        control = parsePromotionControl(current.bytes!);
      const operation = control.active!,
        attempt = operation.promotionAttempt!;
      const owner = {
        operationId: operation.operationId,
        mode: "promote" as const,
        attemptId: attempt.attemptId,
      };
      const step = (event: PromotionEvent) => {
        control = applyPromotionTransition(control, event);
        const result = store.compareAndAppend({
          expectedHead: current.head,
          bytes: serializePromotionControl(control),
          createdAt,
        });
        expect(result.status).toBe("appended");
        current = store.read();
      };
      const admission = { workflowCommit, runId, runAttempt: 1 };
      step({ type: "admit-run", ...owner, admission });
      const deployment = { admission, artifactId: "201", deploymentId: "301" };
      step({ type: "deployed", ...owner, deployment });
      const body = {
        destination: "production" as const,
        liveUrl: "https://www.prodigic.com/zivv/",
        releaseId: candidatePublicReleaseId("production", operation.request),
        inventorySha256: operation.request.publicInventorySha256,
        deployment,
        verifiedAt: createdAt,
        checks: PROMOTION_FIXTURE_CHECKS,
      };
      step({
        type: "verified",
        ...owner,
        verification: { ...body, receiptId: promotionDigest(body) },
        replayProof: null,
      });
      return current;
    };
    const claimAnother = () => {
      const current = store.read(),
        control = parsePromotionControl(current.bytes!);
      const planned = JSON.parse(readFileSync(planPath, "utf8"));
      const request = {
        requestId: "other-publication-owner",
        payloadCommit: planned.payloadCommit,
        candidateId: bundle.candidate.candidateId,
        sourceCommit: bundle.candidate.sourceCommit,
        basePath: "/zivv/",
        purpose: "release" as const,
        publicInventorySha256: promotionDigest(bundle.candidate.files),
        expectedVerifiedReleaseId: control.lastVerified.releaseId,
      };
      const claimed = claimPromotion(
        control,
        request,
        createCompletionProof(
          control.completionRoot,
          request.requestId,
          (id, type) => store.readCompletionObject(current.head!, id, type)
        )
      );
      expect(
        compare({
          expectedHead: current.head,
          bytes: serializePromotionControl(claimed),
          createdAt,
        }).status
      ).toBe("appended");
    };
    return {
      validated,
      store,
      publication,
      run,
      planPath,
      dispatchPath,
      requests,
      nativeTransport,
      finishNative,
      claimAnother,
      retainedWrites: () => retainWrites,
      restoreValidatedCheckpoint: () => {
        const db = new DatabaseSync(join(home, "weekly-runs.sqlite"));
        try {
          db.exec("BEGIN IMMEDIATE");
          db.prepare(
            "DELETE FROM stage_artifact WHERE run_id=? AND stage IN ('deploy','verify','acknowledge')"
          ).run(validated.runId);
          db.prepare(
            "UPDATE run_state SET revision=?,payload=? WHERE id=?"
          ).run(validated.revision, canonicalJson(validated), validated.runId);
          db.exec("COMMIT");
        } finally {
          if (db.isTransaction) db.exec("ROLLBACK");
          db.close();
        }
      },
      nativeAppends: () => vi.mocked(store.compareAndAppend).mock.calls.length,
      interruptAfterClaim: () => {
        interruptClaim = true;
      },
      removeArtifactRef: (conflict = false) => {
        const current = store.read();
        const payloadCommit = parsePromotionControl(current.bytes!).active!
          .request.payloadCommit;
        const ref = `refs/heads/zivv-candidate-artifacts/${payloadCommit}`;
        let conflictingCommit: string | undefined;
        if (conflict) {
          const original = execFileSync(
            "git",
            ["cat-file", "commit", payloadCommit],
            { cwd: bare, windowsHide: true }
          );
          conflictingCommit = execFileSync(
            "git",
            ["hash-object", "-w", "--stdin", "-t", "commit"],
            {
              cwd: bare,
              windowsHide: true,
              input: Buffer.concat([original, Buffer.from("\n")]),
            }
          )
            .toString()
            .trim();
        }
        execFileSync(
          "git",
          conflict
            ? ["update-ref", ref, conflictingCommit!]
            : ["update-ref", "-d", ref],
          { cwd: bare, windowsHide: true }
        );
      },
      loseResponse: () => {
        lostResponse = true;
      },
      noRun: () => {
        provideRun = false;
      },
    };
  }
  async function authenticatedLoadedFixture() {
    const accountId = "synthetic-publication@example.invalid";
    const messageId = "a1";
    const receivedAt = observedAt - 60_000;
    const text =
      "THE LIST\nfunk-punk-thrash-ska Upcoming shows of Interest October 9, 2026\noct 23 fri Fixture Band at Test Room, Oakland a/a $20 8pm\n---\nPlease feel free to forward The List on to your friends.\n";
    const headers: Array<[string, string]> = [
      ["From", "Steve Fixture <skoepke@stevelist.com>"],
      ["Sender", "noreply@sp.eocampaign1.com"],
      ["Date", "Fri, 09 Oct 2026 12:59:00 -0700"],
      ["Subject", "Steve's List 10/09/2026"],
      ["Message-ID", "<a1@fixture.invalid>"],
      [
        "Authentication-Results",
        "mx.google.com; dkim=pass header.i=@sp.eocampaign1.com; spf=pass smtp.mailfrom=bounce@sp.eocampaign1.com",
      ],
      [
        "DKIM-Signature",
        "v=1; a=rsa-sha256; d=sp.eocampaign1.com; s=fixture; h=from:sender:subject:date; bh=c3ludGhldGlj; b=c3ludGhldGlj",
      ],
    ];
    const body = Buffer.from(text.replace(/\r?\n/g, "\r\n"));
    const raw = Buffer.from(
      [
        ...headers.map(([name, value]) => `${name}: ${value}`),
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=UTF-8",
        "Content-Transfer-Encoding: 7bit",
        "",
        body.toString(),
      ].join("\r\n")
    );
    const calls: string[] = [];
    const fetcher: typeof fetch = async (request) => {
      const url = new URL(String(request));
      if (url.origin !== "https://gmail.googleapis.com")
        throw Error("UNEXPECTED_SYNTHETIC_ENDPOINT");
      calls.push(url.pathname);
      let data: unknown;
      if (url.pathname.endsWith("/profile")) data = { emailAddress: accountId };
      else if (url.pathname.endsWith("/messages"))
        data = { messages: [{ id: messageId }] };
      else if (url.pathname.endsWith("/messages/a1"))
        data =
          url.searchParams.get("format") === "RAW"
            ? { id: messageId, raw: raw.toString("base64url") }
            : {
                id: messageId,
                internalDate: String(receivedAt),
                payload: {
                  mimeType: "text/plain",
                  filename: "",
                  headers: headers.map(([name, value]) => ({ name, value })),
                  body: {
                    size: body.length,
                    data: body.toString("base64url"),
                  },
                },
              };
      else throw Error("UNEXPECTED_SYNTHETIC_ENDPOINT");
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const clock = vi.spyOn(Date, "now").mockReturnValue(observedAt);
    let captured: Awaited<ReturnType<typeof captureSteveGmailWindow>>;
    try {
      captured = await captureSteveGmailWindow({
        operatorDirectory: home,
        expectedAccountId: accountId,
        expectedEditionId: source.editionId,
        startEpochMs: receivedAt - 1000,
        endEpochMs: observedAt + 1,
        getAccessToken: async () => "synthetic-token",
        fetcher,
      });
    } finally {
      clock.mockRestore();
    }
    expect(captured.status).toBe("captured");
    expect(captured.receipts).toHaveLength(1);
    expect(captured.receipts[0]!.disposition).toBe("ready");
    expect(calls.some((path) => path.endsWith("/messages/a1"))).toBe(true);
    const loaded = await loadRetainedSteveEmailSources({
      root,
      operatorDirectory: home,
      accountId,
      expectedEditionId: source.editionId,
    });
    expect(loaded.counts.loaded).toBe(1);
    expect(loaded.entries).toHaveLength(1);
    expect(loaded.entries[0]).toMatchObject({
      receiptId: captured.receipts[0]!.receiptId,
      disposition: "loaded",
    });
    const runId = loaded.entries[0]!.runId!;
    const afterLoad = readSqliteLedger(sqlitePath);
    expect(afterLoad.runs).toHaveLength(1);
    expect(afterLoad.events).toHaveLength(1);
    expect(
      readSteveGmailHandoffStatus({
        operatorDirectory: home,
        expectedAccountId: accountId,
        expectedEditionId: source.editionId,
      }).batches[0]
    ).toMatchObject({
      batchId: captured.batchIds[0],
      status: "complete",
      loadPendingCount: 0,
    });
    return { accountId, messageId, runId, afterLoad, loaded, captured };
  }
  const frozenRun = () =>
    runWeeklyImport({
      root,
      source,
      stopAfter: "freeze",
      freezeCutoffEpochMs: cutoff,
    });

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), "zivv-candidate-runner-"));
    root = join(directory, "checkout");
    home = join(directory, "operator");
    sqlitePath = join(home, "ledger.sqlite");
    vi.stubEnv("ZIVV_LEDGER_HOME", home);
    mkdirSync(join(root, "data/ingestion"), { recursive: true });
    writeFileSync(
      join(root, "data/ingestion/store.json"),
      JSON.stringify({ schemaVersion: 1, backend: "sqlite", namespace: "zivv" })
    );
    loadBackupKey(home, true);
    await writeSqliteLedger(
      sqlitePath,
      bootstrapLedger({ events: [], artists: [], venues: [] }, 1_000),
      true
    );
    const npmCli = join(home, "fixture-npm.cjs");
    writeFileSync(npmCli, "process.exit(0);\n");
    build = {
      sourceCommit: "a".repeat(40),
      purpose: "preview",
      basePath: "/zivv/",
      npmCli,
    };
    receiptPurpose = undefined;
    delayMs = 0;
    bundles = [];
    doubles.capture.mockReset();
    doubles.build.mockReset();
    doubles.capture.mockImplementation((input: Parameters<Capture>[0]) => {
      const capturedDirectory = mkdtempSync(
        join(input.privateDirectory, "source-build-")
      );
      const sourceRoot = join(capturedDirectory, "source");
      const contents = new Map([
        ["data/events.txt", ""],
        ["data/venues.txt", ""],
        ["package-lock.json", '{"lockfileVersion":3}\n'],
      ]);
      const files = [...contents].map(([path, text]) => {
        mkdirSync(dirname(join(sourceRoot, path)), { recursive: true });
        writeFileSync(join(sourceRoot, path), text);
        const bytes = Buffer.from(text);
        const blob = createHash("sha1")
          .update(Buffer.from(`blob ${bytes.length}\0`))
          .update(bytes)
          .digest("hex");
        return { path, blob, mode: "100644" as const };
      });
      const envelope = Buffer.from(canonicalJson(files));
      writeFileSync(join(capturedDirectory, "source.blobs"), envelope);
      const captured = {
        directory: capturedDirectory,
        sourceRoot,
        sourceCommit: input.sourceCommit,
        sourceTree: "b".repeat(40),
        files,
        archiveSha256: hash(envelope),
        purpose: input.purpose,
      };
      writeFileSync(
        join(capturedDirectory, "source-capture.json"),
        canonicalJson(captured)
      );
      return captured;
    });
    doubles.build.mockImplementation(async (input: Parameters<Build>[0]) => {
      if (delayMs) await setTimeout(delayMs);
      const captured = doubles.capture({
        repositoryRoot: input.repositoryRoot,
        privateDirectory: input.privateDirectory,
        sourceCommit: input.sourceCommit,
        purpose: input.purpose,
      });
      const configuration =
        input.configuration ?? captureExportConfiguration(captured.sourceRoot);
      configuration["ingestion/weekly-editions.json"] = Buffer.from(
        input.weeklyEditionBytes
      );
      const applicationFiles = new Map([
        [
          "index.html",
          Buffer.from(
            `<script type="module" src="${input.basePath}assets/app.js"></script>`
          ),
        ],
        [
          "404.html",
          Buffer.from(
            `<link href="${input.basePath}assets/app.css" rel="stylesheet">`
          ),
        ],
        [
          "manifest.json",
          Buffer.from(
            JSON.stringify({ scope: input.basePath, start_url: input.basePath })
          ),
        ],
        ["vite.svg", Buffer.from("svg")],
        ["assets/app.js", Buffer.from("console.log(1);\n")],
        ["assets/app.css", Buffer.from("body { color: black; }\n")],
      ]);
      const applicationBuildManifest = Buffer.from(
        JSON.stringify({
          "index.html": {
            file: "assets/app.js",
            isEntry: true,
            css: ["assets/app.css"],
          },
        })
      );
      const receipt: ApplicationBuildReceipt = {
        schemaVersion: 1,
        purpose: receiptPurpose ?? input.purpose,
        sourceRepository: "prodigic/zivv",
        sourceCommit: input.sourceCommit,
        sourceTree: captured.sourceTree,
        sourceInventorySha256: hash(canonicalJson(captured.files)),
        archiveSha256: captured.archiveSha256,
        packageLockSha256: hash(
          readFileSync(join(captured.sourceRoot, "package-lock.json"))
        ),
        basePath: input.basePath,
        nodeVersion: process.version,
        npmVersion: "11.6.0",
        buildManifestSha256: hash(applicationBuildManifest),
        etlInventorySha256: hash("fixture-etl"),
        applicationFiles: [...applicationFiles]
          .map(([path, bytes]) => ({
            path,
            size: bytes.length,
            sha256: hash(bytes),
          }))
          .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
      };
      const bundle = await buildCandidateBundle({
        privateDirectory: input.privateDirectory,
        sourceCommit: input.sourceCommit,
        basePath: input.basePath,
        editionId: input.editionId,
        ledger: input.ledger,
        snapshot: input.snapshot,
        recoveryKey: input.recoveryKey,
        configuration,
        applicationFiles,
        applicationBuildManifest,
        applicationBuildReceipt: Buffer.from(canonicalJson(receipt) + "\n"),
      });
      bundles.push(bundle);
      return { ...bundle, sourceDirectory: captured.directory };
    });
  });
  afterEach(() => {
    // Keep module spies installed between cases; restoring them would make the
    // next case call the real Git/build boundaries instead of these fixtures.
    vi.resetAllMocks();
    vi.unstubAllEnvs();
    if (
      !resolve(directory).startsWith(
        resolve(tmpdir(), "zivv-candidate-runner-")
      )
    )
      throw new Error(
        "Candidate fixture cleanup escaped its allocated directory"
      );
    rmSync(directory, { recursive: true, force: true });
  });

  it("executes enrich/export/validate with a real verified bundle and resumes without rebuilding", async () => {
    const validated = await runWeeklyImport({
      root,
      source,
      stopAfter: "validate",
      freezeCutoffEpochMs: cutoff,
      candidateBuild: build,
    });
    expect(
      validated.stages.slice(0, 8).every((item) => item.status === "succeeded")
    ).toBe(true);
    expect(
      validated.stages.slice(8).every((item) => item.status === "pending")
    ).toBe(true);
    expect(bundles).toHaveLength(1);
    const verified = await readVerifiedCandidateBundle(
      bundles[0].directory,
      loadBackupKey(home),
      String(stage(validated, "export").evidence?.candidateId)
    );
    expect(verified.candidate.ledgerRevision).toBe(
      stage(validated, "freeze").evidence?.ledgerRevision
    );
    expect(stage(validated, "validate").evidence).toMatchObject({
      candidateId: verified.candidate.candidateId,
      manifestSha256: verified.candidate.manifestSha256,
    });
    const expectedValidationBytes = Buffer.from(
      canonicalJson({
        schemaVersion: 1,
        candidateId: verified.candidate.candidateId,
        manifestSha256: verified.candidate.manifestSha256,
      }) + "\n"
    );
    expect(validationBytes(validated)).toEqual(expectedValidationBytes);
    const journal = new WeeklyRunJournal(home);
    const lease = journal.acquire("prodigic/zivv/production");
    try {
      const recovery = JSON.parse(
        journal.exportRecoverySnapshot(lease).toString("utf8")
      ) as {
        stageArtifacts: {
          runId: string;
          stage: string;
          attempt: number;
          bytes: string;
        }[];
      };
      expect(
        recovery.stageArtifacts.find(
          (item) =>
            item.runId === validated.runId &&
            item.stage === "validate" &&
            item.attempt === stage(validated, "validate").attempt
        )?.bytes
      ).toBe(expectedValidationBytes.toString("base64"));
    } finally {
      journal.release(lease);
      journal.close();
    }
    const before = catalogDigest();
    expect(
      await runWeeklyImport({
        root,
        runId: validated.runId,
        stopAfter: "validate",
      })
    ).toEqual(validated);
    expect(doubles.build).toHaveBeenCalledTimes(1);
    expect(catalogDigest()).toBe(before);
    expect(readSqliteLedger(sqlitePath).runs).toHaveLength(1);
  });

  it("resumes a persisted validation artifact after interruption without rebuilding or changing its bytes", async () => {
    await expect(
      runWeeklyImport({
        root,
        source,
        stopAfter: "validate",
        freezeCutoffEpochMs: cutoff,
        candidateBuild: build,
        onProgress(event) {
          if (event.stage === "validate" && event.phase === "artifact-saved")
            throw new Error("Crash after validation artifact");
        },
      })
    ).rejects.toThrow("Crash after validation artifact");
    const interrupted = journalState();
    expect(stage(interrupted, "validate").status).toBe("running");
    const before = validationBytes(interrupted);
    expect(before).not.toBeNull();
    const resumed = await runWeeklyImport({
      root,
      runId: interrupted.runId,
      stopAfter: "validate",
    });
    expect(stage(resumed, "validate").status).toBe("succeeded");
    expect(stage(resumed, "validate").attempt).toBe(
      stage(interrupted, "validate").attempt
    );
    expect(validationBytes(resumed)).toEqual(before);
    expect(doubles.build).toHaveBeenCalledTimes(1);
  });

  it.each(["missing", "changed"] as const)(
    "refuses a %s artifact on succeeded validation rather than inventing evidence",
    async (corruption) => {
      const validated = await runWeeklyImport({
        root,
        source,
        stopAfter: "validate",
        freezeCutoffEpochMs: cutoff,
        candidateBuild: build,
      });
      const db = new DatabaseSync(join(home, "weekly-runs.sqlite"));
      try {
        if (corruption === "missing")
          db.prepare(
            "DELETE FROM stage_artifact WHERE run_id=? AND stage='validate'"
          ).run(validated.runId);
        else {
          const bytes = Buffer.from(
            canonicalJson({
              schemaVersion: 1,
              candidateId: "f".repeat(64),
              manifestSha256: "e".repeat(64),
            }) + "\n"
          );
          db.prepare(
            "UPDATE stage_artifact SET bytes=?,identity=? WHERE run_id=? AND stage='validate'"
          ).run(bytes, hash(bytes), validated.runId);
        }
      } finally {
        db.close();
      }
      const before = validationBytes(validated);
      await expect(
        runWeeklyImport({ root, runId: validated.runId, stopAfter: "validate" })
      ).rejects.toThrow(
        corruption === "missing"
          ? "MISSING_STAGE_ARTIFACT"
          : "INVALID_CANDIDATE_STAGE_ARTIFACT"
      );
      expect(validationBytes(validated)).toEqual(before);
      expect(journalState()).toEqual(validated);
      expect(doubles.build).toHaveBeenCalledTimes(1);
    }
  );

  it("requires initial candidate options and permits an explicit retry with valid options", async () => {
    const frozen = await frozenRun();
    const before = catalogDigest();
    await expect(
      runWeeklyImport({ root, runId: frozen.runId, stopAfter: "enrich" })
    ).rejects.toThrow("CANDIDATE_BUILD_OPTIONS_REQUIRED");
    expect(doubles.capture).not.toHaveBeenCalled();
    const enriched = await runWeeklyImport({
      root,
      runId: frozen.runId,
      stopAfter: "enrich",
      candidateBuild: build,
    });
    expect(stage(enriched, "enrich")).toMatchObject({
      status: "succeeded",
      attempt: 2,
    });
    expect(stage(enriched, "export").status).toBe("pending");
    expect(catalogDigest()).toBe(before);
  });

  it("passes the captured enrichment configuration unchanged into the export recipe", async () => {
    const captureSource = doubles.capture.getMockImplementation();
    if (!captureSource)
      throw new Error("Missing source fixture implementation");
    let captures = 0;
    const retained = Buffer.from('{"sources":[]}\n');
    doubles.capture.mockImplementation((input) => {
      const captured = captureSource(input);
      writeFileSync(
        join(captured.sourceRoot, "data/venue-sources.json"),
        captures++ === 0
          ? retained
          : Buffer.from('{"sources":[],"changed":true}\n')
      );
      return captured;
    });
    const enriched = await runWeeklyImport({
      root,
      source,
      stopAfter: "enrich",
      freezeCutoffEpochMs: cutoff,
      candidateBuild: build,
    });
    const validated = await runWeeklyImport({
      root,
      runId: enriched.runId,
      stopAfter: "validate",
    });
    expect(doubles.build).toHaveBeenCalledTimes(1);
    expect(
      doubles.build.mock.calls[0][0].configuration?.["venue-sources.json"]
    ).toEqual(retained);
    expect(
      readFileSync(
        join(bundles[0].directory, "workspace/data/venue-sources.json")
      )
    ).toEqual(retained);
    expect(stage(validated, "enrich").evidence).toEqual(
      stage(enriched, "enrich").evidence
    );
    expect(stage(validated, "validate").status).toBe("succeeded");
  });

  it("rejects changed source commit, purpose, base or installer after option capture", async () => {
    const frozen = await frozenRun();
    const enriched = await runWeeklyImport({
      root,
      runId: frozen.runId,
      stopAfter: "enrich",
      candidateBuild: build,
    });
    for (const changes of [
      { sourceCommit: "f".repeat(40) },
      { purpose: "release" as const },
      { basePath: "/different/" },
      { npmCli: build.npmCli + ".changed" },
    ]) {
      await expect(
        runWeeklyImport({
          root,
          runId: enriched.runId,
          stopAfter: "export",
          candidateBuild: { ...build, ...changes },
        })
      ).rejects.toThrow("CANDIDATE_BUILD_CONTEXT_CHANGED");
    }
    expect(journalState()).toEqual(enriched);
    expect(doubles.build).not.toHaveBeenCalled();
  }, 90_000);

  it("rejects rewritten captured source identity even when the artifact checksum is refreshed", async () => {
    const frozen = await frozenRun();
    const enriched = await runWeeklyImport({
      root,
      runId: frozen.runId,
      stopAfter: "enrich",
      candidateBuild: build,
    });
    const before = catalogDigest();
    const db = new DatabaseSync(join(home, "weekly-runs.sqlite"));
    try {
      const row = db
        .prepare(
          "SELECT bytes FROM stage_artifact WHERE run_id=? AND stage='enrich' AND attempt=1"
        )
        .get(enriched.runId);
      if (!row) throw new Error("Missing enrichment fixture artifact");
      const value: { build: { sourceCommit: string } } = JSON.parse(
        Buffer.from(row.bytes as Uint8Array).toString()
      );
      value.build.sourceCommit = "f".repeat(40);
      const bytes = Buffer.from(canonicalJson(value) + "\n");
      db.prepare(
        "UPDATE stage_artifact SET identity=?,bytes=? WHERE run_id=? AND stage='enrich' AND attempt=1"
      ).run(hash(bytes), bytes, enriched.runId);
    } finally {
      db.close();
    }
    await expect(
      runWeeklyImport({ root, runId: enriched.runId, stopAfter: "export" })
    ).rejects.toThrow("CANDIDATE_BUILD_CONTEXT_CHANGED");
    expect(catalogDigest()).toBe(before);
    expect(doubles.build).not.toHaveBeenCalled();
    expect(journalState()).toEqual(enriched);
  });

  it("exports the captured frozen ledger rather than later catalog additions", async () => {
    const frozen = await frozenRun();
    const frozenRevision = stage(frozen, "freeze").evidence?.ledgerRevision;
    await importSteveContent(
      root,
      "oct 24 2026 Later Band at Other Room, Oakland a/a 8pm\n",
      { observedAtEpochMs: cutoff + 60_000 }
    );
    const before = catalogDigest();
    const validated = await runWeeklyImport({
      root,
      runId: frozen.runId,
      stopAfter: "validate",
      candidateBuild: build,
    });
    expect(stage(validated, "export").evidence?.ledgerRevision).toBe(
      frozenRevision
    );
    expect(stage(validated, "export").evidence?.ledgerRevision).not.toBe(
      before
    );
    const verified = await readVerifiedCandidateBundle(
      bundles[0].directory,
      loadBackupKey(home),
      String(stage(validated, "export").evidence?.candidateId)
    );
    expect(
      JSON.parse(verified.publicFiles.get("data/manifest.json")!.toString())
    ).toMatchObject({ totalEvents: 1 });
    expect(readSqliteLedger(sqlitePath).events).toHaveLength(2);
    expect(catalogDigest()).toBe(before);
  });

  it.each(["artifact-saved", "effect-committed"] as const)(
    "refuses to adopt an interrupted export at %s and builds a new attempt",
    async (phase: "artifact-saved" | "effect-committed") => {
      const frozen = await frozenRun();
      const interruption = new Error("fixture unacknowledged candidate build");
      await expect(
        runWeeklyImport({
          root,
          runId: frozen.runId,
          stopAfter: "export",
          candidateBuild: build,
          onProgress: async (event) => {
            if (event.stage === "export" && event.phase === phase)
              throw interruption;
          },
        })
      ).rejects.toBe(interruption);
      const interrupted = journalState();
      expect(stage(interrupted, "export")).toMatchObject({
        status: "running",
        attempt: 1,
      });
      const abandoned = artifact(interrupted, "export").workDirectory;
      const before = catalogDigest();
      await expect(
        runWeeklyImport({ root, runId: frozen.runId, stopAfter: "export" })
      ).rejects.toThrow("INTERRUPTED_CANDIDATE_BUILD");
      expect(stage(journalState(), "export")).toMatchObject({
        status: "failed",
        attempt: 1,
      });
      const retried = await runWeeklyImport({
        root,
        runId: frozen.runId,
        stopAfter: "validate",
      });
      expect(stage(retried, "export")).toMatchObject({
        status: "succeeded",
        attempt: 2,
      });
      expect(artifact(retried, "export").workDirectory).not.toBe(abandoned);
      expect(catalogDigest()).toBe(before);
      expect(readSqliteLedger(sqlitePath).runs).toHaveLength(1);
      expect(doubles.build).toHaveBeenCalledTimes(
        phase === "effect-committed" ? 2 : 1
      );
    }
  );

  it("rejects changed public application bytes on fresh candidate validation", async () => {
    const frozen = await frozenRun();
    const exported = await runWeeklyImport({
      root,
      runId: frozen.runId,
      stopAfter: "export",
      candidateBuild: build,
    });
    const before = catalogDigest();
    writeFileSync(
      join(bundles[0].directory, "workspace/public/assets/app.js"),
      "tampered application\n"
    );
    await expect(
      runWeeklyImport({ root, runId: exported.runId, stopAfter: "validate" })
    ).rejects.toThrow();
    expect(stage(journalState(), "validate").status).not.toBe("succeeded");
    expect(catalogDigest()).toBe(before);
    expect(doubles.build).toHaveBeenCalledTimes(1);
  });

  it("rejects a preview build receipt on a release candidate path", async () => {
    const frozen = await frozenRun();
    receiptPurpose = "preview";
    const before = catalogDigest();
    await expect(
      runWeeklyImport({
        root,
        runId: frozen.runId,
        stopAfter: "export",
        candidateBuild: { ...build, purpose: "release" },
      })
    ).rejects.toThrow("Build purpose does not authorize this publication");
    expect(stage(journalState(), "export").status).toBe("failed");
    expect(catalogDigest()).toBe(before);
  });

  it.each([
    "native-resume",
    "source-before-ack",
    "archive-blocked",
    "renderer-unavailable",
    "drafts-mismatch",
    "superseded-main",
    "failed-main",
    "source-changed",
  ] as const)(
    "continues an authenticated retained Gmail load: %s",
    async (scenario) => {
      const profileStart = performance.now();
      const profile = (phase: string) => {
        if (process.env.ZIVV_PROFILE_FRIDAY_RESUME === "1")
          console.error(
            "FRIDAY_RESUME_TIMING",
            JSON.stringify({
              phase,
              elapsedMs: Math.round(performance.now() - profileStart),
            })
          );
      };
      profile("load-start");
      const { accountId, messageId, runId, afterLoad, loaded } =
        await authenticatedLoadedFixture();
      profile("load-complete");
      // Resume after an already committed freeze without importing or rebuilding it.
      await runWeeklyImport({
        root,
        runId,
        stopAfter: "freeze",
        freezeCutoffEpochMs: cutoff,
      });
      const frozenBytes = readFileSync(
        join(root, "data/ingestion/weekly-editions.json")
      );
      profile("fixture-start");
      const f = await publicationFixture(runId);
      profile("fixture-complete");
      expect(f.validated.runId).toBe(runId);
      const archiveDirectory = join(directory, "archive");
      if (scenario === "archive-blocked")
        writeFileSync(archiveDirectory, "not a directory");
      else mkdirSync(archiveDirectory);
      const config: FridayReleaseConfig = {
        schemaVersion: 1,
        operatorDirectory: home,
        accountId,
        editionId: source.editionId,
        archiveDirectory,
        backupDirectory: join(directory, "backups"),
        browserExecutable: process.execPath,
        build: { ...build, purpose: "release" },
        publication: { kind: "controlled", workflowCommit: "b".repeat(40) },
      };
      const draftFixture = vi.fn(async () => {
        if (scenario === "drafts-mismatch")
          throw Error("FRIDAY_DRAFT_RAW_COPY_MISMATCH");
        if (scenario === "renderer-unavailable")
          throw Error("FRIDAY_DRAFT_BROWSER_UNAVAILABLE");
        if (scenario === "source-changed") {
          const retainedPath = join(
            home,
            "email-intake",
            hash(accountId),
            "messages",
            hash(messageId),
            "message.eml"
          );
          writeFileSync(
            retainedPath,
            Buffer.concat([
              readFileSync(retainedPath),
              Buffer.from("changed fixture source"),
            ])
          );
        }
        return {
          receiptSha256: "e".repeat(64),
          directory: join(home, "fixture-drafts"),
        };
      });
      const dependencies = {
        now: () => cutoff,
        drafts: draftFixture,
        publication: () => f.publication,
        onProgress: async (
          event: Parameters<
            NonNullable<Parameters<typeof runWeeklyImport>[0]["onProgress"]>
          >[0]
        ) => {
          if (
            scenario === "source-before-ack" &&
            event.stage === "acknowledge" &&
            event.phase === "artifact-saved"
          ) {
            const path = join(
              home,
              "email-intake",
              hash(accountId),
              "messages",
              hash(messageId),
              "message.eml"
            );
            writeFileSync(
              path,
              Buffer.concat([
                readFileSync(path),
                Buffer.from("changed during acknowledgement"),
              ])
            );
          }
          profile(event.stage + ":" + event.phase);
        },
      };
      let resumeNumber = 0;
      const resume = async () => {
        const count = ++resumeNumber;
        profile("resume-" + count + "-start");
        const result = await continueFridayRelease(root, config, dependencies);
        profile("resume-" + count + "-" + result.stage + "-" + result.status);
        return result;
      };
      const candidateId = String(
        stage(f.validated, "validate").evidence!.candidateId
      );
      if (scenario === "drafts-mismatch") {
        expect(await resume()).toMatchObject({
          status: "attention-required",
          stage: "drafts",
          reason: "FRIDAY_DRAFT_RAW_COPY_MISMATCH",
        });
        expect(
          existsSync(join(archiveDirectory, source.editionId + ".txt"))
        ).toBe(true);
        expect(
          f.requests.filter(({ method }) => method === "POST")
        ).toHaveLength(0);
        expect(
          readFileSync(join(root, "data/ingestion/weekly-editions.json"))
        ).toEqual(frozenBytes);
        expect(readSqliteLedger(sqlitePath)).toEqual(afterLoad);
        return;
      }
      if (scenario === "archive-blocked") {
        config.publication = { kind: "catalog" };
        expect(await resume()).toMatchObject({
          status: "prepared",
          stage: "drafts",
          archiveAttention: expect.stringMatching(/^[A-Z_]+$/),
        });
        expect(draftFixture).toHaveBeenCalledTimes(1);
        expect(
          readFileSync(join(root, "data/ingestion/weekly-editions.json"))
        ).toEqual(frozenBytes);
        expect(
          f.requests.filter(({ method }) => method === "POST")
        ).toHaveLength(0);
        expect(readSqliteLedger(sqlitePath)).toEqual(afterLoad);
        return;
      }
      if (scenario === "source-changed") {
        expect(await resume()).toMatchObject({
          status: "attention-required",
          stage: "drafts",
          reason: "FRIDAY_RELEASE_SOURCE_CHANGED",
        });
        expect(
          f.requests.filter(({ method }) => method === "POST")
        ).toHaveLength(0);
        expect(
          readFileSync(join(root, "data/ingestion/weekly-editions.json"))
        ).toEqual(frozenBytes);
        expect(readSqliteLedger(sqlitePath)).toEqual(afterLoad);
        return;
      }
      if (
        ![
          "native-resume",
          "source-before-ack",
          "renderer-unavailable",
        ].includes(scenario)
      ) {
        config.publication = {
          kind: "legacy-main",
          binding: {
            sourceCommit: "c".repeat(40),
            runId: 101,
            runAttempt: 1,
            candidateId,
            manifestSha256: String(
              stage(f.validated, "validate").evidence!.manifestSha256
            ),
          },
        };
        const legacyFetch: typeof fetch = async (url) =>
          new Response(
            JSON.stringify(
              String(url).includes("/actions/runs/")
                ? {
                    id: 101,
                    run_attempt: 1,
                    head_sha: "c".repeat(40),
                    head_branch: "main",
                    event: "push",
                    path: ".github/workflows/deploy.yml",
                    repository: { full_name: "prodigic/zivv" },
                    status:
                      scenario === "superseded-main"
                        ? "in_progress"
                        : "completed",
                    conclusion:
                      scenario === "superseded-main" ? null : "failure",
                  }
                : {
                    object: {
                      sha: (scenario === "superseded-main" ? "d" : "c").repeat(
                        40
                      ),
                    },
                  }
            ),
            { status: 200 }
          );
        const observed = await continueFridayRelease(root, config, {
          ...dependencies,
          legacyFetch,
        });
        expect(observed).toMatchObject({
          status:
            scenario === "superseded-main" ? "pending" : "attention-required",
          stage: "publication",
          reason:
            scenario === "superseded-main"
              ? "INTENDED_MAIN_RUN_SUPERSEDED"
              : "INTENDED_MAIN_RUN_NOT_SUCCESSFUL",
        });
        expect(
          readFileSync(join(root, "data/ingestion/weekly-editions.json"))
        ).toEqual(frozenBytes);
        expect(
          journalState().stages.find((item) => item.stage === "acknowledge")!
            .status
        ).toBe("pending");
        expect(
          f.requests.filter(({ method }) => method === "POST")
        ).toHaveLength(0);
        expect(readSqliteLedger(sqlitePath)).toEqual(afterLoad);
        return;
      }
      vi.stubEnv("ZIVV_CONTROLLED_PUBLISHING", "disabled");
      vi.stubEnv("ZIVV_MANUAL_PUBLISHER_JOINED", "false");
      expect(await resume()).toMatchObject({
        status: "attention-required",
        reason: "CONTROLLED_DELIVERY_NOT_ENABLED",
      });
      expect(f.requests.filter(({ method }) => method === "POST")).toHaveLength(
        0
      );
      vi.stubEnv("ZIVV_CONTROLLED_PUBLISHING", "enabled");
      vi.stubEnv("ZIVV_MANUAL_PUBLISHER_JOINED", "true");
      expect(await resume()).toMatchObject({
        status: "pending",
        stage: "publication",
        reason: "EXACT_NATIVE_VERIFICATION_PENDING",
        runId,
        candidateId,
      });
      expect(
        readFileSync(join(root, "data/ingestion/weekly-editions.json"))
      ).toEqual(frozenBytes);
      expect(f.requests.filter(({ method }) => method === "POST")).toHaveLength(
        1
      );
      profile("native-finish-start");
      f.finishNative();
      profile("native-finish-complete");
      const result = await resume();
      if (scenario === "source-before-ack") {
        expect(result).toMatchObject({
          status: "attention-required",
          reason: "FRIDAY_RELEASE_SOURCE_CHANGED",
        });
        expect(
          readFileSync(join(root, "data/ingestion/weekly-editions.json"))
        ).toEqual(frozenBytes);
        expect(
          journalState().stages.find((stage) => stage.stage === "acknowledge")!
            .status
        ).not.toBe("succeeded");
        expect(readSqliteLedger(sqlitePath)).toEqual(afterLoad);
        return;
      }
      expect(result).toMatchObject({
        status: "completed",
        stage: "backup",
        runId,
        candidateId,
        backupScope: "catalog-weekly",
        recoveryGap: "UNCLASSIFIED_OPERATOR_ARTIFACT",
      });
      if (scenario === "renderer-unavailable") {
        expect(result).toMatchObject({
          draftsAttention: "FRIDAY_DRAFT_BROWSER_UNAVAILABLE",
        });
        expect(result.draftsSha256).toBeUndefined();
      }
      const backupPath = join(
        config.backupDirectory,
        runId + "-" + candidateId + ".json"
      );
      const backupBytes = readFileSync(backupPath);
      const completed = journalState();
      expect(completed.runId).toBe(runId);
      expect(
        completed.stages.every(({ status }) => status === "succeeded")
      ).toBe(true);
      expect(
        JSON.parse(
          readFileSync(
            join(root, "data/ingestion/weekly-editions.json"),
            "utf8"
          )
        ).publishedCutoffEpochMs
      ).toBe(cutoff);
      const controlHead = f.store.read().head;
      expect(await resume()).toEqual(result);
      expect(readFileSync(backupPath)).toEqual(backupBytes);
      expect(doubles.build).toHaveBeenCalledTimes(1);
      expect(f.store.read().head).toBe(controlHead);
      expect(f.requests.filter(({ method }) => method === "POST")).toHaveLength(
        1
      );
      expect(f.retainedWrites()).toBe(1);
      expect(readSqliteLedger(sqlitePath)).toEqual(afterLoad);
      expect(
        (
          await loadRetainedSteveEmailSources({
            root,
            operatorDirectory: home,
            accountId,
            expectedEditionId: source.editionId,
          })
        ).entries
      ).toEqual(loaded.entries);
    },
    180_000
  );
  it.each([
    "legacy-resume",
    "legacy-after-ack-stop",
    "legacy-retained-expiry",
    "legacy-prior-tamper",
    "legacy-replaced",
    "legacy-source-mismatch",
    "legacy-tamper",
    "legacy-failed",
  ] as const)(
    "verifies legacy main through the Friday entry: %s",
    async (scenario) => {
      const priorCutoff = Date.parse("2026-10-02T21:00:00Z");
      const priorWeekly = markWeeklyEditionPublished(
        prepareWeeklyEdition(createEmptyWeeklyEditionLedger(), [], {
          editionId: "2026-10-02",
          cutoffEpochMs: priorCutoff,
          datasetVersion: "synthetic-prior",
        }).ledger,
        "2026-10-02"
      ).ledger;
      writeFileSync(
        join(root, "data/ingestion/weekly-editions.json"),
        serializeWeeklyEditionLedger(priorWeekly)
      );
      const { accountId, runId, afterLoad } =
        await authenticatedLoadedFixture();
      const f = await publicationFixture(runId),
        controlHead = f.store.read().head;
      const bundle = await readVerifiedCandidateBundle(
        bundles[0].directory,
        loadBackupKey(home),
        String(stage(f.validated, "validate").evidence!.candidateId)
      );
      const sourceFiles = new Map<string, Buffer>();
      for (const file of bundle.candidate.configuration)
        if (file.sha256 !== null)
          sourceFiles.set(
            "data/" + file.path,
            readFileSync(
              join(bundles[0].directory, "workspace/data", file.path)
            )
          );
      sourceFiles.set(
        "data/ingestion/backups/ledger.snapshot.enc",
        bundle.snapshot
      );
      const external = legacyPagesTransportFixture({
        candidate: bundle.candidate,
        currentFiles: bundle.publicFiles,
        sourceFiles,
        priorCutoff,
        priorDirectory: join(directory, "retained-prior"),
      });
      const archiveDirectory = join(directory, "archive");
      mkdirSync(archiveDirectory);
      const config: FridayReleaseConfig = {
        schemaVersion: 1,
        operatorDirectory: home,
        accountId,
        editionId: source.editionId,
        archiveDirectory,
        backupDirectory: join(directory, "backups"),
        browserExecutable: process.execPath,
        build: { ...build, purpose: "release" },
        publication: {
          kind: "legacy-verified",
          binding: {
            ...external.binding,
            candidateId: bundle.candidate.candidateId,
            manifestSha256: bundle.candidate.manifestSha256,
          },
          prior: external.prior,
        },
      };
      vi.stubEnv("ZIVV_CONTROLLED_PUBLISHING", "disabled");
      vi.stubEnv("ZIVV_MANUAL_PUBLISHER_JOINED", "false");
      let stopped = false;
      const dependencies = {
        now: () => cutoff,
        drafts: vi.fn(async () => ({
          receiptSha256: "e".repeat(64),
          directory: join(home, "fixture-drafts"),
        })),
        legacyFetch: external.fetcher,
        legacyPublication: external.publication,
        onProgress: async (
          event: Parameters<
            NonNullable<Parameters<typeof runWeeklyImport>[0]["onProgress"]>
          >[0]
        ) => {
          if (
            (scenario === "legacy-after-ack-stop" ||
              scenario === "legacy-retained-expiry") &&
            !stopped &&
            event.stage ===
              (scenario === "legacy-retained-expiry"
                ? "deploy"
                : "acknowledge") &&
            event.phase ===
              (scenario === "legacy-retained-expiry"
                ? "completed"
                : "effect-committed")
          ) {
            stopped = true;
            throw Error("SIMULATED_AFTER_LEGACY_ACK_STOP");
          }
        },
      };
      const resume = () => continueFridayRelease(root, config, dependencies),
        weeklyPath = join(root, "data/ingestion/weekly-editions.json"),
        before = readFileSync(weeklyPath);
      if (scenario === "legacy-prior-tamper")
        writeFileSync(
          join(directory, "retained-prior/index.html"),
          "changed prior application"
        );
      if (scenario === "legacy-failed") external.state.failed = true;
      if (scenario === "legacy-source-mismatch")
        external.state.badSource = true;
      if (scenario === "legacy-replaced") {
        const original = external.browser;
        external.publication = (bytes) => ({
          ...legacyPagesTransportFixture({
            candidate: bundle.candidate,
            currentFiles: bundle.publicFiles,
            sourceFiles,
            priorCutoff,
            priorDirectory: join(directory, "retained-prior"),
          }).publication(bytes),
          testTransport: {
            fetcher: external.fetcher,
            liveInventory: external.liveInventory,
            browser: async (...args) => {
              const result = await original(...args);
              external.state.replaced = true;
              return result;
            },
          },
        });
        dependencies.legacyPublication = external.publication;
      }
      if (
        [
          "legacy-failed",
          "legacy-source-mismatch",
          "legacy-replaced",
          "legacy-prior-tamper",
        ].includes(scenario)
      ) {
        const result = await resume();
        expect(result).toMatchObject({
          status: "attention-required",
          stage: "publication",
          reason:
            scenario === "legacy-failed"
              ? "INTENDED_MAIN_RUN_NOT_SUCCESSFUL"
              : scenario === "legacy-source-mismatch"
                ? "LEGACY_PAGES_SOURCE_MISMATCH"
                : scenario === "legacy-prior-tamper"
                  ? "LEGACY_WEEKLY_PRIOR_RELEASE_UNVERIFIED"
                  : "LEGACY_WEEKLY_DEPLOYMENT_CHANGED",
        });
        expect(readFileSync(weeklyPath)).toEqual(before);
        expect(
          journalState().stages.find((s) => s.stage === "acknowledge")!.status
        ).toBe("pending");
      } else {
        if (scenario === "legacy-resume") {
          external.state.pending = true;
          external.state.newMain = true;
          expect(await resume()).toMatchObject({
            status: "pending",
            reason: "INTENDED_MAIN_RUN_SUPERSEDED",
          });
          expect(readFileSync(weeklyPath)).toEqual(before);
          external.state.pending = false;
          external.state.newMain = false;
        }
        let result = await resume();
        if (
          scenario === "legacy-after-ack-stop" ||
          scenario === "legacy-retained-expiry"
        ) {
          expect(result).toMatchObject({
            status: "attention-required",
            reason: "SIMULATED_AFTER_LEGACY_ACK_STOP",
          });
          expect(
            journalState().stages.find((s) => s.stage === "acknowledge")!.status
          ).toBe(scenario === "legacy-retained-expiry" ? "pending" : "running");
          if (scenario === "legacy-retained-expiry")
            external.state.expired = true;
          const downloads = external.requests.filter((r) =>
            r.url.includes("/zip")
          ).length;
          result = await resume();
          expect(
            external.requests.filter((r) => r.url.includes("/zip"))
          ).toHaveLength(downloads);
        }
        expect(result).toMatchObject({
          status: "completed",
          stage: "backup",
          backupScope: "catalog-weekly",
          recoveryGap: "UNCLASSIFIED_OPERATOR_ARTIFACT",
        });
        expect(
          JSON.parse(readFileSync(weeklyPath, "utf8")).publishedCutoffEpochMs
        ).toBe(cutoff);
        const published = readFileSync(weeklyPath),
          downloads = external.requests.filter((r) =>
            r.url.includes("/zip")
          ).length;
        expect(await resume()).toEqual(result);
        expect(readFileSync(weeklyPath)).toEqual(published);
        expect(
          external.requests.filter((r) => r.url.includes("/zip"))
        ).toHaveLength(downloads);
        if (scenario === "legacy-tamper") {
          const db = new DatabaseSync(join(home, "weekly-runs.sqlite"));
          try {
            const row = db
              .prepare(
                "SELECT attempt,bytes FROM stage_artifact WHERE run_id=? AND stage='acknowledge'"
              )
              .get(runId)!;
            const envelope = JSON.parse(
              Buffer.from(row.bytes as Uint8Array).toString()
            );
            envelope.mac = "0".repeat(64);
            const bytes = Buffer.from(canonicalJson(envelope) + "\n");
            db.prepare(
              "UPDATE stage_artifact SET bytes=?,identity=? WHERE run_id=? AND stage='acknowledge' AND attempt=?"
            ).run(bytes, hash(bytes), runId, row.attempt!);
          } finally {
            db.close();
          }
          expect(await resume()).toMatchObject({
            status: "attention-required",
            reason: "LEGACY_WEEKLY_AUTHORITY_INVALID",
          });
          expect(readFileSync(weeklyPath)).toEqual(published);
        }
      }
      expect(external.requests.every((r) => r.method === "GET")).toBe(true);
      expect(f.store.read().head).toBe(controlHead);
      expect(f.requests).toHaveLength(0);
      expect(doubles.build).toHaveBeenCalledTimes(1);
      expect(readSqliteLedger(sqlitePath)).toEqual(afterLoad);
    },
    180000
  );
  it("retains the sealed weekly payload, claims and dispatches once, then resumes native verification and acknowledgement", async () => {
    const f = await publicationFixture(),
      before = catalogDigest();
    const pending = await f.run("acknowledge");
    expect(
      pending.stages.find((item) => item.stage === "deploy")
    ).toMatchObject({ status: "running", attempt: 1 });
    expect(pending.stages.find((item) => item.stage === "verify")!.status).toBe(
      "pending"
    );
    const weeklyPath = join(root, "data/ingestion/weekly-editions.json");
    expect(
      JSON.parse(readFileSync(weeklyPath, "utf8")).publishedCutoffEpochMs
    ).toBeNull();
    const plan = readFileSync(f.planPath),
      dispatch = readFileSync(f.dispatchPath);
    expect(
      (await f.run("verify")).stages.find((item) => item.stage === "verify")!
        .status
    ).toBe("pending");
    expect(readFileSync(f.planPath)).toEqual(plan);
    expect(readFileSync(f.dispatchPath)).toEqual(dispatch);
    expect(
      f.requests.filter((request) => request.method === "POST")
    ).toHaveLength(1);
    expect(f.retainedWrites()).toBe(1);
    f.finishNative();
    const result = await f.run("acknowledge");
    expect(result.stages.every((item) => item.status === "succeeded")).toBe(
      true
    );
    expect(
      JSON.parse(readFileSync(weeklyPath, "utf8")).publishedCutoffEpochMs
    ).toBe(cutoff);
    const head = f.store.read().head;
    expect(await f.run("acknowledge")).toEqual(result);
    expect(f.store.read().head).toBe(head);
    expect(
      f.requests.filter((request) => request.method === "POST")
    ).toHaveLength(1);
    expect(f.retainedWrites()).toBe(1);
    expect(catalogDigest()).toBe(before);
    expect(readSqliteLedger(sqlitePath).runs).toHaveLength(1);
    expect(doubles.build).toHaveBeenCalledTimes(1);
  }, 180_000);

  it("recovers a persisted weekly claim plan before any remote retention or dispatch effect", async () => {
    const f = await publicationFixture(),
      head = f.store.read().head;
    await expect(
      f.run("dispatch", (event) => {
        if (event.stage === "deploy" && event.phase === "artifact-saved")
          throw new Error("Pause durable claim plan");
      })
    ).rejects.toThrow("Pause durable claim plan");
    expect(f.retainedWrites()).toBe(0);
    expect(f.requests).toHaveLength(0);
    expect(f.store.read().head).toBe(head);
    const plan = readFileSync(f.planPath);
    expect(
      (await f.run("dispatch")).stages.find((item) => item.stage === "deploy")
    ).toMatchObject({ status: "running", attempt: 1 });
    expect(readFileSync(f.planPath)).toEqual(plan);
    expect(f.retainedWrites()).toBe(1);
    expect(
      f.requests.filter((request) => request.method === "POST")
    ).toHaveLength(1);
    const db = new DatabaseSync(join(home, "weekly-runs.sqlite"), {
      readOnly: true,
    });
    try {
      expect(
        db
          .prepare(
            "SELECT count(*) AS total FROM stage_artifact WHERE stage='deploy'"
          )
          .get()!.total
      ).toBe(0);
    } finally {
      db.close();
    }
  }, 90_000);

  it.each([false, true])(
    "recovers an accepted canonical weekly claim after losing its plan (dispatch file also lost %s) without replacement effects",
    async (loseDispatch) => {
      const f = await publicationFixture();
      await f.run("dispatch");
      const originalPlan = readFileSync(f.planPath),
        originalDispatch = JSON.parse(readFileSync(f.dispatchPath, "utf8")),
        head = f.store.read().head,
        appends = f.nativeAppends(),
        requests = f.requests.length,
        digest = catalogDigest(),
        weekly = readFileSync(
          join(root, "data/ingestion/weekly-editions.json")
        );
      unlinkSync(f.planPath);
      if (loseDispatch) unlinkSync(f.dispatchPath);
      const result = await f.run("dispatch");
      expect(
        result.stages.find((item) => item.stage === "deploy")
      ).toMatchObject({ status: "running", attempt: 1 });
      expect(readFileSync(f.planPath)).toEqual(originalPlan);
      expect(JSON.parse(readFileSync(f.dispatchPath, "utf8"))).toEqual(
        originalDispatch
      );
      expect(f.nativeAppends()).toBe(appends);
      expect(f.retainedWrites()).toBe(1);
      expect(f.store.read().head).toBe(head);
      expect(f.requests.slice(requests)).toHaveLength(1);
      expect(
        f.requests.slice(requests).every((request) => request.method === "GET")
      ).toBe(true);
      expect(
        f.requests.filter((request) => request.method === "POST")
      ).toHaveLength(1);
      expect(catalogDigest()).toBe(digest);
      expect(
        readFileSync(join(root, "data/ingestion/weekly-editions.json"))
      ).toEqual(weekly);
      expect(doubles.build).toHaveBeenCalledTimes(1);
    },
    90_000
  );

  it("recovers an accepted canonical weekly claim before first dispatch without another claim or retention write", async () => {
    const f = await publicationFixture();
    f.interruptAfterClaim();
    await expect(f.run("dispatch")).rejects.toThrow(
      "Crash after accepted native claim"
    );
    const original = readFileSync(f.planPath),
      active = parsePromotionControl(f.store.read().bytes!).active!,
      appends = f.nativeAppends();
    expect(active.phase).toBe("claimed");
    expect(f.requests).toHaveLength(0);
    expect(existsSync(f.dispatchPath)).toBe(false);
    expect(f.retainedWrites()).toBe(1);
    unlinkSync(f.planPath);
    await f.run("dispatch");
    expect(readFileSync(f.planPath)).toEqual(original);
    expect(f.nativeAppends()).toBe(appends + 1);
    expect(
      parsePromotionControl(
        vi.mocked(f.store.compareAndAppend).mock.calls.at(-1)![0].bytes
      ).lastTransition.event.type
    ).toBe("dispatch-intent");
    expect(
      parsePromotionControl(f.store.read().bytes!).active!.operationId
    ).toBe(active.operationId);
    expect(f.retainedWrites()).toBe(1);
    expect(
      f.requests.filter((request) => request.method === "POST")
    ).toHaveLength(1);
  }, 90_000);

  it.each(["missing", "conflicting"])(
    "refuses canonical weekly claim recovery with a %s immutable payload ref without replacing it",
    async (problem) => {
      const f = await publicationFixture();
      await f.run("dispatch");
      unlinkSync(f.planPath);
      f.removeArtifactRef(problem === "conflicting");
      const head = f.store.read().head,
        appends = f.nativeAppends(),
        requests = f.requests.length,
        weekly = readFileSync(
          join(root, "data/ingestion/weekly-editions.json")
        ),
        digest = catalogDigest();
      await expect(f.run("dispatch")).rejects.toThrow();
      expect(existsSync(f.planPath)).toBe(false);
      expect(f.store.read().head).toBe(head);
      expect(f.nativeAppends()).toBe(appends);
      expect(f.retainedWrites()).toBe(1);
      expect(f.requests).toHaveLength(requests);
      expect(
        readFileSync(join(root, "data/ingestion/weekly-editions.json"))
      ).toEqual(weekly);
      expect(catalogDigest()).toBe(digest);
    },
    90_000
  );

  it("refuses to recreate a disappeared artifact ref on a later retry of a reconstructed accepted claim plan", async () => {
    const f = await publicationFixture();
    await f.run("dispatch");
    const original = readFileSync(f.planPath);
    unlinkSync(f.planPath);
    await expect(
      f.run("dispatch", (event) => {
        if (event.stage === "deploy" && event.phase === "artifact-saved")
          throw new Error("Pause reconstructed claim plan");
      })
    ).rejects.toThrow("Pause reconstructed claim plan");
    expect(readFileSync(f.planPath)).toEqual(original);
    f.removeArtifactRef();
    const head = f.store.read().head,
      appends = f.nativeAppends(),
      requests = f.requests.length;
    await expect(f.run("dispatch")).rejects.toThrow(
      "Accepted publication artifact is missing or changed"
    );
    expect(readFileSync(f.planPath)).toEqual(original);
    expect(f.store.read().head).toBe(head);
    expect(f.nativeAppends()).toBe(appends);
    expect(f.retainedWrites()).toBe(1);
    expect(f.requests).toHaveLength(requests);
  }, 90_000);

  it("refuses a different workflow pin when recovering an accepted canonical weekly claim", async () => {
    const f = await publicationFixture();
    await f.run("dispatch");
    unlinkSync(f.planPath);
    const head = f.store.read().head,
      appends = f.nativeAppends(),
      requests = f.requests.length;
    f.publication.workflowCommit = "d".repeat(40);
    await expect(f.run("dispatch")).rejects.toThrow();
    expect(existsSync(f.planPath)).toBe(false);
    expect(f.store.read().head).toBe(head);
    expect(f.nativeAppends()).toBe(appends);
    expect(f.retainedWrites()).toBe(1);
    expect(f.requests).toHaveLength(requests);
  }, 90_000);

  it.each(["incomplete", "ambiguous"])(
    "refuses %s canonical weekly claim history before restoring metadata or effects",
    async (problem) => {
      const f = await publicationFixture();
      await f.run("dispatch");
      unlinkSync(f.planPath);
      const read = f.store.readCanonicalHistory!;
      f.store.readCanonicalHistory = (options) => {
        const history = read(options);
        if (problem === "incomplete") history.complete = false;
        else {
          const claim = history.commits.find(
            (entry) =>
              parsePromotionControl(entry.bytes).lastTransition.event.type ===
              "claim"
          );
          if (!claim) throw new Error("Missing canonical fixture claim");
          history.commits.push({
            ...claim,
            bytes: Buffer.from(claim.bytes),
            parentBytes:
              claim.parentBytes === null
                ? null
                : Buffer.from(claim.parentBytes),
          });
        }
        return history;
      };
      const head = f.store.read().head,
        appends = f.nativeAppends(),
        requests = f.requests.length;
      await expect(f.run("dispatch")).rejects.toThrow();
      expect(existsSync(f.planPath)).toBe(false);
      expect(f.store.read().head).toBe(head);
      expect(f.nativeAppends()).toBe(appends);
      expect(f.retainedWrites()).toBe(1);
      expect(f.requests).toHaveLength(requests);
    },
    90_000
  );

  it("keeps uncertain weekly dispatch pending and never repeats POST when recovery cannot find a run", async () => {
    const f = await publicationFixture();
    f.loseResponse();
    f.noRun();
    const initial = await f.run("dispatch"),
      head = f.store.read().head;
    expect(initial.stages.find((item) => item.stage === "deploy")!.status).toBe(
      "running"
    );
    const plan = readFileSync(f.planPath),
      dispatch = readFileSync(f.dispatchPath);
    expect(await f.run("dispatch")).toEqual(initial);
    expect(f.store.read().head).toBe(head);
    expect(readFileSync(f.planPath)).toEqual(plan);
    expect(readFileSync(f.dispatchPath)).toEqual(dispatch);
    expect(
      f.requests.filter((request) => request.method === "POST")
    ).toHaveLength(1);
    expect(f.retainedWrites()).toBe(1);
  }, 90_000);

  it("rejects a changed weekly publication plan and a competing native owner without sending POST", async () => {
    const f = await publicationFixture();
    await expect(
      f.run("dispatch", (event) => {
        if (event.stage === "deploy" && event.phase === "artifact-saved")
          throw new Error("Pause publication");
      })
    ).rejects.toThrow("Pause publication");
    const saved = readFileSync(f.planPath),
      plan = JSON.parse(saved.toString("utf8"));
    plan.workflowCommit = "d".repeat(40);
    writeFileSync(f.planPath, canonicalJson(plan) + "\n");
    await expect(f.run("dispatch")).rejects.toThrow(
      "Changed publisher workflow"
    );
    expect(f.retainedWrites()).toBe(0);
    expect(f.requests).toHaveLength(0);
    writeFileSync(f.planPath, saved);
    f.claimAnother();
    const competingHead = f.store.read().head;
    await expect(f.run("dispatch")).rejects.toThrow("requires reconciliation");
    expect(f.store.read().head).toBe(competingHead);
    expect(f.requests).toHaveLength(0);
    expect(
      JSON.parse(
        readFileSync(join(root, "data/ingestion/weekly-editions.json"), "utf8")
      ).publishedCutoffEpochMs
    ).toBeNull();
  }, 90_000);

  it("adopts native sealed delivery through verification and acknowledgement without rebuilding or reimporting", async () => {
    const f = await deliveryFixture(),
      before = catalogDigest();
    const nativeHead = f.store.read().head;
    const verified = await f.run("verify");
    expect(
      verified.stages.slice(0, 10).every((item) => item.status === "succeeded")
    ).toBe(true);
    expect(verified.stages.at(-1)!.status).toBe("pending");
    const weeklyPath = join(root, "data/ingestion/weekly-editions.json");
    expect(
      JSON.parse(readFileSync(weeklyPath, "utf8")).publishedCutoffEpochMs
    ).toBeNull();
    expect(f.store.read().head).toBe(nativeHead);
    const completed = await f.run("acknowledge");
    expect(completed.stages.every((item) => item.status === "succeeded")).toBe(
      true
    );
    expect(
      JSON.parse(readFileSync(weeklyPath, "utf8")).publishedCutoffEpochMs
    ).toBe(cutoff);
    expect(parsePromotionControl(f.store.read().bytes!).active).toBeNull();
    const finalHead = f.store.read().head,
      weekly = readFileSync(weeklyPath);
    expect(await f.run("acknowledge")).toEqual(completed);
    expect(f.store.read().head).toBe(finalHead);
    expect(readFileSync(weeklyPath)).toEqual(weekly);
    expect(catalogDigest()).toBe(before);
    expect(readSqliteLedger(sqlitePath).runs).toHaveLength(1);
    expect(doubles.build).toHaveBeenCalledTimes(1);
  }, 120_000);

  it("recovers historical delivery and acknowledgement from a validated checkpoint after later ownership, including an interrupted anchor", async () => {
    const f = await publicationFixture();
    await f.run("dispatch");
    const verified = f.finishNative();
    const original = await f.run("acknowledge");
    expect(original.stages.every((item) => item.status === "succeeded")).toBe(
      true
    );
    f.claimAnother();
    const weeklyPath = join(root, "data/ingestion/weekly-editions.json");
    const weekly = JSON.parse(readFileSync(weeklyPath, "utf8"));
    weekly.editions.push({
      editionId: "2026-10-16",
      startEpochMs: cutoff,
      endEpochMs: cutoff + 604800000,
      eventIds: [],
      datasetVersion: "later-draft",
      status: "draft",
    });
    writeFileSync(weeklyPath, canonicalJson(weekly) + "\n");
    const laterWeekly = readFileSync(weeklyPath),
      digest = catalogDigest(),
      head = f.store.read().head,
      appends = f.nativeAppends(),
      retained = f.retainedWrites(),
      requests = f.requests.length;
    f.restoreValidatedCheckpoint();
    unlinkSync(f.planPath);
    unlinkSync(f.dispatchPath);
    await expect(
      f.run("acknowledge", (event) => {
        if (event.stage === "deploy" && event.phase === "artifact-saved")
          throw new Error("Pause historical anchor");
      })
    ).rejects.toThrow("Pause historical anchor");
    const readAnchors = () => {
      const db = new DatabaseSync(join(home, "weekly-runs.sqlite"), {
        readOnly: true,
      });
      try {
        return db
          .prepare(
            "SELECT stage,bytes FROM stage_artifact WHERE run_id=? AND stage IN ('deploy','verify') ORDER BY stage"
          )
          .all(f.validated.runId)
          .map((row) => ({
            stage: row.stage,
            bytes: Buffer.from(row.bytes as Uint8Array),
          }));
      } finally {
        db.close();
      }
    };
    const saved = readAnchors();
    expect(saved).toHaveLength(1);
    expect(JSON.parse(saved[0].bytes.toString())).toMatchObject({
      runId: f.validated.runId,
      controlHead: verified.head,
      controlSha256: hash(verified.bytes!),
    });
    const result = await f.run("acknowledge");
    expect(result.stages.every((item) => item.status === "succeeded")).toBe(
      true
    );
    expect(result.stages.at(-1)!.evidence).toEqual(
      original.stages.at(-1)!.evidence
    );
    const anchors = readAnchors();
    expect(anchors).toHaveLength(2);
    expect(anchors[0].bytes).toEqual(saved[0].bytes);
    expect(anchors[1].bytes).toEqual(saved[0].bytes);
    expect(f.store.read().head).toBe(head);
    expect(
      parsePromotionControl(f.store.read().bytes!).active!.request.requestId
    ).toBe("other-publication-owner");
    expect(f.nativeAppends()).toBe(appends);
    expect(f.retainedWrites()).toBe(retained);
    expect(f.requests).toHaveLength(requests);
    expect(existsSync(f.planPath)).toBe(false);
    expect(existsSync(f.dispatchPath)).toBe(false);
    expect(readFileSync(weeklyPath)).toEqual(laterWeekly);
    expect(catalogDigest()).toBe(digest);
    expect(doubles.build).toHaveBeenCalledTimes(1);
    expect(readSqliteLedger(sqlitePath).runs).toHaveLength(1);
  }, 240_000);

  it.each(["request", "candidate", "source", "inventory"] as const)(
    "refuses historical verification with a different native %s binding without adopting it",
    async (binding) => {
      const f = await deliveryFixture(
        binding === "candidate",
        "release",
        {
          ...(binding === "source" ? { sourceCommit: "d".repeat(40) } : {}),
          ...(binding === "inventory"
            ? { publicInventorySha256: "8".repeat(64) }
            : {}),
        },
        binding !== "request"
      );
      const head = f.store.read().head,
        digest = catalogDigest(),
        weekly = readFileSync(
          join(root, "data/ingestion/weekly-editions.json")
        );
      const append = vi.spyOn(f.store, "compareAndAppend");
      const find = () =>
        findCanonicalWeeklyVerification({
          runId: f.validated.runId,
          candidate: f.candidate,
          store: f.store,
        });
      if (binding === "request") expect(find()).toBeNull();
      else expect(find).toThrow(`Native historical ${binding} mismatch`);
      expect(append).not.toHaveBeenCalled();
      expect(f.store.read().head).toBe(head);
      expect(journalState()).toEqual(f.validated);
      expect(
        readFileSync(join(root, "data/ingestion/weekly-editions.json"))
      ).toEqual(weekly);
      expect(catalogDigest()).toBe(digest);
    },
    90_000
  );

  it("requires complete unique canonical historical verification and rejects a valid unpublished fork", async () => {
    const f = await deliveryFixture(false, "release", {}, true);
    const head = f.store.read().head!,
      digest = catalogDigest();
    const read = f.store.readCanonicalHistory!;
    const verified = read().commits.find(
      (entry) =>
        parsePromotionControl(entry.bytes).lastTransition.event.type ===
        "verified"
    )!;
    expect(
      findCanonicalWeeklyVerification({
        runId: f.validated.runId,
        candidate: f.candidate,
        store: f.store,
      })
    ).toEqual({ controlHead: head, controlSha256: hash(verified.bytes) });
    const { receiptId: _receiptId, ...body } = f.control.active!.verification!;
    body.verifiedAt = "2026-10-14T18:00:01.000Z";
    const fork = f.store.prepareAppend({
      expectedHead: f.deployedHead,
      bytes: serializePromotionControl(
        applyPromotionTransition(f.deployed, {
          type: "verified",
          ...f.owner,
          verification: { ...body, receiptId: promotionDigest(body) },
          replayProof: null,
        })
      ),
      createdAt: f.createdAt,
    });
    const append = vi.spyOn(f.store, "compareAndAppend");
    for (const problem of [
      "missing",
      "truncated",
      "ambiguous",
      "changed-bytes",
      "unpublished-fork",
    ]) {
      f.store.readCanonicalHistory = (options) => {
        const history = read(options);
        const index = history.commits.findIndex(
          (entry) => entry.head === verified.head
        );
        if (problem === "missing") history.commits.splice(index, 1);
        if (problem === "truncated") history.complete = false;
        if (problem === "ambiguous")
          history.commits.push({
            ...verified,
            bytes: Buffer.from(verified.bytes),
            parentBytes: Buffer.from(verified.parentBytes!),
          });
        if (problem === "changed-bytes")
          history.commits[index].bytes = Buffer.from(
            JSON.stringify(parsePromotionControl(verified.bytes), null, 2) +
              "\n"
          );
        if (problem === "unpublished-fork")
          history.commits[index] = {
            ...verified,
            head: fork.attemptedHead,
            bytes: Buffer.from(fork.bytes),
          };
        return history;
      };
      const find = () =>
        findCanonicalWeeklyVerification({
          runId: f.validated.runId,
          candidate: f.candidate,
          store: f.store,
        });
      if (problem === "missing") expect(find()).toBeNull();
      else expect(find).toThrow();
    }
    expect(append).not.toHaveBeenCalled();
    expect(f.store.read().head).toBe(head);
    expect(journalState()).toEqual(f.validated);
    expect(catalogDigest()).toBe(digest);
  }, 90_000);

  it("keeps a succeeded delivery stage with a missing anchor as corruption", async () => {
    const f = await deliveryFixture();
    await f.run("verify");
    const db = new DatabaseSync(join(home, "weekly-runs.sqlite"));
    try {
      db.prepare(
        "DELETE FROM stage_artifact WHERE run_id=? AND stage='verify'"
      ).run(f.validated.runId);
    } finally {
      db.close();
    }
    const head = f.store.read().head,
      digest = catalogDigest();
    const append = vi.spyOn(f.store, "compareAndAppend");
    await expect(f.run("verify")).rejects.toThrow(
      "Missing delivery authority artifact"
    );
    expect(f.store.read().head).toBe(head);
    expect(append).not.toHaveBeenCalled();
    expect(catalogDigest()).toBe(digest);
  }, 90_000);

  it("adopts the original run's historical verification when a later verified owner reuses its candidate", async () => {
    const f = await publicationFixture();
    await f.run("dispatch");
    const original = f.finishNative();
    const originalControl = parsePromotionControl(original.bytes!);
    const completed = applyPromotionTransition(originalControl, {
      type: "acknowledged",
      operationId: originalControl.active!.operationId,
      verificationReceiptId: originalControl.active!.verification!.receiptId,
      acknowledgementId: "9".repeat(64),
      replayProof: null,
    });
    expect(
      f.store.compareAndAppend({
        expectedHead: original.head,
        bytes: serializePromotionControl(completed),
        createdAt: "2026-10-14T18:00:00.000Z",
      }).status
    ).toBe("appended");
    f.claimAnother();
    const claimed = f.store.read(),
      laterOperation = parsePromotionControl(claimed.bytes!).active!;
    expect(
      f.store.compareAndAppend({
        expectedHead: claimed.head,
        bytes: serializePromotionControl(
          applyPromotionTransition(parsePromotionControl(claimed.bytes!), {
            type: "dispatch-intent",
            operationId: laterOperation.operationId,
            mode: "promote",
            attemptId: promotionAttemptId(
              laterOperation.operationId,
              "promote",
              1,
              f.publication.workflowCommit,
              1
            ),
            attemptNumber: 1,
            workflowCommit: f.publication.workflowCommit,
            expectedRunAttempt: 1,
            dispatchNonce: "7".repeat(64),
          })
        ),
        createdAt: "2026-10-14T18:00:00.000Z",
      }).status
    ).toBe("appended");
    const later = f.finishNative("202"),
      laterControl = parsePromotionControl(later.bytes!);
    expect(laterControl.active!.request.candidateId).toBe(
      originalControl.active!.request.candidateId
    );
    expect(laterControl.active!.verification!.receiptId).not.toBe(
      originalControl.active!.verification!.receiptId
    );
    f.restoreValidatedCheckpoint();
    const appends = f.nativeAppends(),
      retained = f.retainedWrites(),
      requests = f.requests.length,
      digest = catalogDigest(),
      weekly = readFileSync(join(root, "data/ingestion/weekly-editions.json"));
    // Deliberately omit publication options: this exercises the adapter's own
    // historical-first selection, independent of the worker's publication probe.
    const result = await runWeeklyImport({
      root,
      runId: f.validated.runId,
      stopAfter: "verify",
      verifiedDelivery: { store: f.store, candidate: f.publication.candidate },
      controlledPublishing: "enabled",
      manualPublisherJoined: "true",
    });
    expect(result.stages.find((item) => item.stage === "verify")!.status).toBe(
      "succeeded"
    );
    const db = new DatabaseSync(join(home, "weekly-runs.sqlite"), {
      readOnly: true,
    });
    try {
      const rows = db
        .prepare(
          "SELECT bytes FROM stage_artifact WHERE run_id=? AND stage IN ('deploy','verify')"
        )
        .all(f.validated.runId);
      expect(rows).toHaveLength(2);
      for (const row of rows)
        expect(
          JSON.parse(Buffer.from(row.bytes as Uint8Array).toString())
        ).toMatchObject({
          controlHead: original.head,
          controlSha256: hash(original.bytes!),
        });
    } finally {
      db.close();
    }
    expect(f.store.read().head).toBe(later.head);
    expect(
      parsePromotionControl(f.store.read().bytes!).active!.operationId
    ).toBe(laterOperation.operationId);
    expect(f.nativeAppends()).toBe(appends);
    expect(f.retainedWrites()).toBe(retained);
    expect(f.requests).toHaveLength(requests);
    expect(catalogDigest()).toBe(digest);
    expect(
      readFileSync(join(root, "data/ingestion/weekly-editions.json"))
    ).toEqual(weekly);
    expect(doubles.build).toHaveBeenCalledTimes(1);
  }, 180_000);

  it.each(["deploy", "verify"] as const)(
    "resumes interrupted %s authority artifact without another attempt or native effect",
    async (interruptedStage) => {
      const f = await deliveryFixture(),
        head = f.store.read().head,
        before = catalogDigest();
      const interruption = new Error("Synthetic delivery interruption");
      await expect(
        f.run("verify", (event) => {
          if (
            event.stage === interruptedStage &&
            event.phase === "artifact-saved"
          )
            throw interruption;
        })
      ).rejects.toBe(interruption);
      const interrupted = journalState();
      expect(
        interrupted.stages.find((item) => item.stage === interruptedStage)
      ).toMatchObject({ status: "running", attempt: 1 });
      const result = await f.run("verify");
      for (const name of ["deploy", "verify"])
        expect(result.stages.find((item) => item.stage === name)).toMatchObject(
          { status: "succeeded", attempt: 1 }
        );
      expect(result.revision).toBe(f.validated.revision + 4);
      expect(f.store.read().head).toBe(head);
      expect(catalogDigest()).toBe(before);
      expect(doubles.build).toHaveBeenCalledTimes(1);
    },
    90_000
  );

  it.each(["noncanonical", "unpublished-fork"] as const)(
    "rejects a rehashed %s delivery anchor without adopting verification",
    async (variant) => {
      const f = await deliveryFixture(),
        head = f.store.read().head,
        before = catalogDigest();
      await expect(
        f.run("verify", (event) => {
          if (event.stage === "deploy" && event.phase === "artifact-saved")
            throw new Error("Pause delivery artifact");
        })
      ).rejects.toThrow("Pause delivery artifact");
      const db = new DatabaseSync(join(home, "weekly-runs.sqlite"));
      try {
        const row = db
          .prepare("SELECT bytes FROM stage_artifact WHERE stage='deploy'")
          .get()!;
        const anchor = JSON.parse(
          Buffer.from(row.bytes as Uint8Array).toString()
        ) as { controlHead: string; controlSha256: string };
        if (variant === "unpublished-fork") {
          const { receiptId: _receiptId, ...body } =
            f.control.active!.verification!;
          body.verifiedAt = "2026-10-14T18:00:01.000Z";
          const fork = applyPromotionTransition(f.deployed, {
            type: "verified",
            ...f.owner,
            verification: { ...body, receiptId: promotionDigest(body) },
            replayProof: null,
          });
          const prepared = f.store.prepareAppend({
            expectedHead: f.deployedHead,
            bytes: serializePromotionControl(fork),
            createdAt: f.createdAt,
          });
          anchor.controlHead = prepared.attemptedHead;
          anchor.controlSha256 = hash(prepared.bytes);
        }
        const bytes = Buffer.from(
          variant === "noncanonical"
            ? JSON.stringify(anchor, null, 2) + "\n"
            : canonicalJson(anchor) + "\n"
        );
        db.prepare(
          "UPDATE stage_artifact SET bytes=?,identity=? WHERE stage='deploy'"
        ).run(bytes, hash(bytes));
      } finally {
        db.close();
      }
      await expect(f.run("verify")).rejects.toThrow(
        variant === "noncanonical"
          ? "Noncanonical delivery anchor"
          : "canonical ancestor"
      );
      expect(
        journalState().stages.find((item) => item.stage === "verify")!.status
      ).toBe("pending");
      expect(f.store.read().head).toBe(head);
      expect(catalogDigest()).toBe(before);
      expect(
        JSON.parse(
          readFileSync(
            join(root, "data/ingestion/weekly-editions.json"),
            "utf8"
          )
        ).publishedCutoffEpochMs
      ).toBeNull();
    },
    90_000
  );

  it("rejects canonical native verification naming a different sealed candidate", async () => {
    const f = await deliveryFixture(true),
      head = f.store.read().head,
      before = catalogDigest();
    await expect(f.run("verify")).rejects.toThrow("Native candidate mismatch");
    expect(
      journalState().stages.find((item) => item.stage === "verify")!.status
    ).toBe("pending");
    expect(f.store.read().head).toBe(head);
    expect(catalogDigest()).toBe(before);
    expect(doubles.build).toHaveBeenCalledTimes(1);
  }, 60_000);

  it("rejects a preview-purpose sealed candidate before reading native delivery authority", async () => {
    const f = await deliveryFixture(false, "preview"),
      before = catalogDigest();
    const head = f.store.read().head;
    const weeklyPath = join(root, "data/ingestion/weekly-editions.json");
    const weekly = readFileSync(weeklyPath);
    const read = vi.spyOn(f.store, "read"),
      readAt = vi.spyOn(f.store, "readAt");
    await expect(f.run("verify")).rejects.toThrow(
      "CANDIDATE_BUILD_PURPOSE_MISMATCH"
    );
    expect(read).not.toHaveBeenCalled();
    expect(readAt).not.toHaveBeenCalled();
    expect(journalState()).toEqual(f.validated);
    expect(readFileSync(weeklyPath)).toEqual(weekly);
    expect(catalogDigest()).toBe(before);
    read.mockRestore();
    readAt.mockRestore();
    expect(f.store.read().head).toBe(head);
  }, 60_000);

  it("fails closed on delivery activation flags before import, journal, candidate or native effects", async () => {
    const store = initializeControl(),
      before = catalogDigest();
    for (const flags of [
      {},
      { controlledPublishing: "enabled" },
      { controlledPublishing: "true", manualPublisherJoined: "true" },
      { controlledPublishing: "enabled", manualPublisherJoined: "false" },
    ])
      await expect(
        runWeeklyImport({
          root,
          runId: "a".repeat(64),
          stopAfter: "acknowledge",
          verifiedDelivery: { store, candidate: Buffer.from("must not parse") },
          ...flags,
        })
      ).rejects.toThrow("VERIFIED_DELIVERY_NOT_ENABLED");
    await expect(
      runWeeklyImport({
        root,
        source,
        stopAfter: "verify",
        verifiedDelivery: { store, candidate: Buffer.from("must not parse") },
        controlledPublishing: "enabled",
        manualPublisherJoined: "true",
      })
    ).rejects.toThrow("VERIFIED_DELIVERY_NOT_ENABLED");
    expect(existsSync(join(home, "weekly-runs.sqlite"))).toBe(false);
    expect(existsSync(join(root, "data/ingestion/weekly-editions.json"))).toBe(
      false
    );
    expect(store.read()).toEqual({ head: null, bytes: null });
    expect(catalogDigest()).toBe(before);
    expect(readSqliteLedger(sqlitePath).runs).toHaveLength(0);
    expect(doubles.build).not.toHaveBeenCalled();
  });

  it("renews the real destination lease while an asynchronous build exceeds its original TTL", async () => {
    const frozen = await frozenRun();
    delayMs = 7_000;
    const renewals = vi.spyOn(WeeklyRunJournal.prototype, "renew");
    const validated = await runWeeklyImport({
      root,
      runId: frozen.runId,
      stopAfter: "validate",
      candidateBuild: build,
      leaseTtlMs: 5_000,
    });
    expect(stage(validated, "validate").status).toBe("succeeded");
    expect(renewals.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(readSqliteLedger(sqlitePath).runs).toHaveLength(1);
  });
});
