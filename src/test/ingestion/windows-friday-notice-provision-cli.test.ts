import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { withWindowsFridayNoticeCredentials } from "../../lib/ingestion/windows-gmail-credentials.js";

const prefix = "zivv-notice-provision-cli-";
const roots: string[] = [];
const credentials = {
  clientId: "synthetic-client-742b",
  clientSecret: "synthetic-secret-821c",
  refreshToken: "synthetic-refresh-931d",
};
function fixture() {
  const root = resolve(mkdtempSync(join(tmpdir(), prefix)));
  roots.push(root);
  return root;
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

describe.skipIf(process.platform !== "win32")(
  "Friday notice credential provisioning CLI",
  () => {
    it("provisions privately, permits identical retry, and refuses replacement or malformed input", async () => {
      const credentialDirectory = fixture();
      const script = resolve("scripts/friday-notices.js");
      const run = (value: object) =>
        spawnSync(process.execPath, [script, "provision-notice-credentials"], {
          input: JSON.stringify(value),
          encoding: "utf8",
          windowsHide: true,
          timeout: 30000,
        });
      const input = { credentialDirectory, ...credentials };
      const desktopDirectory = fixture();
      const desktop = run({
        credentialDirectory: desktopDirectory,
        clientId: credentials.clientId,
        refreshToken: credentials.refreshToken,
      });
      expect(desktop.status).toBe(0);
      await expect(
        withWindowsFridayNoticeCredentials(
          desktopDirectory,
          async ({ clientSecret }) => clientSecret
        )
      ).resolves.toBeUndefined();
      const first = run(input);
      expect(first.status).toBe(0);
      expect(JSON.parse(first.stdout)).toEqual({
        status: "notice-credential-provisioned",
      });
      expect(first.stderr).toBe("");
      for (const secret of [credentialDirectory, ...Object.values(credentials)])
        expect(first.stdout + first.stderr).not.toContain(secret);
      const read = () =>
        withWindowsFridayNoticeCredentials(
          credentialDirectory,
          async ({ clientId, clientSecret, refreshToken }) => ({
            clientId,
            clientSecret,
            refreshToken,
          })
        );
      expect(await read()).toEqual(credentials);
      const path = join(
        credentialDirectory,
        "friday-notice-credentials.sqlite"
      );
      const before = readFileSync(path);
      for (const secret of Object.values(credentials)) {
        expect(before.includes(Buffer.from(secret, "utf8"))).toBe(false);
        expect(before.includes(Buffer.from(secret, "utf16le"))).toBe(false);
      }
      const repeat = run(input);
      expect(repeat.status).toBe(0);
      expect(repeat.stdout).toBe(first.stdout);
      const changed = run({
        ...input,
        refreshToken: "different-synthetic-token",
      });
      expect(changed.status).not.toBe(0);
      expect(changed.stdout).toBe("");
      expect(JSON.parse(changed.stderr)).toEqual({
        error: "FRIDAY_OPERATOR_NOTICE_UNVERIFIED",
      });
      expect(await read()).toEqual(credentials);
      expect(readFileSync(path)).toEqual(before);
      for (const invalid of [
        { ...input, extra: "private" },
        { ...input, credentialDirectory: "relative" },
      ]) {
        const result = run(invalid);
        expect(result.status).not.toBe(0);
        expect(result.stdout).toBe("");
        for (const secret of [
          credentialDirectory,
          ...Object.values(credentials),
        ])
          expect(result.stderr).not.toContain(secret);
      }
    }, 60_000);
  }
);
