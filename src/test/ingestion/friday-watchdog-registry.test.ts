import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createFridayStartRegistryReader } from "../../lib/ingestion/friday-watchdog-registry.js";

import {
  collectSignedFridayWatchdogObservation,
  readVerifiedFridayWatchdogEvidence,
} from "../../lib/ingestion/friday-independent-watchdog.js";
import { planFridayMonitorNotice } from "../../lib/ingestion/friday-monitor-evidence.js";

const endpoint = "https://registry.example.invalid/v1/starts";
const accessToken = "synthetic-registry-token";
const target = {
  editionId: "2026-10-30",
  expectedStartEpochMs: Date.parse("2026-10-30T15:00:00Z"),
};
const observation = {
  kind: "zivv-friday-start-registry-observation",
  version: 1,
  ...target,
  status: "not-started" as const,
  coveredThroughEpochMs: target.expectedStartEpochMs,
};
const response = (
  value: unknown,
  status = 200,
  contentType = "application/json"
) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": contentType },
  });

it("reads exact independent coverage using a bounded, private GET", async () => {
  const fetcher = vi.fn<typeof fetch>(async (input, options) => {
    const url = new URL(String(input));
    expect(url.origin + url.pathname).toBe(endpoint);
    expect([...url.searchParams.keys()].sort()).toEqual([
      "editionId",
      "expectedStartEpochMs",
    ]);
    expect(url.searchParams.get("editionId")).toBe(target.editionId);
    expect(url.searchParams.get("expectedStartEpochMs")).toBe(
      String(target.expectedStartEpochMs)
    );
    expect(options).toMatchObject({
      method: "GET",
      redirect: "error",
      cache: "no-store",
    });
    expect(new Headers(options?.headers).get("authorization")).toBe(
      `Bearer ${accessToken}`
    );
    expect(url.href).not.toContain(accessToken);
    return response(observation);
  });
  const read = createFridayStartRegistryReader({
    endpoint,
    accessToken,
    fetcher,
  });
  expect(await read(target)).toEqual({
    ...target,
    status: "not-started",
    coveredThroughEpochMs: target.expectedStartEpochMs,
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
  for (const status of ["started", "unknown"] as const) {
    const readStatus = createFridayStartRegistryReader({
      endpoint,
      accessToken,
      fetcher: async () =>
        response({
          ...observation,
          status,
          coveredThroughEpochMs:
            status === "unknown" ? null : target.expectedStartEpochMs,
        }),
    });
    expect(await readStatus(target)).toMatchObject({ ...target, status });
  }
});

it("refuses ambiguous, mismatched, malformed, and failed registry replies", async () => {
  const invalid = [
    response(observation, 404),
    response(observation, 200, "text/plain"),
    response({ ...observation, editionId: "2026-11-06" }),
    response({
      ...observation,
      expectedStartEpochMs: target.expectedStartEpochMs + 1,
    }),
    response({ ...observation, status: "maybe" }),
    response({
      ...observation,
      status: "unknown",
      coveredThroughEpochMs: target.expectedStartEpochMs,
    }),
    response({ ...observation, coveredThroughEpochMs: null }),
    response({ ...observation, coveredThroughEpochMs: -1 }),
    response({ ...observation, coveredThroughEpochMs: 1.5 }),
    response({ ...observation, extra: "unexpected" }),
    new Response("not-json", {
      headers: { "content-type": "application/json" },
    }),
    new Response("x".repeat(65537), {
      headers: { "content-type": "application/json" },
    }),
  ];
  for (const reply of invalid) {
    const read = createFridayStartRegistryReader({
      endpoint,
      accessToken,
      fetcher: async () => reply,
    });
    await expect(read(target)).rejects.toThrow(
      "FRIDAY_WATCHDOG_REGISTRY_UNVERIFIED"
    );
  }
  const offline = createFridayStartRegistryReader({
    endpoint,
    accessToken,
    fetcher: async () => {
      throw Error("synthetic transport");
    },
  });
  await expect(offline(target)).rejects.toThrow(
    "FRIDAY_WATCHDOG_REGISTRY_UNVERIFIED"
  );
});

it("rejects unsafe endpoint configuration", () => {
  for (const bad of [
    "http://registry.example.invalid/",
    "https://user:pass@registry.example.invalid/",
    endpoint + "?existing=1",
    endpoint + "#fragment",
  ]) {
    expect(() =>
      createFridayStartRegistryReader({
        endpoint: bad,
        accessToken,
        fetcher: vi.fn<typeof fetch>(),
      })
    ).toThrow("FRIDAY_WATCHDOG_REGISTRY_UNVERIFIED");
  }
});

it("signs unknown for contradictory registry data and rejects stale coverage at the notice boundary", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const now = target.expectedStartEpochMs + 60_000;
  const contradictory = JSON.stringify(observation).replace(
    '"status":"not-started"',
    '"status":"started","status":"not-started"'
  );
  const read = (fetcher: typeof fetch) =>
    createFridayStartRegistryReader({ endpoint, accessToken, fetcher });
  const signedEvidence = async (readRegistry: ReturnType<typeof read>) =>
    readVerifiedFridayWatchdogEvidence({
      bytes: await collectSignedFridayWatchdogObservation({
        ...target,
        signer: privateKey,
        readRegistry,
        clock: () => now,
      }),
      publicKey,
      ...target,
      nowEpochMs: now,
      maxEvidenceAgeMs: 30_000,
    });

  const unknown = await signedEvidence(
    read(
      async () =>
        new Response(contradictory, {
          headers: { "content-type": "application/json" },
        })
    )
  );
  expect(unknown.evidence.status).toBe("unknown");
  expect(planFridayMonitorNotice(unknown)).toBeNull();

  const stale = await signedEvidence(read(async () => response(observation)));
  expect(planFridayMonitorNotice(stale)).toBeNull();
  const fresh = await signedEvidence(
    read(async () => response({ ...observation, coveredThroughEpochMs: now }))
  );
  expect(planFridayMonitorNotice(fresh)).toMatchObject({
    editionId: target.editionId,
    kind: "missed-start",
  });
});

it("emits a verifiable detached report from the observer CLI", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const signerPkcs8Base64 = privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64");
  const config = { ...target, endpoint, accessToken, signerPkcs8Base64 };
  const preload =
    "data:text/javascript," +
    encodeURIComponent(
      "globalThis.fetch = async () => Response.json(" +
        JSON.stringify(observation) +
        ");"
    );
  const run = (input: typeof config) =>
    spawnSync(
      process.execPath,
      ["--import", preload, "scripts/observe-friday-start.js"],
      {
        input: JSON.stringify(input),
        encoding: "utf8",
        timeout: 10_000,
      }
    );
  const result = run(config);
  expect(result.status).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).not.toContain(accessToken);
  expect(result.stdout).not.toContain(signerPkcs8Base64);
  const evidence = readVerifiedFridayWatchdogEvidence({
    bytes: Buffer.from(result.stdout),
    publicKey,
    ...target,
    nowEpochMs: Date.now(),
    maxEvidenceAgeMs: 0,
  });
  expect(evidence.evidence.status).toBe("not-started");
  const rejected = run({
    ...config,
    endpoint: "http://registry.example.invalid",
  });
  expect(rejected.status).toBe(1);
  expect(rejected.stdout).toBe("");
  expect(JSON.parse(rejected.stderr)).toEqual({
    error: "FRIDAY_WATCHDOG_OBSERVATION_CANNOT_SIGN",
  });
});
