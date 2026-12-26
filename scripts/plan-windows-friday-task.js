#!/usr/bin/env node
import { lstatSync, realpathSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import {
  planFridayMailboxWakeFromConfig,
  readFridayWakeConfigFile,
} from "../dist/lib/ingestion/steve-gmail-friday-wake.js";

import { parseFridayReleaseConfig } from "../dist/lib/ingestion/friday-release-continuation.js";

const errorCode = "INVALID_WINDOWS_FRIDAY_TASK_PLAN";
const fields = [
  "nodeExecutable",
  "checkoutRoot",
  "privateConfigFile",
  "runAsSid",
  "startUtc",
  "repeatIntervalMinutes",
  "workerBudgetMs",
  "taskExecutionLimitMinutes",
];

function invalid() {
  throw Error(errorCode);
}

function physicalPath(path, directory = false) {
  if (typeof path !== "string" || !/^[a-z]:[\\/]/i.test(path)) return invalid();
  const normalized = resolve(path);
  const actual = realpathSync(normalized);
  const stat = lstatSync(normalized);
  if (
    actual.toLowerCase() !== normalized.toLowerCase() ||
    stat.isSymbolicLink() ||
    !(directory ? stat.isDirectory() : stat.isFile())
  )
    return invalid();
  return actual;
}

function xml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function quotedPath(path) {
  return '"' + path.replace(/\\+$/, "$&$&") + '"';
}

function plan(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    ![fields.length, fields.length + 1].includes(Object.keys(input).length) ||
    Object.keys(input).some((name) => ![...fields, "phase"].includes(name)) ||
    fields.some((name) => !Object.hasOwn(input, name)) ||
    (Object.hasOwn(input, "phase") &&
      !["wake", "continuation"].includes(input.phase))
  )
    return invalid();
  const {
    runAsSid,
    startUtc,
    repeatIntervalMinutes,
    workerBudgetMs,
    taskExecutionLimitMinutes,
  } = input;
  if (
    typeof startUtc !== "string" ||
    !Number.isFinite(Date.parse(startUtc)) ||
    new Date(startUtc).toISOString() !== startUtc
  )
    return invalid();
  if (
    typeof runAsSid !== "string" ||
    !/^S-1-\d{1,15}(?:-\d{1,10}){1,15}$/.test(runAsSid) ||
    !Number.isSafeInteger(repeatIntervalMinutes) ||
    repeatIntervalMinutes < 1 ||
    repeatIntervalMinutes > 44640 ||
    !Number.isSafeInteger(workerBudgetMs) ||
    workerBudgetMs < 1 ||
    workerBudgetMs > 600000 ||
    !Number.isSafeInteger(taskExecutionLimitMinutes) ||
    taskExecutionLimitMinutes <= workerBudgetMs / 60000
  )
    return invalid();

  const continuation = input.phase === "continuation";
  const node = physicalPath(input.nodeExecutable);
  const root = physicalPath(input.checkoutRoot, true);
  const config = physicalPath(input.privateConfigFile);
  if (basename(node).toLowerCase() !== "node.exe") return invalid();
  const entry = physicalPath(join(root, "scripts", "steve-gmail.js"));
  physicalPath(
    join(
      root,
      "dist",
      "lib",
      "ingestion",
      continuation
        ? "friday-release-supervised.js"
        : "steve-gmail-friday-wake.js"
    )
  );
  if (continuation)
    physicalPath(join(root, "scripts", "friday-release-worker.js"));
  const configBytes = readFridayWakeConfigFile(config);
  try {
    if (continuation) parseFridayReleaseConfig(configBytes);
    else planFridayMailboxWakeFromConfig(configBytes, Date.parse(startUtc));
  } finally {
    configBytes.fill(0);
  }

  const args = [
    quotedPath(entry),
    continuation ? "continue-loaded-friday" : "run-friday-wake",
    "--root",
    quotedPath(root),
    "--worker-budget-ms",
    String(workerBudgetMs),
    "--config-file",
    quotedPath(config),
  ].join(" ");

  return `<?xml version="1.0"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Triggers>
    <TimeTrigger>
      <Repetition><Interval>PT${repeatIntervalMinutes}M</Interval></Repetition>
      <StartBoundary>${startUtc.replace(".000Z", "Z")}</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="FridayOperator">
      <UserId>${runAsSid}</UserId>
      <LogonType>Password</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <StartWhenAvailable>true</StartWhenAvailable>
    <Enabled>false</Enabled>
    <ExecutionTimeLimit>PT${taskExecutionLimitMinutes}M</ExecutionTimeLimit>
  </Settings>
  <Actions Context="FridayOperator">
    <Exec>
      <Command>${xml(node)}</Command>
      <Arguments>${xml(args)}</Arguments>
      <WorkingDirectory>${xml(root)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

const chunks = [];
let bytes;
try {
  if (
    process.platform !== "win32" ||
    process.argv.length !== 2 ||
    process.stdin.isTTY
  )
    invalid();
  let length = 0;
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
    length += chunk.length;
    if (length > 16384) invalid();
  }
  bytes = Buffer.concat(chunks, length);
  const input = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  );
  process.stdout.write(plan(input));
} catch {
  process.stderr.write(JSON.stringify({ error: errorCode }) + "\n");
  process.exitCode = 1;
} finally {
  bytes?.fill(0);
  for (const chunk of chunks) chunk.fill(0);
}
