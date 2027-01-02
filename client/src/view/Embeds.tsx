import { useEffect, useMemo, useState } from "react";
import { parseEmbed } from "../engine/embeds";
import { W } from "../engine/slide";

/** Live embeds over a slide. They sit in the page, never inside a slide's own HTML. */
export function Embeds({ html, width, ask }: { html: string; width: number; ask: boolean }) {
  const found = useMemo(() => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    return [...doc.querySelectorAll<HTMLElement>('[data-piece="embed"]')].flatMap((el) => {
      const embed = parseEmbed(el.getAttribute("data-embed"));
      const n = (p: string) => parseFloat(el.style.getPropertyValue(p)) || 0;
      return embed ? [{ key: el.dataset.id ?? embed.url, embed, left: n("left"), top: n("top"), width: n("width"), height: n("height") }] : [];
    });
  }, [html]);
  const [open, setOpen] = useState<string[]>([]);
  useEffect(() => setOpen([]), [html]);
  const k = width / W;
  return found.map(({ key, embed, ...box }) => (
    <div key={key} className="embed" style={{ left: box.left * k, top: box.top * k, width: box.width * k, height: box.height * k }}>
      {!ask || open.includes(key) ? (
        <iframe src={embed.url} title={embed.title || "Embedded page"} sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-forms" allow="fullscreen; encrypted-media; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin" />
      ) : (
        <button type="button" className="embed-ask" onClick={(e) => { e.stopPropagation(); setOpen([...open, key]); }}>
          <strong>Show {embed.title || "this page"}</strong>
          <span>It loads from {new URL(embed.url).hostname.replace(/^www\./u, "")}, which may keep a record of your visit.</span>
        </button>
      )}
    </div>
  ));
}
