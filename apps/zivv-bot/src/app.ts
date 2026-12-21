import type { UiResponse } from "@devvit/web/shared";
import { Hono } from "hono";
import { preparePreview, targetRegion } from "./edition.ts";

type Installation = {
  subreddit: string;
  localActs?: boolean;
  recentlyAdded?: boolean;
  testBayArea?: boolean;
};

export function createApp(getInstallation: () => Promise<Installation>) {
  const app = new Hono();
  app.post("/internal/menu/preview", async (c) => {
    const install = await getInstallation();
    try {
      const region = targetRegion(install.subreddit, install.testBayArea);
      return c.json<UiResponse>({
        showForm: {
          name: "zivvSource",
          form: {
            title: `Preview Zivv: ${region === "sf" ? "SF Music" : "Bay Area"}`,
            description:
              "Paste the Raw newsletter from Zivv. This action cannot post to Reddit.",
            acceptLabel: "Preview",
            fields: [
              {
                name: "raw",
                type: "paragraph",
                label: "Raw Markdown",
                required: true,
              },
            ],
          },
        },
      });
    } catch {
      return c.json<UiResponse>({
        showToast: "This community has no Zivv newsletter configuration.",
      });
    }
  });

  app.post("/internal/form/preview", async (c) => {
    const payload: unknown = await c.req.json().catch(() => null);
    if (
      !payload ||
      typeof payload !== "object" ||
      !("raw" in payload) ||
      typeof payload.raw !== "string"
    ) {
      return c.json<UiResponse>({
        showToast: "Paste the Raw newsletter from Zivv.",
      });
    }
    const install = await getInstallation();
    try {
      const preview = preparePreview(install.subreddit, payload.raw, install);
      return c.json<UiResponse>({
        showForm: {
          name: "zivvPreview",
          form: {
            title: "Zivv newsletter preview",
            description:
              "Nothing has been posted. Section switches are in Install Settings.",
            acceptLabel: "Done",
            fields: [
              {
                name: "title",
                type: "string",
                label: "Post title",
                defaultValue: preview.title,
                disabled: true,
              },
              {
                name: "body",
                type: "paragraph",
                label: "Post body (Markdown)",
                defaultValue: preview.markdown,
                disabled: true,
              },
            ],
          },
        },
      });
    } catch (error: unknown) {
      return c.json<UiResponse>({
        showToast:
          error instanceof Error
            ? error.message
            : "Unable to preview this draft.",
      });
    }
  });

  app.post("/internal/form/close", (c) =>
    c.json<UiResponse>({ showToast: "Preview closed. Nothing posted." })
  );
  return app;
}
