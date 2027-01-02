import { useSyncExternalStore } from "react";
import { BASE } from "./api";

const listeners = new Set<() => void>();
addEventListener("popstate", () => listeners.forEach((l) => l()));
export const path = () => location.pathname.slice(BASE.length) || "/";
export const usePath = () => useSyncExternalStore((l) => { listeners.add(l); return () => void listeners.delete(l); }, path);
export function go(to: string, replace = false): void {
  history[replace ? "replaceState" : "pushState"](null, "", `${BASE}${to}`);
  listeners.forEach((l) => l());
}
/** What the person asked for on the first page, carried to the deck it opens. */
export const intent: { current: { deck: string; redesign?: boolean; wish?: string } | null } = { current: null };
