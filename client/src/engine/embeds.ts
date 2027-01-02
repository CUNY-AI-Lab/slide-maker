// An embed keeps an address, never pasted code.
export interface Embed { url: string; title: string; kind: "video" | "page" }

const OURS = /(^|\.)(ailab\.gc\.cuny\.edu|cuny\.qzz\.io)$/iu;

/** Turns what a person pasted (a link, or an iframe's code) into an embed, or says why not. */
export function embedFrom(input: string): Embed | { problem: string } {
  const text = input.trim();
  const frame = /<iframe/iu.test(text) ? new DOMParser().parseFromString(text, "text/html").querySelector("iframe") : null;
  const raw = frame ? (frame.getAttribute("src") ?? "") : text;
  let url: URL;
  try {
    url = new URL(raw.startsWith("//") ? `https:${raw}` : /^[a-z]+:/iu.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { problem: "Paste a web address, or the embed code the site gives you." };
  }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) return { problem: "Only addresses that start with https:// can be embedded." };
  if (OURS.test(url.hostname)) return { problem: "Pages on the CUNY AI Lab's own sites can't be embedded." };
  const title = frame?.getAttribute("title")?.slice(0, 200) ?? "";
  const host = url.hostname.replace(/^(www|m)\./u, "");
  const video = (address: string, name: string): Embed => ({ url: address, title: title || name, kind: "video" });
  if (host === "youtu.be" || host === "youtube.com" || host === "youtube-nocookie.com") {
    const id = host === "youtu.be" ? url.pathname.slice(1) : (url.searchParams.get("v") ?? /\/(?:embed|shorts|live)\/([\w-]+)/u.exec(url.pathname)?.[1] ?? "");
    const start = parseInt(url.searchParams.get("start") ?? url.searchParams.get("t") ?? "", 10);
    if (/^[\w-]{6,20}$/u.test(id)) return video(`https://www.youtube-nocookie.com/embed/${id}${start > 0 ? `?start=${start}` : ""}`, "YouTube video");
  }
  if (host === "vimeo.com") {
    const m = /^\/(?:.*\/)?(\d+)(?:\/([0-9a-f]+))?$/u.exec(url.pathname);
    if (m) return video(`https://player.vimeo.com/video/${m[1]}${m[2] ? `?h=${m[2]}&dnt=1` : "?dnt=1"}`, "Vimeo video");
  }
  if (host === "player.vimeo.com") return video(url.href, "Vimeo video");
  if (host === "archive.org") {
    const m = /^\/(?:details|embed)\/([^/]+)/u.exec(url.pathname);
    if (m) return video(`https://archive.org/embed/${m[1]}`, "Internet Archive");
  }
  if (/(^|\.)kaltura\.com$/u.test(host)) return video(url.href, "Kaltura video");
  return { url: url.href, title: title || host, kind: "page" };
}

/** A stored embed, checked again before it is used. */
export function parseEmbed(text: string | null): Embed | null {
  try {
    const raw = JSON.parse(text ?? "") as Partial<Embed>;
    const url = new URL(String(raw.url));
    if (url.protocol !== "https:" || OURS.test(url.hostname)) return null;
    return { url: url.href, title: String(raw.title ?? "").slice(0, 200), kind: raw.kind === "video" ? "video" : "page" };
  } catch {
    return null;
  }
}
