// Markdown → HTML for writeups and blog posts.
//
// The source repos are plain Markdown written for GitHub, so this pipeline stays
// conservative: raw HTML is still dropped, except a small allowlist that md-html.ts
// turns into plain markdown nodes (details/summary, kbd, sub, sup, mark, br, hr, img).
// Dangerous URL schemes are stripped, and every enhancement is presentational only:
// the author's words are never rewritten.
//
// Supported: CommonMark + GFM (tables with alignment, task lists, strikethrough,
// autolinks, footnotes), GitHub alerts ("> [!NOTE]") and bold-label notes ("> **Note:**"),
// <details>, <kbd>/<sub>/<sup>/<mark>, :emoji: shortcodes, linked images and figures,
// heading anchors, fenced code with title="…", {1,3-5} line highlights, "ln" line numbers,
// mermaid diagrams, and a mobile-friendly table layout (cells carry their column label).
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeSlug from "rehype-slug";
import rehypeStringify from "rehype-stringify";
import { visit, SKIP } from "unist-util-visit";
import { toString } from "hast-util-to-string";
import { h } from "hastscript";
import { remarkEmoji, remarkSafeHtml } from "./md-html";
import { createCssVariablesTheme, createHighlighter, type Highlighter } from "shiki";
import type { Element, ElementContent, Root, RootContent } from "hast";

export interface Heading { depth: 2 | 3; id: string; text: string }
export interface Listing { id: string; n: number; lang: string; lines: number; label: string }
export interface Figure { id: string; n: number; caption: string; src: string }
export interface Rendered {
  html: string;
  headings: Heading[];
  listings: Listing[];
  figures: Figure[];
  words: number;
  excerpt: string;
  /** From a leading "## Challenge: <url>" / "## Room link: <url>" heading. */
  challenge?: { label: string; url: string };
}

