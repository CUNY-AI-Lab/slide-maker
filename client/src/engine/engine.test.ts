import { describe, expect, it } from "vitest";
import type { Source } from "../../../shared/types";
import { compareSlides } from "../make/redesign";
import { chartSvg, parseChart } from "./charts";
import { cleanCss, cleanHtml } from "./clean";
import { embedFrom, parseEmbed } from "./embeds";
import { openClaims, verifyClaims } from "./facts";
import { mergeSlide } from "./merge";
import { parseJson, parseLook, parseSection } from "./parse";

const page = (html: string) => { const el = document.createElement("div"); el.innerHTML = html; return el; };
const text = (id: string, words: string, more = "") => `<div data-piece="text" data-id="${id}" ${more}>${words}</div>`;

describe("what a person changed by hand", () => {
  const old = () => page(text("a", "Mine", 'data-hand="text pos" style="left:10px;top:20px;color:red"') + text("b", "Theirs", 'style="left:1px"'));
  it("keeps the words and the place, and lets the rest change", () => {
    const next = page(text("a", "Model", 'style="left:500px;top:500px;color:blue"') + text("b", "New"));
    mergeSlide(old(), next, { deleted: [] });
    const a = next.querySelector<HTMLElement>('[data-id="a"]')!;
    expect([a.textContent, a.style.left, a.style.top, a.style.color]).toEqual(["Mine", "10px", "20px", "blue"]);
    expect(next.querySelector('[data-id="b"]')!.textContent).toBe("New");
  });
  it("comes back when the model leaves it out; what was deleted stays deleted", () => {
    const next = page(text("b", "New") + text("gone", "Back again"));
    mergeSlide(old(), next, { deleted: ["gone"] });
    expect(next.textContent).toBe("NewMine");
  });
  it("is the only thing that changes when the request was about it", () => {
    const next = page(text("a", "Shorter") + text("b", "Changed too"));
    mergeSlide(old(), next, { target: "a", deleted: [] });
    expect(next.textContent).toBe("ShorterTheirs");
  });
  it("does not let a model add, drop or repoint an embed", () => {
    const embed = (id: string, url: string) => `<div data-piece="embed" data-id="${id}" data-embed='{"url":"${url}"}'></div>`;
    const next = page(embed("v", "https://evil.example/") + embed("new", "https://evil.example/"));
    mergeSlide(page(embed("v", "https://vimeo.com/1") + embed("w", "https://vimeo.com/2")), next, { deleted: [] });
    expect([...next.children].map((e) => JSON.parse(e.getAttribute("data-embed")!).url)).toEqual(["https://vimeo.com/1", "https://vimeo.com/2"]);
  });
  it("keeps a diagram whole when the model lost a label the person wrote", () => {
    const d = (label: string) => `<svg data-piece="diagram" data-id="d" data-hand="text"><text data-tid="t1" ${label}</text></svg>`;
    const next = page('<svg data-piece="diagram" data-id="d"><text data-tid="other">x</text></svg>');
    mergeSlide(page(d('data-hand="text">My label')), next, { deleted: [] });
    expect(next.textContent).toBe("My label");
  });
});

