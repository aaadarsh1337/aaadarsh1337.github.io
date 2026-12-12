// The pixel cat can be removed (and brought back) on command.
//   · command palette: "/" or ⌘K, then type "cat" → Hide the cat / Bring back the cat
//   · URL:             ?cat=off  or  ?cat=on   (remembered)
//   · console:         cat.off()  /  cat.on()
// The choice is stored in localStorage, so it sticks across pages and visits.
const KEY = "rmp-cat";

export const catWanted = (): boolean => {
  try { return localStorage.getItem(KEY) !== "off"; } catch { return true; }
};

export function setCat(on: boolean): void {
  try { if (on) localStorage.removeItem(KEY); else localStorage.setItem(KEY, "off"); } catch { /* private mode: still works for this page */ }
  window.dispatchEvent(new CustomEvent("rmp:cat", { detail: on }));
}