const LANG_ALIAS: Record<string, string> = {
  py: "python", python3: "python", sh: "bash", shell: "bash", zsh: "bash", console: "bash", terminal: "bash",
  js: "javascript", mjs: "javascript", ts: "typescript", yml: "yaml", "c++": "cpp", cc: "cpp", cs: "csharp",
  ps: "powershell", ps1: "powershell", pwsh: "powershell", md: "markdown", nasm: "asm", x86: "asm", assembly: "asm",
  s: "asm", patch: "diff", docker: "dockerfile", make: "makefile", rs: "rust", rb: "ruby", kt: "kotlin",
  plaintext: "text", txt: "text", output: "text", text: "text",
};
// Loaded one by one, so a name this Shiki version does not know can never break the build.
const LANGS = [
  "bash", "python", "c", "cpp", "asm", "javascript", "typescript", "tsx", "jsx", "json", "jsonc", "yaml", "toml",
  "diff", "ini", "powershell", "sql", "go", "rust", "html", "xml", "css", "markdown", "java", "php", "ruby", "lua",
  "perl", "dockerfile", "makefile", "regex", "csharp", "kotlin", "swift", "zig", "graphql", "nginx", "log",
];
const FLAG = /(THM|flag|picoCTF|HTB|ReRange)\{[^}]*\}/i;
const SAFE_URL = /^(https?:|mailto:|#|\/|\.{0,2}\/|[^:]*$)/i;

const theme = createCssVariablesTheme({ name: "lunar", variablePrefix: "--sh-", fontStyle: true });
let highlighter: Promise<Highlighter> | undefined;
const getHighlighter = () =>
  (highlighter ??= (async () => {
    const hl = await createHighlighter({ themes: [theme], langs: [] });
    await Promise.all(LANGS.map(async (l) => { try { await hl.loadLanguage(l as never); } catch { /* unknown here: falls back to plain text */ } }));
    return hl;
  })());

const classesOf = (el: Element): string[] => {
  const raw = (el.properties.className ?? el.properties.class) as string | string[] | undefined;
  return Array.isArray(raw) ? raw.map(String) : typeof raw === "string" ? raw.split(/\s+/).filter(Boolean) : [];
};
const cls = (el: Element, ...names: string[]) => {
  const list = classesOf(el);
  delete el.properties.class;
  el.properties.className = [...list, ...names.filter((n) => !list.includes(n))];
};
const isEl = (n: ElementContent | RootContent | undefined): n is Element => !!n && n.type === "element";
const blank = (n: ElementContent) => n.type === "text" && !n.value.trim();

/** Code-fence meta: title="solve.py"  {1,3-5}  ln */
function parseMeta(meta: string) {
  const t = meta.match(/(?:title|file|filename)=(?:"([^"]+)"|'([^']+)'|(\S+))/i);
  const marks = new Set<number>();
  for (const part of (meta.match(/\{([\d,\-\s]+)\}/)?.[1] ?? "").split(",")) {
    const [a, b = a] = part.trim().split("-").map(Number);
    if (Number.isFinite(a) && Number.isFinite(b)) for (let i = a; i <= Math.min(b, a + 2000); i++) marks.add(i);
  }
  return { title: (t?.[1] ?? t?.[2] ?? t?.[3] ?? "").slice(0, 80), marks, numbered: /(^|\s)(ln|linenumbers|showlinenumbers)(\s|$)/i.test(meta) };
}

const DIAGRAM_KIND: Record<string, string> = {
  flowchart: "flowchart", graph: "flowchart", sequenceDiagram: "sequence", classDiagram: "class", "stateDiagram-v2": "state",
  stateDiagram: "state", erDiagram: "er diagram", gantt: "gantt", pie: "pie chart", journey: "journey", mindmap: "mind map",
  timeline: "timeline", gitGraph: "git graph", quadrantChart: "quadrant", sankey: "sankey", "sankey-beta": "sankey",
  "xychart-beta": "chart", "block-beta": "blocks", "architecture-beta": "architecture", requirementDiagram: "requirements", C4Context: "c4",
};
const ALERTS = /^\s*\[!(note|tip|important|warning|caution)\][ \t]*([^\n]*)\n?/i;
const ALERT_LABEL: Record<string, string> = { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" };
const BOLD_NOTE = /^(note|tip|important|warning|caution|hint|info|danger)s?:?$/i;
const BOLD_KIND: Record<string, string> = { hint: "tip", info: "note", danger: "caution" };

/** "> [!NOTE]" becomes a labelled callout box; "> **Note:** …" keeps its words and gains the same look. */
function callout(el: Element): void {
  const p = el.children.find(isEl);
  if (!p || p.tagName !== "p") return;
  const first = p.children[0];
  if (first?.type === "text") {
    const m = first.value.match(ALERTS);
    if (m) {
      const kind = m[1].toLowerCase();
      first.value = first.value.slice(m[0].length);
      if (!first.value.trim()) p.children.shift();
      if (!p.children.length) el.children.splice(el.children.indexOf(p), 1);
      el.tagName = "div";
      el.properties = { className: ["callout", `callout--${kind}`], role: "note" };
      el.children = [h("p.callout__title", m[2].trim() || ALERT_LABEL[kind]), ...el.children];
      return;
    }
  }
  if (isEl(first) && first.tagName === "strong") {
    const m = toString(first).trim().match(BOLD_NOTE);
    if (m) { const k = m[1].toLowerCase(); cls(el, "callout", `callout--${BOLD_KIND[k] ?? k}`); }
  }
}

/** Shiki emits `style="color:var(--sh-token-x)"`; turn that into classes so the
 *  palette lives in CSS (and switches with the theme) instead of inline styles. */
function tokenClasses(tree: Root | Element) {
  visit(tree, "element", (el) => {
    const style = el.properties.style;
    if (typeof style !== "string") return;
    const classes: string[] = [];
    const color = style.match(/var\(--sh-(?:token-)?([a-z-]+)\)/);
    if (color && color[1] !== "foreground") classes.push(`t-${color[1]}`);
    if (/font-style:\s*italic/.test(style)) classes.push("t-italic");
    if (/font-weight:\s*bold/.test(style)) classes.push("t-bold");
    delete el.properties.style;
    if (classes.length) el.properties.className = classes;
  });
}

/** Strip anything that is not http(s)/mailto/relative from one element's href and src. */
function sanitize(el: Element) {
  // Defanged indicators ("hxxp://evil[.]tld", "cache6[.]example[.]com") are text to copy, never links:
  // a link built from them would be broken at best, and at worst point a reader at a live malware host.
  if (el.tagName === "a" && /\[\.\]|%5B\.%5D|\bhxxps?\b/i.test(`${el.properties.href ?? ""} ${toString(el)}`)) {
    el.tagName = "code";
    el.properties = { className: ["defanged"] };
    return;
  }
  for (const attr of ["href", "src"] as const) {
    const v = el.properties[attr];
    if (typeof v === "string" && !SAFE_URL.test(v.trim())) delete el.properties[attr];
  }
}
const sanitizeAll = (tree: Root | Element) => visit(tree, "element", (el) => { sanitize(el); });

/** A table cell learns its column's name, so phones can show each row as a labelled card. */
function labelTable(table: Element) {
  const labels: string[] = [];
  visit(table, "element", (n) => { if (n.tagName === "thead") visit(n, "element", (th) => { if (th.tagName === "th") labels.push(toString(th).trim()); }); });
  visit(table, "element", (n) => {
    if (n.tagName !== "th" && n.tagName !== "td") return;
    const align = n.properties.align;
    if (typeof align === "string") { n.properties["data-align"] = align; delete n.properties.align; }
  });
  visit(table, "element", (tr) => {
    if (tr.tagName !== "tr") return;
    let col = 0;
    for (const c of tr.children) if (isEl(c) && c.tagName === "td") { if (labels[col]) c.properties["data-label"] = labels[col]; col++; }
  });
}

function enhance(hl: Highlighter, out: Omit<Rendered, "html" | "words" | "excerpt">) {
  return (tree: Root) => {
    // 1. Title is rendered by the layout: drop the leading h1, demote the rest.
    const firstH1 = tree.children.findIndex((n) => n.type === "element" && n.tagName === "h1");
    const leading = tree.children.slice(0, firstH1).every((n) => n.type === "text" && !n.value.trim());
    if (firstH1 >= 0 && leading) tree.children.splice(firstH1, 1);
    visit(tree, "element", (el) => { if (el.tagName === "h1") el.tagName = "h2"; });

    // 2. "## Challenge: <url>" is metadata, not a section.
    const first = tree.children.find(isEl);
    if (first && first.tagName === "h2") {
      const link = first.children.find((c): c is Element => c.type === "element" && c.tagName === "a");
      const label = toString(first).replace(String(link?.properties.href ?? ""), "").replace(/[:\s]+$/, "").trim();
      if (link && /^(challenge|room|room link|link|task)$/i.test(label)) {
        out.challenge = { label, url: String(link.properties.href) };
        tree.children.splice(tree.children.indexOf(first), 1);
      }
    }

    visit(tree, "element", (el, index, parent) => {
      if (!parent || index === undefined) return;
      sanitize(el);

      // Links that leave the site: rel + a small arrow (not on images, footnotes or heading anchors).
      if (el.tagName === "a" && typeof el.properties.href === "string" && /^https?:/.test(el.properties.href)) {
        el.properties.rel = ["noopener", "external"];
        const plain = !el.children.some((c) => isEl(c) && c.tagName === "img") && !("dataFootnoteRef" in el.properties) && !("dataFootnoteBackref" in el.properties);
        if (plain) cls(el, "ext");
      }

      // Headings: collect h2/h3 for the contents list, give h2-h4 a copyable anchor.
      if (/^h[2-4]$/.test(el.tagName)) {
        const depth = Number(el.tagName[1]);
        if (depth <= 3) out.headings.push({ depth: depth as 2 | 3, id: String(el.properties.id), text: toString(el).trim() });
        if (el.properties.id) el.children.push(h("a.anchor", { href: `#${el.properties.id}`, "aria-label": "Link to this section", "data-pagefind-ignore": "" }));
      }

      // A line that starts with an arrow ("--> https://…", "-> next") is a pointer: show a real arrow, not three dashes.
      if (el.tagName === "p") {
        const t = el.children[0];
        const m = t?.type === "text" ? t.value.match(/^\s*(?:-{1,2}>|=>)\s+/) : null;
        if (t?.type === "text" && m) {
          t.value = t.value.slice(m[0].length);
          el.children.unshift(h("span.pointer__arrow", { "aria-hidden": "true" }, "\u2192"));
          cls(el, "pointer");
        }
      }

      // Paragraph holding only an image (or a linked image) → numbered figure; alt text is the caption.
      if (el.tagName === "p") {
        const kids = el.children.filter((c) => !blank(c));
        let img: Element | null = null;
        let link: Element | null = null;
        if (kids.length === 1 && isEl(kids[0])) {
          if (kids[0].tagName === "img") img = kids[0];
          else if (kids[0].tagName === "a") {
            const inner = kids[0].children.filter((c) => !blank(c));
            if (inner.length === 1 && isEl(inner[0]) && inner[0].tagName === "img") { img = inner[0]; link = kids[0]; }
          }
        }
        if (img) {
          sanitizeAll(el);
          const n = out.figures.length + 1;
          const caption = String(img.properties.alt ?? img.properties.title ?? "").trim();
          img.properties.loading = "lazy";
          img.properties.decoding = "async";
          const src = String(img.properties.src ?? "");
          // Tap an image to open it full size (phones cannot read a 1900px screenshot at 320px).
          const open = link ?? h("a", { href: src, target: "_blank", rel: ["noopener"] }, [img]);
          cls(open, "figure__open");
          open.properties["aria-label"] = `Open image${caption ? `: ${caption}` : ""}`;
          const fig = h("figure.figure", { id: `fig-${n}` }, [
            open,
            h("figcaption", [h("span.figure__n", `fig. ${n}`), caption ? ` ${caption}` : ""]),
          ]);
          out.figures.push({ id: `fig-${n}`, n, caption: caption || `figure ${n}`, src });
          parent.children[index] = fig;
          return SKIP;
        }
      }

      if (el.tagName === "blockquote") {
        callout(el);
        if (FLAG.test(toString(el))) cls(el, "flag");
      }

      if (el.tagName === "table") {
        sanitizeAll(el);
        labelTable(el);
        parent.children[index] = h("div.table", { tabindex: 0, role: "region", "aria-label": "Table, scrolls sideways" }, [el]);
        return SKIP;
      }

      // Fenced code → diagram placeholder (mermaid) or highlighted, numbered listing.
      if (el.tagName === "pre") {
        const code = el.children.find((c): c is Element => c.type === "element" && c.tagName === "code");
        if (!code) return;
        const raw = toString(code).replace(/\n$/, "");
        const declared = (classesOf(code).find((c) => c.startsWith("language-"))?.slice(9) ?? "").toLowerCase();
        const meta = parseMeta(String((code.data as { meta?: string } | undefined)?.meta ?? ""));
        if (declared === "mermaid") {
          const head = raw.replace(/^\s*---[\s\S]*?---\s*/, "").trim().split(/[\s\n]/)[0] ?? "";
          const kind = DIAGRAM_KIND[head] ?? "diagram";
          const name = meta.title || kind;
          parent.children[index] = h("figure.diagram", { "data-mermaid": "", "data-kind": kind }, [
            h("figcaption.diagram__bar", { "data-pagefind-ignore": "" }, [
              h("span.diagram__kind", name),
              h("span.diagram__actions", [
                h("button", { type: "button", "data-diagram-src": "" }, "source"),
                h("button", { type: "button", "data-diagram-open": "" }, "expand"),
              ]),
            ]),
            h("div.diagram__view", { role: "img", ariaLabel: `${name} diagram` }),
            h("pre.diagram__src", [h("code", raw)]),
          ]);
          return SKIP;
        }
        const lang = LANG_ALIAS[declared] ?? declared;
        const known = hl.getLoadedLanguages().includes(lang);
        const hast = hl.codeToHast(raw, { lang: known ? lang : "text", theme: "lunar" });
        tokenClasses(hast);
        const pre = hast.children[0] as Element;
        pre.properties = { className: ["code"], tabindex: 0 };
        // Highlighted lines: shiki wraps every line in span.line.
        const inner = pre.children.find((c): c is Element => c.type === "element" && c.tagName === "code");
        let lineNo = 0;
        for (const c of inner?.children ?? []) {
          if (isEl(c) && classesOf(c).includes("line")) { lineNo++; if (meta.marks.has(lineNo)) cls(c, "is-hl"); }
        }
        const n = out.listings.length + 1;
        const lines = raw.split("\n").length;
        // Label = the title, else the sentence that introduces the listing, else its first line.
        const prev = parent.children.slice(0, index).reverse()
          .find((c): c is Element => c.type === "element" && c.tagName === "p");
        const intro = prev ? toString(prev).trim().replace(/[:.]\s*$/, "") : "";
        const label = (meta.title || (intro.length >= 14 && intro.length <= 48 ? intro : raw.split("\n").find((l) => l.trim())?.trim() ?? "")).slice(0, 60);
        out.listings.push({ id: `lst-${n}`, n, lang: declared || "text", lines, label });
        parent.children[index] = h("figure.listing", { id: `lst-${n}`, dataLang: declared || "text", "data-long": lines > 40 ? "" : undefined, "data-ln": meta.numbered ? "" : undefined }, [
          h("figcaption.listing__bar", { "data-pagefind-ignore": "" }, [
            h("span.listing__lang", declared || "text"),
            meta.title ? h("span.listing__file", meta.title) : "",
            h("span.listing__lines", `${lines} ${lines === 1 ? "line" : "lines"}`),
            h("button.listing__copy", { type: "button", dataCopy: "" }, "copy"),
          ]),
          pre,
        ]);
        return SKIP;
      }
    });
  };
}

function excerptOf(tree: Root, limit = 200): string {
  for (const node of tree.children as RootContent[]) {
    if (node.type !== "element" || node.tagName !== "p") continue;
    const text = toString(node).replace(/\s+/g, " ").trim();
    if (text.length >= 40) return text.length <= limit ? text : text.slice(0, limit).replace(/\s+\S*$/, "") + "…";
  }
  return "";
}

export async function render(markdown: string): Promise<Rendered> {
  const hl = await getHighlighter();
  const out = { headings: [] as Heading[], listings: [] as Listing[], figures: [] as Figure[], challenge: undefined as Rendered["challenge"] };
  let excerpt = "";
  let words = 0;
  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkSafeHtml)
    .use(remarkEmoji)
    .use(remarkRehype, { footnoteLabel: "Notes", footnoteLabelProperties: { className: ["footnotes__label"] }, footnoteBackLabel: "Back to the text" })
    .use(rehypeSlug)
    .use(() => enhance(hl, out))
    .use(() => (tree: Root) => {
      excerpt = excerptOf(tree);
      const prose = { ...tree, children: tree.children.filter((c) => !(c.type === "element" && c.tagName === "figure")) } as Root;
      words = toString(prose).split(/\s+/).filter(Boolean).length;
    })
    .use(rehypeStringify)
    .process(markdown);
  return { html: String(file), words, excerpt, ...out };
}

/** Tiny YAML-frontmatter reader: `key: value`, quoted strings, `[a, b]` lists. */
export function frontmatter(text: string): { data: Record<string, string | string[] | boolean>; body: string } {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { data: {}, body: text };
  const data: Record<string, string | string[] | boolean> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim();
    const unq = (s: string) => s.replace(/^(["'])(.*)\1$/, "$2");
    if (v.startsWith("[") && v.endsWith("]")) data[kv[1]] = v.slice(1, -1).split(",").map((s) => unq(s.trim())).filter(Boolean);
    else if (v === "true" || v === "false") data[kv[1]] = v === "true";
    else data[kv[1]] = unq(v);
  }
  return { data, body: text.slice(m[0].length) };
}

export type { ElementContent };
