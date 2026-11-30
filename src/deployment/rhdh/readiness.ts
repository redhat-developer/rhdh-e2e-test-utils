/**
 * The element Backstage mounts the app into (`packages/app/public/index.html`). A route
 * that serves it is serving RHDH, not a router error page or a half-started backend.
 */
export const APP_ROOT_ELEMENT = '<div id="root">';

/** Whether a route response is the RHDH app shell. */
export function servesApp(ok: boolean, body: string): boolean {
  return ok && body.includes(APP_ROOT_ELEMENT);
}

/**
 * How long the route may take to serve the app once every pod is Ready. All that is
 * left by then is the router admitting the route and reloading, which takes seconds;
 * the margin covers a busy router. Pod readiness itself has no such bound.
 */
const ROUTE_ADMISSION_MS = 120_000;

/** The shortest route check an explicit timeout still gets after the pods were slow. */
const MIN_ROUTE_CHECK_MS = 30_000;

/**
 * The `toPass` timeout for the route check: the router-admission margin, or, with an
 * explicit timeout, what the pod wait left of it (at least 30s).
 */
export function routeCheckTimeoutMs(
  timeoutSeconds: number | undefined,
  elapsedMs: number,
): number {
  if (timeoutSeconds === undefined) return ROUTE_ADMISSION_MS;
  return Math.max(timeoutSeconds * 1000 - elapsedMs, MIN_ROUTE_CHECK_MS);
}
