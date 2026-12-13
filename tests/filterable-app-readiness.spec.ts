import { test, expect } from "@playwright/test";
import { openFilterableApp } from "./helpers/open-filterable-app";

test("filtering and search setup survives stalled third-party artwork", async ({
  page,
  baseURL,
}) => {
  page.setDefaultNavigationTimeout(3000);
  let release: () => void = () => {};
  const parked = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/stall-blackhole.zivv-probe.invalid/**",
    async (route) => {
      await parked;
      await route.abort().catch(() => {});
    }
  );
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const image = document.createElement("img");
      image.id = "artwork-stall-probe";
      image.src = "https://stall-blackhole.zivv-probe.invalid/probe.jpg";
      document.body.appendChild(image);
    });
  });
  const appData = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith("/data/manifest.json"),
    { timeout: 5000 }
  );
  try {
    await openFilterableApp(page, baseURL);
    const response = await appData;
    expect(response.status()).toBe(200);
    expect(response.headers()["x-zivv-controlled-artwork"]).toBeUndefined();
    expect(await response.json()).toHaveProperty("datasetVersion");
    await expect(page.locator("main")).toBeVisible();
    await expect(page.locator("#artwork-stall-probe")).toHaveJSProperty(
      "naturalWidth",
      1
    );
  } finally {
    release();
  }
});
