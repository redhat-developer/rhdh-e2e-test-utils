/**
 * The element Backstage mounts the app into (`packages/app/public/index.html`). A route
 * that serves it is serving RHDH, not a router error page or a half-started backend.
 */
export const APP_ROOT_ELEMENT = '<div id="root">';

/** Whether a route response is the RHDH app shell. */
export function servesApp(ok: boolean, body: string): boolean {
  return ok && body.includes(APP_ROOT_ELEMENT);
}

/** The shortest route check an explicit timeout still gets after the pods were slow. */
const MIN_ROUTE_CHECK_MS = 30_000;

/**
 * The `toPass` timeout for the route check. Without an explicit timeout the check has
 * no deadline of its own (`0`), so, like a Playwright locator, it is bounded by the
 * running test's timeout. With one, it gets what the pod wait left, at least 30s.
 */
export function routeCheckTimeoutMs(
  timeoutSeconds: number | undefined,
  elapsedMs: number,
): number {
  if (timeoutSeconds === undefined) return 0;
  return Math.max(timeoutSeconds * 1000 - elapsedMs, MIN_ROUTE_CHECK_MS);
}
