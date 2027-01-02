import { describe, expect, it } from "vitest";
import type { Slide } from "../shared/types";
import { sweep } from "../worker/src/retention";
import { withoutMarks } from "../worker/src/publish";
import { api, BOB, call, chatBodies, events, fakeFetcher, makeEnv, ORIGIN } from "./helpers";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const slide = (over: Partial<Slide> = {}): Slide => ({ id: "s1", html: '<div data-piece="text" data-id="t"><span data-claim data-src="S1" data-quote="secret source">1492</span></div>', css: "", bg: "", notes: "private notes", title: "One", plan: "", state: "ready", flags: [], deleted: [], ...over });
const assets = () => fakeFetcher((r) => (["/", "/public", "/p/static/a.js"].includes(new URL(r.url).pathname) ? new Response("<!doctype html>", { headers: { "content-type": "text/html" } }) : new Response(null, { status: 404 })));

async function newDeck(env: Awaited<ReturnType<typeof makeEnv>>, slides = [slide()]) {
  const { id } = (await (await call(api("/decks"), { method: "POST", body: { title: "Deck" }, env })).json()) as { id: string };
  const saved = await call(api(`/decks/${id}`), { method: "PATCH", body: { baseRev: 1, slides, order: slides.map((s) => s.id) }, env });
  expect(saved.status).toBe(200);
  return id;
}
const upload = async (env: Awaited<ReturnType<typeof makeEnv>>, id: string, bytes: Uint8Array) => call(api(`/decks/${id}/assets`), { method: "POST", body: bytes, env });

describe("decks", () => {
  it("belong to one person", async () => {
    const env = await makeEnv();
    const id = await newDeck(env);
    for (const [method, path, body] of [["GET", ""], ["PATCH", "", { baseRev: 2 }], ["DELETE", ""], ["POST", "/publish"], ["DELETE", "/publish"]] as Array<[string, string, unknown?]>) {
      expect((await call(api(`/decks/${id}${path}`), { method, body, as: BOB, env })).status).toBe(404);
    }
    expect((await call(api(`/decks/${id}`), { as: null, env })).status).toBe(401);
    expect((await call(api(`/decks/${id}`), { env })).status).toBe(200);
  });

  it("refuses a save made from an old revision and changes nothing", async () => {
    const env = await makeEnv();
    const id = await newDeck(env);
    const stale = await call(api(`/decks/${id}`), { method: "PATCH", body: { baseRev: 1, meta: { title: "Overwritten" }, slides: [slide({ html: "gone" })] }, env });
    expect(stale.status).toBe(409);
    const deck = (await (await call(api(`/decks/${id}`), { env })).json()) as { title: string; rev: number; slides: Slide[] };
    expect([deck.title, deck.rev, deck.slides[0]?.notes]).toEqual(["Deck", 2, "private notes"]);
    expect(deck.slides[0]?.html).toContain("1492");
  });

  it("saves private planning drafts through interruptions and checks their limits", async () => {
    const env = await makeEnv();
    const id = await newDeck(env);
    const url = api(`/decks/${id}`);
    const pair = { question: "Which class?", answer: "Seminar" };
    const planning = { questions: [pair], previous: [{ question: "Why?", answer: "" }], wish: "Two slides", pending: true, problem: "", searchNote: "" };
    const save = (meta: unknown) => call(url, { method: "PATCH", body: { baseRev: 2, meta }, env });
    for (const invalid of [null, { ...planning, questions: [pair, pair, pair] }, { ...planning, previous: [null] }, { ...planning, wish: "x".repeat(10_001) }]) {
      expect((await save({ planning: invalid })).status).toBe(400);
    }
    expect((await save({ editDraft: { words: "Private", scope: "invalid" } })).status).toBe(400);
    expect((await save({ planning, generationStarted: false })).status).toBe(200);
    expect(await (await call(url, { env })).json()).toMatchObject({ planning, rev: 3, generationStarted: false });
    expect((await call(url, { method: "PATCH", body: { baseRev: 3, meta: { generationStarted: true } }, env })).status).toBe(200);
    expect(await (await call(url, { env })).json()).toMatchObject({ planning, rev: 4, generationStarted: true });
  });

  it("keeps long sources whole and drops removed slides", async () => {
    const env = await makeEnv();
    const id = await newDeck(env, [slide(), slide({ id: "s2" })]);
    const text = "é".repeat(1_200_000);
    await call(api(`/decks/${id}`), { method: "PATCH", body: { baseRev: 2, order: ["s2"], meta: { sources: [{ id: "S1", name: "a", kind: "file", text }] } }, env });
    const deck = (await (await call(api(`/decks/${id}`), { env })).json()) as { sources: Array<{ text: string }>; slides: Slide[] };
    expect(deck.sources[0]?.text.length).toBe(text.length);
    expect(deck.slides.map((s) => s.id)).toEqual(["s2"]);
  });
});

describe("images", () => {
  it("accepts real images only", async () => {
    const env = await makeEnv();
    const id = await newDeck(env);
    expect((await upload(env, id, new TextEncoder().encode("<svg onload=alert(1)>"))).status).toBe(415);
    const ok = await upload(env, id, PNG);
    expect(ok.status).toBe(201);
    const { id: aid } = (await ok.json()) as { id: string };
    expect((await call(api(`/decks/${id}/assets/${aid}`), { env })).headers.get("content-type")).toBe("image/png");
    expect((await call(api(`/decks/${id}/assets/${aid}`), { as: BOB, env })).status).toBe(404);
  });

  it("stops at the storage limit", async () => {
    const clean = await makeEnv();
    await clean.DB.prepare("UPDATE decks SET stored_bytes = 0").run();
    const env = await makeEnv({ MAX_STORED_BYTES: "15" });
    const id = await newDeck(env);
    expect((await upload(env, id, PNG)).status).toBe(201);
    expect((await upload(env, id, PNG)).status).toBe(409);
  });
});

