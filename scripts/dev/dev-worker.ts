// Local stand-in for Doorway around the real Worker (`npm run dev` and the browser tests). It signs
// both identity legs with a throwaway test issuer, presents requests on the tools origin, and gives
// the Worker a GATEWAY binding that is either scripted (default) or a forwarder to a local proxy
// (GATEWAY_PROXY) that holds a personal Gateway key in its own memory. Never deployed.
import { createTestIdentityIssuer, TEST_SUBJECTS, type TestIdentityIssuer } from "@cuny-ai-lab/cail-identity/testing";
import { quotaSnapshotBody } from "@cuny-ai-lab/cail-client/testing";
import type { Env } from "../../worker/src/env";
import { APP_AUDIENCE } from "../../worker/src/identity";
import worker from "../../worker/src/index";
import { ORIGIN } from "../../worker/src/security";

export { DeckStore } from "../../worker/src/store/DeckStore";

interface DevEnv extends Env { GATEWAY_PROXY?: string }
let issuer: Promise<TestIdentityIssuer> | undefined;

const model = (id: string, name: string) => ({ id, object: "model", name, task: "Text Generation", recommended: true, tier: "recommended", order: 1, status: "active", modality: "text", provider: "workers-ai", upstream_model: id, pricing_known: "catalog", streaming: true, sunset: null, capabilities: ["text-generation", "vision", "reasoning"], context_length: 1048576, registry_url: null });
const CATALOG = { object: "list", data: [model("deepseek-v4.1-flash-1214", "DeepSeek V4.1 Flash"), model("kimi-k3", "Kimi K3")] };

const section = (title: string, body: string) => `<section class="slide" data-title="${title}"><style>.slide .wide{max-width:900px}</style><div class="page"><h1 data-piece="text" data-id="title" class="title">${title}</h1>${body}</div><aside class="notes">Say hello. Then say why ${title.toLowerCase()} matters.</aside></section>`;
const LOOK = `<style>
:root { --bg: #10312b; --ink: #f3f0e6; --accent: #f2b632; --accent-2: #e5674a; --muted: #a9c4b8; --panel: #1b453d; --font-head: "Bricolage Grotesque"; --font-body: "Work Sans"; }
.page { display: flex; flex-direction: column; gap: 28px; padding: 64px; height: 100%; }
.title { font-size: 60px; line-height: 1.05; font-weight: 700; color: var(--accent); }
.body { font-size: 28px; }
</style>`;
function answer(system: string, input: string): string {
  if (system.startsWith("You plan")) return JSON.stringify({ title: "The mill girls of Lowell", questions: [], slides: [{ title: "They struck before they could vote", plan: "Opening statement." }, { title: "Wages fell as output rose", plan: "A bar chart." }, { title: "How a strike spread", plan: "A diagram of three steps." }] });
  if (system.startsWith("You help a person change a whole")) return JSON.stringify({ vars: { "--accent": "#7ad1ff" }, slides: [{ id: /<slide id="([^"]+)"/u.exec(input)?.[1], ask: "Shorten the title." }], say: "A bluer accent, and a shorter first title." });
  if (system.startsWith("Describe the picture")) return "Two women stand at a loom in a cotton mill.";
  if (system.includes("You check one finished slide")) return "OK";
  if (system.includes("You design") || system.includes("Design the look of the whole deck")) return `${LOOK}\n${section("They struck before they could vote", `<p data-piece="text" data-id="lead" class="body wide">In <span data-claim data-src="${/<source id="([^"]+)"/u.exec(input)?.[1]}" data-quote="In 1834 the workers turned out">1834</span> the workers of Lowell turned out. <span data-claim>Some 9,000 joined them.</span></p>`)}\n<!-- look: mill green and brass -->`;
  if (system.includes("You redesign one slide")) {
    const contents = /<contents[^>]*>([\s\S]*)<\/contents>/u.exec(input)?.[1] ?? "";
    const pieces = [...contents.matchAll(/<(text|chart|image|table)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/gu)].map(([, kind, attrs = "", body = ""], i) => {
      const id = /id="([^"]+)"/u.exec(attrs)?.[1];
      if (kind === "chart") return `<div data-piece="chart" data-id="c${i}" data-ref="${id}" style="width:700px;height:300px"></div>`;
      if (kind === "image") return `<img data-piece="image" data-id="i${i}" data-asset="${id}" alt="From the original" style="width:260px;height:180px">`;
      if (kind === "table") return `<table data-piece="text" data-id="t${i}">${body}</table>`;
      return `<p data-piece="text" data-id="x${i}" class="${i ? "body" : "title"}">${body.replace(/\n/gu, "<br>")}</p>`;
    });
    return `<section class="slide"><div class="page">${pieces.join("")}</div></section>`;
  }
  if (system.includes("You change one slide")) {
    const was = /<slide[^>]*>([\s\S]*)<\/slide>/u.exec(input)?.[1] ?? "";
    return was.replace(/(<h1[^>]*data-id="title"[^>]*>)[^<]*/u, "$1A changed title");
  }
  const title = /Make slide \d+: (.*)/u.exec(input)?.[1] ?? "A slide";
  return title.startsWith("Wages")
    ? section(title, `<div data-piece="chart" data-id="wages" style="width:900px;height:380px" data-chart='{"type":"bar","labels":["1830","1840","1850"],"series":[{"name":"Wages","values":[100,91,78]}],"unit":"%","highlight":2}'></div>`)
    : section(title, `<svg data-piece="diagram" data-id="steps" viewBox="0 0 1100 300" width="1100" height="300"><g fill="var(--panel)" stroke="var(--accent)" stroke-width="3"><rect x="10" y="90" width="260" height="120"/><rect x="420" y="90" width="260" height="120"/><rect x="830" y="90" width="260" height="120"/></g><path d="M270 150H420M680 150H830" stroke="var(--accent)" stroke-width="3"/><g font-size="26" text-anchor="middle" fill="var(--ink)"><text x="140" y="158">One room</text><text x="550" y="158">One mill</text><text x="960" y="158">The city</text></g></svg>`);
}

async function scripted(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path === "/v1/catalog") return Response.json(CATALOG);
  if (path === "/v1/quota") return Response.json(quotaSnapshotBody());
  if (path === "/v1/search") return Response.json({ results: [{ title: "Lowell mill strikes", link: "https://example.org/lowell", snippet: "In 1834 the workers turned out against a cut in wages." }] });
  if (path !== "/v1/chat/completions") return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  const { messages } = (await request.json()) as { messages: Array<{ content: string | Array<{ text?: string }> }> };
  const words = messages.map((m) => (typeof m.content === "string" ? m.content : m.content.map((p) => p.text ?? "").join("\n")));
  const text = answer(words[0] ?? "", words[1] ?? "");
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      async start(controller) {
        for (let at = 0; at < text.length; at += 200) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text.slice(at, at + 200) }, finish_reason: null }] })}\n\n`));
          await new Promise((r) => setTimeout(r, 15));
        }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 4000, completion_tokens: 2000 } })}\n\ndata: [DONE]\n\n`));
        controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
}

