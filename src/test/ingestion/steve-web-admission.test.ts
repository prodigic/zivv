import { zipSync } from "fflate";
import { sameRunFixture } from "./helpers/same-run-pages-fixture.js";
import { CURRENT_PARTITIONS } from "../../lib/ingestion/pages-validation-policy.js";
import { createPagesPublicArchive } from "../../lib/ingestion/pages-candidate-runner.js";
import { readWebPagesArtifactZip } from "../../lib/ingestion/web-pages-artifact.js";
import {
  freezeSteveWebEdition,
  activeWebEdition,
  webWeeklySummary,
} from "../../lib/ingestion/web-site-edition.js";
import {
  acknowledgeSteveWebSite,
  type WebSiteBinding,
} from "../../lib/ingestion/web-site-ack.js";
import { canonicalJson } from "../../lib/ingestion/sqlite-store.js";
import { ETLProcessor } from "../../lib/etl/processor.js";
import { webSourceLabel } from "../../utils/web-source.js";
import { afterEach, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname, basename } from "node:path";
import { bootstrapLedger } from "../../lib/ingestion/ledger.js";
import {
  writeSqliteLedger,
  readCanonicalSqliteLedgerReadOnly,
  ledgerDigest,
} from "../../lib/ingestion/sqlite-store.js";
import { loadBackupKey } from "../../lib/ingestion/encrypted-backup.js";
import { prepareSteveBatch } from "../../lib/ingestion/imports.js";
import {
  verifySteveWebAdmission,
  admitReviewedSteveWebSource,
  type SteveWebAdmission,
} from "../../lib/ingestion/steve-web-admission.js";
import { WeeklyRunJournal } from "../../lib/ingestion/weekly-run-journal.js";
const roots: string[] = [];
const sha = (x: Buffer | string) =>
  createHash("sha256").update(x).digest("hex");
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const base of roots.splice(0)) {
    if (
      dirname(base) !== resolve(tmpdir()) ||
      !basename(base).startsWith("zivv-web-admission-")
    )
      throw Error("UNSAFE_TEST_CLEANUP");
    rmSync(base, { recursive: true, force: true });
  }
});
async function fixture() {
  const base = resolve(mkdtempSync(join(tmpdir(), "zivv-web-admission-")));
  roots.push(base);
  const root = join(base, "checkout"),
    operator = join(base, "operator");
  mkdirSync(join(root, "data/ingestion"), { recursive: true });
  mkdirSync(join(root, "data/web-source-admissions"), { recursive: true });
  mkdirSync(operator);
  writeFileSync(
    join(root, "data/ingestion/store.json"),
    JSON.stringify({ schemaVersion: 1, backend: "sqlite", namespace: "zivv" })
  );
  const weekly = JSON.stringify({
    schemaVersion: 1,
    publishedCutoffEpochMs: 1000,
    editions: [
      {
        editionId: "2026-12-18",
        startEpochMs: 0,
        endEpochMs: 1000,
        eventIds: [],
        datasetVersion: "fixture-base",
        status: "published",
      },
    ],
  });
  writeFileSync(join(root, "data/ingestion/weekly-editions.json"), weekly);
  vi.stubEnv("ZIVV_LEDGER_HOME", operator);
  loadBackupKey(operator, true);
  const ledger = bootstrapLedger({ events: [], artists: [], venues: [] }, 1000);
  await writeSqliteLedger(join(operator, "ledger.sqlite"), ledger, true);
  const source = Buffer.from(
    "funk-punk-thrash-ska Upcoming shows of Interest December 24, 2026\njan 1 fri Synthetic Band at Test Room, Oakland a/a $10 8pm\n"
  );
  const batch = prepareSteveBatch(
    ledger,
    source.toString(),
    Date.parse("2026-12-26T00:00Z")
  );
  batch.sourceId = "steveslist-web:jon.luini.com:2026-12-24";
  batch.sourceUrl = "https://jon.luini.com/thelist/thelist.txt";
  batch.contentHash = sha(source);
  batch.runId = sha("synthetic-web-batch");
  const bytes = Buffer.from(JSON.stringify(batch));
  const decision: SteveWebAdmission = {
    schemaVersion: 1,
    kind: "steve-web-additions-only",
    sourceUrl: batch.sourceUrl,
    sourceDate: "2026-12-24",
    releaseDate: "2026-12-25",
    sourceSha256: sha(source),
    batchSha256: sha(bytes),
    sourceId: batch.sourceId,
    expectedGeneration: 1,
    expectedLedgerRevision: ledgerDigest(ledger),
    expectedPublishedCutoffEpochMs: 1000,
    eventIds: batch.events.map((e) => ("event" in e ? e.event.id : e.id)),
  };
  const sourcePath = join(base, "source.txt"),
    batchPath = join(base, "batch.json"),
    manifest = join(root, "data/web-source-admissions/2026-12-24.json");
  writeFileSync(sourcePath, source);
  writeFileSync(batchPath, bytes);
  const save = () => writeFileSync(manifest, JSON.stringify(decision));
  save();
  const run = () =>
    spawnSync(
      process.execPath,
      [
        resolve("scripts/admit-steve-web-source.js"),
        "--root",
        root,
        "--admission",
        "2026-12-24",
        "--source",
        sourcePath,
        "--batch",
        batchPath,
        "--manifest-sha256",
        sha(readFileSync(manifest)),
      ],
      {
        env: { ...process.env, ZIVV_LEDGER_HOME: operator },
        encoding: "utf8",
        windowsHide: true,
        timeout: 60000,
      }
    );
  return {
    base,
    root,
    operator,
    source,
    bytes,
    decision,
    weekly,
    manifest,
    sourcePath,
    batchPath,
    run,
    save,
  };
}
it("admits through the actual CLI exactly once with distinct web source and unchanged cutoff", async () => {
  const f = await fixture();
  const first = f.run();
  expect(first.status, first.stderr).toBe(0);
  expect(JSON.parse(first.stdout).replay).toBe(false);
  const before = readCanonicalSqliteLedgerReadOnly(
    join(f.operator, "ledger.sqlite")
  );
  expect(before.ledger.events).toHaveLength(1);
  expect(before.ledger.events[0]?.sources[0]?.sourceId).toBe(
    f.decision.sourceId
  );
  expect(
    readFileSync(join(f.root, "data/ingestion/weekly-editions.json"), "utf8")
  ).toBe(f.weekly);
  const second = f.run();
  expect(second.status, second.stderr).toBe(0);
  expect(JSON.parse(second.stdout).replay).toBe(true);
  expect(
    readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite"))
  ).toEqual(before);
  expect(readdirSync(join(f.operator, "web-source-admissions"))).toHaveLength(
    1
  );
});
it.each([
  "expectedGeneration",
  "expectedLedgerRevision",
  "expectedPublishedCutoffEpochMs",
] as const)("refuses changed %s before catalog commit", async (key) => {
  const f = await fixture();
  if (key === "expectedLedgerRevision") f.decision[key] = "0".repeat(64);
  else f.decision[key]++;
  f.save();
  const before = readCanonicalSqliteLedgerReadOnly(
    join(f.operator, "ledger.sqlite")
  );
  const result = f.run();
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(
    readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite"))
  ).toEqual(before);
});
it("requires the production journal fence and preserves unknown wake ownership", async () => {
  const f = await fixture();
  await expect(
    admitReviewedSteveWebSource(f.root, f.source, f.bytes, f.decision)
  ).rejects.toThrow("STEVE_WEB_ADMISSION_REFUSED");
  mkdirSync(join(f.operator, "friday-mailbox-wake-active"));
  expect(f.run().status).toBe(1);
  expect(
    readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite")).ledger
      .events
  ).toHaveLength(0);
});
it("refuses a competing production lease", async () => {
  const f = await fixture(),
    journal = new WeeklyRunJournal(f.operator);
  const lease = journal.acquire("prodigic/zivv/production");
  try {
    expect(f.run().status).toBe(1);
    expect(
      readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite"))
        .ledger.events
    ).toHaveLength(0);
  } finally {
    journal.release(lease);
    journal.close();
  }
});
it("rejects tampered source/batch and canonical-email source impersonation", async () => {
  const f = await fixture();
  expect(() =>
    verifySteveWebAdmission(
      Buffer.concat([f.source, Buffer.from("changed")]),
      f.bytes,
      f.decision
    )
  ).toThrow();
  expect(() =>
    verifySteveWebAdmission(f.source, Buffer.from("{}"), f.decision)
  ).toThrow();
  expect(() =>
    verifySteveWebAdmission(f.source, f.bytes, {
      ...f.decision,
      sourceId: "steveslist",
    })
  ).toThrow();
  expect(() =>
    verifySteveWebAdmission(f.source, f.bytes, {
      ...f.decision,
      messageId: "invented",
    } as SteveWebAdmission)
  ).toThrow();
});
it("refuses changed retained evidence on replay without changing the catalog", async () => {
  const f = await fixture();
  expect(f.run().status).toBe(0);
  const before = readCanonicalSqliteLedgerReadOnly(
    join(f.operator, "ledger.sqlite")
  );
  const admission = readdirSync(join(f.operator, "web-source-admissions"))[0]!;
  writeFileSync(
    join(f.operator, "web-source-admissions", admission, "source.txt"),
    "tampered"
  );
  expect(f.run().status).toBe(1);
  expect(
    readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite"))
  ).toEqual(before);
});

