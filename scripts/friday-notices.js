#!/usr/bin/env node
import {
  initializeOperatorFridayNoticeOutbox,
  recordOperatorFridayRunAttention,
} from "../dist/lib/ingestion/friday-operator-stage-notices.js";

const badInput = "INVALID_FRIDAY_NOTICE_INPUT";
const chunks = [];
let bytes;
try {
  const [command, ...args] = process.argv.slice(2);
  const initialize = command === "initialize-outbox";
  if (
    args.length ||
    process.stdin.isTTY ||
    (!initialize && command !== "record-run-attention")
  )
    throw Error(badInput);
  let size = 0;
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > 16384) throw Error(badInput);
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
  const fields = initialize
    ? ["outboxDirectory"]
    : ["checkoutRoot", "outboxDirectory", "editionId", "runId"];
  if (
    !config ||
    typeof config !== "object" ||
    Array.isArray(config) ||
    Object.keys(config).length !== fields.length ||
    fields.some(
      (field) =>
        !Object.hasOwn(config, field) || typeof config[field] !== "string"
    )
  )
    throw Error(badInput);
  const report = initialize
    ? initializeOperatorFridayNoticeOutbox(config.outboxDirectory)
    : recordOperatorFridayRunAttention(config);
  process.stdout.write(JSON.stringify(report) + "\n");
} catch (error) {
  const code =
    error instanceof Error && error.message === badInput
      ? badInput
      : "FRIDAY_OPERATOR_NOTICE_UNVERIFIED";
  process.stderr.write(JSON.stringify({ error: code }) + "\n");
  process.exitCode = 1;
} finally {
  bytes?.fill(0);
  for (const chunk of chunks) chunk.fill(0);
}