const fetcher = (run: (r: Request) => Promise<Response>) => ({ fetch: (i: RequestInfo | URL, init?: RequestInit) => run(new Request(i, init)) }) as unknown as Fetcher;
/** Real mode: forward to the local key-holding proxy. The test-issuer JWT is not sent on. */
const forwarder = (base: string) =>
  fetcher((request) => {
    const url = new URL(request.url);
    const headers = new Headers(request.headers);
    headers.delete("x-cail-identity-jwt");
    return fetch(`${base}${url.pathname}${url.search}`, { method: request.method, headers, body: request.body, signal: request.signal });
  });

export default {
  async fetch(request: Request, env: DevEnv, ctx: ExecutionContext): Promise<Response> {
    const iss = await (issuer ??= createTestIdentityIssuer());
    const local = new URL(request.url);
    if (local.pathname === "/" || local.pathname === "/launch/slides") return Response.redirect(`${local.origin}/slides/`, 302);
    const open = local.pathname.startsWith("/slides/p/");
    const headers = new Headers(request.headers);
    // Like Doorway, public paths carry no identity.
    if (!open) {
      const subject = TEST_SUBJECTS.alice;
      headers.set("x-cail-identity-jwt", await iss.mintIdentityJwt({ audience: APP_AUDIENCE, subject }));
      headers.set("x-cail-gateway-identity-jwt", await iss.mintIdentityJwt({ audience: "cail:gateway", subject }));
    }
    if (request.method !== "GET" && request.method !== "HEAD") headers.set("origin", ORIGIN);
    const forwarded = new Request(new URL(`${local.pathname}${local.search}`, ORIGIN), { method: request.method, headers, body: request.body, signal: request.signal, redirect: "manual" });
    const response = await worker.fetch(forwarded, { ...env, GATEWAY: env.GATEWAY_PROXY ? forwarder(env.GATEWAY_PROXY) : fetcher(scripted), CAIL_IDENTITY_JWKS: iss.jwksJson, CAIL_IDENTITY_ISSUER: iss.issuer, CAIL_LOG_ENV: "development" }, ctx);
    const out = new Response(response.body, response);
    for (const name of ["location", "content-security-policy"]) {
      const value = out.headers.get(name);
      if (value) out.headers.set(name, value.replaceAll(ORIGIN, local.origin));
    }
    return out;
  },
} satisfies ExportedHandler<DevEnv>;