it("repairs a post-commit missing receipt and snapshot without reimporting", async () => {
  const f = await fixture();
  expect(f.run().status).toBe(0);
  const before = readCanonicalSqliteLedgerReadOnly(
    join(f.operator, "ledger.sqlite")
  );
  const folder = readdirSync(join(f.operator, "web-source-admissions"))[0]!;
  rmSync(join(f.operator, "web-source-admissions", folder, "receipt.json"));
  rmSync(join(f.root, "data/ingestion/backups/ledger.snapshot.enc"));
  const replay = f.run();
  expect(replay.status, replay.stderr).toBe(0);
  expect(JSON.parse(replay.stdout).replay).toBe(true);
  expect(
    readFileSync(
      join(f.operator, "web-source-admissions", folder, "receipt.json")
    ).length
  ).toBeGreaterThan(0);
  expect(
    readFileSync(join(f.root, "data/ingestion/backups/ledger.snapshot.enc"))
      .length
  ).toBeGreaterThan(0);
  expect(
    readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite"))
  ).toEqual(before);
});
it("refuses an existing-event change even with freshly pinned baseline and bytes", async () => {
  const f = await fixture();
  expect(f.run().status).toBe(0);
  const before = readCanonicalSqliteLedgerReadOnly(
    join(f.operator, "ledger.sqlite")
  );
  const batch = JSON.parse(f.bytes.toString());
  batch.runId = sha("different-reviewed-run");
  batch.events[0].priceMin = 99;
  batch.events[0].priceMax = 99;
  const changed = Buffer.from(JSON.stringify(batch));
  writeFileSync(f.batchPath, changed);
  f.decision.batchSha256 = sha(changed);
  f.decision.expectedGeneration = before.generation;
  f.decision.expectedLedgerRevision = ledgerDigest(before.ledger);
  f.save();
  expect(f.run().status).toBe(1);
  expect(
    readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite"))
  ).toEqual(before);
});

