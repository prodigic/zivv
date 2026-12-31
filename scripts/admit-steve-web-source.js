#!/usr/bin/env node
import { readFileSync, lstatSync } from "node:fs";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import { WeeklyRunJournal } from "../dist/lib/ingestion/weekly-run-journal.js";
import { projectLedgerLocation } from "../dist/lib/ingestion/store-location.js";
import { resolvePrivateCandidateDirectory } from "../dist/lib/ingestion/private-artifacts.js";
import {
  admitReviewedSteveWebSource,
  verifySteveWebAdmission,
} from "../dist/lib/ingestion/steve-web-admission.js";
const allowed = [
  "--root",
  "--admission",
  "--source",
  "--batch",
  "--manifest-sha256",
];
let journal, lease;
try {
  const args = process.argv.slice(2),
    options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!allowed.includes(args[i]) || !args[i + 1] || options[args[i]])
      throw Error("INVALID_WEB_ADMISSION_ARGUMENTS");
    options[args[i]] = args[i + 1];
  }
  if (
    allowed.some((k) => !options[k]) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(options["--admission"]) ||
    !/^[a-f0-9]{64}$/.test(options["--manifest-sha256"])
  )
    throw Error("INVALID_WEB_ADMISSION_ARGUMENTS");
  const root = resolve(options["--root"]);
  const stable = (file, limit, privateFile) => {
    const path = resolve(file);
    if (privateFile && resolvePrivateCandidateDirectory(path) !== path)
      throw Error("UNSAFE_WEB_ADMISSION_INPUT");
    const before = lstatSync(path, { bigint: true });
    if (
      !before.isFile() ||
      before.isSymbolicLink() ||
      before.nlink !== 1n ||
      before.size > BigInt(limit)
    )
      throw Error("UNSAFE_WEB_ADMISSION_INPUT");
    const bytes = readFileSync(path),
      after = lstatSync(path, { bigint: true });
    if (
      before.ino !== after.ino ||
      before.dev !== after.dev ||
      before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs ||
      before.ctimeNs !== after.ctimeNs ||
      bytes.length !== Number(before.size)
    )
      throw Error("WEB_ADMISSION_INPUT_CHANGED");
    return bytes;
  };
  const manifest = stable(
    join(root, "data/web-source-admissions", options["--admission"] + ".json"),
    65536,
    false
  );
  if (
    createHash("sha256").update(manifest).digest("hex") !==
    options["--manifest-sha256"]
  )
    throw Error("WEB_ADMISSION_MANIFEST_CHANGED");
  const source = stable(options["--source"], 2 * 1024 * 1024, true),
    batch = stable(options["--batch"], 16 * 1024 * 1024, true),
    decision = JSON.parse(manifest);
  verifySteveWebAdmission(source, batch, decision);
  const location = projectLedgerLocation(root);
  if (location.backend !== "sqlite") throw Error("SHARED_SQLITE_REQUIRED");
  journal = new WeeklyRunJournal(location.directory);
  lease = journal.acquire("prodigic/zivv/production");
  const receipt = await journal.guardOperation(lease, () =>
    admitReviewedSteveWebSource(root, source, batch, decision)
  );
  console.log(JSON.stringify(receipt));
} catch (error) {
  const code =
    error instanceof Error && /^[A-Z][A-Z0-9_]{2,95}$/.test(error.message)
      ? error.message
      : "STEVE_WEB_ADMISSION_STOPPED";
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
