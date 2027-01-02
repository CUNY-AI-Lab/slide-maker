// Model output, imported files and saved slides are all untrusted. Everything drawn on a page goes
// through here first: an allowed list of elements, attributes and CSS, and nothing else. The page's
// Content-Security-Policy (no inline scripts, no outside addresses) is the second wall.
const HTML = new Set("div span p h1 h2 h3 h4 h5 h6 ul ol li em strong b i u s br sub sup small blockquote q cite figure figcaption table caption thead tbody tfoot tr td th img a".split(" "));
const SVG = new Set("svg g path rect circle ellipse line polyline polygon text tspan textPath defs linearGradient radialGradient stop clipPath mask pattern marker title desc use".split(" "));
const DROP = new Set("script style template iframe object embed link meta base form input button textarea select video audio source noscript head foreignobject animate animatetransform animatemotion set".split(" "));
const ATTRS = new Set("class style alt title colspan rowspan start lang dir data-piece data-id data-tid data-asset data-chart data-ref data-embed data-hand data-claim data-src data-quote data-check data-wanted".split(" "));
const SVG_ATTRS = /^(id|viewBox|preserveAspectRatio|x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|fx|fy|d|points|width|height|dx|dy|rotate|transform|offset|pathLength|textLength|lengthAdjust|startOffset|text-anchor|dominant-baseline|alignment-baseline|baseline-shift|font-(family|size|weight|style)|letter-spacing|word-spacing|fill(-opacity|-rule)?|stroke(-width|-opacity|-linecap|-linejoin|-dasharray|-dashoffset|-miterlimit)?|opacity|color|stop-(color|opacity)|clip-(path|rule)|mask|marker-(start|mid|end)|gradient(Units|Transform)|patternUnits|patternContentUnits|patternTransform|clipPathUnits|maskUnits|maskContentUnits|spreadMethod|refX|refY|marker(Width|Height|Units)|orient|paint-order|vector-effect|visibility|role|aria-hidden|aria-label)$/u;
const SVG_NS = "http://www.w3.org/2000/svg";

/** CSS with everything removed that could load, run or leave the slide. */
export function cleanCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//gu, "")
    .replace(/<[^>]*>?/gu, "")
    .replace(/\\[0-9a-f]{1,6}\s?|\\/giu, "")
    .replace(/@(import|charset|namespace)[^;]*;?/giu, "")
    .replace(/@(font-face|keyframes|-webkit-keyframes|property)[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/giu, "")
    .replace(/\burl\(\s*(['"]?)(?!#)[^)]*\)/giu, "none")
    .replace(/\b(image-set|-webkit-image-set|image|src|expression|element|paint)\(/giu, "none(")
    .replace(/(behavior|-moz-binding)\s*:/giu, "x:")
    .replace(/position\s*:\s*(fixed|sticky)/giu, "position:absolute")
    // A slide's rules may style the slide, never the element of the page that holds it.
    .replace(/:host(-context)?(\([^)]*\))?|:root\b/giu, ".slide")
    .replace(/(^|[},\s])(html|body)(?=\s*[,{])/giu, "$1.slide");
}

const safeHref = (href: string) => (/^(https?:|mailto:)/iu.test(href.trim()) ? href.trim() : null);

function cleanElement(el: Element, doc: Document): Node | null {
  const name = el.localName;
  const isSvg = el.namespaceURI === SVG_NS;
  if (DROP.has(name.toLowerCase())) return null;
  const allowed = isSvg ? SVG.has(name) : HTML.has(name);
  const out: Element | DocumentFragment = allowed ? (isSvg ? doc.createElementNS(SVG_NS, name) : doc.createElement(name)) : doc.createDocumentFragment();
  if (allowed) {
    const target = out as Element;
    for (const { name: attr, value } of [...el.attributes]) {
      if (attr === "style") {
        const style = cleanCss(value).replace(/[{}]/gu, "");
        if (style.trim()) target.setAttribute("style", style);
      } else if (ATTRS.has(attr)) target.setAttribute(attr, value);
      else if (isSvg && SVG_ATTRS.test(attr) && (!/url\(/iu.test(value) || /^url\(\s*['"]?#[\w-]+['"]?\s*\)$/u.test(value.trim()))) target.setAttribute(attr, value);
      else if (isSvg && name === "use" && (attr === "href" || attr === "xlink:href") && value.startsWith("#")) target.setAttribute("href", value);
      else if (name === "a" && attr === "href" && safeHref(value)) {
        target.setAttribute("href", safeHref(value) as string);
        target.setAttribute("target", "_blank");
        target.setAttribute("rel", "noopener noreferrer");
      }
    }
  }
  for (const child of [...el.childNodes]) {
    if (child.nodeType === 3) out.appendChild(doc.createTextNode(child.textContent ?? ""));
    else if (child.nodeType === 1) {
      const kept = cleanElement(child as Element, doc);
      if (kept) out.appendChild(kept);
    }
  }
  return out;
}

/** Parses untrusted HTML in an inert document and returns only what is allowed. */
export function cleanFragment(html: string): DocumentFragment {
  const parsed = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html");
  const out = document.createDocumentFragment();
  for (const child of [...parsed.body.childNodes]) {
    if (child.nodeType === 3) out.append(child.textContent ?? "");
    else if (child.nodeType === 1) {
      const kept = cleanElement(child as Element, document);
      if (kept) out.append(kept);
    }
  }
  return out;
}

export function fragmentHtml(fragment: DocumentFragment): string {
  const box = document.createElement("div");
  box.append(fragment.cloneNode(true));
  return box.innerHTML;
}
export const cleanHtml = (html: string) => fragmentHtml(cleanFragment(html));

const VAR = /^--[a-z][a-z0-9-]{0,30}$/u;
/** Deck colors and fonts as one CSS rule. */
export function varsRule(vars: Record<string, string>): string {
  const body = Object.entries(vars).flatMap(([k, v]) => (VAR.test(k) ? [`${k}:${cleanCss(v).replace(/[;{}]/gu, "")}`] : []));
  return `.slide{${body.join(";")}}`;
}
