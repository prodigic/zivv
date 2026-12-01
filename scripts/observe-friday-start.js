#!/usr/bin/env node
import { createPrivateKey } from "node:crypto";
import { collectSignedFridayWatchdogObservation } from "../dist/lib/ingestion/friday-independent-watchdog.js";
import { createFridayStartRegistryReader } from "../dist/lib/ingestion/friday-watchdog-registry.js";

const fields = [
  ["editionId", "string"],
  ["expectedStartEpochMs", "number"],
  ["endpoint", "string"],
  ["accessToken", "string"],
  ["signerPkcs8Base64", "string"],
];

const chunks = [];
let bytes;
let privateKeyBytes;
try {
  if (process.argv.length !== 2 || process.stdin.isTTY) throw Error();
  let length = 0;
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
    length += chunk.length;
    if (length > 16384) throw Error();
  }
  bytes = Buffer.concat(chunks, length);
  const input = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  );
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== fields.length ||
    fields.some(
      ([name, type]) =>
        !Object.hasOwn(input, name) || typeof input[name] !== type
    )
  )
    throw Error();

  const {
    editionId,
    expectedStartEpochMs,
    endpoint,
    accessToken,
    signerPkcs8Base64,
  } = input;
  privateKeyBytes = Buffer.from(signerPkcs8Base64, "base64");
  if (
    privateKeyBytes.length === 0 ||
    privateKeyBytes.length > 128 ||
    privateKeyBytes.toString("base64") !== signerPkcs8Base64
  )
    throw Error();
  const signer = createPrivateKey({
    key: privateKeyBytes,
    format: "der",
    type: "pkcs8",
  });
  privateKeyBytes.fill(0);

  const report = await collectSignedFridayWatchdogObservation({
    editionId,
    expectedStartEpochMs,
    signer,
    readRegistry: createFridayStartRegistryReader({ endpoint, accessToken }),
  });
  process.stdout.write(report);
} catch {
  process.stderr.write('{"error":"FRIDAY_WATCHDOG_OBSERVATION_CANNOT_SIGN"}\n');
  process.exitCode = 1;
} finally {
  privateKeyBytes?.fill(0);
  bytes?.fill(0);
  for (const chunk of chunks) chunk.fill(0);
}
