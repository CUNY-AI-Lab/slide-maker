// GET /slides/health: answers without identity (Doorway gates the whole mount). Ready means the
// verifier configuration loads, the catalog reads through the GATEWAY binding (no credential, no
// spend), D1 and R2 answer, and the page assets are present.
import type { Env } from "./env";
import { AppError } from "./errors";
import { gatewayClient } from "./gateway";
import { json } from "./http";
import { verifierConfigs } from "./identity";
import { ORIGIN } from "./security";

const CATALOG_TIMEOUT_MS = 5_000;

export async function readiness(env: Env): Promise<Response> {
  await verifierConfigs(env);
  try {
    await gatewayClient(env).getCatalogSnapshot({ modality: "all", signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS) });
  } catch {
    throw new AppError("gateway_unavailable", "The model service is unreachable from this tool.", 503, true);
  }
  try {
    await env.DB.prepare("SELECT 1").first();
  } catch {
    throw new AppError("storage_unavailable", "Storage is temporarily unavailable.", 503, true);
  }
  try {
    await env.FILES.head("health/none");
  } catch {
    throw new AppError("storage_unavailable", "Storage is temporarily unavailable.", 503, true);
  }
  if (!env.ASSETS || typeof env.ASSETS.fetch !== "function") throw new AppError("assets_unavailable", "Application assets are unavailable.", 503);
  const asset = await env.ASSETS.fetch(new Request(`${ORIGIN}/`));
  const available = asset.ok && (asset.headers.get("content-type") ?? "").includes("text/html");
  await asset.body?.cancel();
  if (!available) throw new AppError("assets_unavailable", "Application assets are unavailable.", 503);
  return json({ status: "ready", version_id: env.CF_VERSION_METADATA?.id || null, tag: env.CF_VERSION_METADATA?.tag || null });
}
