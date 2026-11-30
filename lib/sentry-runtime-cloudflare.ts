import * as Sentry from "@sentry/cloudflare";
export * from "@sentry/cloudflare";

export function captureRequestError(
  error: unknown,
  request: { path: string; method: string },
  context: { routerKind: string; routePath: string; routeType: string }
): void {
  Sentry.withScope((scope) => {
    scope.setContext("request", { method: request.method, path: request.path.split("?")[0] });
    scope.setContext("next", context);
    Sentry.captureException(error);
  });
}
