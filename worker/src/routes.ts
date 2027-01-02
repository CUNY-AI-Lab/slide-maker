import { Hono } from "hono";
import type { Deck, DeckMeta, DeckPatch, Slide } from "../../shared/types";
import type { Env } from "./env";
import { AppError } from "./errors";
import { parseModelRequest, runModel, session, webSearch } from "./gateway";
import { boundedText, cleanTitle, json, readJson, viaStore } from "./http";
import { isId, uuidv7 } from "./ids";
import type { Caller } from "./identity";
import { imageType } from "./images";
import { addBytes, addDeck, findDeck, limits, listDecks, touch } from "./index-db";
import { publish, unpublish } from "./publish";
import { deleteDeck } from "./retention";
import { deckPrefix, deckStub } from "./store/address";

export interface Vars { caller: Caller; requestId: string; signal: AbortSignal }

const MAX_SAVE = 24 * 1024 * 1024;
const MAX_MODEL_BODY = 12 * 1024 * 1024;
const MAX_IMAGE = 15 * 1024 * 1024;
const LOCAL_ID = /^[A-Za-z0-9-]{1,64}$/u;

const bad = (message = "The request could not be read.") => new AppError("invalid_request", message, 400);
const str = (v: unknown, max: number): string => {
  if (typeof v !== "string" || v.length > max) throw bad();
  return v;
};
const list = (v: unknown, max: number): unknown[] => {
  if (!Array.isArray(v) || v.length > max) throw bad();
  return v;
};
const strings = (v: unknown, count: number, max: number) => list(v, count).map((x) => str(x, max));
const id = (v: unknown): string => {
  const text = str(v, 64);
  if (!LOCAL_ID.test(text)) throw bad();
  return text;
};

const EMPTY: DeckMeta = { title: "Untitled deck", brief: "", css: "", vars: {}, model: "", search: true, indexable: false, sources: [], assets: [], importNotes: [] };

// Everything a browser may store is listed here by name, with a size. The HTML itself is cleaned by
// the page each time it is drawn, inside a frame that cannot run scripts.
function metaPatch(raw: Record<string, unknown>): Partial<DeckMeta> {
  const out: Partial<DeckMeta> = {};
  if (raw.title !== undefined) out.title = cleanTitle(raw.title, 200, "Untitled deck");
  if (raw.brief !== undefined) out.brief = str(raw.brief, 400_000);
  if (raw.css !== undefined) out.css = str(raw.css, 200_000);
  if (raw.model !== undefined) out.model = str(raw.model, 100);
  if (raw.search !== undefined) out.search = raw.search === true;
  if (raw.indexable !== undefined) out.indexable = raw.indexable === true;
  if (raw.importNotes !== undefined) out.importNotes = strings(raw.importNotes, 500, 500);
  if (raw.generationStarted !== undefined) out.generationStarted = raw.generationStarted === true;
  if (raw.editDraft !== undefined) {
    const draft = raw.editDraft as Record<string, unknown>;
    if (!draft || (draft.scope !== "slide" && draft.scope !== "deck")) throw bad();
    out.editDraft = { words: str(draft.words, 50_000), scope: draft.scope };
  }
  if (raw.planning !== undefined) {
    const draft = raw.planning as Record<string, unknown>;
    if (!draft || typeof draft !== "object" || typeof draft.pending !== "boolean") throw bad();
    const questions = (value: unknown, max: number) => list(value, max).map((item) => {
      if (!item || typeof item !== "object") throw bad();
      const pair = item as Record<string, unknown>;
      return { question: str(pair.question, 4000), answer: str(pair.answer, 10_000) };
    });
    out.planning = {
      questions: questions(draft.questions, 2), previous: questions(draft.previous, 100),
      wish: str(draft.wish, 10_000), pending: draft.pending, problem: str(draft.problem, 1000), searchNote: str(draft.searchNote, 200),
    };
  }
  if (raw.vars !== undefined) {
    if (!raw.vars || typeof raw.vars !== "object") throw bad();
    out.vars = Object.fromEntries(Object.entries(raw.vars).slice(0, 40).map(([k, v]) => [str(k, 40), str(v, 200)]));
  }
  if (raw.sources !== undefined)
    out.sources = (list(raw.sources, 60) as Array<Record<string, unknown>>).map((s) => ({ id: id(s.id), name: str(s.name, 300), kind: s.kind === "web" ? "web" : "file", ...(typeof s.url === "string" ? { url: str(s.url, 2000) } : {}), text: str(s.text, 1_500_000) }));
  if (raw.assets !== undefined)
    out.assets = (list(raw.assets, 400) as Array<Record<string, unknown>>).map((a) => ({ id: id(a.id), name: str(a.name, 300), type: str(a.type, 40), width: Number(a.width) || 0, height: Number(a.height) || 0, alt: str(a.alt ?? "", 1000), ...(typeof a.from === "string" ? { from: str(a.from, 300) } : {}) }));
  return out;
}
const STATES = new Set(["planned", "making", "ready", "failed"]);
function slide(raw: unknown): Slide {
  const s = raw as Record<string, unknown>;
  if (!s || typeof s !== "object" || !STATES.has(s.state as string)) throw bad();
  return { id: id(s.id), html: str(s.html, 1_500_000), css: str(s.css, 100_000), bg: str(s.bg, 2000), notes: str(s.notes, 50_000), title: str(s.title, 1000), plan: str(s.plan, 4000), state: s.state as Slide["state"], flags: strings(s.flags, 60, 500), deleted: strings(s.deleted, 500, 64) };
}

