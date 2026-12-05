import { spawnSync } from "node:child_process";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  readFridayWakeConfigFile,
  planFridayMailboxWakeFromConfig,
} from "../../lib/ingestion/steve-gmail-friday-wake.js";
import { planFridayMailboxWake } from "../../lib/ingestion/weekly.js";

const prefix = "zivv-wake-config-";
const roots: string[] = [];
function fixture() {
  const root = resolve(mkdtempSync(join(tmpdir(), prefix)));
  roots.push(root);
  const file = join(root, "wake.json");
  const config = {
    operatorDirectory: join(root, "operator"),
    credentialDirectory: join(root, "credentials"),
    expectedAccountId: "synthetic@example.invalid",
    earlyScanDays: 0,
  };
  writeFileSync(file, JSON.stringify(config));
  return { root, file, config };
}
afterEach(() => {
  for (const root of roots.splice(0)) {
    if (
      dirname(root) !== resolve(tmpdir()) ||
      !basename(root).startsWith(prefix)
    )
      throw Error("UNSAFE_TEST_CLEANUP");
    rmSync(root, { recursive: true, force: true });
  }
});

it("reads an external bounded single-link config and plans the same Pacific edition", () => {
  const f = fixture(),
    now = Date.parse("2026-10-16T17:05:00Z");
  const bytes = readFridayWakeConfigFile(f.file);
  expect(JSON.parse(bytes.toString("utf8"))).toEqual(f.config);
  expect(planFridayMailboxWakeFromConfig(bytes, now)).toEqual(
    planFridayMailboxWake(now, f.config.earlyScanDays)
  );
  expect(planFridayMailboxWakeFromConfig(bytes, now)).toMatchObject({
    editionId: "2026-10-16",
  });
});

it("refuses relative, oversized, hard-linked, and Git-contained configuration", () => {
  const f = fixture();
  expect(() => readFridayWakeConfigFile("wake.json")).toThrow(
    "INVALID_FRIDAY_MAILBOX_WAKE_INPUT"
  );
  const large = join(f.root, "large.json");
  writeFileSync(large, Buffer.alloc(16385, 65));
  expect(() => readFridayWakeConfigFile(large)).toThrow(
    "INVALID_FRIDAY_MAILBOX_WAKE_INPUT"
  );
  const linked = join(f.root, "linked.json");
  linkSync(f.file, linked);
  expect(() => readFridayWakeConfigFile(linked)).toThrow(
    "INVALID_FRIDAY_MAILBOX_WAKE_INPUT"
  );
  const checkout = join(f.root, "checkout");
  mkdirSync(checkout);
  mkdirSync(join(checkout, ".git"));
  const inside = join(checkout, "wake.json");
  writeFileSync(inside, JSON.stringify(f.config));
  expect(() => readFridayWakeConfigFile(inside)).toThrow(
    "INVALID_FRIDAY_MAILBOX_WAKE_INPUT"
  );
  expect(() =>
    planFridayMailboxWakeFromConfig(Buffer.from("{}"), Date.now())
  ).toThrow("INVALID_FRIDAY_MAILBOX_WAKE_INPUT");
});

it("plans from the config via CLI without exposing private values and refuses mixed flags", () => {
  const f = fixture(),
    script = resolve("scripts/steve-gmail.js");
  const invoke = (args: string[]) =>
    spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 30000,
    });
  const start = Date.now();
  const planned = invoke(["plan-friday-wake", "--config-file", f.file]);
  const end = Date.now();
  expect(planned.status).toBe(0);
  const result = JSON.parse(planned.stdout);
  expect([
    planFridayMailboxWake(start, 0).editionId,
    planFridayMailboxWake(end, 0).editionId,
  ]).toContain(result.editionId);
  for (const secret of [f.root, f.file, f.config.expectedAccountId])
    expect(planned.stdout + planned.stderr).not.toContain(secret);
  const mixed = invoke([
    "plan-friday-wake",
    "--config-file",
    f.file,
    "--early-scan-days",
    "0",
  ]);
  expect(mixed.status).not.toBe(0);
  expect(mixed.stdout).toBe("");
  expect(mixed.stderr).toContain("INVALID_GMAIL_ACQUISITION_ARGUMENTS");
});