describe("public decks", () => {
  it("can be read without signing in, without notes or marks, until unpublished", async () => {
    const env = await makeEnv({ ASSETS: assets() });
    const id = await newDeck(env);
    const planning = { questions: [], previous: [{ question: "Private question", answer: "Private draft" }], wish: "Private change", pending: false, problem: "", searchNote: "" };
    expect((await call(api(`/decks/${id}`), { method: "PATCH", body: { baseRev: 2, meta: { planning, editDraft: { words: "Private request", scope: "slide" } } }, env })).status).toBe(200);
    const { publicId } = (await (await call(api(`/decks/${id}/publish`), { method: "POST", env })).json()) as { publicId: string };
    const url = `/slides/p/${publicId}`;
    const page = await call(url, { as: null, env });
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain(`script-src ${ORIGIN}/slides/p/static/;`);
    expect(page.headers.get("x-robots-tag")).toBe("noindex");
    const data = await (await call(`${url}/deck.json`, { as: null, env })).text();
    expect(data).toContain("1492");
    for (const hidden of ["private notes", "secret source", "data-claim", "S1", "Private question", "Private draft", "Private change", "planning", "Private request", "editDraft"]) expect(data).not.toContain(hidden);
    expect((await call(api(`/decks/${id}/publish`), { method: "DELETE", env })).status).toBe(204);
    expect((await call(`${url}/deck.json`, { as: null, env })).status).toBe(404);
    expect((await call(url, { as: null, env })).status).toBe(404);
  });

  it("stays down once staff take it down", async () => {
    const env = await makeEnv({ ASSETS: assets() });
    const id = await newDeck(env);
    const { publicId } = (await (await call(api(`/decks/${id}/publish`), { method: "POST", env })).json()) as { publicId: string };
    await env.DB.prepare("UPDATE published SET taken_down = 1 WHERE public_id = ?").bind(publicId).run();
    expect((await call(`/slides/p/${publicId}/deck.json`, { as: null, env })).status).toBe(404);
    expect((await call(api(`/decks/${id}/publish`), { method: "POST", env })).status).toBe(403);
  });

  it("needs a description on every image", async () => {
    const env = await makeEnv();
    const id = await newDeck(env, [slide({ html: '<img data-piece="image" data-asset="x" alt="">' })]);
    expect((await call(api(`/decks/${id}/publish`), { method: "POST", env })).status).toBe(409);
  });

  it("removes marks however they are quoted", () => {
    expect(withoutMarks(`<span data-claim data-quote='a "b" > c' data-src="S1">x</span>`)).toBe("<span>x</span>");
  });
});

describe("the model", () => {
  const body = (over = {}) => ({ task: "outline", model: "kimi-k3", input: "A deck about tides", ...over });
  it("streams an answer with the app's own instructions", async () => {
    const env = await makeEnv({}, { chat: () => ({ chunks: ["one ", "two"] }) });
    const list = await events(await call(api("/model"), { method: "POST", body: body(), env }));
    expect(list.filter((e) => e.event === "text").map((e) => e.data).join("")).toBe("one two");
    expect(list.at(-1)?.event).toBe("done");
    const [sent] = await chatBodies(env);
    expect(sent.model).toBe("kimi-k3");
    expect(sent.messages[0].content).toContain("You plan presentations");
  });
  it("says so when the answer was cut off", async () => {
    const env = await makeEnv({}, { chat: () => ({ chunks: ["half"], finish_reason: "length" }) });
    const list = await events(await call(api("/model"), { method: "POST", body: body(), env }));
    expect(list.at(-1)).toMatchObject({ event: "error", data: { code: "model_output_limit" } });
  });
  it("never passes on a picture's web address, or a model that is not offered", async () => {
    const env = await makeEnv({}, { chat: () => ({ content: "ok" }) });
    const remote = await call(api("/model"), { method: "POST", body: body({ input: [{ type: "image_url", image_url: { url: "https://evil.example/x.png" } }] }), env });
    expect(remote.status).toBe(400);
    await (await call(api("/model"), { method: "POST", body: body({ model: "something-else" }), env })).text();
    expect((await chatBodies(env))[0].model).toBe("deepseek-v4.1-flash-1214");
  });
  it("searches, and keeps only web addresses", async () => {
    const env = await makeEnv();
    const found = (await (await call(api("/search"), { method: "POST", body: { query: "tides" }, env })).json()) as { results: unknown[] };
    expect(found.results).toEqual([{ url: "https://example.org/a", title: "A page", text: "Something it says." }]);
  });
});

it("deletes expired decks with their files and public copy", async () => {
  const env = await makeEnv({ ASSETS: assets() });
  const id = await newDeck(env);
  await upload(env, id, PNG);
  const { publicId } = (await (await call(api(`/decks/${id}/publish`), { method: "POST", env })).json()) as { publicId: string };
  await env.DB.prepare("UPDATE decks SET delete_after = 1 WHERE id = ?").bind(id).run();
  expect((await sweep(env)).deleted).toBeGreaterThan(0);
  expect((await call(api(`/decks/${id}`), { env })).status).toBe(404);
  expect((await call(`/slides/p/${publicId}/deck.json`, { as: null, env })).status).toBe(404);
  expect((await env.FILES.list({ prefix: `p/${publicId}` })).objects).toHaveLength(0);
});
