import { request } from "node:http";
import { expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import {
  authorizeGmailReadonly,
  GMAIL_READONLY_SCOPE,
  parseGmailDesktopClient,
} from "../../lib/ingestion/gmail-oauth-desktop.js";
const client = {
    clientId: "fixture.apps.googleusercontent.com",
    clientSecret: "fixture-secret",
  },
  account = "fixture@example.invalid";
const json = (v: unknown) => new Response(JSON.stringify(v));
function fixture(
  change:
    | "scope"
    | "refresh"
    | "account"
    | "oversize"
    | "storage"
    | "redirect"
    | "none" = "none"
) {
  const persist = vi.fn(() => {
    if (change === "storage") throw Error("private-detail");
  });
  const fetcher = vi.fn<typeof fetch>(async (address, init) => {
    if (String(address) === "https://oauth2.googleapis.com/token") {
      expect(init?.redirect).toBe("error");
      const b = init?.body as URLSearchParams;
      expect(b.get("grant_type")).toBe("authorization_code");
      expect(b.get("code")).toBe("fixture-code");
      expect(
        createHash("sha256").update(b.get("code_verifier")!).digest("base64url")
      ).toBe(challenge);
      const response = json({
        access_token:
          change === "oversize" ? "a".repeat(70000) : "fixture-access",
        refresh_token: change === "refresh" ? undefined : "fixture-refresh",
        token_type: "Bearer",
        scope:
          change === "scope"
            ? GMAIL_READONLY_SCOPE +
              " https://www.googleapis.com/auth/gmail.send"
            : GMAIL_READONLY_SCOPE,
      });
      if (change === "redirect")
        Object.defineProperty(response, "redirected", { value: true });
      return response;
    }
    expect(address).toBe(
      "https://gmail.googleapis.com/gmail/v1/users/me/profile"
    );
    expect(init?.redirect).toBe("error");
    return json({
      emailAddress: change === "account" ? "other@example.invalid" : account,
    });
  });
  let challenge = "",
    redirect = "";
  const onAuthorizationUrl = async (address: string) => {
    const u = new URL(address);
    expect(u.origin).toBe("https://accounts.google.com");
    expect(u.searchParams.get("scope")).toBe(GMAIL_READONLY_SCOPE);
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.has("client_secret")).toBe(false);
    challenge = u.searchParams.get("code_challenge")!;
    redirect = u.searchParams.get("redirect_uri")!;
    const callback = new URL(redirect);
    callback.search = new URLSearchParams({
      state: u.searchParams.get("state")!,
      code: "fixture-code",
    }).toString();
    expect((await fetch(callback)).status).toBe(200);
  };
  return { persist, fetcher, onAuthorizationUrl, getRedirect: () => redirect };
}
it("uses exact readonly scope/PKCE and verifies profile before storing", async () => {
  const f = fixture();
  expect(
    await authorizeGmailReadonly({ client, expectedAccountId: account, ...f })
  ).toEqual({ status: "credential-provisioned", accountId: account });
  expect(f.persist).toHaveBeenCalledExactlyOnceWith({
    ...client,
    refreshToken: "fixture-refresh",
  });
  expect(f.fetcher).toHaveBeenCalledTimes(2);
  await expect(fetch(f.getRedirect())).rejects.toThrow();
});
it.each([
  "scope",
  "refresh",
  "account",
  "oversize",
  "storage",
  "redirect",
] as const)("refuses %s and closes the callback", async (change) => {
  const f = fixture(change);
  await expect(
    authorizeGmailReadonly({ client, expectedAccountId: account, ...f })
  ).rejects.toThrow("GMAIL_DESKTOP_AUTH_REFUSED");
  expect(f.persist).toHaveBeenCalledTimes(change === "storage" ? 1 : 0);
  await expect(fetch(f.getRedirect())).rejects.toThrow();
});
it("ignores wrong state, then accepts one valid callback", async () => {
  const f = fixture();
  await authorizeGmailReadonly({
    client,
    expectedAccountId: account,
    ...f,
    onAuthorizationUrl: async (url) => {
      const u = new URL(url),
        bad = new URL(u.searchParams.get("redirect_uri")!);
      bad.search = new URLSearchParams({
        state: "wrong",
        code: "fixture-code",
      }).toString();
      expect((await fetch(bad)).status).toBe(400);
      await f.onAuthorizationUrl(url);
    },
  });
  expect(f.persist).toHaveBeenCalledTimes(1);
});
it("does not exchange or persist when the user denies consent", async () => {
  const persist = vi.fn(),
    fetcher = vi.fn<typeof fetch>();
  await expect(
    authorizeGmailReadonly({
      client,
      expectedAccountId: account,
      persist,
      fetcher,
      onAuthorizationUrl: async (url) => {
        const u = new URL(url),
          callback = new URL(u.searchParams.get("redirect_uri")!);
        callback.search = new URLSearchParams({
          state: u.searchParams.get("state")!,
          error: "access_denied",
        }).toString();
        await fetch(callback);
      },
    })
  ).rejects.toThrow("GMAIL_DESKTOP_AUTH_REFUSED");
  expect(fetcher).not.toHaveBeenCalled();
  expect(persist).not.toHaveBeenCalled();
});
it("times out without network or persistence", async () => {
  const persist = vi.fn(),
    fetcher = vi.fn<typeof fetch>();
  await expect(
    authorizeGmailReadonly({
      client,
      expectedAccountId: account,
      persist,
      fetcher,
      timeoutMs: 20,
      onAuthorizationUrl: () => undefined,
    })
  ).rejects.toThrow("GMAIL_DESKTOP_AUTH_REFUSED");
  expect(fetcher).not.toHaveBeenCalled();
  expect(persist).not.toHaveBeenCalled();
});
it("rejects web clients and ignores downloaded endpoint overrides", () => {
  expect(() =>
    parseGmailDesktopClient({ web: { client_id: client.clientId } })
  ).toThrow();
  expect(
    parseGmailDesktopClient({
      installed: {
        client_id: client.clientId,
        client_secret: client.clientSecret,
        token_uri: "https://invalid.example",
      },
    })
  ).toEqual(client);
});
it("actual CLI plan reads no client contents and creates no credential store", () => {
  const result = spawnSync(
    process.execPath,
    [
      resolve("scripts/setup-gmail-readonly.js"),
      "--plan",
      "--client-file",
      resolve(".cache/nonexistent-desktop-client.json"),
      "--credential-dir",
      resolve(".cache/nonexistent-credentials"),
      "--account",
      account,
    ],
    { encoding: "utf8", windowsHide: true, timeout: 10000 }
  );
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    clientFileExists: false,
    credentialDirectoryExists: false,
    credentialsRead: false,
    network: false,
    provisioned: false,
  });
});

