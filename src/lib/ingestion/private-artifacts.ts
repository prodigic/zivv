import { selectedGmailLoadAuthority } from "./recovery-gmail-selected-load-executor.js";
import { existsSync, realpathSync } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { assertOperatorInstallationWritable } from "./operator-installation.js";
import { hasRecoveredImportAuthority } from "./recovery-import-admission.js";
import { hasRecoveredGmailCaptureAuthority } from "./recovery-gmail-capture-admission.js";

/** Restored checkpoints remain offline until a separately reviewed installation cutover. */
export function assertOperatorNotQuarantined(
  directory: string,
  operation?: "weekly-import" | "steve-email-capture"
): void {
  assertOperatorInstallationWritable(
    resolve(directory),
    operation === "steve-email-capture" ? operation : undefined
  );
  const marker = join(
    dirname(resolvePrivateCandidateDirectory(directory)),
    "recovery-state.json"
  );
  if (existsSync(marker)) {
    if (
      operation === "steve-email-capture" &&
      hasRecoveredGmailCaptureAuthority(resolve(directory))
    )
      return;
    if (
      operation === "weekly-import" &&
      (selectedGmailLoadAuthority(resolve(directory)) ||
        hasRecoveredImportAuthority(resolve(directory)))
    )
      return;
    // No marker value grants activation: this staging format has no activation operation.
    throw new Error("RECOVERY_INSTALLATION_NOT_ACTIVATED");
  }
}

/** Resolve local private staging outside all Git checkouts, including junction targets. */
export function resolvePrivateCandidateDirectory(path: string): string {
  const requested = resolve(path);
  let ancestor = requested;
  while (!existsSync(ancestor)) {
    if (dirname(ancestor) === ancestor)
      throw new Error("Invalid private directory");
    ancestor = dirname(ancestor);
  }
  const actual = resolve(realpathSync(ancestor), relative(ancestor, requested));
  if (actual.startsWith("\\\\"))
    throw new Error("Candidate requires local private storage");
  for (let parent = actual; ; parent = dirname(parent)) {
    if (existsSync(join(parent, ".git")))
      throw new Error("Candidate bundle must be outside Git repositories");
    if (dirname(parent) === parent) break;
  }
  return actual;
}

/** Resolve both names of a detached intent before opening or staging it. */
export function resolveDetachedRecoveryIntentOutput(
  destination: string,
  requested: string
) {
  const requestedPath = resolve(requested);
  const parent = resolvePrivateCandidateDirectory(dirname(requestedPath));
  const target = join(parent, basename(requestedPath));
  const stage = target + "-stage";
  const prepared = resolvePrivateCandidateDirectory(destination);
  const inside = (root: string, path: string) => {
    const suffix = relative(root, path);
    return (
      !isAbsolute(suffix) && suffix !== ".." && !suffix.startsWith(".." + sep)
    );
  };
  if (
    [target, stage].some(
      (path) => inside(prepared, path) || inside(path, prepared)
    ) ||
    resolvePrivateCandidateDirectory(stage) !== stage
  )
    throw Error("UNSAFE_RECOVERY_ADMISSION_OUTPUT");
  return { target, stage };
}
