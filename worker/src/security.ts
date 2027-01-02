import { AppError } from "./errors";

export const ORIGIN = "https://tools.ailab.gc.cuny.edu";
export const MOUNT = "/slides";
/** Everything under here is readable without signing in: published decks, their viewer, and fonts. */
export const PUBLIC = `${MOUNT}/p`;

// Slides carry inline styles, so styles may be inline; scripts never may. Images and fonts come from
// this origin only, so nothing in a slide can call out. Embeds are https frames the app itself adds.
const COMMON = "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-src 'self' https:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
export const APP_CSP = `${COMMON}; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:`;
export const PUBLIC_CSP = `${COMMON}; script-src ${ORIGIN}${PUBLIC}/static/; img-src ${ORIGIN}${PUBLIC}/ data:; connect-src ${ORIGIN}${PUBLIC}/`;

export function isCanonicalOrigin(url: URL): boolean {
  return url.origin === ORIGIN;
}

/** Browser writes must come from the tools origin (CSRF). */
export function assertWriteOrigin(request: Request): void {
  if (request.method === "GET" || request.method === "HEAD") return;
  if (request.headers.get("origin") !== ORIGIN) throw new AppError("invalid_origin", "Reload this tool from the CUNY AI Lab tools page.", 403);
}
