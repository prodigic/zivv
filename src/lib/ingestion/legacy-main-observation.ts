/** Read-only legacy Pages observation. This result never grants ACK authority. */
export interface LegacyMainBinding {
  sourceCommit: string;
  runId: number;
  runAttempt: number;
  candidateId: string;
  manifestSha256: string;
}

export interface LegacyMainObservation {
  status: "pending" | "attention-required" | "verification-required";
  reason: string;
  binding: LegacyMainBinding;
  mainAdvanced: boolean;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("LEGACY_PAGES_RESPONSE_INVALID");
  return value as Record<string, unknown>;
}

export function parseLegacyMainBinding(value: unknown): LegacyMainBinding {
  const record = object(value);
  const fields = [
    "sourceCommit",
    "runId",
    "runAttempt",
    "candidateId",
    "manifestSha256",
  ];
  if (
    Object.keys(record).length !== fields.length ||
    fields.some((key) => !Object.hasOwn(record, key))
  )
    throw Error("LEGACY_PAGES_BINDING_INVALID");
  if (
    typeof record.sourceCommit !== "string" ||
    !/^[a-f0-9]{40}$/.test(record.sourceCommit) ||
    typeof record.candidateId !== "string" ||
    !/^[a-f0-9]{64}$/.test(record.candidateId) ||
    typeof record.manifestSha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(record.manifestSha256) ||
    !Number.isSafeInteger(record.runId) ||
    Number(record.runId) < 1 ||
    !Number.isSafeInteger(record.runAttempt) ||
    Number(record.runAttempt) < 1
  )
    throw Error("LEGACY_PAGES_BINDING_INVALID");
  return { ...record } as unknown as LegacyMainBinding;
}

async function readJson(response: Response): Promise<unknown> {
  if (response.status !== 200 || response.redirected || !response.body)
    throw Error("LEGACY_PAGES_OBSERVATION_UNAVAILABLE");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.length;
      if (length > 128 * 1024) throw Error("LEGACY_PAGES_RESPONSE_INVALID");
      chunks.push(result.value);
    }
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))
    );
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** Query the pinned run, never a list of successful runs or today's newest run. */
export async function observeExactLegacyMainRun(
  value: LegacyMainBinding,
  dependencies: { fetcher?: typeof fetch; token?: string } = {}
): Promise<LegacyMainObservation> {
  const binding = parseLegacyMainBinding(value);
  const fetcher = dependencies.fetcher ?? fetch;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (dependencies.token) {
    if (dependencies.token.length > 8192 || /\s/.test(dependencies.token))
      throw Error("LEGACY_PAGES_CREDENTIAL_INVALID");
    headers.Authorization = "Bearer " + dependencies.token;
  }
  const get = async (path: string) =>
    readJson(
      await fetcher("https://api.github.com/repos/prodigic/zivv/" + path, {
        method: "GET",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      })
    );
  try {
    const run = object(await get("actions/runs/" + binding.runId));
    if (
      run.id !== binding.runId ||
      run.run_attempt !== binding.runAttempt ||
      run.head_sha !== binding.sourceCommit ||
      run.head_branch !== "main" ||
      run.event !== "push" ||
      run.path !== ".github/workflows/deploy.yml" ||
      object(run.repository).full_name !== "prodigic/zivv"
    )
      throw Error("LEGACY_PAGES_RUN_IDENTITY_MISMATCH");
    const ref = object(await get("git/ref/heads/main"));
    const sha = object(ref.object).sha;
    if (typeof sha !== "string" || !/^[a-f0-9]{40}$/.test(sha))
      throw Error("LEGACY_PAGES_RESPONSE_INVALID");
    const mainAdvanced = sha !== binding.sourceCommit;
    if (
      ["queued", "pending", "in_progress", "waiting", "requested"].includes(
        String(run.status)
      )
    )
      return {
        status: "pending",
        reason: mainAdvanced
          ? "INTENDED_MAIN_RUN_SUPERSEDED"
          : "INTENDED_MAIN_RUN_PENDING",
        binding,
        mainAdvanced,
      };
    if (run.status !== "completed")
      throw Error("LEGACY_PAGES_RESPONSE_INVALID");
    if (run.conclusion !== "success")
      return {
        status: "attention-required",
        reason: mainAdvanced
          ? "INTENDED_MAIN_RUN_SUPERSEDED"
          : "INTENDED_MAIN_RUN_NOT_SUCCESSFUL",
        binding,
        mainAdvanced,
      };
    return {
      status: "verification-required",
      reason: "EXACT_ARTIFACT_AND_LIVE_AUTHORITY_REQUIRED",
      binding,
      mainAdvanced,
    };
  } catch (error) {
    const reason =
      error instanceof Error &&
      /^LEGACY_PAGES_(?:RESPONSE_INVALID|RUN_IDENTITY_MISMATCH)$/.test(
        error.message
      )
        ? error.message
        : "LEGACY_PAGES_OBSERVATION_UNAVAILABLE";
    return {
      status: "attention-required",
      reason,
      binding,
      mainAdvanced: false,
    };
  }
}
