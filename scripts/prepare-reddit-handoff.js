import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { loadBackupKey } from "../dist/lib/ingestion/encrypted-backup.js";
import { resolvePrivateCandidateDirectory } from "../dist/lib/ingestion/private-artifacts.js";
import { PROMOTION_DESTINATIONS } from "../dist/lib/ingestion/promotion-control.js";
import { readPublishableCandidate } from "../dist/lib/ingestion/reviewed-candidate.js";

const routes = [
  {
    slug: "sfmusic",
    subreddit: "r/SFMusic",
    title: "sfmusic",
    area: "SF & Nearby",
    url: "https://list.sturgis.me/?region=sf",
  },
  {
    slug: "bay-area",
    subreddit: "r/bayarea",
    title: "Bay Area",
    area: "Bay Area",
    url: "https://list.sturgis.me/",
  },
];
const credit =
  "-- event data sourced from Steve's List at https://www.stevelist.com/";
const mime = {
  css: "text/css",
  html: "text/html",
  js: "application/javascript",
  json: "application/json",
  svg: "image/svg+xml",
  png: "image/png",
  woff2: "font/woff2",
};

function editionLabel(edition) {
  assert.match(edition, /^\d{4}-\d{2}-\d{2}$/u);
  const noon = new Date(edition + "T12:00:00Z");
  assert.equal(noon.toISOString().slice(0, 10), edition);
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeZone: "America/Los_Angeles",
  }).format(noon);
}

export function verifyRedditDraft(slug, edition, markdown, copied) {
  const region = routes.find((route) => route.slug === slug);
  assert(region, "Unknown Reddit newsletter route");
  assert.equal(copied, markdown, "Raw and Copy for Reddit disagree");
  const heading = `${region.title} Shows — Week of ${editionLabel(edition)}`;
  const lines = markdown.trimEnd().split("\n");
  assert.equal(lines[0], "## " + heading, "Incorrect Reddit edition or region");
  assert.deepEqual(
    lines.filter((line) => /^###\s/u.test(line)),
    [
      `### 🏠 Local Acts Playing ${region.area} This Week`,
      "### ✦ Recently added shows",
    ],
    "Reddit drafts must have only the local acts and recently added sections"
  );
  if (slug === "sfmusic") {
    assert.deepEqual(
      lines.filter((line) => /^####\s/u.test(line)),
      [
        "#### San Francisco Events",
        "#### Nearby Events",
        "#### San Francisco Events",
        "#### Nearby Events",
      ]
    );
  }
  assert.deepEqual(lines.slice(-3), [
    credit,
    "",
    `[This week’s shows on The List](${region.url})`,
  ]);
  return { subreddit: region.subreddit, heading, markdown };
}

export async function prepareRedditHandoff({
  directory,
  operatorDirectory,
  candidateId,
  sourceCommit,
  edition,
  now = Date.now(),
  launch = () => chromium.launch({ headless: true }),
}) {
  editionLabel(edition);
  assert.match(
    candidateId,
    /^[a-f0-9]{64}$/u,
    "Supply the trusted preview candidate ID"
  );
  assert.match(
    sourceCommit,
    /^[a-f0-9]{40}$/u,
    "Supply the trusted source commit"
  );
  const start = performance.now();
  const { basePath } = PROMOTION_DESTINATIONS.preview;
  const { candidate, publicFiles } = await readPublishableCandidate({
    directory,
    recoveryKey: loadBackupKey(operatorDirectory),
    expectedCandidateId: candidateId,
    expectedSourceCommit: sourceCommit,
    purpose: "preview",
    basePath,
  });
  assert.equal(candidate.editionId, edition, "Wrong frozen edition");
  assert(now >= candidate.cutoffEpochMs, "Edition cutoff is in the future");
  const verifiedAt = performance.now();
  const posts = await renderRedditDrafts({ publicFiles, edition, now, launch });
  return {
    edition,
    candidateId: candidate.candidateId,
    sourceCommit: candidate.sourceCommit,
    datasetVersion: candidate.datasetVersion,
    readyAt: new Date().toISOString(),
    timingMs: {
      verifyCandidate: Math.round(verifiedAt - start),
      renderAndCheckBoth: Math.round(performance.now() - verifiedAt),
    },
    posts,
  };
}

// Production calls this only with verified candidate bytes. The offline smoke
// test also renders the checked-in historical export without a private key.
export async function renderRedditDrafts({
  publicFiles,
  edition,
  now,
  launch,
}) {
  const { liveUrl, basePath } = PROMOTION_DESTINATIONS.preview;
  const browser = await launch();
  try {
    const context = await browser.newContext({
      serviceWorkers: "block",
      timezoneId: "America/Los_Angeles",
    });
    const origin = new URL(liveUrl).origin;
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (
        url.origin !== origin ||
        request.method() !== "GET" ||
        !url.pathname.startsWith(basePath)
      ) {
        await route.abort();
        return;
      }
      const path = url.pathname.slice(basePath.length);
      const newsletter = routes.some(
        ({ slug }) => path === "newsletter/" + slug
      );
      const filename =
        request.isNavigationRequest() && newsletter ? "index.html" : path;
      const bytes = publicFiles.get(filename);
      await route.fulfill({
        status: bytes ? 200 : 404,
        contentType:
          mime[filename.split(".").at(-1)] ?? "application/octet-stream",
        body: bytes ?? "Not in the sealed preview",
      });
    });
    await context.addInitScript((renderTime) => {
      Date.now = () => renderTime;
      Object.defineProperty(navigator.clipboard, "writeText", {
        value: async (value) => {
          window.__zivvCopiedMarkdown = value;
        },
      });
    }, now);
    return await Promise.all(
      routes.map(async ({ slug }) => {
        const page = await context.newPage();
        page.setDefaultTimeout(20_000);
        await page.goto(new URL("newsletter/" + slug, liveUrl).href, {
          waitUntil: "domcontentloaded",
          timeout: 20_000,
        });
        await page.getByRole("button", { name: /^raw$/i }).click();
        const markdown = await page.locator("main textarea").inputValue();
        await page
          .getByRole("button", { name: "Copy for Reddit", exact: true })
          .click();
        return verifyRedditDraft(
          slug,
          edition,
          markdown,
          await page.evaluate(() => window.__zivvCopiedMarkdown)
        );
      })
    );
  } finally {
    await browser.close();
  }
}

async function main() {
  const { values } = parseArgs({
    options: Object.fromEntries(
      [
        "bundle",
        "operator",
        "candidate",
        "source",
        "edition",
        "out",
        "chromium-path",
      ].map((key) => [key, { type: "string" }])
    ),
  });
  assert(
    values.bundle &&
      values.operator &&
      values.out &&
      [values.bundle, values.operator, values.out].every(isAbsolute),
    "Supply absolute --bundle, --operator, and --out paths. Use a private output directory."
  );
  const output = join(
    resolvePrivateCandidateDirectory(dirname(values.out)),
    basename(values.out)
  );
  assert(
    !values["chromium-path"] || isAbsolute(values["chromium-path"]),
    "Chromium path must be absolute"
  );
  const result = await prepareRedditHandoff({
    directory: values.bundle,
    operatorDirectory: values.operator,
    candidateId: values.candidate,
    sourceCommit: values.source,
    edition: values.edition,
    launch: values["chromium-path"]
      ? () =>
          chromium.launch({
            headless: true,
            executablePath: values["chromium-path"],
          })
      : undefined,
  });
  await writeFile(output, JSON.stringify(result, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  console.log(
    JSON.stringify({ edition: result.edition, timingMs: result.timingMs })
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