async function guarded<T>(
  f: Awaited<ReturnType<typeof fixture>>,
  action: () => Promise<T>
) {
  const journal = new WeeklyRunJournal(f.operator),
    lease = journal.acquire("prodigic/zivv/production", 600000);
  try {
    return await journal.guardOperation(lease, action);
  } finally {
    journal.release(lease);
    journal.close();
  }
}
async function loaded() {
  const f = await fixture();
  expect(f.run().status).toBe(0);
  return f;
}
async function released(singleRun = false) {
  const f = await loaded();
  const frozen = await guarded(f, () =>
    freezeSteveWebEdition(f.root, f.decision)
  );
  const result = await new ETLProcessor(f.root).processData();
  expect(result.success, result.errors.join()).toBe(true);
  const files = new Map<string, Buffer>();
  const walk = (dir: string, prefix: string) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      if (name.isDirectory())
        walk(join(dir, name.name), prefix + name.name + "/");
      else files.set(prefix + name.name, readFileSync(join(dir, name.name)));
    }
  };
  walk(join(f.root, "public"), "");
  files.set("index.html", Buffer.from("<html>fixture</html>"));
  const priorFiles = new Map([...files].map(([p, b]) => [p, Buffer.from(b)]));
  const manifest = files.get("data/manifest.json")!,
    prior = JSON.parse(manifest.toString());
  prior.datasetVersion = "prior-fixture";
  delete prior.webSourceEdition;
  priorFiles.set("data/manifest.json", Buffer.from(JSON.stringify(prior)));
  const frozenBytes = readFileSync(
    join(f.root, "data/ingestion/web-edition.json")
  );
  const binding: WebSiteBinding = {
    sourceCommit: "a".repeat(40),
    runId: 700,
    artifactId: 800,
    runAttempt: 1,
    testRunId: singleRun ? 700 : 701,
    testRunAttempt: 1,
    manifestSha256: sha(manifest),
    candidateId: sha(
      canonicalJson({
        frozenSha256: sha(frozenBytes),
        manifestSha256: sha(manifest),
      })
    ),
  };
  const zip = Buffer.from(
    zipSync({ "artifact.tar": createPagesPublicArchive(files) })
  );
  const sameRun = singleRun ? sameRunFixture(binding, zip) : undefined;
  let changed = "",
    sweeps = 0;
  const fetcher: typeof fetch = async (input) => {
    const url = String(input),
      run = (test: boolean) => ({
        id: test ? 701 : 700,
        run_attempt: 1,
        head_sha: binding.sourceCommit,
        head_branch: "main",
        event: "push",
        path: test
          ? ".github/workflows/test.yml"
          : ".github/workflows/deploy.yml",
        repository: { full_name: "prodigic/zivv" },
        status: "completed",
        conclusion: changed === "failed" ? "failure" : "success",
      });
    if (url.endsWith("/.github/ingestion-partitions.json")) {
      if (singleRun)
        return new Response(
          JSON.stringify({
            schemaVersion: 2,
            topology: "same-run",
            partitions: CURRENT_PARTITIONS,
          }),
          { status: 200 }
        );
      if (changed === "legacy-policy")
        return new Response(null, { status: 404 });
      if (changed === "policy-failed")
        return new Response(null, { status: 503 });
      return new Response(
        JSON.stringify({
          schemaVersion: 1,
          partitions: [
            "native-1",
            "native-2",
            "native-3",
            "native-4",
            "recovery-1",
            "recovery-2",
            "recovery-3",
            "recovery-4",
            "core-1",
            "core-2",
          ],
        }).replace(
          changed === "policy-malformed" ? "recovery-3" : "NO_MATCH",
          "foreign-group"
        ),
        { status: 200 }
      );
    }
    if (sameRun && (url.includes("/actions/") || url.includes("/git/commits/")))
      return sameRun.fetcher(input);
    let body: unknown;
    if (url.includes("/actions/artifacts/800"))
      body = {
        id: 800,
        name: "github-pages",
        expired: false,
        digest:
          changed === "artifact-digest"
            ? "sha256:" + "0".repeat(64)
            : "sha256:" + sha(zip),
        size_in_bytes: zip.length,
        workflow_run: {
          id: changed === "artifact-run" ? 999 : 700,
          head_sha: binding.sourceCommit,
          head_branch: "main",
        },
      };
    else if (url.includes("raw.githubusercontent"))
      body = changed === "source" ? {} : JSON.parse(manifest.toString());
    else if (url.includes("git/ref/heads/main"))
      body = {
        object: {
          sha: changed === "superseded" ? "b".repeat(40) : binding.sourceCommit,
        },
      };
    else if (url.includes("/jobs?")) {
      const test = url.includes("/701/"),
        names = [
          "native-1",
          "native-2",
          "native-3",
          "native-4",
          "recovery-1",
          "recovery-2",
          "recovery-3",
          "recovery-4",
          "core-1",
          "core-2",
        ].map(
          (p) =>
            (test ? "Ingestion Tests" : "Pages ingestion checks") +
            " (" +
            p +
            ")"
        );
      if (changed === "legacy-policy") {
        for (let i = names.length - 1; i >= 0; i--)
          if (names[i]!.includes("(recovery-")) names.splice(i, 1);
      }
      if (!test) names.push("build", "deploy", "publisher-mode");
      if (changed === "missing-gate") names.pop();
      if (changed === "missing-recovery-gate")
        names.splice(
          names.findIndex((name) => name.endsWith("(recovery-3)")),
          1
        );
      body = {
        total_count: names.length,
        jobs: names.map((name) => ({
          name,
          status: "completed",
          conclusion:
            changed === "failed-recovery-gate" && name.endsWith("(recovery-2)")
              ? "failure"
              : "success",
        })),
      };
    } else body = run(url.endsWith("/701"));
    return new Response(JSON.stringify(body), { status: 200 });
  };
  const dependencies = {
    downloadArtifact: (id: number) =>
      sameRun ? sameRun.downloadArtifact(id) : zip,
    fetcher,
    inventory: async (
      options: Parameters<
        typeof import("../../lib/ingestion/release-live-inventory.js").verifyLiveInventory
      >[0]
    ) => {
      sweeps++;
      if (changed === "live") throw Error("LIVE_MISMATCH");
      if (changed === "weekly-drift")
        writeFileSync(
          join(f.root, "data/ingestion/weekly-editions.json"),
          f.weekly + " "
        );
      return {
        inventorySha256: options.expectedInventorySha256,
        manifestSha256: sha(manifest),
        fileCount: files.size,
        retainedFileCount: files.size,
      };
    },
    browser: async (
      input: Parameters<
        typeof import("../../lib/ingestion/release-browser.js").verifyReleaseBrowser
      >[0]
    ) => {
      expect(
        input.routes.every((route) =>
          route.expectedText.includes(webSourceLabel(frozen))
        )
      ).toBe(true);
      return {
        freshClient: true as const,
        cachedClient: true as const,
        routes: true as const,
        priorDatasetVersion: "prior-fixture",
        observations: input.routes.flatMap((route) =>
          ["fresh", "cached"].flatMap((client) =>
            ["desktop", "mobile"].map((viewport) => ({
              client: client as "fresh" | "cached",
              viewport: viewport as "desktop" | "mobile",
              path: route.path,
              datasetVersion: input.expectedDatasetVersion,
              manifestSha256: sha(manifest),
              expectedText: route.expectedText,
              ...(route.expectedLinks
                ? { expectedLinks: route.expectedLinks }
                : {}),
            }))
          )
        ),
      };
    },
  };
  const ack = () =>
    guarded(f, () =>
      acknowledgeSteveWebSite(
        { root: f.root, binding, files, priorFiles },
        dependencies
      )
    );
  return {
    ...f,
    frozen,
    files,
    priorFiles,
    binding,
    dependencies,
    ack,
    change: (value: string) => {
      changed = value;
    },
    sweeps: () => sweeps,
  };
}
it("freezes via the actual Windows-capable CLI and replays without touching email weekly bytes", async () => {
  const f = await loaded(),
    args = [
      resolve("scripts/web-site-release.js"),
      "freeze",
      "--root",
      f.root,
      "--admission",
      "2026-12-24",
      "--manifest-sha256",
      sha(readFileSync(f.manifest)),
    ];
  const first = spawnSync(process.execPath, args, {
    env: { ...process.env, ZIVV_LEDGER_HOME: f.operator },
    encoding: "utf8",
    windowsHide: true,
    timeout: 60000,
  });
  expect(first.status, first.stderr).toBe(0);
  const second = spawnSync(process.execPath, args, {
    env: { ...process.env, ZIVV_LEDGER_HOME: f.operator },
    encoding: "utf8",
    windowsHide: true,
    timeout: 60000,
  });
  expect(second.status, second.stderr).toBe(0);
  expect(JSON.parse(second.stdout)).toEqual(JSON.parse(first.stdout));
  expect(
    readFileSync(join(f.root, "data/ingestion/weekly-editions.json"), "utf8")
  ).toBe(f.weekly);
});
it.each(["intent", "effect", "receipt"] as const)(
  "recovers a freeze interruption after %s without replacing membership",
  async (phase) => {
    const f = await loaded();
    await expect(
      guarded(f, () =>
        freezeSteveWebEdition(f.root, f.decision, (p) => {
          if (p === phase) throw Error("CRASH");
        })
      )
    ).rejects.toThrow("CRASH");
    const a = await guarded(f, () => freezeSteveWebEdition(f.root, f.decision)),
      b = await guarded(f, () => freezeSteveWebEdition(f.root, f.decision));
    expect(b).toEqual(a);
    expect(a.eventIds).toEqual(f.decision.eventIds);
    expect(
      readFileSync(join(f.root, "data/ingestion/weekly-editions.json"), "utf8")
    ).toBe(f.weekly);
  }
);
it("rejects wrong retained source and stale weekly state before freezing", async () => {
  const f = await loaded(),
    directory = join(
      f.operator,
      "web-source-admissions",
      sha(canonicalJson(f.decision))
    );
  writeFileSync(join(directory, "source.txt"), "wrong source");
  await expect(
    guarded(f, () => freezeSteveWebEdition(f.root, f.decision))
  ).rejects.toThrow();
  writeFileSync(join(directory, "source.txt"), f.source);
  writeFileSync(
    join(f.root, "data/ingestion/weekly-editions.json"),
    JSON.stringify({
      schemaVersion: 1,
      publishedCutoffEpochMs: 1001,
      editions: [{ ...JSON.parse(f.weekly).editions[0], endEpochMs: 1001 }],
    })
  );
  await expect(
    guarded(f, () => freezeSteveWebEdition(f.root, f.decision))
  ).rejects.toThrow("WEB_SITE_EDITION_REFUSED");
});
it("exports a distinct frozen source view and lets a later email supersede it without consuming its cutoff", async () => {
  const f = await released(),
    ledger = readCanonicalSqliteLedgerReadOnly(
      join(f.operator, "ledger.sqlite")
    ).ledger,
    manifest = JSON.parse(f.files.get("data/manifest.json")!.toString());
  expect(manifest.webSourceEdition).toEqual(f.frozen);
  expect(manifest.weeklyEdition).toEqual(webWeeklySummary(f.frozen));
  expect(
    activeWebEdition(f.frozen, ledger, Buffer.from(f.weekly), {
      ...webWeeklySummary(f.frozen),
      datasetVersion: "email-later",
    })
  ).toBeNull();
  expect(() =>
    activeWebEdition(
      { ...f.frozen, sourceSha256: "bad" },
      ledger,
      Buffer.from(f.weekly)
    )
  ).toThrow();
});
it("acknowledges exact source/site/CI proof twice with identical receipt and unchanged canonical cutoff", async () => {
  const f = await released(),
    before = readCanonicalSqliteLedgerReadOnly(
      join(f.operator, "ledger.sqlite")
    );
  const first = await f.ack(),
    second = await f.ack();
  expect(first.replay).toBe(false);
  expect(second.replay).toBe(true);
  expect(first.receipt).toEqual(second.receipt);
  expect(f.sweeps()).toBe(4);
  expect(first.receipt.canonicalEmailCutoffEpochMs).toBe(1000);
  expect(
    readFileSync(join(f.root, "data/ingestion/weekly-editions.json"), "utf8")
  ).toBe(f.weekly);
  expect(
    readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite"))
  ).toEqual(before);
}, 15000);
it.each([
  "failed",
  "superseded",
  "source",
  "missing-gate",
  "policy-failed",
  "policy-malformed",
  "missing-recovery-gate",
  "failed-recovery-gate",
  "live",
  "weekly-drift",
  "artifact-digest",
  "artifact-run",
])(
  "refuses ACK on %s and retains replay/rollback evidence without publication receipt",
  async (change) => {
    const f = await released();
    f.change(change);
    await expect(f.ack()).rejects.toThrow();
    const directory = join(
      f.operator,
      "web-source-admissions",
      f.frozen.decisionSha256,
      "releases",
      f.binding.candidateId
    );
    expect(readdirSync(directory)).toContain("intent.json");
    expect(readdirSync(directory)).toContain("prior");
    expect(readdirSync(directory)).not.toContain("acknowledgement.json");
    if (change !== "weekly-drift")
      expect(
        readFileSync(
          join(f.root, "data/ingestion/weekly-editions.json"),
          "utf8"
        )
      ).toBe(f.weekly);
  }
);
it.each(
  (["intent", "verified", "acknowledged"] as const).flatMap((phase) => [
    { phase, singleRun: false },
    { phase, singleRun: true },
  ])
)(
  "resumes ACK interruption after $phase (same-run=$singleRun) exactly without another load",
  async ({ phase, singleRun }) => {
    const f = await released(singleRun),
      before = readCanonicalSqliteLedgerReadOnly(
        join(f.operator, "ledger.sqlite")
      );
    await expect(
      guarded(f, () =>
        acknowledgeSteveWebSite(
          {
            root: f.root,
            binding: f.binding,
            files: f.files,
            priorFiles: f.priorFiles,
          },
          {
            ...f.dependencies,
            onProgress: (p) => {
              if (p === phase) throw Error("CRASH");
            },
          }
        )
      )
    ).rejects.toThrow("CRASH");
    const result = await f.ack();
    expect(result.receipt.cutoffUnchanged).toBe(true);
    expect(result.replay).toBe(phase === "acknowledged");
    expect(
      readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite"))
    ).toEqual(before);
  },
  15000
);

