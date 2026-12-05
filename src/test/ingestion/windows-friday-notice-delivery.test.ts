import { generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalJson } from "../../lib/ingestion/sqlite-store.js";
import {
  initializeOperatorFridayNoticeOutbox,
  recordOperatorFridayWatchdog,
  dispatchOperatorFridayNoticeWithWindowsCredentials,
} from "../../lib/ingestion/friday-operator-stage-notices.js";
import { provisionWindowsFridayNoticeCredentials } from "../../lib/ingestion/windows-gmail-credentials.js";

const prefix = "zivv-notice-delivery-";
const roots: string[] = [];
const sender = "synthetic-sender@example.invalid",
  recipient = "synthetic-recipient@example.invalid",
  editionId = "2026-10-30",
  due = Date.parse("2026-10-30T15:00:00Z");
const key = generateKeyPairSync("ed25519");
function fixture() {
  const base = resolve(mkdtempSync(join(tmpdir(), prefix)));
  roots.push(base);
  const outboxDirectory = join(base, "outbox"),
    credentialDirectory = join(base, "credentials");
  mkdirSync(outboxDirectory);
  mkdirSync(credentialDirectory);
  initializeOperatorFridayNoticeOutbox(outboxDirectory);
  provisionWindowsFridayNoticeCredentials(credentialDirectory, {
    clientId: "synthetic-client",
    clientSecret: "synthetic-secret",
    refreshToken: "synthetic-refresh",
  });
  const body = {
    kind: "zivv-friday-independent-watchdog",
    version: 1,
    editionId,
    expectedStartEpochMs: due,
    observedAtEpochMs: due,
    coveredThroughEpochMs: due,
    status: "not-started",
  };
  const signature = sign(
    null,
    Buffer.from(body.kind + "/v1\0" + canonicalJson(body)),
    key.privateKey
  ).toString("hex");
  const bytes = Buffer.from(canonicalJson({ ...body, signature }) + "\n");
  expect(
    recordOperatorFridayWatchdog(
      {
        outboxDirectory,
        editionId,
        expectedStartEpochMs: due,
        maxEvidenceAgeMs: 0,
        publicKey: key.publicKey,
        bytes,
      },
      () => due
    )
  ).toEqual({ status: "queued", editionId });
  return {
    outboxDirectory,
    credentialDirectory,
    noticeKey: `friday/${editionId}/missed-start/${due}`,
    expectedAccountId: sender,
    recipient,
  };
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
function fakeGmail(profile = sender) {
  let raw = "",
    sends = 0,
    calls = 0;
  const fetcher: typeof fetch = async (input, init) => {
    calls++;
    const url = new URL(String(input));
    if (url.href === "https://oauth2.googleapis.com/token")
      return new Response(
        JSON.stringify({
          access_token: "synthetic-access",
          token_type: "Bearer",
          expires_in: 3600,
          scope:
            "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly",
        })
      );
    if (url.origin !== "https://gmail.googleapis.com")
      throw Error("unexpected synthetic endpoint");
    if (url.pathname.endsWith("/profile"))
      return new Response(JSON.stringify({ emailAddress: profile }));
    if (url.pathname.endsWith("/messages/send")) {
      sends++;
      raw = Buffer.from(
        (JSON.parse(String(init?.body)) as { raw: string }).raw,
        "base64url"
      ).toString("utf8");
      throw Error("synthetic response lost");
    }
    if (url.pathname.endsWith("/messages/a1")) {
      const headers = raw
        .split(/\r?\n/)
        .filter((line) =>
          /^(from|to|subject|message-id|x-zivv-notice):/i.test(line)
        )
        .map((line) => {
          const index = line.indexOf(":");
          return {
            name: line.slice(0, index),
            value: line.slice(index + 1).trim(),
          };
        });
      return new Response(
        JSON.stringify({ id: "a1", labelIds: ["SENT"], payload: { headers } })
      );
    }
    if (url.pathname.endsWith("/messages")) {
      expect(url.searchParams.getAll("labelIds")).toEqual(["SENT"]);
      const messageId = raw.match(/^Message-ID:\s*(\S+)\s*$/im)?.[1];
      expect(messageId).toBeDefined();
      expect(url.searchParams.get("q")).toBe("rfc822msgid:" + messageId);
      return new Response(JSON.stringify({ messages: [{ id: "a1" }] }));
    }
    throw Error("unexpected synthetic endpoint");
  };
  return { fetcher, sends: () => sends, calls: () => calls };
}

describe.skipIf(process.platform !== "win32")(
  "Windows Friday notice delivery",
  () => {
    it("reconciles one accepted ambiguous send via exact Sent metadata without resending", async () => {
      const f = fixture(),
        gmail = fakeGmail();
      await expect(
        dispatchOperatorFridayNoticeWithWindowsCredentials(f, gmail.fetcher)
      ).rejects.toThrow("FRIDAY_NOTICE_DELIVERY_UNKNOWN");
      expect(gmail.sends()).toBe(1);
      const result = await dispatchOperatorFridayNoticeWithWindowsCredentials(
        f,
        gmail.fetcher
      );
      expect(result).toEqual({
        status: "sent",
        editionId,
        kind: "missed-start",
      });
      const calls = gmail.calls();
      expect(
        await dispatchOperatorFridayNoticeWithWindowsCredentials(
          f,
          gmail.fetcher
        )
      ).toEqual(result);
      expect(gmail.calls()).toBe(calls);
      expect(gmail.sends()).toBe(1);
      for (const secret of [
        f.outboxDirectory,
        f.credentialDirectory,
        f.noticeKey,
        sender,
        recipient,
      ])
        expect(JSON.stringify(result)).not.toContain(secret);
    });
    it("rejects a different Gmail profile before a durable claim or send", async () => {
      const f = fixture(),
        gmail = fakeGmail("wrong@example.invalid");
      await expect(
        dispatchOperatorFridayNoticeWithWindowsCredentials(f, gmail.fetcher)
      ).rejects.toThrow("FRIDAY_NOTICE_PREPARATION_FAILED");
      expect(gmail.sends()).toBe(0);
      const db = new DatabaseSync(
        join(f.outboxDirectory, "friday-notices.sqlite"),
        { readOnly: true }
      );
      try {
        expect(
          db
            .prepare("SELECT status FROM friday_notice WHERE key=?")
            .get(f.noticeKey)?.status
        ).toBe("pending");
      } finally {
        db.close();
      }
    });
  }
);
