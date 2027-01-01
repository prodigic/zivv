#!/usr/bin/env node
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import {
  parseGmailDesktopClient,
  authorizeGmailReadonly,
} from "../dist/lib/ingestion/gmail-oauth-desktop.js";
import { provisionWindowsGmailCredentials } from "../dist/lib/ingestion/windows-gmail-credentials.js";
try {
  const [mode, ...args] = process.argv.slice(2),
    options = new Map();
  if (!["--plan", "--authorize"].includes(mode) || args.length !== 6)
    throw Error();
  for (let i = 0; i < args.length; i += 2) {
    if (
      !["--client-file", "--credential-dir", "--account"].includes(args[i]) ||
      options.has(args[i]) ||
      !args[i + 1]
    )
      throw Error();
    options.set(args[i], args[i + 1]);
  }
  const file = options.get("--client-file"),
    directory = options.get("--credential-dir"),
    account = options.get("--account");
  if (
    !isAbsolute(file) ||
    !isAbsolute(directory) ||
    !/^[^\s@]+@[^\s@]+$/.test(account)
  )
    throw Error();
  if (mode === "--plan") {
    console.log(
      JSON.stringify({
        status: "owner-consent-required",
        clientFileExists: existsSync(file),
        credentialDirectoryExists: existsSync(directory),
        account,
        scope: "https://www.googleapis.com/auth/gmail.readonly",
        credentialsRead: false,
        network: false,
        provisioned: false,
      })
    );
  } else {
    if (process.platform !== "win32") throw Error();
    const stat = lstatSync(file);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.nlink !== 1 ||
      stat.size > 32768 ||
      file === directory
    )
      throw Error();
    const client = parseGmailDesktopClient(
      JSON.parse(readFileSync(resolve(file), "utf8"))
    );
    const result = await authorizeGmailReadonly({
      client,
      expectedAccountId: account,
      onAuthorizationUrl: (url) =>
        console.log(
          "Open in your system browser, then sign in and consent yourself: " +
            url
        ),
      persist: (credentials) =>
        provisionWindowsGmailCredentials(resolve(directory), credentials),
    });
    console.log(JSON.stringify(result));
  }
} catch {
  console.error(JSON.stringify({ error: "GMAIL_DESKTOP_SETUP_REFUSED" }));
  process.exitCode = 1;
}
