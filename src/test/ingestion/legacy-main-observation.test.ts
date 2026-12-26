import { describe, expect, it } from "vitest";
import {
  observeExactLegacyMainRun,
  type LegacyMainBinding,
} from "../../lib/ingestion/legacy-main-observation.js";

const binding: LegacyMainBinding = {
  sourceCommit: "a".repeat(40),
  runId: 101,
  runAttempt: 1,
  candidateId: "c".repeat(64),
  manifestSha256: "d".repeat(64),
};
function transport(status: string, conclusion: string | null, overrides = {}) {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    calls.push(path);
    expect(init?.method).toBe("GET");
    const body = path.endsWith("/actions/runs/101")
      ? {
          id: 101,
          run_attempt: 1,
          head_sha: binding.sourceCommit,
          head_branch: "main",
          event: "push",
          path: ".github/workflows/deploy.yml",
          repository: { full_name: "prodigic/zivv" },
          status,
          conclusion,
          ...overrides,
        }
      : path.endsWith("/git/ref/heads/main")
        ? { object: { sha: "b".repeat(40) } }
        : null;
    if (!body) throw Error("LATEST_GREEN_MUST_NOT_BE_QUERIED");
    return new Response(JSON.stringify(body));
  };
  return { calls, fetcher };
}

describe("exact legacy main observation", () => {
  it("keeps the pinned candidate pending when a newer main push exists", async () => {
    const f = transport("in_progress", null);
    for (let retry = 0; retry < 2; retry++) {
      expect(await observeExactLegacyMainRun(binding, f)).toEqual({
        status: "pending",
        reason: "INTENDED_MAIN_RUN_SUPERSEDED",
        binding,
        mainAdvanced: true,
      });
    }
    expect(
      f.calls.every(
        (path) => path.endsWith("/runs/101") || path.endsWith("/ref/heads/main")
      )
    ).toBe(true);
  });
  it("does not adopt a newer green run after the intended run is cancelled", async () => {
    const f = transport("completed", "cancelled");
    expect(await observeExactLegacyMainRun(binding, f)).toMatchObject({
      status: "attention-required",
      reason: "INTENDED_MAIN_RUN_SUPERSEDED",
      binding,
    });
    expect(f.calls.some((path) => path.includes("/runs?"))).toBe(false);
  });
  it("requires artifact and live authority even for an exact successful old run", async () => {
    const f = transport("completed", "success");
    expect(await observeExactLegacyMainRun(binding, f)).toEqual({
      status: "verification-required",
      reason: "EXACT_ARTIFACT_AND_LIVE_AUTHORITY_REQUIRED",
      binding,
      mainAdvanced: true,
    });
  });
  it.each([
    { id: 202 },
    { head_sha: "b".repeat(40) },
    { run_attempt: 2 },
    { event: "workflow_dispatch" },
    { path: ".github/workflows/other.yml" },
    { repository: { full_name: "other/repo" } },
  ])("rejects changed workflow authority %j", async (overrides) => {
    const f = transport("completed", "success", overrides);
    expect(await observeExactLegacyMainRun(binding, f)).toMatchObject({
      status: "attention-required",
      reason: "LEGACY_PAGES_RUN_IDENTITY_MISMATCH",
    });
    expect(f.calls).toHaveLength(1);
  });
});
