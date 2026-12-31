// Blog posts from the blog repo, one folder per post:
//
//   posts/<category>/<post>/notes.md      the post
//   posts/<category>/<post>/shot.png      its images, beside it
//
// A flat posts/<category>/<post>.md is still accepted for older posts.
// URL: /blog/<category>/<slug>/ where slug = frontmatter `slug`, else the post
// folder name (or the file name, for a flat post). The URL never depends on the
// folder layout, so moving a post into its own folder does not change it.
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { plainTitle } from "./seo";
import { basename, join, relative } from "node:path";
import { frontmatter, render, type Rendered } from "./markdown";

const ROOT = join(process.cwd(), "content-src/blog/posts");

/** The file that makes a folder a post. Everything else in the folder is an asset. */
const ENTRY_FILES = ["notes.md", "NOTES.md", "index.md", "INDEX.md", "README.md", "readme.md", "writeup.md", "WRITEUP.md"];

export const CATEGORY_LABELS: Record<string, string> = {
  "malware-analysis": "Malware analysis",
  "reverse-engineering": "Reverse engineering",
  "cloud-security": "Cloud security",
  "incident-response": "Incident response",
  tooling: "Security tooling",
  notes: "Security notes",
};

export interface Post {
  slug: string;
  category: string;
  categoryLabel: string;
  url: string;
  title: string;
  date: Date;
  summary: string;
  tags: string[];
  featured: boolean;
  source: string;
  body: Rendered;
  /** the post's Markdown without frontmatter, for llms-full.txt */
  markdown: string;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir).sort()) {
    if (e.startsWith(".")) continue;
    const p = join(dir, e);
    statSync(p).isDirectory() ? walk(p, out) : e.endsWith(".md") && out.push(p);
  }
  return out;
}

let cache: Promise<Post[]> | undefined;
export const getPosts = () => (cache ??= load());

async function load(): Promise<Post[]> {
  if (!existsSync(ROOT)) throw new Error("content-src/blog/posts missing: run `npm run content` first");
  const posts: Post[] = [];
  const urls = new Map<string, string>();
  for (const file of walk(ROOT)) {
    const rel = relative(ROOT, file);
    const parts = rel.split("/");
    const name = parts[parts.length - 1];
    const inFolder = parts.length >= 3;
    // Inside a post folder only the entry file is a post; the rest are assets.
    if (inFolder && !ENTRY_FILES.includes(name)) continue;
    const { data, body } = frontmatter(readFileSync(file, "utf8"));
    if (data.draft === true) continue;
    const category = typeof data.category === "string" && data.category ? data.category : parts[0];
    const slug = (typeof data.slug === "string" && data.slug)
      || (inFolder ? parts[parts.length - 2] : basename(file, ".md"));
    const m = String(data.date ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) throw new Error(`${rel}: frontmatter needs date: YYYY-MM-DD`);
    const url = `/blog/${category}/${slug}/`;
    const taken = urls.get(url);
    if (taken) throw new Error(`${rel} and ${taken} both resolve to ${url}: give one a different slug`);
    urls.set(url, rel);
    const rendered = await render(body);
    posts.push({
      slug, category,
      categoryLabel: CATEGORY_LABELS[category] ?? category.replace(/-/g, " "),
      url,
      title: plainTitle(String(data.title ?? slug)),   // a dash in a title reads as a colon: "Honeypot Worm: bendi.py"
      date: new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])),
      summary: typeof data.summary === "string" && data.summary ? data.summary : rendered.excerpt,
      tags: Array.isArray(data.tags) ? data.tags : [],
      featured: data.featured === true,
      source: `https://github.com/aaadarsh1337/blog/blob/main/posts/${rel}`,
      body: rendered,
      markdown: body,
    });
  }
  return posts.sort((a, b) => b.date.getTime() - a.date.getTime());
}
