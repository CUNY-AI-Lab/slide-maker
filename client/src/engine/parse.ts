// Reading what the model sent back.
import { cleanCss } from "./clean";

const fence = (s: string) => s.replace(/```[a-z]*\n?/giu, "");

export function parseJson<T>(answer: string): T {
  const text = fence(answer);
  const from = text.indexOf("{");
  const to = text.lastIndexOf("}");
  if (from < 0 || to < from) throw new Error("The model's answer could not be read. Try again.");
  const body = text.slice(from, to + 1);
  try {
    return JSON.parse(body) as T;
  } catch {
    try {
      return JSON.parse(body.replace(/,\s*([}\]])/gu, "$1").replace(/[\u0000-\u001f]+/gu, " ")) as T;
    } catch {
      throw new Error("The model's answer could not be read. Try again.");
    }
  }
}

export interface RawSlide { html: string; css: string; bg: string; title: string }

/** One <section>, split into its pieces, and its own rules. Null when there is none. Speaker notes a model
 * writes are thrown away: notes are only what the person wrote, or had in their PowerPoint. */
export function parseSection(answer: string): RawSlide | null {
  const text = fence(answer);
  const from = text.search(/<section\b/iu);
  if (from < 0) return null;
  const to = text.lastIndexOf("</section>");
  if (to < from) return null;
  const section = new DOMParser().parseFromString(text.slice(from, to + 10), "text/html").querySelector("section");
  if (!section) return null;
  const css = [...section.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n");
  section.querySelectorAll("style, .notes, aside").forEach((el) => el.remove());
  // Rules for #s3 and the like would stop matching: the section has no id once it is stored.
  const id = section.id;
  return { html: section.innerHTML, css: id ? css.replaceAll(new RegExp(`(section)?(\\.slide)?#${id.replace(/[^\w-]/gu, "")}\\b`, "gu"), ".slide") : css, bg: section.getAttribute("style") ?? "", title: section.dataset.title ?? "" };
}

export interface RawLook { css: string; vars: Record<string, string>; note: string }
export function parseLook(answer: string): RawLook | null {
  const text = fence(answer);
  const start = text.search(/<section\b/iu);
  const head = start < 0 ? text : text.slice(0, start);
  const css = [...head.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/giu)].map((m) => m[1]).join("\n");
  if (!css.trim()) return null;
  const vars: Record<string, string> = {};
  for (const block of cleanCss(css).matchAll(/\.slide\s*\{([^}]*)\}/gu)) for (const m of (block[1] as string).matchAll(/(--[a-z][a-z0-9-]*)\s*:\s*([^;]+)/gu)) vars[m[1] as string] = (m[2] as string).trim();
  return { css, vars, note: /<!--\s*look:([\s\S]*?)-->/iu.exec(text)?.[1]?.trim() ?? "" };
}
