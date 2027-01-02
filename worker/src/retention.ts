import type { Env } from "./env";
import { errorType, logger } from "./logging";
import { deletePrefix, unpublish } from "./publish";
import { deckPrefix, deckStub } from "./store/address";

/** Public copy, files, slides, then the index row: a failure part-way leaves the row, and the next sweep finishes. */
export async function deleteDeck(env: Env, subject: string, id: string): Promise<void> {
  await unpublish(env, id);
  await deletePrefix(env.FILES, await deckPrefix(subject, id));
  await deckStub(env, subject, id).destroy();
  await env.DB.batch([env.DB.prepare("DELETE FROM published WHERE deck_id = ?").bind(id), env.DB.prepare("DELETE FROM decks WHERE id = ? AND owner_subject = ?").bind(id, subject)]);
}

export async function sweep(env: Env, now = Date.now()): Promise<{ deleted: number; failed: number }> {
  const started = Date.now();
  let deleted = 0;
  let failed = 0;
  const { results } = await env.DB.prepare("SELECT id, owner_subject FROM decks WHERE delete_after < ? LIMIT 200").bind(now).all<{ id: string; owner_subject: string }>();
  for (const row of results) {
    try {
      await deleteDeck(env, row.owner_subject, row.id);
      deleted++;
    } catch (error) {
      failed++;
      logger(env).emit("slides.retention.failed", { error_type: errorType(error) });
    }
  }
  logger(env).emit("slides.retention.sweep", { error_type: `d${deleted}_f${failed}`, duration_ms: Date.now() - started });
  return { deleted, failed };
}
