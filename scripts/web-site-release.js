#!/usr/bin/env node
import { readFileSync, lstatSync, readdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import { chromium } from "playwright";
import { WeeklyRunJournal } from "../dist/lib/ingestion/weekly-run-journal.js";
import { projectLedgerLocation } from "../dist/lib/ingestion/store-location.js";
import { resolvePrivateCandidateDirectory } from "../dist/lib/ingestion/private-artifacts.js";
import {
  freezeSteveWebEdition,
  readWebReleaseFile,
} from "../dist/lib/ingestion/web-site-edition.js";
import {
  acknowledgeSteveWebSite,
  webReleaseInventory,
} from "../dist/lib/ingestion/web-site-ack.js";
import { verifyReleaseBrowser } from "../dist/lib/ingestion/release-browser.js";
let journal, lease;
try {
  const [command, ...args] = process.argv.slice(2),
    options = {};
  const allowed =
    command === "freeze"
      ? ["--root", "--admission", "--manifest-sha256"]
      : command === "ack"
        ? ["--root", "--binding", "--site", "--prior", "--browser-executable"]
        : [];
  if (!allowed.length) throw Error("INVALID_WEB_RELEASE_ARGUMENTS");
  for (let i = 0; i < args.length; i += 2) {
    if (!allowed.includes(args[i]) || !args[i + 1] || options[args[i]])
      throw Error("INVALID_WEB_RELEASE_ARGUMENTS");
    options[args[i]] = args[i + 1];
  }
  if (allowed.some((x) => !options[x]))
    throw Error("INVALID_WEB_RELEASE_ARGUMENTS");
  const root = resolve(options["--root"]),
    location = projectLedgerLocation(root);
  if (location.backend !== "sqlite") throw Error("SHARED_SQLITE_REQUIRED");
  let decision, binding, files, priorFiles;
  if (command === "freeze") {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(options["--admission"]) ||
      !/^[a-f0-9]{64}$/.test(options["--manifest-sha256"])
    )
      throw Error("INVALID_WEB_RELEASE_ARGUMENTS");
    const bytes = readWebReleaseFile(
      join(
        root,
        "data/web-source-admissions",
        options["--admission"] + ".json"
      ),
      65536
    );
    if (
      createHash("sha256").update(bytes).digest("hex") !==
      options["--manifest-sha256"]
    )
      throw Error("WEB_ADMISSION_MANIFEST_CHANGED");
    decision = JSON.parse(bytes);
  } else {
    const privatePath = (file) => {
      const path = resolve(file);
      if (resolvePrivateCandidateDirectory(path) !== path)
        throw Error("UNSAFE_WEB_RELEASE_INPUT");
      return path;
    };
    binding = JSON.parse(
      readWebReleaseFile(privatePath(options["--binding"]), 65536)
    );
    const collect = (path) => {
      path = privatePath(path);
      const map = new Map();
      let total = 0;
      const walk = (dir, prefix = "") => {
        const stat = lstatSync(dir);
        if (!stat.isDirectory() || stat.isSymbolicLink())
          throw Error("UNSAFE_WEB_RELEASE_INPUT");
        for (const name of readdirSync(dir)) {
          const relative = prefix + name,
            full = join(dir, name),
            stat = lstatSync(full);
          if (stat.isDirectory() && !stat.isSymbolicLink())
            walk(full, relative + "/");
          else {
            const bytes = readWebReleaseFile(full, 32 * 1024 * 1024);
            total += bytes.length;
            if (total > 128 * 1024 * 1024 || map.size >= 5000)
              throw Error("WEB_RELEASE_LIMIT");
            map.set(relative, bytes);
          }
        }
      };
      walk(path);
      webReleaseInventory(map);
      return map;
    };
    files = collect(options["--site"]);
    priorFiles = collect(options["--prior"]);
  }
  journal = new WeeklyRunJournal(location.directory);
  lease = journal.acquire("prodigic/zivv/production", 600000);
  const result = await journal.guardOperation(lease, () =>
    command === "freeze"
      ? freezeSteveWebEdition(root, decision)
      : acknowledgeSteveWebSite(
          { root, binding, files, priorFiles },
          {
            browser: (input) =>
              verifyReleaseBrowser(input, {
                launchBrowser: () =>
                  chromium.launch({
                    headless: true,
                    executablePath: resolve(options["--browser-executable"]),
                  }),
              }),
          }
        )
  );
  console.log(JSON.stringify(result));
} catch (error) {
  const code =
    error instanceof Error && /^[A-Z][A-Z0-9_]{2,95}$/.test(error.message)
      ? error.message
      : "WEB_SITE_RELEASE_STOPPED";
  console.error(JSON.stringify({ error: code }));
  process.exitCode = 1;
} finally {
  if (journal) {
    try {
      if (lease) journal.release(lease);
    } finally {
      journal.close();
    }
  }
}
