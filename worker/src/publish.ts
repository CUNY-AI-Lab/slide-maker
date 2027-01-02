// Public copies. Publishing writes a copy without notes, claim marks or sources; later edits stay
// private until the owner publishes again.
import { IMAGE_WITHOUT_ALT } from "../../shared/rules";
import type { PublicDeck } from "../../shared/types";
import type { Env } from "./env";
import { AppError } from "./errors";
import { livePublic } from "./index-db";
import { deckPrefix, deckStub, publicPrefix } from "./store/address";

/** Claim marks are spans with data-claim; the attributes that hold sources and hand-edit records go too. */
export const withoutMarks = (html: string) => html.replace(/\s(?:data-(?:claim|src|quote|hand|check|wanted-note))(?:=(?:"[^"]*"|'[^']*'))?/gu, "");

const assetIds = (html: string) => [...html.matchAll(/data-asset="([^"]+)"/gu)].map((m) => m[1] as string);

export async function deletePrefix(bucket: R2Bucket, prefix: string): Promise<void> {
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, ...(cursor ? { cursor } : {}) });
    if (page.objects.length) await bucket.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

export async function publish(env: Env, subject: string, deckId: string, now = Date.now()): Promise<{ publicId: string; publishedAt: number }> {
  const { meta, slides } = await deckStub(env, subject, deckId).load();
  const ready = slides.filter((s) => s.state === "ready");
  if (!ready.length) throw new AppError("nothing_to_publish", "Make at least one slide first.", 409);
  const used = new Set(ready.flatMap((s) => assetIds(s.html)));
  const assets = meta.assets.filter((a) => used.has(a.id));
  if (ready.some((s) => IMAGE_WITHOUT_ALT.test(s.html))) throw new AppError("alt_missing", "Every image needs a description before the deck can be public.", 409);
  const held = await env.DB.prepare("SELECT public_id, taken_down FROM published WHERE deck_id = ?").bind(deckId).first<{ public_id: string; taken_down: number }>();
  if (held?.taken_down) throw new AppError("taken_down", "The CUNY AI Lab has taken this deck's public page down. Contact the Lab about it.", 403);
  const publicId = held?.public_id ?? crypto.randomUUID().replaceAll("-", "").slice(0, 20);
  const from = await deckPrefix(subject, deckId);
  const to = publicPrefix(publicId);
  for (const asset of assets) {
    const file = await env.FILES.get(`${from}${asset.id}`);
    if (file) await env.FILES.put(`${to}a/${asset.id}`, await file.arrayBuffer(), { httpMetadata: { contentType: asset.type } });
  }
  const copy: PublicDeck = {
    title: meta.title,
    css: meta.css,
    vars: meta.vars,
    slides: ready.map((s) => ({ id: s.id, html: withoutMarks(s.html), css: s.css, bg: s.bg, title: s.title })),
    assets: assets.map(({ id, type, width, height, alt }) => ({ id, name: "", type, width, height, alt })),
  };
  await env.FILES.put(`${to}deck.json`, JSON.stringify(copy), { httpMetadata: { contentType: "application/json" } });
  // ON CONFLICT leaves taken_down alone, so a takedown during this publish still holds.
  await env.DB.prepare("INSERT INTO published (deck_id, public_id, owner_subject, indexable, published_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(deck_id) DO UPDATE SET indexable = ?4, live = 1, published_at = ?5")
    .bind(deckId, publicId, subject, meta.indexable ? 1 : 0, now)
    .run();
  return { publicId, publishedAt: now };
}

export async function unpublish(env: Env, deckId: string): Promise<void> {
  const row = await env.DB.prepare("SELECT public_id FROM published WHERE deck_id = ?").bind(deckId).first<{ public_id: string }>();
  if (!row) return;
  // The row goes dark first: from that moment nothing is served, even if removing files fails.
  await env.DB.prepare("UPDATE published SET live = 0 WHERE deck_id = ?").bind(deckId).run();
  await deletePrefix(env.FILES, publicPrefix(row.public_id));
}

const DAY_MS = 86_400_000;

/** GET /slides/p/<id>/deck.json and /slides/p/<id>/a/<asset>. Null when the path is neither. */
export async function servePublicData(env: Env, path: string, waitUntil: (work: Promise<unknown>) => void): Promise<Response | null> {
  const match = /^\/([0-9a-f]{20})\/(deck\.json|a\/[A-Za-z0-9-]{1,64})$/u.exec(path);
  if (!match) return null;
  const [, publicId, file] = match as unknown as [string, string, string];
  const row = await livePublic(env, publicId);
  const object = row ? await env.FILES.get(`${publicPrefix(publicId)}${file}`) : null;
  if (!row || !object) throw new AppError("not_found", "This deck is not public.", 404);
  // Viewing counts as use, recorded at most once a day.
  if (file === "deck.json") waitUntil(env.DB.prepare("UPDATE decks SET delete_after = delete_after + (?1 - last_active_at), last_active_at = ?1 WHERE id = ?2 AND last_active_at < ?1 - ?3").bind(Date.now(), row.deck_id, DAY_MS).run());
  return new Response(object.body, {
    headers: { "content-type": object.httpMetadata?.contentType ?? "application/octet-stream", "cache-control": "no-cache", "x-content-type-options": "nosniff", "x-robots-tag": row.indexable ? "all" : "noindex", "content-security-policy": "default-src 'none'; sandbox" },
  });
}
