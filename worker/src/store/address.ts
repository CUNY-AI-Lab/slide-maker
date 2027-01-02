// The ONLY place that turns (owner, deck) into a Durable Object or a file path. Ownership is checked in D1 first.
import type { Env } from "../env";

export const deckStub = (env: Env, subject: string, deckId: string) => env.DECKS.get(env.DECKS.idFromName(`${subject}:${deckId}`));

/** File paths never carry the raw subject. */
export async function deckPrefix(subject: string, deckId: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(subject));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  return `u/${hash}/${deckId}/`;
}
export const publicPrefix = (publicId: string) => `p/${publicId}/`;