it.each(["sourceDate", "releaseDate", "sourceSha256", "batchSha256"] as const)(
  "refuses a modified retained %s before installing a recovered freeze",
  async (key) => {
    const f = await loaded();
    await expect(
      guarded(f, () =>
        freezeSteveWebEdition(f.root, f.decision, (p) => {
          if (p === "intent") throw Error("CRASH");
        })
      )
    ).rejects.toThrow("CRASH");
    const path = join(
        f.operator,
        "web-source-admissions",
        sha(canonicalJson(f.decision)),
        "freeze.json"
      ),
      value = JSON.parse(readFileSync(path, "utf8"));
    value[key] = key.endsWith("Date") ? "2026-12-23" : "0".repeat(64);
    writeFileSync(path, canonicalJson(value) + "\n");
    await expect(
      guarded(f, () => freezeSteveWebEdition(f.root, f.decision))
    ).rejects.toThrow("WEB_SITE_EDITION_REFUSED");
    expect(readdirSync(join(f.root, "data/ingestion"))).not.toContain(
      "web-edition.json"
    );
  }
);
it("revalidates fresh routes across a later week while preserving the original verified proof and receipt", async () => {
  const f = await released(),
    first = await f.ack(),
    now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now + 8 * 86400000);
  const later = await f.ack();
  expect(later.replay).toBe(true);
  expect(later.receipt).toEqual(first.receipt);
}, 15000);
it("authenticates complete bounded Pages ZIP/tar members and refuses traversal, links, duplicates or truncation", () => {
  const files = new Map([
      ["index.html", Buffer.from("fixture")],
      ["data/manifest.json", Buffer.from("{}")],
    ]),
    zip = (tar: Buffer) => Buffer.from(zipSync({ "artifact.tar": tar })),
    tar = createPagesPublicArchive(files);
  expect(readWebPagesArtifactZip(zip(tar))).toEqual(files);
  expect(() =>
    readWebPagesArtifactZip(zip(tar.subarray(0, tar.length - 512)))
  ).toThrow();
  const unsafe = new Map([...files, ["../private.txt", Buffer.from("no")]]);
  expect(() =>
    readWebPagesArtifactZip(zip(createPagesPublicArchive(unsafe)))
  ).toThrow();
  const duplicate = new Map([...files, ["INDEX.html", Buffer.from("other")]]);
  expect(() =>
    readWebPagesArtifactZip(zip(createPagesPublicArchive(duplicate)))
  ).toThrow();
  const linked = Buffer.from(tar);
  linked[156] = 50;
  linked.fill(32, 148, 156);
  linked.write(
    linked
      .subarray(0, 512)
      .reduce((a, b) => a + b, 0)
      .toString(8)
      .padStart(6, "0") + "\0 ",
    148,
    "ascii"
  );
  expect(() => readWebPagesArtifactZip(zip(linked))).toThrow();
  expect(() =>
    readWebPagesArtifactZip(
      Buffer.from(
        zipSync({ "artifact.tar": tar, "extra.txt": Buffer.from("no") })
      )
    )
  ).toThrow();
});

