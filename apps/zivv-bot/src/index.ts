import { getRequestListener } from "@hono/node-server";
import {
  createServer,
  context,
  getServerPort,
  settings,
} from "@devvit/web/server";
import { createApp } from "./app.ts";

const app = createApp(async () => {
  const [localActs, recentlyAdded, testBayArea] = await Promise.all([
    settings.get<boolean>("localActs"),
    settings.get<boolean>("recentlyAdded"),
    settings.get<boolean>("testBayArea"),
  ]);
  return {
    subreddit: context.subredditName ?? "",
    localActs,
    recentlyAdded,
    testBayArea,
  };
});

const server = createServer(getRequestListener(app.fetch));
server.listen(getServerPort());
