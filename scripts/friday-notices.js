#!/usr/bin/env node
import { createPublicKey } from "node:crypto";
import { isAbsolute } from "node:path";
import {
  dispatchOperatorFridayNoticeWithWindowsCredentials,
  initializeOperatorFridayNoticeOutbox,
  listOperatorFridayNotices,
  operatorFridayNoticeErrorCode,
  recordOperatorFridayRunAttention,
  recordOperatorFridayWatchdog,
} from "../dist/lib/ingestion/friday-operator-stage-notices.js";
import { provisionWindowsFridayNoticeCredentials } from "../dist/lib/ingestion/windows-gmail-credentials.js";

const badInput = "INVALID_FRIDAY_NOTICE_INPUT";
const provisionCommand = "provision-notice-credentials";
const fields = new Map([
  ["initialize-outbox", { outboxDirectory: "string" }],
  [
    "list-unresolved",
    { outboxDirectory: "string", editionId: "string", afterKey: "string" },
  ],
  [
    provisionCommand,
    {
      credentialDirectory: "string",
      clientId: "string",
      refreshToken: "string",
    },
  ],
  [
    "record-run-attention",
    {
      checkoutRoot: "string",
      outboxDirectory: "string",
      editionId: "string",
      runId: "string",
    },
  ],
  [
    "record-watchdog",
    {
      outboxDirectory: "string",
      editionId: "string",
      expectedStartEpochMs: "number",
      maxEvidenceAgeMs: "number",
      publicKeySpkiBase64: "string",
      observationBase64: "string",
    },
  ],
  [
    "dispatch-notice",
    {
      outboxDirectory: "string",
      credentialDirectory: "string",
      noticeKey: "string",
      expectedAccountId: "string",
      recipient: "string",
    },
  ],
]);

function decodeBase64(text, limit) {
  const decoded = Buffer.from(text, "base64");
  if (
    decoded.length === 0 ||
    decoded.length > limit ||
    decoded.toString("base64") !== text
  )
    throw Error(badInput);
  return decoded;
}

function runNoticeCommand(command, config) {
  switch (command) {
    case provisionCommand: {
      const { credentialDirectory, ...credentials } = config;
      if (!isAbsolute(credentialDirectory)) throw Error(badInput);
      provisionWindowsFridayNoticeCredentials(credentialDirectory, credentials);
      return { status: "notice-credential-provisioned" };
    }
    case "initialize-outbox":
      return initializeOperatorFridayNoticeOutbox(config.outboxDirectory);
    case "record-run-attention":
      return recordOperatorFridayRunAttention(config);
    case "record-watchdog": {
      const { publicKeySpkiBase64, observationBase64, ...target } = config;
      const bytes = decodeBase64(observationBase64, 4096);
      try {
        const publicKey = createPublicKey({
          key: decodeBase64(publicKeySpkiBase64, 128),
          type: "spki",
          format: "der",
        });
        return recordOperatorFridayWatchdog({ ...target, publicKey, bytes });
      } finally {
        bytes.fill(0);
      }
    }
    case "list-unresolved":
      return listOperatorFridayNotices(config);
    case "dispatch-notice":
      return dispatchOperatorFridayNoticeWithWindowsCredentials(config);
    default:
      throw Error(badInput);
  }
}

const chunks = [];
let bytes;
try {
  const [command, ...args] = process.argv.slice(2);
  const shape = fields.get(command);
  if (args.length || process.stdin.isTTY || !shape) throw Error(badInput);
  const limit = command === provisionCommand ? 32768 : 16384;
  let size = 0;
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > limit) throw Error(badInput);
  }
  bytes = Buffer.concat(chunks, size);
  let config;
  try {
    config = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    );
  } catch {
    throw Error(badInput);
  }
  if (!config || typeof config !== "object" || Array.isArray(config))
    throw Error(badInput);
  const expected = Object.entries(
    command === provisionCommand && Object.hasOwn(config, "clientSecret")
      ? { ...shape, clientSecret: "string" }
      : shape
  );
  if (
    Object.keys(config).length !== expected.length ||
    expected.some(
      ([field, type]) =>
        !Object.hasOwn(config, field) || typeof config[field] !== type
    )
  )
    throw Error(badInput);
  const report = await runNoticeCommand(command, config);
  process.stdout.write(JSON.stringify(report) + "\n");
} catch (error) {
  const code =
    error instanceof Error && error.message === badInput
      ? badInput
      : operatorFridayNoticeErrorCode(error);
  process.stderr.write(JSON.stringify({ error: code }) + "\n");
  process.exitCode = 1;
} finally {
  bytes?.fill(0);
  for (const chunk of chunks) chunk.fill(0);
}