it.runIf(process.env.ZIVV_WEB_BROWSER_TESTS === "1")(
  "renders dated web disclosure and exact Raw/Copy bodies in SF/Bay desktop/mobile from the synthetic frozen ETL",
  async () => {
    const f = await released();
    const { createServer } = await import("vite"),
      { chromium } = await import("playwright");
    const server = await createServer({
      configFile: resolve("vite.config.ts"),
      publicDir: join(f.root, "public"),
      server: { host: "127.0.0.1", port: 0, strictPort: false },
      logLevel: "error",
    });
    await server.listen();
    const address = server.httpServer!.address();
    if (!address || typeof address === "string")
      throw Error("NO_FIXTURE_SERVER");
    const origin = "http://127.0.0.1:" + address.port;
    const browser = await chromium.launch({
      headless: true,
      ...(process.env.ZIVV_WEB_BROWSER_EXECUTABLE
        ? { executablePath: process.env.ZIVV_WEB_BROWSER_EXECUTABLE }
        : {}),
    });
    try {
      const bodies = new Map<string, string>();
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          viewport: { width, height: 900 },
          timezoneId: "America/Los_Angeles",
          permissions: ["clipboard-read", "clipboard-write"],
        });
        try {
          for (const slug of ["sfmusic", "bay-area"]) {
            const page = await context.newPage(),
              errors: string[] = [];
            page.on("pageerror", (e) => errors.push(e.message));
            await page.goto(
              origin + server.config.base + "newsletter/" + slug,
              { waitUntil: "domcontentloaded" }
            );
            await page
              .getByRole("button", { name: "Copy for Reddit", exact: true })
              .waitFor();
            await page
              .getByRole("heading", { name: /Recently added shows/i })
              .waitFor();
            await expect
              .poll(() => page.getByLabel("Catalog source").textContent())
              .toBe(webSourceLabel(f.frozen));
            await page.getByRole("button", { name: /^Raw$/i }).click();
            const body = await page.locator("main textarea").inputValue();
            expect(body).toContain("> " + webSourceLabel(f.frozen));
            expect(body).toContain("Local Acts Playing");
            expect(body).toContain("Recently added shows");
            expect(body).toContain(
              "Steve's List at https://www.stevelist.com/"
            );
            expect(body).not.toContain("All Bay Area Shows This Week");
            expect(body).not.toContain("All SF Shows This Week");
            if (slug === "sfmusic") {
              expect(body).toContain("#### San Francisco");
              expect(body).toContain("#### Nearby");
            }
            expect(body.trimEnd()).toMatch(
              slug === "sfmusic"
                ? /\?region=sf\)$/u
                : /https:\/\/list.sturgis.me\/\)$/u
            );
            await page
              .getByRole("button", { name: "Copy for Reddit", exact: true })
              .click();
            await page
              .getByRole("button", { name: "Copied!", exact: true })
              .waitFor();
            expect(
              (
                await page.evaluate(() => navigator.clipboard.readText())
              ).replace(/\r\n/g, "\n")
            ).toBe(body);
            expect(errors).toEqual([]);
            if (width === 1440) bodies.set(slug, body);
            else expect(body).toBe(bodies.get(slug));
            await page.close();
          }
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
      await server.close();
    }
  },
  120000
);

