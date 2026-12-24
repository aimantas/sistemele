import { serverModules } from "@/modules/server";
import { activeModules, createApp } from "./app";
import { DEMO_RESET_CRON, scheduledDemoReset } from "./demo";
import type { Env } from "./env";
import { processDeliveries } from "./events/process";

/** Cloudflare Worker entry. Everything is wired in ./app.ts. */
const app = createApp(serverModules);

export default {
  fetch: app.fetch,
  /**
   * Cron Triggers (wrangler.jsonc). Every run retries event deliveries that
   * failed; in a demo deployment the hourly run resets the data first.
   */
  scheduled(controller, env, ctx) {
    ctx.waitUntil(
      (async () => {
        if (controller.cron === DEMO_RESET_CRON) await scheduledDemoReset(env);
        const result = await processDeliveries(env, activeModules(serverModules), { waitUntil: (promise) => ctx.waitUntil(promise) });
        if (result.delivered || result.failed) console.info(`[events] retried deliveries: ${result.delivered} delivered, ${result.failed} failed`);
      })(),
    );
  },
} satisfies ExportedHandler<Env>;
