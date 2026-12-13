import type { Page } from "@playwright/test";
import { isolateThirdPartyArtwork } from "./controlled-artwork";

/** Open the real app before exercising its filtering and search controls. */
export async function openFilterableApp(
  page: Page,
  baseURL: string | undefined
) {
  if (!baseURL) throw new Error("Filtering tests require an app base URL");
  // Optional artwork must not hold the real app's readiness checks (#104).
  // App-owned scripts, styles and data continue through the real server.
  isolateThirdPartyArtwork(page, new URL(baseURL).origin);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1000);
}
