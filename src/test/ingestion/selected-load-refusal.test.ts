import { expect, it } from "vitest";
import {
  selectedLoadWorkerError,
  selectedLoadRefusalSite,
  assertSelectedLoadWindow,
  selectedLoadTtlWithinWindow,
  selectedLoadRefusalCode,
  selectedLoadRefusalDetail,
} from "../../lib/ingestion/selected-load-refusal.js";
it.each([
  [
    { active: false, notBefore: 10, deadline: 20 },
    15,
    "RECOVERY_SELECTED_LOAD_INACTIVE",
  ],
  [
    { active: true, notBefore: 10, deadline: 20 },
    9,
    "RECOVERY_SELECTED_LOAD_NOT_STARTED",
  ],
  [
    { active: true, notBefore: 10, deadline: 20 },
    20,
    "RECOVERY_SELECTED_LOAD_DEADLINE_EXPIRED",
  ],
  [
    { active: true, notBefore: 10, deadline: 20 },
    21,
    "RECOVERY_SELECTED_LOAD_DEADLINE_EXPIRED",
  ],
] as const)(
  "retains scope refusal while distinguishing %j",
  (scope, now, detail) => {
    try {
      assertSelectedLoadWindow(scope, now);
      throw Error("Expected refusal");
    } catch (error) {
      expect(error).toMatchObject({
        message: selectedLoadRefusalCode,
        cause: { message: detail },
      });
    }
  }
);
it("keeps exact start/deadline and minimum lease bounds", () => {
  expect(() =>
    assertSelectedLoadWindow({ active: true, notBefore: 10, deadline: 20 }, 10)
  ).not.toThrow();
  expect(() =>
    assertSelectedLoadWindow({ active: true, deadline: 20 }, 19)
  ).not.toThrow();
  expect(selectedLoadTtlWithinWindow(120000, 10000, 9000)).toBe(1000);
  expect(selectedLoadTtlWithinWindow(1000, 10000, 0)).toBe(1000);
  expect(() => selectedLoadTtlWithinWindow(120000, 10000, 9001)).toThrowError(
    expect.objectContaining({
      message: selectedLoadRefusalCode,
      cause: expect.objectContaining({
        message: "RECOVERY_SELECTED_LOAD_LEASE_HEADROOM",
      }),
    })
  );
});
it("never treats arbitrary error content as a safe diagnostic", () => {
  for (const value of [
    undefined,
    null,
    {},
    "C:/private/key",
    "secret",
    "RECOVERY_SELECTED_LOAD_DEADLINE_EXPIRED\nsecret",
  ])
    expect(selectedLoadRefusalDetail(value)).toBeUndefined();
  expect(
    selectedLoadRefusalDetail("RECOVERY_SELECTED_LOAD_DEADLINE_EXPIRED")
  ).toBe("RECOVERY_SELECTED_LOAD_DEADLINE_EXPIRED");
});

it("propagates only a whitelisted refusal from the same worker error record", () => {
  const error = selectedLoadWorkerError(
    JSON.stringify({
      loadError: selectedLoadRefusalCode,
      loadDetail: "RECOVERY_SELECTED_LOAD_DEADLINE_EXPIRED",
      privatePath: "C:/private/key",
    }),
    "FALLBACK"
  );
  expect(error).toMatchObject({
    message: selectedLoadRefusalCode,
    cause: { message: "RECOVERY_SELECTED_LOAD_DEADLINE_EXPIRED" },
  });
  expect(
    JSON.stringify(error) + error.message + String(error.cause)
  ).not.toContain("C:/private");
});
it.each([
  JSON.stringify({
    loadError: selectedLoadRefusalCode,
    loadDetail: "private token",
  }),
  JSON.stringify({ loadError: selectedLoadRefusalCode }) +
    "\n" +
    JSON.stringify({ loadDetail: "RECOVERY_SELECTED_LOAD_INACTIVE" }),
  JSON.stringify({
    loadError: "OTHER_ERROR",
    loadDetail: "RECOVERY_SELECTED_LOAD_INACTIVE",
  }),
])("does not attach unrelated or untrusted worker details", (text) =>
  expect(selectedLoadWorkerError(text, "FALLBACK").cause).toBeUndefined()
);
it("redacts malformed worker output to the fixed fallback", () =>
  expect(
    selectedLoadWorkerError("private token\n{invalid", "FALLBACK").message
  ).toBe("FALLBACK"));

it("strips private paths and stack content from a fixed executor refusal site", () => {
  const stack =
    "Error\n at fail (C:/private/operator/recovery-gmail-selected-load-executor.js:297:31)\n at allowedJournal (C:/private/operator/recovery-gmail-selected-load-executor.js:614:5)";
  expect(selectedLoadRefusalSite(stack)).toBe(
    "RECOVERY_SELECTED_LOAD_CHECK_614_5"
  );
  expect(selectedLoadRefusalSite("private key path")).toBeUndefined();
  expect(selectedLoadRefusalSite(stack.repeat(200))).toBeUndefined();
  expect(
    selectedLoadRefusalDetail("RECOVERY_SELECTED_LOAD_CHECK_614_5\nsecret")
  ).toBeUndefined();
  const error = selectedLoadWorkerError(
    JSON.stringify({
      loadError: selectedLoadRefusalCode,
      loadDetail: selectedLoadRefusalSite(stack),
    }),
    "FALLBACK"
  );
  expect(error.cause).toMatchObject({
    message: "RECOVERY_SELECTED_LOAD_CHECK_614_5",
  });
  expect(String(error.cause)).not.toContain("private");
});