it.each(["duplicate-state", "duplicate-code", "wrong-path"])(
  "refuses %s callback without consuming the valid session",
  async (kind) => {
    const f = fixture();
    await authorizeGmailReadonly({
      client,
      expectedAccountId: account,
      ...f,
      onAuthorizationUrl: async (address) => {
        const a = new URL(address),
          bad = new URL(a.searchParams.get("redirect_uri")!);
        bad.search = new URLSearchParams({
          state: a.searchParams.get("state")!,
          code: "fixture-code",
        }).toString();
        if (kind === "duplicate-state")
          bad.searchParams.append("state", a.searchParams.get("state")!);
        if (kind === "duplicate-code")
          bad.searchParams.append("code", "another");
        if (kind === "wrong-path") bad.pathname = "/other";
        expect((await fetch(bad)).status).toBe(
          kind === "wrong-path" ? 404 : 400
        );
        await f.onAuthorizationUrl(address);
      },
    });
    expect(f.persist).toHaveBeenCalledTimes(1);
  }
);
it("the consent deadline also closes a stuck UI callback", async () => {
  const persist = vi.fn();
  await expect(
    authorizeGmailReadonly({
      client,
      expectedAccountId: account,
      persist,
      timeoutMs: 20,
      onAuthorizationUrl: () => new Promise<void>(() => undefined),
    })
  ).rejects.toThrow("GMAIL_DESKTOP_AUTH_REFUSED");
  expect(persist).not.toHaveBeenCalled();
});

it("rejects a malformed raw request target while the valid session survives", async () => {
  const f = fixture();
  await authorizeGmailReadonly({
    client,
    expectedAccountId: account,
    ...f,
    onAuthorizationUrl: async (address) => {
      const a = new URL(address),
        redirect = new URL(a.searchParams.get("redirect_uri")!);
      const status = await new Promise<number>((resolve, reject) => {
        const r = request(
          {
            hostname: "127.0.0.1",
            port: redirect.port,
            method: "GET",
            path: "http://%/",
            headers: { Host: redirect.host },
          },
          (response) => {
            response.resume();
            response.on("end", () => resolve(response.statusCode!));
          }
        );
        r.on("error", reject);
        r.end();
      });
      expect(status).toBe(400);
      await f.onAuthorizationUrl(address);
    },
  });
  expect(f.persist).toHaveBeenCalledTimes(1);
});
