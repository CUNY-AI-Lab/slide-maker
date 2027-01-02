/// <reference types="vite/client" />
import type { D1Migration } from "cloudflare:test";
import type { DeckStore } from "../worker/src/store/DeckStore";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      DECKS: DurableObjectNamespace<DeckStore>;
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
export {};
