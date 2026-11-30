import { DurableObject } from "cloudflare:workers";
import {
  releaseFitdogBrowserSession,
  reserveFitdogBrowserSession,
  type BrowserBudgetState
} from "./lib/fitdog-ops/browser-budget-core";

const STORAGE_KEY = "fitdog-browser-budget-v1";

export class FitdogBrowserBudget extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    const url = new URL(request.url);
    if (url.pathname === "/reserve") {
      let body: { maxDailyLaunches?: unknown; maxConcurrentLaunches?: unknown };
      try {
        body = (await request.json()) as { maxDailyLaunches?: unknown; maxConcurrentLaunches?: unknown };
      } catch {
        return new Response("Invalid budget request", { status: 400 });
      }
      if (
        typeof body.maxDailyLaunches !== "number" ||
        !Number.isSafeInteger(body.maxDailyLaunches) ||
        body.maxDailyLaunches < 1 ||
        body.maxDailyLaunches > 9 ||
        typeof body.maxConcurrentLaunches !== "number" ||
        !Number.isSafeInteger(body.maxConcurrentLaunches) ||
        body.maxConcurrentLaunches < 1 ||
        body.maxConcurrentLaunches > 3
      ) {
        return new Response("Invalid daily browser limit", { status: 400 });
      }
      const maxDailyLaunches = body.maxDailyLaunches;
      const maxConcurrentLaunches = body.maxConcurrentLaunches;
      const sessionId = crypto.randomUUID();
      const decision = await this.ctx.storage.transaction(async (txn) => {
        const previous = await txn.get<BrowserBudgetState>(STORAGE_KEY);
        const result = reserveFitdogBrowserSession(previous, {
          now: Date.now(),
          id: sessionId,
          maxDailyLaunches,
          maxConcurrentLaunches
        });
        if (result.allowed || result.state.day !== previous?.day) await txn.put(STORAGE_KEY, result.state);
        return result;
      });
      return decision.allowed ? Response.json({ sessionId }) : Response.json({ error: decision.reason }, { status: 429 });
    }
    if (url.pathname === "/release") {
      const body = (await request.json()) as { sessionId?: unknown };
      if (typeof body?.sessionId !== "string") return new Response("Invalid session", { status: 400 });
      const sessionId = body.sessionId;
      await this.ctx.storage.transaction(async (txn) => {
        const current = await txn.get<BrowserBudgetState>(STORAGE_KEY);
        if (current) await txn.put(STORAGE_KEY, releaseFitdogBrowserSession(current, sessionId, Date.now()));
      });
      return new Response(null, { status: 204 });
    }
    return new Response("Not found", { status: 404 });
  }
}
