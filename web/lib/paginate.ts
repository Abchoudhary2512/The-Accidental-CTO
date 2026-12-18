"use client";
import type { Book, Page } from "./types";

/* ------------------------------------------------------------------ */
/* Layout: how big is a page on this screen?                           */
/* ------------------------------------------------------------------ */

export type ViewPref = "auto" | "single" | "double";
export type Layout = {
  mode: "single" | "double";
  pageW: number;
  pageH: number;
  padX: number;
  padTop: number;
  padBottom: number;
  contentW: number;
  contentH: number;
  fontSize: number;
};

export function computeLayout(vw: number, vh: number, scale: number, pref: ViewPref): Layout {
  const top = vw < 640 ? 58 : 68;
  const bottom = vw < 640 ? 76 : 88;
  const side = vw < 640 ? 10 : 48;
  const availW = vw - side * 2;
  const availH = Math.max(320, vh - top - bottom);
  const ratio = 0.62; // the printed edition's proportions

  const canDouble = vw >= 820 && availW / 2 >= 280;
  const mode: Layout["mode"] = pref === "single" ? "single" : pref === "double" ? (canDouble ? "double" : "single") : canDouble ? "double" : "single";

  let pageW: number, pageH: number;
  if (mode === "double") {
    pageH = Math.min(availH, availW / 2 / ratio, 960);
    pageW = pageH * ratio;
  } else {
    pageW = Math.min(availW, 600);
    pageH = Math.min(availH, pageW / 0.6);
    pageW = Math.min(pageW, pageH * 0.75);
  }
  pageW = Math.floor(pageW);
  pageH = Math.floor(pageH);

  const fontSize = Math.round(Math.min(20, Math.max(12.5, pageW * 0.0285, pageH * 0.0196)) * scale * 10) / 10;
  const padX = Math.round(Math.max(18, pageW * 0.088));
  const padTop = Math.round(Math.max(30, pageH * 0.075));
  const padBottom = Math.round(Math.max(30, pageH * 0.075));
  return {
    mode,
    pageW,
    pageH,
    padX,
    padTop,
    padBottom,
    contentW: pageW - padX * 2,
    contentH: pageH - padTop - padBottom,
    fontSize,
  };
}

/* ------------------------------------------------------------------ */
/* DOM helpers for splitting blocks across pages                       */
/* ------------------------------------------------------------------ */

const INLINE_SPLIT = new Set(["P", "LI", "DD", "DT"]);
const CONTAINER_SPLIT = new Set(["UL", "OL", "BLOCKQUOTE", "DIV"]);
const KEEP_WITH_NEXT = new Set(["H1", "H2", "H3", "H4", "H5", "H6", "HEADER"]);

function cutsFor(el: Element, mode: "word" | "line") {
  const t = el.textContent ?? "";
  const re = mode === "word" ? /\s+/g : /\n/g;
  const cuts: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const c = m.index + m[0].length;
    if (c > 0 && c < t.length) cuts.push(c);
  }
  return cuts;
}

function prune(el: Element) {
  for (const child of Array.from(el.children)) {
    prune(child);
    const keep = /^(IMG|SVG|BR|HR|INPUT)$/.test(child.tagName) || child.querySelector("img,svg,br");
    if (!keep && !(child.textContent ?? "").length) child.remove();
  }
}

/** Clone `el` keeping only characters in [a, b) of its text, preserving inline markup. */
function sliceChars(el: Element, a: number, b: number) {
  const c = el.cloneNode(true) as HTMLElement;
  const walker = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  let off = 0;
  for (const n of nodes) {
    const s = off;
    const e = off + n.data.length;
    off = e;
    const ks = Math.max(a, s);
    const ke = Math.min(b, e);
    n.data = ke <= ks ? "" : n.data.slice(ks - s, ke - s);
  }
  prune(c);
  return c;
}

/* ------------------------------------------------------------------ */
/* The paginator                                                       */
/* ------------------------------------------------------------------ */

class Typesetter {
  host: HTMLElement;
  limit: number;
  top = 0;
  constructor(host: HTMLElement) {
    this.host = host;
    this.limit = host.clientHeight;
  }
  reset() {
    this.host.innerHTML = "";
    this.top = this.host.getBoundingClientRect().top;
  }
  fits() {
    const last = this.host.lastElementChild;
    if (!last) return true;
    return last.getBoundingClientRect().bottom - this.top <= this.limit + 0.5;
  }

  /** Try to place the largest leading part of `el` into `parent`. Returns [head, tail] or null. */
  split(el: Element, parent: Element): [Element, Element] | null {
    const tag = el.tagName;
    if (tag === "PRE") return this.splitText(el, parent, "line", 3, 2);
    if (INLINE_SPLIT.has(tag)) return this.splitText(el, parent, "word", 6, 3);
    if (CONTAINER_SPLIT.has(tag)) return this.splitContainer(el, parent);
    return null;
  }

