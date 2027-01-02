import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Asset } from "../../../shared/types";
import { drawSlide, H, W, type DrawnSlide, type Look } from "../engine/slide";

interface Props { look: Look; slide: DrawnSlide; assets: Asset[]; assetUrl: (id: string) => string; width: number; editing?: boolean; label?: string }
/** A slide drawn at any size. Small ones wait until they are on screen. */
export const SlideView = memo(function SlideView({ look, slide, assets, assetUrl, width, editing = false, label }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(width > 500);
  useEffect(() => {
    if (near || !host.current) return;
    const seen = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setNear(true), { rootMargin: "400px" });
    seen.observe(host.current);
    return () => seen.disconnect();
  }, [near]);
  useLayoutEffect(() => {
    if (near && host.current) drawSlide(host.current, look, slide, { assets, assetUrl, editing });
  }, [near, look.css, look.vars, slide.html, slide.css, slide.bg, assets, assetUrl, editing]);
  const k = width / W;
  return (
    <div className="slide-view" style={{ width, height: H * k }} {...(label ? { role: "img", "aria-label": label } : {})}>
      <div ref={host} style={{ width: W, height: H, transform: `scale(${k})`, transformOrigin: "0 0" }} />
    </div>
  );
}, (a, b) => a.width === b.width && a.slide.html === b.slide.html && a.slide.css === b.slide.css && a.slide.bg === b.slide.bg && a.look.css === b.look.css && a.look.vars === b.look.vars && a.assets === b.assets && a.editing === b.editing && a.label === b.label);

/** The size of an element, followed from whenever it appears. */
export function useSize<T extends HTMLElement>() {
  const [size, set] = useState({ width: 0, height: 0 });
  const ref = useCallback((el: T | null) => {
    if (!el) return;
    const watch = new ResizeObserver(([e]) => e && set({ width: e.contentRect.width, height: e.contentRect.height }));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, size] as const;
}
export const fit = (w: number, h: number) => Math.max(160, Math.min(w, (h * W) / H));
