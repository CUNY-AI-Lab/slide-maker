// A picture of a slide, made in this browser: the laid-out section becomes an SVG image with its
// fonts and pictures inside, drawn to a canvas. Nothing is sent anywhere to do it.
import { H, slideCss, W, type DrawnSlide, type DrawOptions, type Look, offscreen } from "./slide";
import fontsHref from "virtual:slide-fonts";

const cache = new Map<string, Promise<string>>();
function dataUrl(url: string): Promise<string> {
  let held = cache.get(url);
  if (!held) {
    held = fetch(url).then(async (r) => {
      if (!r.ok) throw new Error("not loaded");
      const blob = await r.blob();
      return new Promise<string>((done, fail) => {
        const reader = new FileReader();
        reader.onload = () => done(String(reader.result));
        reader.onerror = () => fail(new Error("not read"));
        reader.readAsDataURL(blob);
      });
    });
    cache.set(url, held);
    held.catch(() => cache.delete(url));
    if (cache.size > 120) cache.delete(cache.keys().next().value as string);
  }
  return held;
}
export const assetData = dataUrl;

let sheet: Promise<Array<{ family: string; italic: boolean; range: Array<[number, number]>; css: string; url: string }>> | null = null;
function fontFaces() {
  sheet ??= fetch(fontsHref).then(async (r) =>
    [...(await r.text()).matchAll(/@font-face\s*\{([^}]*)\}/gu)].map((m) => {
      const css = m[1] as string;
      const range = (/unicode-range:\s*([^;]+)/u.exec(css)?.[1] ?? "U+0-10FFFF").split(",").map((part): [number, number] => {
        const [a = "0", b] = part.trim().replace(/^U\+/iu, "").split("-");
        return [parseInt(a.replace(/\?/gu, "0"), 16), parseInt(b ?? a.replace(/\?/gu, "F"), 16)];
      });
      return { family: /font-family:\s*["']?([^;"']+)/u.exec(css)?.[1] ?? "", italic: /font-style:\s*italic/u.test(css), range, css, url: new URL(/url\(([^)]+)\)/u.exec(css)?.[1]?.replace(/["']/gu, "") ?? "", new URL(fontsHref, location.href)).href };
    }),
  );
  return sheet;
}

/** @font-face rules, fonts inside, for just the letters and families these sections use. */
export async function fontsFor(sections: HTMLElement[]): Promise<string> {
  const wanted = new Map<string, Set<number>>();
  for (const section of sections)
    for (const el of section.querySelectorAll("*")) {
      const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("");
      if (!text.trim()) continue;
      const s = getComputedStyle(el);
      const key = `${s.fontFamily.split(",")[0]?.replace(/["']/gu, "").trim()}|${s.fontStyle === "italic"}`;
      const letters = wanted.get(key) ?? new Set<number>();
      for (const ch of s.textTransform === "uppercase" ? text + text.toUpperCase() : text) letters.add(ch.codePointAt(0) as number);
      wanted.set(key, letters);
    }
  const faces = (await fontFaces()).filter((f) => {
    const letters = wanted.get(`${f.family}|${f.italic}`) ?? (f.italic ? undefined : wanted.get(`${f.family}|true`));
    return letters && [...letters].some((c) => f.range.some(([a, b]) => c >= a && c <= b));
  });
  return (await Promise.all(faces.map(async (f) => `@font-face{${f.css.replace(/url\([^)]+\)/u, `url(${await dataUrl(f.url)})`)}}`))).join("\n");
}

/** Draws one element of a laid-out slide (or the whole section) to an image. */
export async function picture(section: HTMLElement, css: string, options: { piece?: HTMLElement | SVGElement; scale?: number; type?: "image/jpeg" | "image/png" } = {}): Promise<string> {
  const { piece, scale = 1, type = "image/jpeg" } = options;
  const copy = section.cloneNode(true) as HTMLElement;
  let [x, y, w, h] = [0, 0, W, H];
  if (piece) {
    const at = [...section.children].indexOf(piece);
    [...copy.children].forEach((el, i) => i !== at && el.remove());
    const pad = 12;
    const box = piece as HTMLElement;
    x = parseFloat(box.style.left) - pad;
    y = parseFloat(box.style.top) - pad;
    w = parseFloat(box.style.width) + pad * 2;
    h = parseFloat(box.style.height) + pad * 2;
    copy.style.background = "transparent";
  }
  await Promise.all([...copy.querySelectorAll("img")].map(async (img) => img.setAttribute("src", await dataUrl(img.src).catch(() => ""))));
  const body = new XMLSerializer().serializeToString(copy);
  const style = `${await fontsFor([section])}\n${css.replaceAll(":host", ".host")}${piece ? "\n.slide{background:transparent!important;overflow:visible!important}" : ""}`.replace(/&/gu, "&amp;").replace(/</gu, "&lt;");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * scale}" height="${h * scale}" viewBox="${x} ${y} ${w} ${h}"><foreignObject x="0" y="0" width="${W}" height="${H}" style="overflow:visible"><div xmlns="http://www.w3.org/1999/xhtml" class="host"><style>${style}</style>${body}</div></foreignObject></svg>`;
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  // Safari draws fonts and pictures a moment after the image reports itself ready.
  if (/^((?!chrome|android).)*safari/iu.test(navigator.userAgent)) {
    await new Promise((r) => setTimeout(r, 250));
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  }
  return canvas.toDataURL(type, 0.82);
}

/** A picture of a stored slide, or null where the browser will not make one. */
export async function slidePicture(look: Look, slide: DrawnSlide, options: DrawOptions, scale = 0.8): Promise<string | null> {
  try {
    return await offscreen(look, slide, options, (section) => picture(section, slideCss(look, slide), { scale }));
  } catch {
    return null;
  }
}
