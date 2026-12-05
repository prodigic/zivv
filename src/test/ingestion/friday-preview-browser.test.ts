import { chromium, type BrowserContext } from "playwright";
import { expect, it } from "vitest";
import { loadBackupKey } from "../../lib/ingestion/encrypted-backup.js";
import { readPublishableCandidate } from "../../lib/ingestion/reviewed-candidate.js";
import {
  buildReleaseBrowserPlan,
  verifyReleaseBrowser,
} from "../../lib/ingestion/release-browser.js";
import { PROMOTION_DESTINATIONS } from "../../lib/ingestion/promotion-control.js";

const { liveUrl, basePath } = PROMOTION_DESTINATIONS.preview;
const { origin } = new URL(liveUrl);
const mime: Record<string, string> = {
  css: "text/css",
  html: "text/html",
  js: "application/javascript",
  json: "application/json",
  png: "image/png",
  svg: "image/svg+xml",
  woff2: "font/woff2",
};

async function serveExactPreview(
  context: BrowserContext,
  files: ReadonlyMap<string, Buffer>,
  now: number
) {
  await context.addInitScript((time) => {
    Date.now = () => time;
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: async (text: string) => {
        document.documentElement.dataset.copiedMarkdown = text;
      },
    });
  }, now);
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (
      url.origin !== origin ||
      !url.pathname.startsWith(basePath) ||
      route.request().method() !== "GET"
    ) {
      await route.abort();
      return;
    }
    const path = url.pathname.slice(basePath.length);
    const file = files.has(path)
      ? path
      : route.request().isNavigationRequest()
        ? "index.html"
        : path;
    const bytes = files.get(file);
    await route.fulfill({
      status: bytes ? 200 : 404,
      contentType:
        mime[file.split(".").at(-1) ?? ""] ?? "application/octet-stream",
      body: bytes ?? "missing",
    });
  });
}

it.runIf(Boolean(process.env.ZIVV_RELEASE_PREVIEW_BUNDLE))(
  "verifies the sealed Friday preview and both Markdown newsletters in Chromium",
  async () => {
    const {
      ZIVV_RELEASE_PREVIEW_BUNDLE: directory,
      ZIVV_RELEASE_PREVIEW_OPERATOR: operator,
      ZIVV_RELEASE_PREVIEW_CANDIDATE: expectedCandidateId,
      ZIVV_RELEASE_PREVIEW_SOURCE: expectedSourceCommit,
    } = process.env;
    if (
      !directory ||
      !operator ||
      !expectedCandidateId ||
      !expectedSourceCommit
    )
      throw new Error(
        "Supply the sealed rehearsal bundle, operator store and both trusted identities"
      );
    const bundle = await readPublishableCandidate({
      directory,
      recoveryKey: loadBackupKey(operator),
      expectedCandidateId,
      expectedSourceCommit,
      purpose: "preview",
      basePath,
    });
    const { publicFiles, candidate } = bundle;
    const now = candidate.cutoffEpochMs + 60_000;
    const plan = buildReleaseBrowserPlan(publicFiles, now);
    const bayArea = plan.routes.find(
      ({ path }) => path === "newsletter/bay-area"
    );
    if (!bayArea) throw new Error("Preview plan omits the Bay Area newsletter");
    plan.routes.push({ ...bayArea, path: "newsletter/sfmusic" });

    // Seed a distinct prior revision in real IndexedDB. Only the current
    // responses use the byte-for-byte verified candidate map.
    const priorVersion = plan.expectedDatasetVersion + "-prior-fixture";
    const prior = new Map(publicFiles);
    for (const [path, bytes] of publicFiles) {
      if (!path.startsWith("data/") || !path.endsWith(".json")) continue;
      const previous = bytes
        .toString()
        .replaceAll(
          JSON.stringify(plan.expectedDatasetVersion),
          JSON.stringify(priorVersion)
        )
        .replaceAll("Fixture Band", "Prior Fixture Artist");
      prior.set(path, Buffer.from(previous));
    }
    const result = await verifyReleaseBrowser(
      {
        destination: "preview",
        baseUrl: liveUrl,
        ...plan,
        prior: { files: prior },
        timeoutMs: 120_000,
      },
      {
        launchBrowser: async () => {
          const browser = await chromium.launch({ headless: true });
          const newContext = browser.newContext.bind(browser);
          browser.newContext = async (options) => {
            const context = await newContext(options);
            await serveExactPreview(context, publicFiles, now);
            return context;
          };
          return browser;
        },
      }
    );
    expect(result.priorDatasetVersion).toBe(priorVersion);
    expect(result.observations).toHaveLength(plan.routes.length * 4);
    expect(
      new Set(result.observations.map(({ manifestSha256 }) => manifestSha256))
    ).toEqual(new Set([candidate.manifestSha256]));

    const browser = await chromium.launch({ headless: true });
    try {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          viewport: { width, height: 844 },
          serviceWorkers: "block",
          timezoneId: "America/Los_Angeles",
        });
        await serveExactPreview(context, publicFiles, now);
        const page = await context.newPage();
        for (const [slug, heading] of [
          ["bay-area", "Bay Area"],
          ["sfmusic", "sfmusic"],
        ]) {
          await page.goto(new URL("newsletter/" + slug, liveUrl).href);
          await page
            .getByRole("main")
            .getByText("Fixture Band at Test Room", { exact: false })
            .first()
            .waitFor();
          await page.getByRole("button", { name: /^raw$/i }).click();
          const markdown = await page.locator("main textarea").inputValue();
          expect(markdown.split("\n")[0]).toMatch(
            new RegExp("^## " + heading + " Shows")
          );
          expect(markdown).toContain("**Fixture Band** at Test Room");
          await page
            .getByRole("button", { name: "Copy for Reddit", exact: true })
            .click();
          expect(
            await page.locator("html").getAttribute("data-copied-markdown")
          ).toBe(markdown);
          await page.getByRole("button", { name: /^preview$/i }).click();
          await page
            .getByRole("main")
            .getByText("Fixture Band at Test Room", { exact: false })
            .first()
            .waitFor();
        }
        await context.close();
      }
    } finally {
      await browser.close();
    }
    console.info(
      "Verified " +
        result.observations.length +
        " exact preview route observations and 4 raw/copy/preview checks."
    );
  },
  240_000
);
