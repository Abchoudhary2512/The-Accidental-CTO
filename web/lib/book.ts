import "server-only";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { imageSize } from "image-size";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeSlug from "rehype-slug";
import rehypeHighlight from "rehype-highlight";
import rehypeStringify from "rehype-stringify";
import { visit } from "unist-util-visit";
import type { Element, Root, ElementContent } from "hast";
import bash from "highlight.js/lib/languages/bash";
import python from "highlight.js/lib/languages/python";
import nginx from "highlight.js/lib/languages/nginx";
import yaml from "highlight.js/lib/languages/yaml";
import json from "highlight.js/lib/languages/json";
import sql from "highlight.js/lib/languages/sql";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import javascript from "highlight.js/lib/languages/javascript";
import ini from "highlight.js/lib/languages/ini";
import type { Book, Section } from "./types";

const ROOT = process.cwd();

/** Turn `![caption](figures/x.svg)` into a sized <figure> so pages can be measured before images load. */
function rehypeFigures() {
  return (tree: Root) => {
    visit(tree, "element", (node: Element, index, parent) => {
      if (node.tagName !== "p" || !parent || index === undefined) return;
      const kids = node.children.filter(
        (c) => !(c.type === "text" && !c.value.trim()),
      );
      if (kids.length !== 1) return;
      const img = kids[0];
      if (img.type !== "element" || img.tagName !== "img") return;
      const src = String(img.properties.src ?? "");
      const alt = String(img.properties.alt ?? "");
      const file = join(ROOT, "public", src);
      let width = 800,
        height = 500;
      if (existsSync(file)) {
        try {
          const d = imageSize(readFileSync(file));
          if (d.width && d.height) ({ width, height } = d);
        } catch {}
      }
      const isDiagram = src.endsWith(".svg");
      const m = alt.match(/^(Figure\s+[\d.]+:?)\s*(.*)$/s);
      const caption: ElementContent[] = m
        ? [
            { type: "element", tagName: "strong", properties: {}, children: [{ type: "text", value: m[1] }] },
            { type: "text", value: " " + m[2] },
          ]
        : [{ type: "text", value: alt }];
      const figure: Element = {
        type: "element",
        tagName: "figure",
        properties: { className: [isDiagram ? "fig-diagram" : "fig-photo"] },
        children: [
          {
            type: "element",
            tagName: "img",
            properties: {
              src: src.replace(/^\//, ""), // relative, so the book also works from a sub-path
              alt,
              width,
              height,
              decoding: "async",
              draggable: "false",
              // fully deterministic box, so pages can be measured before the image has loaded
              style: `aspect-ratio:${width}/${height};width:min(100%, calc(var(--ch) * ${isDiagram ? 0.5 : 0.56} * ${(width / height).toFixed(4)}))`,
            },
            children: [],
          },
          { type: "element", tagName: "figcaption", properties: {}, children: caption },
        ],
      };
      parent.children[index] = figure;
    });
  };
}

/** Small touches: external links open in a new tab, takeaway headings get a class. */
function rehypeTouches() {
  return (tree: Root) => {
    visit(tree, "element", (node: Element) => {
      if (node.tagName === "a") {
        const href = String(node.properties.href ?? "");
        if (/^https?:/.test(href)) {
          node.properties.target = "_blank";
          node.properties.rel = ["noopener", "noreferrer"];
        }
      }
      if (node.tagName === "h2") {
        node.properties.className = ["takeaways"];
        node.children = [{ type: "text", value: "Key Takeaways" }];
      }
    });
  };
}

const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype)
  .use(rehypeSlug)
  .use(rehypeFigures)
  .use(rehypeTouches)
  .use(rehypeHighlight, {
    detect: true,
    subset: ["bash", "python", "nginx", "yaml", "json", "sql", "dockerfile", "javascript", "ini"],
    languages: { bash, python, nginx, yaml, json, sql, dockerfile, javascript, ini },
  })
  .use(rehypeStringify);

const strip = (s: string) => s.replace(/\*\*|__|`/g, "").replace(/\\/g, "").trim();

export function getBook(): Book {
  const md = readFileSync(join(ROOT, "content", "book.md"), "utf8").replace(/\r\n/g, "\n");
  const lines = md.split("\n");

  type Raw = { kicker: string; number: number | null; title: string; body: string[] };
  const raws: Raw[] = [];
  let cur: Raw | null = null;
  let inCode = false;

  for (const line of lines) {
    if (/^\s*```/.test(line)) inCode = !inCode;
    if (!inCode) {
      const ch = line.match(/^##\s+Chapter\s+(\d+):\s*(.+)$/);
      if (ch && !/^Key Takeaways/i.test(ch[2].trim())) {
        cur = { kicker: `Chapter ${ch[1]}`, number: Number(ch[1]), title: strip(ch[2]), body: [] };
        raws.push(cur);
        continue;
      }
      const top = line.match(/^#\s+(.+)$/);
      if (top && cur) {
        const t = strip(top[1]);
        cur = { kicker: /letter/i.test(t) ? "Afterword" : "Backmatter", number: null, title: t, body: [] };
        raws.push(cur);
        continue;
      }
    }
    if (cur) cur.body.push(line);
  }

  const sections: Section[] = raws.map((r, i) => {
    const bodyMd = r.body.join("\n").trim();
    const html = String(processor.processSync(bodyMd));
    const words = bodyMd.replace(/```[\s\S]*?```/g, " ").split(/\s+/).filter(Boolean).length;
    return { id: `s${i}`, kicker: r.kicker, number: r.number, title: r.title, html, words };
  });

  // Pull the blurb for the back cover from the repo README if it is there.
  let blurb =
    "A story-driven system design handbook: how Dukaan went from a weekend prototype to a million online stores, told from the 3 AM pager outward.";
  const readme = join(ROOT, "..", "README.md");
  if (existsSync(readme)) {
    const text = readFileSync(readme, "utf8").replace(/\r\n/g, "\n");
    const at = text.indexOf("I never set out");
    const para = at >= 0 ? text.slice(at).split(/\n\s*\n/)[0] : null;
    if (para) blurb = para.replace(/\*\*/g, "").replace(/\*/g, "").replace(/\s+/g, " ");
  }

  return {
    title: "The Accidental CTO",
    subtitle: "How I Scaled from Zero to a Million Stores on Dukaan, Without a CS Degree",
    author: "Subhash Choudhary",
    tagline: "A System Design Handbook",
    blurb,
    sections,
  };
}
