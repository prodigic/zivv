import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyRedditDraft } from "./prepare-reddit-handoff.js";

const edition = "2026-12-04";
const sfGroups = "#### San Francisco Events\n\n#### Nearby Events\n\n";
const bay = [
  "## Bay Area Shows — Week of December 4, 2026",
  "",
  "### 🏠 Local Acts Playing Bay Area This Week",
  "",
  "- Fri, Dec 4 · Fixture",
  "",
  "### ✦ Recently added shows",
  "",
  "- Sat, Dec 5 · **Fixture**",
  "",
  "-- event data sourced from Steve's List at https://www.stevelist.com/",
  "",
  "[This week’s shows on The List](https://list.sturgis.me/)",
  "",
].join("\n");
const sf = bay
  .replace("Bay Area Shows", "sfmusic Shows")
  .replace(
    "Playing Bay Area This Week\n\n",
    "Playing SF & Nearby This Week\n\n" + sfGroups
  )
  .replace("Recently added shows\n\n", "Recently added shows\n\n" + sfGroups)
  .replace("https://list.sturgis.me/)", "https://list.sturgis.me/?region=sf)");

test("returns the two exact, region-specific drafts", () => {
  for (const [slug, subreddit, body] of [
    ["sfmusic", "r/SFMusic", sf],
    ["bay-area", "r/bayarea", bay],
  ]) {
    const draft = verifyRedditDraft(slug, edition, body, body);
    assert.equal(draft.subreddit, subreddit);
    assert.equal(draft.markdown, body);
  }
});

test("blocks synced but old formats and misrouted or stale copies", () => {
  for (const body of [
    bay.replace(
      "-- event",
      "### 📍 All Bay Area Shows This Week\n\n- Full list\n\n-- event"
    ),
    bay.replace("-- event", "### Upcoming Shows\n\n- Full list\n\n-- event"),
    bay.replace(
      "https://list.sturgis.me/)",
      "https://list.sturgis.me/?region=sf)"
    ),
    bay.replace(/^-- event .*\n/mu, ""),
    bay.replace("December 4,", "November 27,"),
  ]) {
    assert.throws(() => verifyRedditDraft("bay-area", edition, body, body));
  }
  assert.throws(() => verifyRedditDraft("sfmusic", edition, sf, bay));
  const ungrouped = sf.replaceAll(sfGroups, "");
  assert.throws(() =>
    verifyRedditDraft("sfmusic", edition, ungrouped, ungrouped)
  );
});

test(
  "renders both real newsletter routes from a local historical build",
  { skip: !process.env.ZIVV_REDDIT_SMOKE_BUILD },
  async () => {
    const { readdir, readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { performance } = await import("node:perf_hooks");
    const { chromium } = await import("@playwright/test");
    const { renderRedditDrafts } = await import("./prepare-reddit-handoff.js");
    const root = process.env.ZIVV_REDDIT_SMOKE_BUILD;
    const publicFiles = new Map();
    for (const relative of await readdir(root, { recursive: true })) {
      try {
        publicFiles.set(
          relative.replaceAll("\\", "/"),
          await readFile(join(root, relative))
        );
      } catch (error) {
        if (error.code !== "EISDIR") throw error;
      }
    }
    const manifest = JSON.parse(publicFiles.get("data/manifest.json"));
    const historicalEdition = manifest.weeklyEdition.editionId;
    const start = performance.now();
    const posts = await renderRedditDrafts({
      publicFiles,
      edition: historicalEdition,
      now: manifest.weeklyEdition.endEpochMs + 60_000,
      launch: () =>
        chromium.launch({
          headless: true,
          executablePath: process.env.ZIVV_REDDIT_SMOKE_CHROMIUM,
        }),
    });
    assert.deepEqual(
      posts.map(({ subreddit }) => subreddit),
      ["r/SFMusic", "r/bayarea"]
    );
    for (const { markdown } of posts) {
      assert.ok(markdown.includes("### ✦ Recently added shows"));
      assert.match(markdown, /^- .+\*\*.+ at /mu);
    }
    console.info(
      `Rendered and checked both ${historicalEdition} drafts in ${Math.round(performance.now() - start)} ms.`
    );
  }
);
