// A local forwarder to the public CAIL Gateway for development and evaluation runs. It holds a
// personal Gateway key in this process's memory only (from CAIL_API_KEY), never prints or writes it,
// and adds it as the Authorization header on each forwarded request. Listens on 127.0.0.1 only.
import { createServer } from "node:http";
import { Readable } from "node:stream";

const UPSTREAM = "https://tools.ailab.gc.cuny.edu";
const ALLOWED = new Set(["/v1/catalog", "/v1/quota", "/v1/embeddings", "/v1/chat/completions", "/v1/search"]);

export function startGatewayProxy(key, { port = 0, onCall } = {}) {
  if (!key || !/^[\x21-\x7e]+$/.test(key)) throw new Error("CAIL_API_KEY is missing or malformed.");
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (!ALLOWED.has(url.pathname)) {
      res.writeHead(404).end();
      return;
    }
    const headers = new Headers();
    for (const name of ["content-type", "accept", "x-cail-app", "x-cail-request-id", "x-cail-session-id", "traceparent"]) {
      const value = req.headers[name];
      if (typeof value === "string") headers.set(name, value);
    }
    headers.set("authorization", `Bearer ${key}`);
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    try {
      // The request is read whole so a caller can be told which model it named (for cost accounting).
      const body = req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(await Array.fromAsync(Readable.toWeb(req)));
      let model = null;
      if (body && url.pathname !== "/v1/run") {
        try {
          model = JSON.parse(body.toString("utf8")).model ?? null;
        } catch {
          model = null;
        }
      }
      const upstream = await fetch(`${UPSTREAM}${url.pathname}${url.search}`, { method: req.method, headers, body, signal: controller.signal });
      const out = {};
      upstream.headers.forEach((value, name) => {
        if (!["content-encoding", "content-length", "transfer-encoding", "connection"].includes(name)) out[name] = value;
      });
      res.writeHead(upstream.status, out);
      // The reply's token usage, when it carries one (the last "usage" object in a JSON body or stream).
      let tail = "";
      const decoder = new TextDecoder();
      if (upstream.body)
        for await (const chunk of upstream.body) {
          res.write(chunk);
          if (onCall) tail = (tail + decoder.decode(chunk, { stream: true })).slice(-8192);
        }
      res.end();
      // Token counts from the last "usage" object (it may nest details, so the two counts are read alone).
      const last = (name) => [...tail.matchAll(new RegExp(`"${name}"\\s*:\\s*(\\d+)`, "gu"))].at(-1)?.[1];
      const prompt = last("prompt_tokens");
      const completion = last("completion_tokens");
      const usage = prompt === undefined && completion === undefined ? null : { prompt_tokens: Number(prompt ?? 0), completion_tokens: Number(completion ?? 0) };
      onCall?.({ path: url.pathname, status: upstream.status, model, app: req.headers["x-cail-app"] ?? null, usage });
    } catch {
      if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { code: "upstream_unavailable", message: "The local Gateway proxy could not reach the Gateway." } }));
    }
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` })));
}