it("replays the authenticated historical six-group contract without requiring newer jobs", async () => {
  const f = await released();
  f.change("legacy-policy");
  const first = await f.ack();
  const replay = await f.ack();
  expect(replay.receipt).toEqual(first.receipt);
  expect(replay.replay).toBe(true);
  expect(first.receipt.cutoffUnchanged).toBe(true);
}, 15000);

it("acknowledges same-run schema2 proof with identical replay and unchanged email ledger", async () => {
  const f = await released(true),
    before = readCanonicalSqliteLedgerReadOnly(
      join(f.operator, "ledger.sqlite")
    );
  const first = await f.ack(),
    second = await f.ack();
  expect(first.replay).toBe(false);
  expect(second.replay).toBe(true);
  expect(first.receipt).toEqual(second.receipt);
  expect(first.receipt.canonicalEmailCutoffEpochMs).toBe(1000);
  const evidencePath = join(
    f.operator,
    "web-source-admissions",
    f.frozen.decisionSha256,
    "releases",
    f.binding.candidateId,
    "verification.json"
  );
  const evidence = JSON.parse(readFileSync(evidencePath, "utf8"));
  expect(evidence.authority.format).toBe("same-run-v2");
  expect(evidence.authority.producerArtifactId).toBe(801);
  evidence.authority.producerArtifactId = 999;
  writeFileSync(evidencePath, JSON.stringify(evidence));
  await expect(f.ack()).rejects.toThrow();
  expect(
    readCanonicalSqliteLedgerReadOnly(join(f.operator, "ledger.sqlite"))
  ).toEqual(before);
  expect(
    readFileSync(join(f.root, "data/ingestion/weekly-editions.json"), "utf8")
  ).toBe(f.weekly);
}, 15000);
