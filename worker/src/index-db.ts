import type { DeckRow } from "../../shared/types";
import type { Env } from "./env";

const DAY_MS = 86_400_000;
const num = (v: string | undefined, d: number) => (Number(v) > 0 ? Number(v) : d);
export const limits = (env: Env) => ({ decks: num(env.MAX_DECKS, 50), bytes: num(env.MAX_STORED_BYTES, 500 * 1024 * 1024), retentionMs: num(env.RETENTION_DAYS, 400) * DAY_MS });

interface Row { id: string; title: string; slide_count: number; last_active_at: number; delete_after: number; public_id: string | null; published_at: number | null; taken_down: number | null }
const SELECT = "SELECT d.id, d.title, d.slide_count, d.last_active_at, d.delete_after, CASE WHEN p.live = 1 AND p.taken_down = 0 THEN p.public_id END AS public_id, p.published_at, p.taken_down FROM decks d LEFT JOIN published p ON p.deck_id = d.id";
const shape = (r: Row): DeckRow => ({ id: r.id, title: r.title, slideCount: r.slide_count, lastActiveAt: r.last_active_at, deleteAfter: r.delete_after, publicId: r.public_id });

export async function listDecks(env: Env, subject: string): Promise<DeckRow[]> {
  const { results } = await env.DB.prepare(`${SELECT} WHERE d.owner_subject = ? ORDER BY d.last_active_at DESC`).bind(subject).all<Row>();
  return results.map(shape);
}
export async function findDeck(env: Env, subject: string, id: string): Promise<(DeckRow & { publishedAt: number | null; takenDown: boolean }) | null> {
  const row = await env.DB.prepare(`${SELECT} WHERE d.id = ? AND d.owner_subject = ?`).bind(id, subject).first<Row>();
  return row ? { ...shape(row), publishedAt: row.public_id ? row.published_at : null, takenDown: row.taken_down === 1 } : null;
}
/** Adds a deck unless the person already has as many as allowed. */
export async function addDeck(env: Env, subject: string, id: string, title: string, now: number): Promise<boolean> {
  const l = limits(env);
  const done = await env.DB.prepare("INSERT INTO decks (id, owner_subject, title, created_at, last_active_at, delete_after) SELECT ?1, ?2, ?3, ?4, ?4, ?5 WHERE (SELECT COUNT(*) FROM decks WHERE owner_subject = ?2) < ?6")
    .bind(id, subject, title, now, now + l.retentionMs, l.decks)
    .run();
  return done.meta.changes > 0;
}
export const touch = (env: Env, id: string, title: string, slides: number, now = Date.now()) =>
  env.DB.prepare("UPDATE decks SET title = ?, slide_count = ?, last_active_at = ?, delete_after = ? WHERE id = ?").bind(title, slides, now, now + limits(env).retentionMs, id).run();
/** Counts new bytes against the person's storage in one step, so uploads at once cannot pass the limit together. */
export async function addBytes(env: Env, subject: string, id: string, bytes: number): Promise<boolean> {
  const done = await env.DB.prepare("UPDATE decks SET stored_bytes = stored_bytes + ?1 WHERE id = ?2 AND owner_subject = ?3 AND (SELECT COALESCE(SUM(stored_bytes), 0) FROM decks WHERE owner_subject = ?3) + ?1 <= ?4")
    .bind(bytes, id, subject, limits(env).bytes)
    .run();
  return done.meta.changes > 0;
}
export interface PublishedRow { deck_id: string; public_id: string; owner_subject: string; indexable: number; live: number; taken_down: number; published_at: number }
export const livePublic = (env: Env, publicId: string) => env.DB.prepare("SELECT * FROM published WHERE public_id = ? AND live = 1 AND taken_down = 0").bind(publicId).first<PublishedRow>();
