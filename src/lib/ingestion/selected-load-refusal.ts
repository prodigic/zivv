/** Fixed diagnostics only. None of these labels grants execution authority. */
export const selectedLoadRefusalCode =
  "RECOVERY_GMAIL_SELECTED_LOAD_SCOPE_EXCEEDED";
export const selectedLoadRefusalDetails = [
  "RECOVERY_SELECTED_LOAD_INACTIVE",
  "RECOVERY_SELECTED_LOAD_NOT_STARTED",
  "RECOVERY_SELECTED_LOAD_DEADLINE_EXPIRED",
  "RECOVERY_SELECTED_LOAD_LEASE_HEADROOM",
] as const;
export type SelectedLoadRefusalDetail =
  | (typeof selectedLoadRefusalDetails)[number]
  | `RECOVERY_SELECTED_LOAD_CHECK_${number}_${number}`;
export function selectedLoadRefusalDetail(
  value: unknown
): SelectedLoadRefusalDetail | undefined {
  return typeof value === "string" &&
    (selectedLoadRefusalDetails.some((item) => item === value) ||
      /^RECOVERY_SELECTED_LOAD_CHECK_[1-9][0-9]{0,5}_[1-9][0-9]{0,5}$/.test(
        value
      ))
    ? (value as SelectedLoadRefusalDetail)
    : undefined;
}
export function refuseSelectedLoad(detail?: SelectedLoadRefusalDetail): never {
  throw new Error(
    selectedLoadRefusalCode,
    detail ? { cause: new Error(detail) } : undefined
  );
}
export function assertSelectedLoadWindow(
  scope: { active: boolean; notBefore?: number; deadline: number },
  now: number
): void {
  if (!scope.active) refuseSelectedLoad("RECOVERY_SELECTED_LOAD_INACTIVE");
  if (now < (scope.notBefore ?? 0))
    refuseSelectedLoad("RECOVERY_SELECTED_LOAD_NOT_STARTED");
  if (now >= scope.deadline)
    refuseSelectedLoad("RECOVERY_SELECTED_LOAD_DEADLINE_EXPIRED");
}
export function selectedLoadTtlWithinWindow(
  value: number,
  deadline: number,
  now: number
): number {
  const ttl = Math.min(value, deadline - now);
  if (ttl < 1000) refuseSelectedLoad("RECOVERY_SELECTED_LOAD_LEASE_HEADROOM");
  return ttl;
}

/** Worker stderr is diagnostic data, never authorization; copy fixed fields only. */
export function selectedLoadWorkerError(
  stderr: string,
  fallback: string
): Error {
  for (const line of stderr.split(/\r?\n/)) {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const item = value as Record<string, unknown>;
    if (
      typeof item.loadError !== "string" ||
      !/^[A-Z0-9_]{1,80}$/.test(item.loadError)
    )
      continue;
    const detail =
      item.loadError === selectedLoadRefusalCode
        ? selectedLoadRefusalDetail(item.loadDetail)
        : undefined;
    return new Error(
      item.loadError,
      detail ? { cause: new Error(detail) } : undefined
    );
  }
  return new Error(fallback);
}

/** Keep only a bounded source position from this fixed module, never a stack/path. */
export function selectedLoadRefusalSite(
  stack: unknown
): SelectedLoadRefusalDetail | undefined {
  if (typeof stack !== "string" || stack.length > 16384) return undefined;
  const frames = [
    ...stack.matchAll(
      /recovery-gmail-selected-load-executor\.(?:js|ts):([1-9][0-9]{0,5}):([1-9][0-9]{0,5})(?=\)|\s|$)/g
    ),
  ];
  const caller = frames[1];
  return caller
    ? selectedLoadRefusalDetail(
        "RECOVERY_SELECTED_LOAD_CHECK_" + caller[1] + "_" + caller[2]
      )
    : undefined;
}
