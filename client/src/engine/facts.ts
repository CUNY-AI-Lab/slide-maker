import type { Source } from "../../../shared/types";

const plain = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"').replace(/[‐-―]/gu, "-").replace(/[^\p{L}\p{N}%$€£'".-]+/gu, " ").trim();
const numbers = (s: string) => [...s.matchAll(/\d+(?:[.,]\d+)*/gu)].map((m) => m[0].replace(/,/gu, ""));

/**
 * Marks each claim "source" or "check". A claim counts as sourced only when the passage it names is
 * really in that source, and every number in the claim is in that passage. Returns how many to check.
 */
export function verifyClaims(root: ParentNode, sources: Source[]): number {
  const texts = new Map<string, string>();
  let open = 0;
  for (const el of root.querySelectorAll("[data-claim]")) {
    const source = sources.find((s) => s.id === el.getAttribute("data-src"));
    const quote = plain(el.getAttribute("data-quote") ?? "");
    let ok = false;
    if (source && quote.length >= 8) {
      if (!texts.has(source.id)) texts.set(source.id, plain(source.text));
      const had = numbers(quote);
      ok = (texts.get(source.id) as string).includes(quote) && numbers(el.textContent ?? "").every((n) => had.includes(n));
    }
    el.setAttribute("data-check", ok ? "source" : "check");
    if (!ok) open++;
  }
  return open;
}
export const openClaims = (html: string) => (html.match(/data-check="check"/gu) ?? []).length;
