import type { DeckStore } from "./store/DeckStore";

export interface Env {
  ASSETS?: Fetcher;
  /** Service binding to the Gateway Worker (cail-model-api, entrypoint GatewayInternal). */
  GATEWAY?: Fetcher;
  DB: D1Database;
  FILES: R2Bucket;
  DECKS: DurableObjectNamespace<DeckStore>;
  CF_VERSION_METADATA?: { id: string; tag: string; timestamp: string };
  CAIL_IDENTITY_JWKS?: string;
  CAIL_IDENTITY_JWKS_NEXT?: string;
  CAIL_IDENTITY_ISSUER?: string;
  CAIL_LOG_ENV?: string;
  /** Models a person may pick: "id|note, id|note". The first is the default. */
  MODELS?: string;
  MAX_DECKS?: string;
  MAX_STORED_BYTES?: string;
  RETENTION_DAYS?: string;
}