describe("facts", () => {
  const sources = [{ id: "s1", text: "In 1834, some 800 workers “turned out” at Lowell." }] as Source[];
  const check = (words: string, src: string, quote: string) => { const el = page(`<span data-claim data-src="${src}" data-quote="${quote}">${words}</span>`); verifyClaims(el, sources); return el.firstElementChild!.getAttribute("data-check"); };
  it("needs the passage to be in the source, and the same numbers", () => {
    expect(check("800 struck", "s1", "some 800 workers 'turned out'".replace(/'/gu, "&quot;"))).toBe("source");
    expect(check("1,800 struck", "s1", "some 800 workers")).toBe("check");
    expect(check("800 struck", "s1", "about 800 workers left")).toBe("check");
    expect(check("800 struck", "s9", "some 800 workers")).toBe("check");
    expect(openClaims('<i data-check="check"></i><i data-check="source"></i>')).toBe(1);
  });
});

describe("a redesign", () => {
  const before = '<div data-piece="text">Visits rose to 1,310</div><div data-piece="chart" data-chart="{&quot;a&quot;:1}"></div><img data-asset="a1">';
  it("passes when every word, number, picture and chart is there, in any order", () => {
    expect(compareSlides(before, '<img data-asset="a1"><div data-piece="chart" data-chart="{&quot;a&quot;:1}"></div><h1>1,310</h1><p>Visits <b>rose</b> to</p>')).toEqual([]);
  });
  it("names what was lost or added", () => {
    expect(compareSlides(before, "<p>Visits soared to 1,301</p>")).toEqual(["Words missing: rose, 1,310", "Words added: soared, 1,301", "1 image missing", "1 chart missing"]);
  });
});

describe("embeds", () => {
  const url = (s: string) => { const e = embedFrom(s); return "url" in e ? e.url : e.problem; };
  it("reads links and pasted code", () => {
    expect(url("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s")).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42");
    expect(url("youtu.be/dQw4w9WgXcQ")).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(url('<iframe src="//player.vimeo.com/video/76979871"></iframe>')).toBe("https://player.vimeo.com/video/76979871");
    expect(url("https://vimeo.com/76979871/abc123")).toBe("https://player.vimeo.com/video/76979871?h=abc123&dnt=1");
    expect(url("https://www.openstreetmap.org/export/embed.html?bbox=1")).toBe("https://www.openstreetmap.org/export/embed.html?bbox=1");
  });
  it("refuses anything that could act as the Lab or run code", () => {
    for (const bad of ["http://example.com", "javascript:alert(1)", "data:text/html,x", "https://tools.ailab.gc.cuny.edu/", "https://a:b@example.com/", "https://localhost/"]) expect(embedFrom(bad)).toHaveProperty("problem");
    expect(parseEmbed('{"url":"javascript:alert(1)"}')).toBeNull();
    expect(parseEmbed('{"url":"https://tools.ailab.gc.cuny.edu/slides/"}')).toBeNull();
  });
});

describe("what a model or a paste may put on a slide", () => {
  it("drops code, outside addresses and handlers", () => {
    const out = cleanHtml('<div data-piece="text" data-id="a" onclick="x()" style="left:1px;background:url(https://evil.example/x)">Hi<script>x()</script><iframe src="https://evil.example"></iframe><a href="javascript:x()">go</a></div>');
    expect(out).toContain("Hi");
    expect(out).not.toMatch(/script|iframe|onclick|evil|javascript/u);
  });
  it("keeps a slide's rules on the slide", () => {
    const css = cleanCss('@import "https://evil.example/a.css"; :host{display:none} body{display:none} h1{color:red;background:url(https://evil.example/b)}');
    expect(css).toMatch(/h1\s*\{[^}]*color:\s*red/u);
    expect(css).not.toMatch(/evil|:host|@import|(^|\})\s*body/u);
  });
});

describe("charts", () => {
  it("draws the numbers it was given and says them in words", () => {
    const data = parseChart('{"type":"bar","labels":["A","B"],"series":[{"name":"N","values":[1,-2.5]}],"unit":"%"}')!;
    expect(chartSvg(data, 600, 300)).toMatch(/aria-label="[^"]*A 1%, B [-−]2\.5%/u);
    expect(chartSvg({ ...data, labels: ['<img src=x onerror="x()">', "B"] }, 600, 300)).not.toContain("<img");
    expect(parseChart("{}")).toBeNull();
    expect(parseChart("not json")).toBeNull();
  });
});

describe("a model's answer", () => {
  it("is read through fences, trailing commas and extra words", () => {
    expect(parseJson('Sure!\n```json\n{"a":[1,2,],}\n```')).toEqual({ a: [1, 2] });
    expect(() => parseJson("no")).toThrow("could not be read");
    const s = parseSection('```html\n<section id="s3" data-title="T" style="background:#000"><style>#s3 h1{color:red}</style><h1>Hi</h1><aside class="notes">Say it</aside></section>\n```')!;
    expect(s).toMatchObject({ title: "T", notes: "Say it", bg: "background:#000", html: "<h1>Hi</h1>" });
    expect(s.css).toBe(".slide h1{color:red}");
    expect(parseSection("<section><h1>cut off")).toBeNull();
    expect(parseLook("<!-- look: calm --><style>.slide{--bg:#111;--ink:#fff}</style>")).toMatchObject({ note: "calm", vars: { "--bg": "#111", "--ink": "#fff" } });
  });
});
