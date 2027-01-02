import {
  selectedLoadRefusalCode,
  selectedLoadRefusalDetail,
} from "../../../lib/ingestion/selected-load-refusal.js";

/** Test-only child reporting: never include error text, paths or stacks. */
export const nativeChildDiagnosticCatch = String.raw`catch(e){
const error=e instanceof Error&&/^[A-Z0-9_]{1,80}$/.test(e.message)?e.message:"NATIVE_CHILD_ERROR";
const phase=["modules","input","execute"].includes(diagnosticPhase)?diagnosticPhase:"unknown";
const report={error,phase};
if(e&&["ENOENT","EEXIST","EACCES","EPERM","EBUSY","ERR_MODULE_NOT_FOUND","ERR_SQLITE_ERROR"].includes(e.code))report.nodeCode=e.code;
if(e&&e.code==="ERR_SQLITE_ERROR"&&[1,5,6,8,10,11,13,14,19,21,26].includes(e.errcode))report.sqliteCode=e.errcode;
const detail=e instanceof Error&&e.cause instanceof Error?e.cause.message:undefined;
if(error==="RECOVERY_GMAIL_SELECTED_LOAD_SCOPE_EXCEEDED"&&typeof detail==="string"&&(/^(RECOVERY_SELECTED_LOAD_(INACTIVE|NOT_STARTED|DEADLINE_EXPIRED|LEASE_HEADROOM))$/.test(detail)||/^RECOVERY_SELECTED_LOAD_CHECK_[1-9][0-9]{0,5}_[1-9][0-9]{0,5}$/.test(detail)))report.detail=detail;
console.error(JSON.stringify(report));process.exitCode=1;}`;

/** Keep the scope detail the operator emitted in that same refusal record. */
export function selectedLoadCliDiagnostic(stderr: string): string {
  for (const line of stderr.slice(0, 16384).split(/\r?\n/)) {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const record = value as Record<string, unknown>;
    if (
      typeof record.error !== "string" ||
      !/^[A-Z0-9_]{1,80}$/.test(record.error)
    )
      continue;
    const detail =
      record.error === selectedLoadRefusalCode
        ? selectedLoadRefusalDetail(record.detail)
        : undefined;
    return record.error + (detail ? ":" + detail : "");
  }
  return "no safe error code";
}
