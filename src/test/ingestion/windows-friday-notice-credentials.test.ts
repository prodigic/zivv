import { mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  provisionWindowsGmailCredentials,
  withWindowsGmailCredentials,
  provisionWindowsFridayNoticeCredentials,
  withWindowsFridayNoticeCredentials,
} from "../../lib/ingestion/windows-gmail-credentials.js";

const prefix = "zivv-friday-notice-credentials-";
const roots: string[] = [];
const credentials = {
  clientId: "synthetic-notice-client-742b",
  clientSecret: "synthetic-notice-secret-821c",
  refreshToken: "synthetic-notice-refresh-931d",
};
const rotated = "synthetic-notice-rotated-a42e";
function fixture() {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}
afterEach(() => {
  for (const root of roots.splice(0)) {
    const absolute = resolve(root);
    if (
      dirname(absolute) !== resolve(tmpdir()) ||
      !basename(absolute).startsWith(prefix)
    )
      throw Error("UNSAFE_TEST_CLEANUP");
    rmSync(absolute, { recursive: true, force: true });
  }
});

describe.skipIf(process.platform !== "win32")(
  "Windows Friday notice credentials",
  () => {
    it("round trips and rotates under current-user protection without plaintext", async () => {
      const directory = fixture();
      provisionWindowsFridayNoticeCredentials(directory, credentials);
      const read = () =>
        withWindowsFridayNoticeCredentials(
          directory,
          async ({ clientId, clientSecret, refreshToken }) => ({
            clientId,
            clientSecret,
            refreshToken,
          })
        );
      expect(await read()).toEqual(credentials);
      await withWindowsFridayNoticeCredentials(
        directory,
        async ({ persistRefreshToken }) => {
          await persistRefreshToken(rotated);
        }
      );
      expect(await read()).toEqual({ ...credentials, refreshToken: rotated });
      const bytes = readFileSync(
        join(directory, "friday-notice-credentials.sqlite")
      );
      for (const value of [...Object.values(credentials), rotated]) {
        expect(bytes.includes(Buffer.from(value, "utf8"))).toBe(false);
        expect(bytes.includes(Buffer.from(value, "utf16le"))).toBe(false);
      }
    });

    it("refuses acquisition credentials renamed as notice credentials before callback", async () => {
      const directory = fixture();
      provisionWindowsGmailCredentials(directory, credentials);
      const source = join(directory, "gmail-credentials.sqlite"),
        target = join(directory, "friday-notice-credentials.sqlite");
      const before = readFileSync(source);
      renameSync(source, target);
      const callback = vi.fn(async () => undefined);
      await expect(
        withWindowsFridayNoticeCredentials(directory, callback)
      ).rejects.toThrow("GMAIL_CREDENTIAL_STORAGE_UNSAFE");
      expect(callback).not.toHaveBeenCalled();
      expect(readFileSync(target)).toEqual(before);
    });

    it("refuses notice credentials renamed as acquisition credentials before callback", async () => {
      const directory = fixture();
      provisionWindowsFridayNoticeCredentials(directory, credentials);
      const source = join(directory, "friday-notice-credentials.sqlite"),
        target = join(directory, "gmail-credentials.sqlite");
      const before = readFileSync(source);
      renameSync(source, target);
      const callback = vi.fn(async () => undefined);
      await expect(
        withWindowsGmailCredentials(directory, callback)
      ).rejects.toThrow("GMAIL_CREDENTIAL_STORAGE_UNSAFE");
      expect(callback).not.toHaveBeenCalled();
      expect(readFileSync(target)).toEqual(before);
    });
  }
);
