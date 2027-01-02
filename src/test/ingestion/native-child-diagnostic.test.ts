import { expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import {
  nativeChildDiagnosticCatch,
  selectedLoadCliDiagnostic,
} from "./fixtures/native-child-diagnostic.js";

function child(body: string) {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `let diagnosticPhase="execute";try{${body}}${nativeChildDiagnosticCatch}`,
    ],
    { encoding: "utf8", windowsHide: true }
  );
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  return result.stderr.trim();
}
it("retains a missing-module code while excluding its private URL", () => {
  const diagnostic = child(
    'diagnosticPhase="modules";await import("./private-operator-missing-module-zivv.js");'
  );
  expect(JSON.parse(diagnostic)).toEqual({
    error: "NATIVE_CHILD_ERROR",
    phase: "modules",
    nodeCode: "ERR_MODULE_NOT_FOUND",
  });
  expect(diagnostic).not.toContain("private-operator");
});
it("keeps only fixed SQLite codes from an otherwise private error", () => {
  expect(
    JSON.parse(
      child(
        'throw Object.assign(new Error("private database is locked /secret/source"),{code:"ERR_SQLITE_ERROR",errcode:5});'
      )
    )
  ).toEqual({
    error: "NATIVE_CHILD_ERROR",
    phase: "execute",
    nodeCode: "ERR_SQLITE_ERROR",
    sqliteCode: 5,
  });
});
it("retains an executor refusal and bounded cause without its stack", () => {
  const diagnostic = child(
    'throw new Error("RECOVERY_GMAIL_SELECTED_LOAD_SCOPE_EXCEEDED",{cause:new Error("RECOVERY_SELECTED_LOAD_CHECK_614_5")});'
  );
  expect(JSON.parse(diagnostic)).toEqual({
    error: "RECOVERY_GMAIL_SELECTED_LOAD_SCOPE_EXCEEDED",
    phase: "execute",
    detail: "RECOVERY_SELECTED_LOAD_CHECK_614_5",
  });
  expect(diagnostic).not.toContain("file:");
});
it("discards untrusted codes, numeric fields, causes and phase strings", () => {
  const diagnostic = child(
    'diagnosticPhase="private path";throw Object.assign(new Error("private token"),{code:"PRIVATE_SECRET",errcode:12345,cause:new Error("private key")});'
  );
  expect(JSON.parse(diagnostic)).toEqual({
    error: "NATIVE_CHILD_ERROR",
    phase: "unknown",
  });
  expect(diagnostic).not.toContain("PRIVATE_SECRET");
});
it("preserves only the same-record CLI scope detail", () => {
  expect(
    selectedLoadCliDiagnostic(
      JSON.stringify({
        error: "RECOVERY_GMAIL_SELECTED_LOAD_SCOPE_EXCEEDED",
        detail: "RECOVERY_SELECTED_LOAD_DEADLINE_EXPIRED",
        action: "private source",
      })
    )
  ).toBe(
    "RECOVERY_GMAIL_SELECTED_LOAD_SCOPE_EXCEEDED:RECOVERY_SELECTED_LOAD_DEADLINE_EXPIRED"
  );
  expect(
    selectedLoadCliDiagnostic(
      '{"error":"OTHER_ERROR","detail":"RECOVERY_SELECTED_LOAD_INACTIVE"}'
    )
  ).toBe("OTHER_ERROR");
  expect(
    selectedLoadCliDiagnostic(
      '{"error":"RECOVERY_GMAIL_SELECTED_LOAD_SCOPE_EXCEEDED"}\n{"detail":"RECOVERY_SELECTED_LOAD_INACTIVE"}'
    )
  ).toBe("RECOVERY_GMAIL_SELECTED_LOAD_SCOPE_EXCEEDED");
  expect(selectedLoadCliDiagnostic('{"error":"private key"}')).toBe(
    "no safe error code"
  );
});
