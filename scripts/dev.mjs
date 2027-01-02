// `npm run dev`: the real Worker behind a local stand-in for Doorway (scripts/dev/dev-worker.ts),
// at http://127.0.0.1:8787/slides/ (PORT overrides). Sign-in is simulated with a throwaway issuer.
// Model calls go to a scripted Gateway double unless CAIL_API_KEY is set, in which case they go to
// the real Gateway through a local proxy that keeps the key in memory and charges its owner.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { startGatewayProxy } from "./dev/gateway-proxy.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const config = "scripts/dev/wrangler.dev.jsonc";
const port = process.env.PORT || "8787";
// STATE keeps a second server's data apart from the first's.
const state = process.env.STATE ? ["--persist-to", process.env.STATE] : [];
const run = (args) => spawnSync("npx", args, { cwd: root, stdio: "inherit" });

if (!existsSync(`${root}client/dist/index.html`) || process.argv.includes("--build")) {
  if (run(["vite", "build", "--config", "client/vite.config.ts"]).status !== 0) process.exit(1);
}
if (run(["wrangler", "d1", "migrations", "apply", "cail-slides-dev", "--local", "-c", config, ...state]).status !== 0) process.exit(1);

const args = ["wrangler", "dev", "-c", config, "--port", port, "--ip", "127.0.0.1", ...state];
const key = process.env.CAIL_API_KEY?.trim();
if (key) {
  const proxy = await startGatewayProxy(key);
  args.push("--var", `GATEWAY_PROXY:${proxy.url}`);
  console.log("Real Gateway mode: every model call is charged to the CAIL_API_KEY owner's allowance.");
} else {
  console.log("Scripted Gateway mode: answers are canned. Set CAIL_API_KEY to use real models.");
}
console.log(`CAIL Slides, local: http://127.0.0.1:${port}/slides/`);
const child = spawn("npx", args, { cwd: root, stdio: "inherit", env: { ...process.env, CAIL_API_KEY: "" } });
child.on("exit", (code) => process.exit(code ?? 0));
