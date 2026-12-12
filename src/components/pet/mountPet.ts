import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { RetroPet } from "./RetroPet";
import type { DeepPartial, PetConfig } from "./petConfig";
import { catWanted, setCat } from "../../lib/cat";

/**
 * Mounts the React retro machine pet outside Astro's inline island bootstrap so
 * the site's strict hash-only Content-Security-Policy remains untouched.
 *
 * The cat can be removed and brought back on command (see lib/cat.ts): the React root is
 * unmounted, so it costs nothing while hidden.
 */
export function mountRetroPet(targetId = "rmp-pet-root", config?: DeepPartial<PetConfig>) {
  const host = document.getElementById(targetId);
  if (!host || host.dataset.mounted === "1") return;
  host.dataset.mounted = "1";

  // ?cat=off / ?cat=on  (remembered)
  const asked = new URLSearchParams(location.search).get("cat");
  if (asked === "off" || asked === "on") try { localStorage.setItem("rmp-cat", asked); } catch { /* ignore */ }

  let root: Root | undefined;
  const show = () => { if (!root) { root = createRoot(host); root.render(createElement(RetroPet, { config })); } };
  const hide = () => { root?.unmount(); root = undefined; };

  const boot = () => { if (catWanted()) show(); };
  if ("requestIdleCallback" in window) {
    window.requestIdleCallback(boot, { timeout: 600 });
  } else {
    setTimeout(boot, 120);
  }

  window.addEventListener("rmp:cat", (e) => ((e as CustomEvent<boolean>).detail ? show() : hide()));
  window.addEventListener("storage", (e) => { if (e.key === "rmp-cat") (catWanted() ? show() : hide()); }); // other tabs
  (window as unknown as { cat: { on(): void; off(): void } }).cat = { on: () => setCat(true), off: () => setCat(false) };
}
