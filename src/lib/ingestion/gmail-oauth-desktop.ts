import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

export const GMAIL_READONLY_SCOPE =
  "https://www.googleapis.com/auth/gmail.readonly";
export interface GmailDesktopClient {
  clientId: string;
  clientSecret?: string;
}
export interface GmailDesktopCredentials extends GmailDesktopClient {
  refreshToken: string;
}
const fail = (): never => {
  throw Error("GMAIL_DESKTOP_AUTH_REFUSED");
};
function text(value: unknown, max = 4096): string {
  if (
    typeof value !== "string" ||
    !value.length ||
    value.length > max ||
    !/^[\x21-\x7e]+$/.test(value)
  )
    return fail();
  return value;
}
/** Accept downloaded Desktop client data; endpoint fields never select a destination. */
export function parseGmailDesktopClient(value: unknown): GmailDesktopClient {
  if (!value || typeof value !== "object" || !("installed" in value))
    return fail();
  const installed = value.installed as Record<string, unknown>;
  if (!installed || typeof installed !== "object" || Array.isArray(installed))
    return fail();
  const clientId = text(installed.client_id);
  if (!clientId.endsWith(".apps.googleusercontent.com")) return fail();
  return {
    clientId,
    ...(installed.client_secret === undefined
      ? {}
      : { clientSecret: text(installed.client_secret) }),
  };
}
async function boundedJson(
  response: Response
): Promise<Record<string, unknown>> {
  if (!response.ok || response.redirected || !response.body) {
    await response.body?.cancel();
    return fail();
  }
  const reader = response.body.getReader();
  let size = 0;
  const parts: Uint8Array[] = [];
  try {
    for (;;) {
      const p = await reader.read();
      if (p.done) break;
      size += p.value.length;
      if (size > 65536) return fail();
      parts.push(p.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const value: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts))
  );
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail();
  return value as Record<string, unknown>;
}
/** User-mediated Google Desktop consent. No mail fetch, grant initiation or storage occurs on import. */
export async function authorizeGmailReadonly(input: {
  client: GmailDesktopClient;
  expectedAccountId: string;
  onAuthorizationUrl: (url: string) => void | Promise<void>;
  persist: (credentials: GmailDesktopCredentials) => void | Promise<void>;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): Promise<{ status: "credential-provisioned"; accountId: string }> {
  const clientId = text(input.client.clientId);
  const clientSecret =
    input.client.clientSecret === undefined
      ? undefined
      : text(input.client.clientSecret);
  if (
    !clientId.endsWith(".apps.googleusercontent.com") ||
    !/^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+$/u.test(input.expectedAccountId)
  )
    return fail();
  const timeout = input.timeoutMs ?? 600000;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 600000)
    return fail();
  const signal = AbortSignal.timeout(timeout),
    verifier = randomBytes(32).toString("base64url"),
    state = randomBytes(32).toString("base64url");
  let settle: (code: string) => void = () => undefined,
    refuse: () => void = () => undefined,
    accepted = false;
  const codePromise = new Promise<string>((resolve, reject) => {
    settle = resolve;
    refuse = () => reject(Error("GMAIL_DESKTOP_AUTH_REFUSED"));
  });
  // Attach rejection handling before user callbacks or the listener can reject.
  void codePromise.catch(() => undefined);
  let origin = "";
  const server = createServer({ maxHeaderSize: 8192 }, (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    const reject = () => {
      response.writeHead(400);
      response.end("Request refused.");
    };
    if (
      accepted ||
      request.method !== "GET" ||
      request.socket.remoteAddress !== "127.0.0.1" ||
      request.headers.host !== new URL(origin).host ||
      (request.url?.length ?? 0) > 8192
    )
      return reject();
    let url: URL;
    try {
      if (!request.url?.startsWith("/") || request.url.startsWith("//"))
        return reject();
      url = new URL(request.url, origin);
      if (url.origin !== origin) return reject();
    } catch {
      return reject();
    }
    if (url.pathname !== "/oauth2/callback") {
      response.writeHead(404);
      response.end();
      return;
    }
    const observed = url.searchParams.get("state") ?? "";
    if (
      url.searchParams.getAll("state").length !== 1 ||
      Buffer.byteLength(observed) !== Buffer.byteLength(state) ||
      !timingSafeEqual(Buffer.from(observed), Buffer.from(state))
    )
      return reject();
    if (url.searchParams.has("error")) {
      accepted = true;
      reject();
      refuse();
      return;
    }
    const code = url.searchParams.get("code");
    if (
      url.searchParams.getAll("code").length !== 1 ||
      !code ||
      code.length > 4096 ||
      !/^[\x21-\x7e]+$/.test(code)
    )
      return reject();
    accepted = true;
    response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Authorization received. Return to Zivv setup.");
    settle(code);
  });
  const abort = () => {
    refuse();
    server.closeAllConnections();
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") return fail();
    origin = "http://127.0.0.1:" + address.port;
    const redirect = origin + "/oauth2/callback";
    const authorization = new URL(
      "https://accounts.google.com/o/oauth2/v2/auth"
    );
    authorization.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirect,
      response_type: "code",
      scope: GMAIL_READONLY_SCOPE,
      access_type: "offline",
      prompt: "consent",
      login_hint: input.expectedAccountId,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    }).toString();
    void Promise.resolve()
      .then(() => input.onAuthorizationUrl(authorization.href))
      .catch(refuse);
    const code = await codePromise;
    if (signal.aborted) return fail();
    const fetcher = input.fetcher ?? fetch;
    const body = new URLSearchParams({
      client_id: clientId,
      code,
      code_verifier: verifier,
      redirect_uri: redirect,
      grant_type: "authorization_code",
      ...(clientSecret ? { client_secret: clientSecret } : {}),
    });
    const token = await boundedJson(
      await fetcher("https://oauth2.googleapis.com/token", {
        method: "POST",
        body,
        redirect: "error",
        signal,
      })
    );
    if (token.scope !== GMAIL_READONLY_SCOPE || token.token_type !== "Bearer")
      return fail();
    const accessToken = text(token.access_token),
      refreshToken = text(token.refresh_token);
    const profile = await boundedJson(
      await fetcher("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
        headers: { Authorization: "Bearer " + accessToken },
        redirect: "error",
        signal,
      })
    );
    if (
      typeof profile.emailAddress !== "string" ||
      profile.emailAddress.toLowerCase() !==
        input.expectedAccountId.toLowerCase() ||
      signal.aborted
    )
      return fail();
    await input.persist({
      clientId,
      ...(clientSecret ? { clientSecret } : {}),
      refreshToken,
    });
    return {
      status: "credential-provisioned",
      accountId: input.expectedAccountId,
    };
  } catch {
    return fail();
  } finally {
    signal.removeEventListener("abort", abort);
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