  splitText(el: Element, parent: Element, mode: "word" | "line", minHead: number, minTail: number): [Element, Element] | null {
    const cuts = cutsFor(el, mode);
    if (cuts.length < minHead + minTail) return null;
    let lo = minHead - 1;
    let hi = cuts.length - minTail;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const h = sliceChars(el, 0, cuts[mid]);
      parent.appendChild(h);
      const ok = this.fits();
      parent.removeChild(h);
      if (ok) {
        best = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (best < 0) return null;
    const full = el.textContent ?? "";
    const total = full.length;
    let from = cuts[best];
    if (mode === "line") while (from < total - 1 && full[from] === "\n") from++; // no blank first line on the next page
    const head = sliceChars(el, 0, cuts[best]);
    const tail = sliceChars(el, from, total);
    head.classList.add("split-head");
    tail.classList.add("split-tail");
    tail.classList.remove("dropcap");
    tail.setAttribute("data-cont", "1");
    return [head, tail];
  }

  splitContainer(el: Element, parent: Element): [Element, Element] | null {
    const shell = el.cloneNode(false) as Element;
    parent.appendChild(shell);
    const kids = Array.from(el.children);
    let placed = 0;
    let partial: [Element, Element] | null = null;
    for (const k of kids) {
      const kc = k.cloneNode(true) as Element;
      shell.appendChild(kc);
      if (this.fits()) {
        placed++;
        continue;
      }
      shell.removeChild(kc);
      partial = this.split(k, shell);
      break;
    }
    parent.removeChild(shell);
    if (!placed && !partial) return null;

    const head = el.cloneNode(false) as Element;
    const tail = el.cloneNode(false) as Element;
    kids.slice(0, placed).forEach((k) => head.appendChild(k.cloneNode(true)));
    let rest = kids.slice(placed);
    if (partial) {
      head.appendChild(partial[0]);
      tail.appendChild(partial[1]);
      rest = rest.slice(1);
    }
    rest.forEach((k) => tail.appendChild(k.cloneNode(true)));
    if (!tail.children.length) return null;
    if (el.tagName === "OL") {
      const start = Number(el.getAttribute("start") ?? 1);
      tail.setAttribute("start", String(start + placed));
    }
    tail.setAttribute("data-cont", "1");
    head.classList.add("split-head");
    tail.classList.add("split-tail");
    return [head, tail];
  }

  /** Flow a list of blocks into as many pages as needed. */
  flow(blocks: Element[], opener?: string) {
    const out: { html: string; anchors: string[]; text: string }[] = [];
    const queue = [...blocks];
    this.reset();
    if (opener) this.host.insertAdjacentHTML("beforeend", opener);

    const flush = () => {
      // keep headings with the text that follows them
      while (
        this.host.children.length > 1 &&
        this.host.lastElementChild &&
        KEEP_WITH_NEXT.has(this.host.lastElementChild.tagName) &&
        !this.host.lastElementChild.classList.contains("opener") &&
        queue.length
      ) {
        queue.unshift(this.host.lastElementChild);
        this.host.lastElementChild.remove();
      }
      const anchors = Array.from(this.host.querySelectorAll(":scope > [data-b]:not([data-cont])")).map(
        (n) => n.getAttribute("data-b")!,
      );
      out.push({ html: this.host.innerHTML, anchors, text: this.host.textContent ?? "" });
      this.reset();
    };

    // Figures that do not fit are held back so the text after them can fill the page,
    // the way a typesetter floats a figure to the top of the next page.
    let deferred: Element[] = [];
    const flushWithDeferred = () => {
      flush();
      if (deferred.length) {
        queue.unshift(...deferred);
        deferred = [];
      }
    };

    while (queue.length) {
      const b = queue.shift()!;
      const empty = this.host.children.length === 0;
      if (empty && b.tagName === "HR") continue;
      if (deferred.length && b.tagName !== "P") {
        // never let a heading, list or code block jump ahead of a held figure
        queue.unshift(b);
        flushWithDeferred();
        continue;
      }
      this.host.appendChild(b);
      if (this.fits()) continue;
      this.host.removeChild(b);
      if (b.tagName === "FIGURE" && !empty && deferred.length < 2) {
        const last = this.host.lastElementChild!;
        const room = this.limit - (last.getBoundingClientRect().bottom - this.top);
        if (room > this.limit * 0.18) {
          deferred.push(b);
          continue;
        }
      }
      const parts = this.split(b, this.host);
      if (parts) {
        this.host.appendChild(parts[0]);
        queue.unshift(parts[1]);
        flushWithDeferred();
      } else if (empty) {
        // Nothing else on the page and it still does not fit: let it sit alone.
        b.classList.add("oversize");
        this.host.appendChild(b);
        flushWithDeferred();
      } else {
        queue.unshift(b);
        flushWithDeferred();
      }
    }
    if (this.host.children.length) flush();
    if (deferred.length) {
      queue.push(...deferred);
      deferred = [];
      while (queue.length) {
        const b = queue.shift()!;
        this.host.appendChild(b);
        if (!this.fits() && this.host.children.length > 1) {
          this.host.removeChild(b);
          flush();
          this.host.appendChild(b);
        }
      }
      if (this.host.children.length) flush();
    }
    return out;
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const roman = (n: number) => {
  const m: [number, string][] = [[10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
  let r = "";
  for (const [v, s] of m) while (n >= v) { r += s; n -= v; }
  return r;
};

export function paginateBook(book: Book, host: HTMLElement): { pages: Page[]; sectionStart: number[] } {
  const ts = new Typesetter(host);
  const pages: Page[] = [];
  const blank = (kind: Page["kind"] = "blank"): Page => ({ kind, html: "", section: -1, folio: null, runningHead: null, anchors: [`@${kind}`], text: "", words: 0 });

  pages.push({ ...blank("cover"), anchors: ["@cover"] });
  pages.push({ ...blank("endpaper"), anchors: ["@endpaper-front"] });
  pages.push({ ...blank("title"), anchors: ["@title"], text: `${book.title} ${book.subtitle} ${book.author}` });
  pages.push({ ...blank("epigraph"), anchors: ["@howto"] });

  // Table of contents (page numbers are filled in once the chapters are set)
  const tocBlocks = book.sections.map((s, i) => {
    const d = document.createElement("div");
    d.innerHTML = `<a class="toc-entry" data-goto="${i}" data-b="toc:${i}"><span class="toc-num">${s.number ?? "·"}</span><span class="toc-title">${esc(s.title)}</span><span class="toc-dots"></span><span class="toc-page">{{p:${i}}}</span></a>`;
    return d.firstElementChild!;
  });
  const tocPages = ts.flow(tocBlocks, `<header class="opener opener-toc"><div class="opener-kicker">The Accidental CTO</div><h1 class="opener-title">Contents</h1><div class="opener-rule"></div></header>`);
  tocPages.forEach((p, i) => pages.push({ kind: "toc", html: p.html, section: -1, folio: null, runningHead: "Contents", anchors: [`@toc${i}`], text: p.text, words: 0, opener: i === 0 }));

  if (pages.length % 2 === 1) pages.push(blank());

  const sectionStart: number[] = [];
  let folio = 1;
  book.sections.forEach((s, si) => {
    const src = document.createElement("div");
    src.innerHTML = s.html;
    const blocks = Array.from(src.children);
    blocks.forEach((b, i) => b.setAttribute("data-b", `${si}:${i}`));
    const firstP = blocks.find((b) => b.tagName === "P");
    if (firstP && blocks.indexOf(firstP) < 3 && (firstP.textContent ?? "").length > 160 && /^[A-Za-z]/.test(firstP.textContent ?? ""))
      firstP.classList.add("dropcap");

    const numeral = s.number ? `<div class="opener-num" aria-hidden="true">${String(s.number).padStart(2, "0")}</div>` : "";
    const opener = `<header class="opener">${numeral}<div class="opener-kicker">${esc(s.kicker)}</div><h1 class="opener-title">${esc(s.title)}</h1><div class="opener-rule"></div></header>`;
    const flowed = ts.flow(blocks, opener);
    sectionStart[si] = pages.length;
    flowed.forEach((p, i) => {
      const words = p.text.split(/\s+/).filter(Boolean).length;
      pages.push({
        kind: "content",
        html: p.html,
        section: si,
        folio: String(folio++),
        runningHead: s.title,
        anchors: i === 0 ? [`@sec${si}`, ...p.anchors] : p.anchors,
        text: p.text,
        words,
        opener: i === 0,
      });
    });
  });

  // "The End" sits on a left-hand page, facing the back endpaper
  if (pages.length % 2 === 0) pages.push(blank());
  pages.push({ ...blank("end"), anchors: ["@end"] });
  pages.push({ ...blank("endpaper"), anchors: ["@endpaper-back"] });
  pages.push({ ...blank("backcover"), anchors: ["@back"], text: book.blurb });

  // front matter folios in roman numerals
  let r = 1;
  for (const p of pages) {
    if (p.kind === "content") break;
    if (p.kind === "title" || p.kind === "epigraph" || p.kind === "toc") p.folio = roman(r);
    r++;
  }

  // fill table-of-contents page numbers
  for (const p of pages) {
    if (p.kind !== "toc") continue;
    p.html = p.html.replace(/\{\{p:(\d+)\}\}/g, (_, i) => pages[sectionStart[Number(i)]]?.folio ?? "");
  }
  return { pages, sectionStart };
}

/* ------------------------------------------------------------------ */
/* Positions survive re-layout: (anchor, pages past anchor)            */
/* ------------------------------------------------------------------ */

export type Pos = { a: string; o: number };

export function posOf(pages: Page[], idx: number): Pos {
  for (let i = Math.min(idx, pages.length - 1); i >= 0; i--) {
    if (pages[i].anchors.length) return { a: pages[i].anchors[0], o: idx - i };
  }
  return { a: "@cover", o: 0 };
}

export function pageOfPos(pages: Page[], pos: Pos | null): number {
  if (!pos) return 0;
  const i = pages.findIndex((p) => p.anchors.includes(pos.a));
  if (i < 0) return 0;
  return Math.min(pages.length - 1, i + Math.min(pos.o, 3));
}

export function pageOfAnchor(pages: Page[], anchor: string) {
  return pages.findIndex((p) => p.anchors.includes(anchor));
}
