import { DurableObject } from "cloudflare:workers";
import type { DeckMeta, DeckPatch, Slide } from "../../../shared/types";
import type { Env } from "../env";

export const MAX_SLIDES = 120;
// A SQLite value in a Durable Object holds at most 2 MB. Long sources are cut into pieces.
const CHUNK = 400_000;
const MAX_DECK_CHARS = 20_000_000;

export interface StoredDeck { rev: number; meta: DeckMeta; slides: Slide[] }

/** One deck: its settings and its slides. Every save names the revision it was made from. */
export class DeckStore extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS parts (k TEXT NOT NULL, n INTEGER NOT NULL, v TEXT NOT NULL, PRIMARY KEY (k, n))");
  }

  private write(key: string, value: unknown): void {
    const sql = this.ctx.storage.sql;
    const text = JSON.stringify(value);
    if (text.length > MAX_DECK_CHARS) throw new Error("deck_too_large");
    sql.exec("DELETE FROM parts WHERE k = ?", key);
    for (let at = 0, n = 0; at < text.length; at += CHUNK, n++) sql.exec("INSERT INTO parts (k, n, v) VALUES (?, ?, ?)", key, n, text.slice(at, at + CHUNK));
  }

  private read<T>(key: string): T | null {
    const rows = this.ctx.storage.sql.exec<{ v: string }>("SELECT v FROM parts WHERE k = ? ORDER BY n", key).toArray();
    return rows.length ? (JSON.parse(rows.map((r) => r.v).join("")) as T) : null;
  }

  create(meta: DeckMeta): void {
    this.ctx.storage.transactionSync(() => {
      this.write("meta", meta);
      this.write("order", []);
      this.write("rev", 1);
    });
  }

  load(): StoredDeck {
    const meta = this.read<DeckMeta>("meta");
    if (!meta) throw new Error("not_found");
    const order = this.read<string[]>("order") ?? [];
    return { rev: this.read<number>("rev") ?? 1, meta, slides: order.flatMap((id) => this.read<Slide>(`s:${id}`) ?? []) };
  }

  save(patch: DeckPatch): { rev: number; title: string; slideCount: number } {
    return this.ctx.storage.transactionSync(() => {
      const meta = this.read<DeckMeta>("meta");
      if (!meta) throw new Error("not_found");
      const rev = this.read<number>("rev") ?? 1;
      if (patch.baseRev !== rev) throw new Error("stale_revision");
      const next = { ...meta, ...(patch.meta ?? {}) };
      if (patch.meta) this.write("meta", next);
      const before = this.read<string[]>("order") ?? [];
      const order = patch.order ?? before;
      if (order.length > MAX_SLIDES) throw new Error("too_many_slides");
      for (const slide of patch.slides ?? []) if (order.includes(slide.id)) this.write(`s:${slide.id}`, slide);
      if (patch.order) {
        for (const id of before) if (!order.includes(id)) this.ctx.storage.sql.exec("DELETE FROM parts WHERE k = ?", `s:${id}`);
        this.write("order", order);
      }
      this.write("rev", rev + 1);
      return { rev: rev + 1, title: next.title, slideCount: order.length };
    });
  }

  async destroy(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
