import { expect, it, vi } from "vitest";
import { createFridayNoticeAccessTokenProvider } from "../../lib/ingestion/gmail-oauth-refresh.js";

const readonly = "https://www.googleapis.com/auth/gmail.readonly";
const send = "https://www.googleapis.com/auth/gmail.send";
const credentials = {
  clientId: "fixture.apps.googleusercontent.com",
  clientSecret: "fixture-client-secret",
  refreshToken: "fixture-refresh-secret",
};
function response(scope?: unknown) {
  return new Response(
    JSON.stringify({
      access_token: "fixture-access-secret",
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: "fixture-rotated-secret",
      ...(scope === undefined ? {} : { scope }),
    })
  );
}

it.each([`${send} ${readonly}`, `${readonly} ${send}`])(
  "accepts only the notice grant and persists rotation before yielding access",
  async (scope) => {
    let saved = false;
    const persistRefreshToken = vi.fn(async (token: string) => {
      expect(token).toBe("fixture-rotated-secret");
      saved = true;
    });
    const fetcher = vi.fn<typeof fetch>(async (url, options) => {
      expect(url).toBe("https://oauth2.googleapis.com/token");
      expect(options).toMatchObject({ method: "POST", redirect: "error" });
      expect(options?.signal).toBeInstanceOf(AbortSignal);
      expect(
        Object.fromEntries(new URLSearchParams(String(options?.body)))
      ).toEqual({
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        refresh_token: credentials.refreshToken,
        grant_type: "refresh_token",
      });
      return response(scope);
    });
    const getToken = createFridayNoticeAccessTokenProvider({
      ...credentials,
      persistRefreshToken,
      fetcher,
    });
    expect(await getToken()).toBe("fixture-access-secret");
    expect(saved).toBe(true);
    expect(persistRefreshToken).toHaveBeenCalledTimes(1);
    expect(await getToken()).toBe("fixture-access-secret");
    expect(fetcher).toHaveBeenCalledTimes(1);
  }
);

it.each([
  undefined,
  "",
  readonly,
  send,
  `${readonly} ${send} https://mail.google.com/`,
  `${readonly} ${send} ${send}`,
  `${readonly}\n${send}`,
  42,
  null,
])(
  "refuses missing, insufficient, broader or malformed scope %j before rotation",
  async (scope) => {
    const persistRefreshToken = vi.fn(async () => {});
    const getToken = createFridayNoticeAccessTokenProvider({
      ...credentials,
      persistRefreshToken,
      fetcher: async () => response(scope),
    });
    await expect(getToken()).rejects.toThrow("GMAIL_NOTICE_SCOPE_REQUIRED");
    expect(persistRefreshToken).not.toHaveBeenCalled();
  }
);
