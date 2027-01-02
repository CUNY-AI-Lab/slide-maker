-- Index only: which decks a person has, their sizes, the retention clock, and public copies.
-- Slide text lives in the deck's Durable Object and, once published, in R2.
CREATE TABLE decks (
  id TEXT PRIMARY KEY,
  owner_subject TEXT NOT NULL,
  title TEXT NOT NULL,
  slide_count INTEGER NOT NULL DEFAULT 0,
  stored_bytes INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_active_at INTEGER NOT NULL,
  delete_after INTEGER NOT NULL
);
CREATE INDEX decks_owner ON decks(owner_subject, last_active_at DESC);
CREATE INDEX decks_delete_after ON decks(delete_after);
-- taken_down is set by staff (scripts/take-down.mjs). It stays set, so the owner cannot publish that deck again.
CREATE TABLE published (
  deck_id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  owner_subject TEXT NOT NULL,
  indexable INTEGER NOT NULL DEFAULT 0,
  live INTEGER NOT NULL DEFAULT 1,
  taken_down INTEGER NOT NULL DEFAULT 0,
  published_at INTEGER NOT NULL
);
