import type {
  FridayStartRegistryObservation,
  FridayWatchdogTarget,
} from "./friday-independent-watchdog.js";

const maxReportBytes = 4096;
const reportKind = "zivv-friday-start-registry-observation";

function unverified(): never {
  throw Error("FRIDAY_WATCHDOG_REGISTRY_UNVERIFIED");
}

async function readReport(response: Response): Promise<unknown> {
  if (
    response.status !== 200 ||
    response.redirected ||
    response.headers
      .get("content-type")
      ?.split(";")[0]
      ?.trim()
      .toLowerCase() !== "application/json" ||
    !response.body
  ) {
    void response.body?.cancel().catch(() => {});
    return unverified();
  }

  const reader = response.body.getReader();
  const bytes = Buffer.alloc(maxReportBytes);
  try {
    let length = 0;
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      if (length + next.value.byteLength > bytes.byteLength)
        return unverified();
      bytes.set(next.value, length);
      length += next.value.byteLength;
    }
    const json = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(0, length)
    );
    const value: unknown = JSON.parse(json);
    // Count JSON property tokens before trusting the parsed six-field report.
    const properties = [...json.matchAll(/"(?:\\.|[^"\\])*"\s*(:)?/gs)].filter(
      (token) => token[1]
    );
    if (properties.length !== 6) return unverified();
    return value;
  } finally {
    void reader.cancel().catch(() => {});
    bytes.fill(0);
  }
}

function verifyReport(
  value: unknown,
  target: FridayWatchdogTarget
): FridayStartRegistryObservation {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return unverified();
  const report = value as Record<string, unknown>;
  if (
    Object.keys(report).length !== 6 ||
    report.kind !== reportKind ||
    report.version !== 1 ||
    report.editionId !== target.editionId ||
    report.expectedStartEpochMs !== target.expectedStartEpochMs
  )
    return unverified();

  const { status, coveredThroughEpochMs } = report;
  if (status === "unknown" && coveredThroughEpochMs === null)
    return { ...target, status, coveredThroughEpochMs };
  if (
    (status === "started" || status === "not-started") &&
    typeof coveredThroughEpochMs === "number" &&
    Number.isSafeInteger(coveredThroughEpochMs) &&
    coveredThroughEpochMs > 0 &&
    Number.isFinite(new Date(coveredThroughEpochMs).getTime())
  )
    return { ...target, status, coveredThroughEpochMs };
  return unverified();
}

/** Read one exact observation from the operator-configured independent source. */
export function createFridayStartRegistryReader({
  endpoint,
  accessToken,
  fetcher = fetch,
}: {
  endpoint: string;
  accessToken: string;
  fetcher?: typeof fetch;
}): (target: FridayWatchdogTarget) => Promise<FridayStartRegistryObservation> {
  let base: URL;
  try {
    base = new URL(endpoint);
  } catch {
    return unverified();
  }
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    base.href.includes("?") ||
    base.href.includes("#") ||
    accessToken.length > 4096 ||
    !/^[A-Za-z0-9._~+/-]+=*$/.test(accessToken)
  )
    return unverified();

  return async (target) => {
    try {
      const url = new URL(base);
      url.searchParams.set("editionId", target.editionId);
      url.searchParams.set(
        "expectedStartEpochMs",
        String(target.expectedStartEpochMs)
      );
      const response = await fetcher(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: "Bearer " + accessToken,
        },
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      });
      return verifyReport(await readReport(response), target);
    } catch {
      return unverified();
    }
  };
}
