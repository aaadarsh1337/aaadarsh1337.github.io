// Markdown-level plugins that run BEFORE remark-rehype.
//
// Raw HTML is still never passed through to the page. Instead, a small allowlist of the
// HTML that people actually put in GitHub READMEs and writeups is converted into plain
// markdown nodes (details/summary, kbd, sub, sup, mark, br, hr, img, linked img), and
// everything else is dropped exactly as before. Nothing here can emit a script, an
// event handler, an iframe or an inline style.
import { visit } from "unist-util-visit";

type MNode = { type: string; value?: string; children?: MNode[]; data?: Record<string, unknown>; [k: string]: unknown };

const INLINE = new Set(["kbd", "sub", "sup", "mark", "u", "ins", "small", "b", "i"]);
const BLOCK_PARENTS = new Set(["root", "blockquote", "listItem", "details", "footnoteDefinition"]);

const attr = (tag: string, name: string): string | undefined => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? (m[1] ?? m[2] ?? m[3]) : undefined;
};

const image = (tag: string): MNode | null => {
  const url = attr(tag, "src");
  if (!url) return null;
  return { type: "image", url, alt: attr(tag, "alt") ?? "", title: attr(tag, "title") ?? null };
};

/** `<img>` and `<a><img></a>` found inside an html block → paragraphs of images. */
function htmlBlockToNodes(value: string): MNode[] {
  const out: MNode[] = [];
  const re = /<a\s[^>]*>\s*(<img\b[^>]*>)\s*<\/a>|<img\b[^>]*>/gi;
  for (const m of value.matchAll(re)) {
    if (m[1]) {
      const img = image(m[1]);
      const href = attr(m[0].slice(0, m[0].indexOf(">") + 1), "href");
      if (img) out.push({ type: "paragraph", children: [href ? { type: "link", url: href, title: null, children: [img] } : img] });
    } else {
      const img = image(m[0]);
      if (img) out.push({ type: "paragraph", children: [img] });
    }
  }
  return out;
}

const textOf = (s: string) => s.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

function convert(parent: MNode): void {
  const kids = parent.children;
  if (!kids) return;

  for (let i = 0; i < kids.length; i++) {
    const n = kids[i];
    if (n.type !== "html" || typeof n.value !== "string") continue;
    const v = n.value.trim();

    // <details> … </details>  (blocks; body is ordinary markdown between the two tags)
    const open = v.match(/^<details(\s[^>]*)?>\s*(?:<summary[^>]*>([\s\S]*?)<\/summary>)?/i);
    if (open) {
      let depth = 1;
      let j = i + 1;
      for (; j < kids.length; j++) {
        const k = kids[j];
        if (k.type !== "html" || typeof k.value !== "string") continue;
        depth += (k.value.match(/<details[\s>]/gi) ?? []).length - (k.value.match(/<\/details>/gi) ?? []).length;
        if (depth <= 0) break;
      }
      if (j < kids.length) {
        const body = kids.slice(i + 1, j);
        let summary = open[2] ? textOf(open[2]) : "";
        const first = body[0];
        if (!summary && first && first.type === "html" && typeof first.value === "string") {
          const s = first.value.trim().match(/^<summary[^>]*>([\s\S]*?)<\/summary>$/i);
          if (s) { summary = textOf(s[1]); body.shift(); }
        }
        const node: MNode = {
          type: "details",
          data: { hName: "details", hProperties: /\sopen\b/i.test(open[1] ?? "") ? { open: true } : {} },
          children: [
            { type: "summary", data: { hName: "summary" }, children: [{ type: "text", value: summary || "Details" }] },
            ...body,
          ],
        };
        kids.splice(i, j - i + 1, node);
        continue;
      }
    }

    // <hr>
    if (/^<hr\s*\/?>$/i.test(v)) { kids[i] = { type: "thematicBreak" }; continue; }
    // <br>
    if (/^<br\s*\/?>$/i.test(v)) { kids[i] = { type: "break" }; continue; }
    // <img …> alone, or inside <p align="center"> / <a href> wrappers
    if (/<img\b/i.test(v)) {
      const nodes = htmlBlockToNodes(v);
      if (nodes.length) {
        if (BLOCK_PARENTS.has(parent.type)) kids.splice(i, 1, ...nodes);
        else kids.splice(i, 1, ...nodes.flatMap((p) => p.children ?? []));
        i += nodes.length - 1;
        continue;
      }
    }
    // <a href="…"> … </a>  (inline pair → a normal markdown link)
    if (/^<a\s[^>]*>$/i.test(v) && attr(v, "href")) {
      let j = i + 1;
      while (j < kids.length && !(kids[j].type === "html" && /^<\/a>$/i.test(String(kids[j].value).trim()))) j++;
      if (j < kids.length) {
        kids.splice(i, j - i + 1, { type: "link", url: attr(v, "href") as string, title: null, children: kids.slice(i + 1, j) });
        continue;
      }
    }
    // <kbd> … </kbd> and friends (inline pairs)
    const tag = v.match(/^<([a-z]+)>$/i);
    if (tag && INLINE.has(tag[1].toLowerCase())) {
      const name = tag[1].toLowerCase();
      const close = new RegExp(`^</${name}>$`, "i");
      let j = i + 1;
      while (j < kids.length && !(kids[j].type === "html" && close.test(String(kids[j].value).trim()))) j++;
      if (j < kids.length) {
        const wrapped: MNode = { type: "inlineHtml", data: { hName: name }, children: kids.slice(i + 1, j) };
        kids.splice(i, j - i + 1, wrapped);
      }
    }
  }

  for (const k of kids) convert(k);
}

/** remark plugin: allowlisted raw HTML → markdown nodes. */
export function remarkSafeHtml() {
  return (tree: MNode) => convert(tree);
}

const EMOJI: Record<string, string> = {
  smile: "😄", grin: "😁", joy: "😂", sob: "😭", cry: "😢", wink: "😉", heart: "❤️", sparkles: "✨", fire: "🔥",
  rocket: "🚀", tada: "🎉", eyes: "👀", thinking: "🤔", skull: "💀", warning: "⚠️", bulb: "💡", memo: "📝",
  lock: "🔒", unlock: "🔓", key: "🔑", bug: "🐛", boom: "💥", zap: "⚡", star: "⭐", check: "✅", white_check_mark: "✅",
  x: "❌", question: "❓", exclamation: "❗", point_right: "👉", point_left: "👈", thumbsup: "👍", "+1": "👍",
  thumbsdown: "👎", "-1": "👎", wave: "👋", pray: "🙏", muscle: "💪", clap: "👏", moon: "🌙", cat: "🐈‍⬛", flags: "🎌",
  hammer: "🔨", wrench: "🔧", mag: "🔍", link: "🔗", package: "📦", computer: "💻", robot: "🤖", ghost: "👻",
};

/** remark plugin: :shortcodes: in text (never inside code) → emoji. */
export function remarkEmoji() {
  return (tree: MNode) => {
    visit(tree as never, "text", (node: MNode) => {
      if (typeof node.value === "string" && node.value.includes(":")) {
        node.value = node.value.replace(/:([a-z0-9_+-]+):/gi, (m, name: string) => EMOJI[name.toLowerCase()] ?? m);
      }
    });
  };
}