export function apiRoutes(): Hono<{ Bindings: Env; Variables: Vars }> {
  const app = new Hono<{ Bindings: Env; Variables: Vars }>();
  const owned = async (env: Env, subject: string, deckId: string) => {
    const row = isId(deckId) ? await findDeck(env, subject, deckId) : null;
    if (!row) throw new AppError("not_found", "Not found.", 404);
    return row;
  };

  app.get("/session", async (c) => json(await session(c.env, c.get("caller").gatewayCredential, c.get("signal"))));
  app.get("/decks", async (c) => json({ decks: await listDecks(c.env, c.get("caller").subject) }));

  app.post("/decks", async (c) => {
    const { subject } = c.get("caller");
    const meta = { ...EMPTY, ...metaPatch(await readJson(c.req.raw, MAX_SAVE)) };
    const deckId = uuidv7();
    if (!(await addDeck(c.env, subject, deckId, meta.title, Date.now()))) throw new AppError("limit_reached", `You can keep ${limits(c.env).decks} decks. Delete one to make another.`, 409);
    await viaStore(deckStub(c.env, subject, deckId).create(meta) as unknown as Promise<void>);
    return json({ id: deckId }, 201);
  });

  app.get("/decks/:id", async (c) => {
    const { subject } = c.get("caller");
    const row = await owned(c.env, subject, c.req.param("id"));
    const { rev, meta, slides } = await viaStore(deckStub(c.env, subject, row.id).load());
    await touch(c.env, row.id, meta.title, slides.length);
    const deck: Deck = { ...meta, id: row.id, rev, slides, publicId: row.publicId, publishedAt: row.publishedAt, deleteAfter: row.deleteAfter };
    return json(deck);
  });

  app.patch("/decks/:id", async (c) => {
    const { subject } = c.get("caller");
    const row = await owned(c.env, subject, c.req.param("id"));
    const raw = await readJson(c.req.raw, MAX_SAVE);
    if (!Number.isSafeInteger(raw.baseRev)) throw bad();
    const patch: DeckPatch = { baseRev: raw.baseRev as number };
    if (raw.meta) patch.meta = metaPatch(raw.meta as Record<string, unknown>);
    if (raw.slides) patch.slides = list(raw.slides, 120).map(slide);
    if (raw.order) patch.order = [...new Set(list(raw.order, 200).map(id))];
    const saved = await viaStore(deckStub(c.env, subject, row.id).save(patch));
    await touch(c.env, row.id, saved.title, saved.slideCount);
    return json({ rev: saved.rev });
  });

  app.delete("/decks/:id", async (c) => {
    const { subject } = c.get("caller");
    await deleteDeck(c.env, subject, (await owned(c.env, subject, c.req.param("id"))).id);
    return new Response(null, { status: 204 });
  });

  // Raw image bytes in the body. What the file is comes from its bytes, never from its name.
  app.post("/decks/:id/assets", async (c) => {
    const { subject } = c.get("caller");
    const row = await owned(c.env, subject, c.req.param("id"));
    const tooBig = () => new AppError("body_too_large", "Images can be up to 15 MB. Try a smaller one.", 413);
    if (Number(c.req.header("content-length") ?? 0) > MAX_IMAGE) throw tooBig();
    const bytes = new Uint8Array(await c.req.raw.arrayBuffer());
    if (bytes.byteLength > MAX_IMAGE) throw tooBig();
    const type = imageType(bytes);
    if (!type) throw new AppError("unsupported_image", "Use a PNG, JPEG, GIF or WebP image.", 415);
    if (!(await addBytes(c.env, subject, row.id, bytes.byteLength))) throw new AppError("limit_reached", "Your decks hold as many images as they can. Delete a deck to make room.", 409);
    const assetId = crypto.randomUUID();
    await c.env.FILES.put(`${await deckPrefix(subject, row.id)}${assetId}`, bytes, { httpMetadata: { contentType: type } });
    return json({ id: assetId, type }, 201);
  });

  app.get("/decks/:id/assets/:aid", async (c) => {
    const { subject } = c.get("caller");
    const row = await owned(c.env, subject, c.req.param("id"));
    const aid = c.req.param("aid");
    const object = LOCAL_ID.test(aid) ? await c.env.FILES.get(`${await deckPrefix(subject, row.id)}${aid}`) : null;
    if (!object) throw new AppError("not_found", "Not found.", 404);
    return new Response(object.body, { headers: { "content-type": object.httpMetadata?.contentType ?? "application/octet-stream", "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
  });

  app.post("/model", async (c) => {
    const text = await boundedText(c.req.raw, MAX_MODEL_BODY);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw bad();
    }
    if (!body || typeof body !== "object") throw bad();
    return runModel(c.env, parseModelRequest(body as Record<string, unknown>), c.get("caller").gatewayCredential, c.get("signal"), c.get("requestId"), (work) => c.executionCtx.waitUntil(work));
  });

  app.post("/search", async (c) => {
    const { query } = await readJson(c.req.raw, 10_000);
    const words = str(query, 2000).replace(/[\u0000-\u001f\u007f]+/gu, " ").trim();
    if (!words) throw bad();
    return json({ results: await webSearch(c.env, words, c.get("caller").gatewayCredential, c.get("signal")) });
  });

  app.post("/decks/:id/publish", async (c) => {
    const { subject } = c.get("caller");
    return json(await publish(c.env, subject, (await owned(c.env, subject, c.req.param("id"))).id));
  });
  app.delete("/decks/:id/publish", async (c) => {
    const { subject } = c.get("caller");
    await unpublish(c.env, (await owned(c.env, subject, c.req.param("id"))).id);
    return new Response(null, { status: 204 });
  });
  return app;
}
