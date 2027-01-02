import { useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import "./surfaces.css";

const PATHS: Record<string, string> = {
  back: "M15 5l-7 7 7 7", undo: "M9 7L4 12l5 5M4 12h10a6 6 0 0 1 0 12", redo: "M15 7l5 5-5 5M20 12H10a6 6 0 0 0 0 12",
  text: "M5 6V4h14v2M12 4v16M9 20h6", image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01", chart: "M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-3", shape: "M4 4h10v10H4zM15 9a6 6 0 1 1-6 6",
  embed: "M4 5h16v14H4zM10 9l5 3-5 3z", plus: "M12 5v14M5 12h14", close: "M6 6l12 12M18 6L6 18", trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13", copy: "M8 8h12v12H8zM4 16V4h12",
  play: "M7 5l12 7-12 7z", share: "M12 15V4M8 8l4-4 4 4M5 13v7h14v-7", download: "M12 4v11M8 11l4 4 4-4M5 20h14", left: "M4 6h16M4 12h10M4 18h13", center: "M4 6h16M7 12h10M5 18h14", right: "M4 6h16M10 12h10M7 18h13",
  front: "M12 20V8M7 13l5-5 5 5M5 4h14", behind: "M12 4v12M7 11l5 5 5-5M5 20h14", up: "M6 15l6-6 6 6", down: "M6 9l6 6 6-6", full: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5", notes: "M5 4h14v16H5zM9 9h6M9 13h6", check: "M5 12l5 5 9-10", dots: "M5 12h.01M12 12h.01M19 12h.01",
};
export const Icon = ({ name }: { name: string }) => (
  <svg className="icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { icon?: string; kind?: "main" | "plain" | "quiet" | "danger"; label?: string; on?: boolean };
export function Button({ icon, kind = "plain", label, on, children, className = "", ...rest }: ButtonProps) {
  return (
    <button type="button" className={`btn ${kind} ${children ? "" : "only-icon"} ${className}`} {...(label ? { "aria-label": label, title: label } : {})} {...(on !== undefined ? { "aria-pressed": on } : {})} {...rest}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const d = ref.current;
    if (!d) return;
    const trigger = document.activeElement;
    d.showModal();
    d.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      d.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog ref={ref} className={wide ? "dialog wide" : "dialog"} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => {
      if (e.target !== ref.current) return;
      const { left, right, top, bottom } = e.currentTarget.getBoundingClientRect();
      if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) onClose();
    }}>
      <div className="dialog-body">
        <header>
          <h2 id={id}>{title}</h2>
          <Button icon="close" kind="quiet" label="Close" onClick={onClose} />
        </header>
        {children}
      </div>
    </dialog>
  );
}

interface MenuProps {
  label: string;
  icon?: string;
  children: ReactNode;
  kind?: ButtonProps["kind"];
  className?: string;
  trigger?: ReactNode;
  closeOnAction?: boolean;
}

/** Anchor to the visible part of the page, even when the toolbar scrolls or the keyboard opens. */
function placeMenu(menu: HTMLDetailsElement) {
  const list = menu.querySelector<HTMLElement>(".menu-list");
  const box = menu.querySelector("summary")?.getBoundingClientRect();
  if (!list || !box) return;
  const viewport = window.visualViewport;
  const left = (viewport?.offsetLeft ?? 0) + 8;
  const top = (viewport?.offsetTop ?? 0) + 8;
  const width = (viewport?.width ?? window.innerWidth) - 16;
  const height = (viewport?.height ?? window.innerHeight) - 16;
  list.style.maxWidth = `${width}px`;
  const below = top + height - box.bottom - 4;
  const above = box.top - top - 4;
  const up = below < list.scrollHeight && above > below;
  const space = Math.min(height, Math.max(88, up ? above : below));
  list.style.maxHeight = `${space}px`;
  const x = menu.closest(".bar") ? box.right - list.offsetWidth : box.left;
  const y = up ? box.top - list.offsetHeight - 4 : box.bottom + 4;
  list.style.left = `${Math.max(left, Math.min(x, left + width - list.offsetWidth))}px`;
  list.style.top = `${Math.max(top, Math.min(y, top + height - list.offsetHeight))}px`;
}

export function Menu({ label, icon, children, kind = "plain", className = "", trigger, closeOnAction = true }: MenuProps) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu || !open) return;
    const place = () => placeMenu(menu);
    const away = (e: Event) => { if (!e.composedPath().includes(menu)) menu.open = false; };
    const watch = new ResizeObserver(place);
    watch.observe(menu);
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
    };
  }, [open]);

  const close = (menu: HTMLDetailsElement) => {
    menu.open = false;
    menu.querySelector("summary")?.focus({ preventScroll: true });
  };
  return (
    <details ref={ref} className={`menu ${className}`} onToggle={(e) => setOpen(e.currentTarget.open)}
      onKeyDown={(e) => {
        const menu = e.currentTarget;
        if (e.key === "Escape" && menu.open) {
          e.preventDefault();
          e.stopPropagation();
          close(menu);
        } else if (["ArrowUp", "ArrowDown"].includes(e.key) && !(e.target instanceof HTMLInputElement)) {
          e.preventDefault();
          e.stopPropagation();
          menu.open = true;
          placeMenu(menu);
          const items = [...menu.querySelectorAll<HTMLButtonElement>("button:enabled")].filter((button) => button.getClientRects().length);
          if (!items.length) return;
          const at = items.indexOf(document.activeElement as HTMLButtonElement);
          const next = e.key === "ArrowDown" ? at + 1 : (at <= 0 ? items.length : at) - 1;
          items[next % items.length]?.focus();
        }
      }}>
      <summary className={`btn ${kind}`} aria-label={trigger ? label : undefined} title={trigger ? label : undefined}>{icon && <Icon name={icon} />}{trigger ?? label}</summary>
      <div className="menu-list" onClick={(e) => {
        if (!closeOnAction || !ref.current || !(e.target as HTMLElement).closest("button")) return;
        if (e.currentTarget.contains(document.activeElement)) close(ref.current);
        else ref.current.open = false;
      }}>{children}</div>
    </details>
  );
}

export const Problem = ({ children }: { children: ReactNode }) => <p className="problem" role="alert">{children}</p>;
/** Fast operations never paint a spinner. Step results and errors are displayed separately. */
export function Working({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 300);
    return () => clearTimeout(timer);
  }, []);
  return visible ? <p className="working" role="status"><span className="spin" aria-hidden="true" />{children}</p> : null;
}
export const dollars = (n: number) => (n < 0.005 ? "less than 1¢" : n < 1 ? `about ${Math.round(n * 100)}¢` : `about $${n.toFixed(2)}`);
export const dateText = (ms: number) => new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
