"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ALargeSmall,
  BookMarked,
  BookmarkCheck,
  BookmarkPlus,
  ChevronLeft,
  ChevronRight,
  Coffee,
  Columns2,
  Keyboard,
  ListTree,
  Maximize2,
  Music2,
  Minimize2,
  Monitor,
  Moon,
  Search,
  Square,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { Book, Bookmark, Page, Theme } from "@/lib/types";
import { computeLayout, pageOfPos, paginateBook, posOf, type Layout, type Pos, type ViewPref } from "@/lib/paginate";
import { FlipBook, type FlipHandle } from "./FlipBook";
import { setAmbientVolume, startAmbient, stopAmbient } from "@/lib/ambient";

/* ---------------- persisted settings ---------------- */
const KEY = "tac-reader-v2";
type Saved = { theme?: Theme; scale?: number; sound?: boolean; music?: boolean; musicVol?: number; view?: ViewPref; pos?: Pos; bookmarks?: Bookmark[] };
const load = (): Saved => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}");
  } catch {
    return {};
  }
};
const save = (patch: Partial<Saved>) => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...load(), ...patch }));
  } catch {}
};

const loadedFaces = () => {
  let n = 0;
  document.fonts.forEach((f) => void (f.status === "loaded" && n++));
  return n;
};

type Panel = null | "toc" | "search" | "bookmarks" | "settings" | "help";
const WPM = 230;
const KIND_LABEL: Record<Page["kind"], string> = {
  cover: "Cover",
  endpaper: "Endpaper",
  title: "Title page",
  epigraph: "Before you begin",
  toc: "Contents",
  content: "",
  blank: "\u00a0",
  end: "The End",
  backcover: "Back cover",
};

export default function Reader({ book }: { book: Book }) {
  const [ready, setReady] = useState(false);
  const [theme, setTheme] = useState<Theme>("light");
  const [scale, setScale] = useState(1);
  const [sound, setSound] = useState(true);
  const [view, setView] = useState<ViewPref>("auto");
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [viewport, setViewport] = useState<{ w: number; h: number } | null>(null);
  const [pages, setPages] = useState<Page[]>([]);
  const [sectionStart, setSectionStart] = useState<number[]>([]);
  const [page, setPage] = useState(0);
  const [typesetting, setTypesetting] = useState(true);
  const [panel, setPanel] = useState<Panel>(null);
  const [figure, setFigure] = useState<{ src: string; caption: string } | null>(null);
  const [query, setQuery] = useState("");
  const [scrub, setScrub] = useState<number | null>(null);
  const [idle, setIdle] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [music, setMusic] = useState(false);
  const [musicVol, setMusicVol] = useState(0.55);
  const [musicChip, setMusicChip] = useState(false);
  const wantMusic = useRef(false);

  const bookRef = useRef<FlipHandle>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const posRef = useRef<Pos | null>(null);
  const pagesRef = useRef<Page[]>([]);
  pagesRef.current = pages;

  /* ---------- boot ---------- */
  useEffect(() => {
    const s = load();
    const sysDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    setTheme(s.theme ?? (document.documentElement.dataset.theme as Theme) ?? (sysDark ? "dark" : "light"));
    if (s.scale) setScale(s.scale);
    if (s.sound !== undefined) setSound(s.sound);
    if (s.view) setView(s.view);
    if (s.bookmarks) setBookmarks(s.bookmarks);
    if (s.musicVol !== undefined) setMusicVol(s.musicVol);
    // Browsers only allow sound after a click or key press, so resume the music on the first one.
    if (s.music) wantMusic.current = true;
    posRef.current = s.pos ?? null;
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    onResize();
    let t: ReturnType<typeof setTimeout>;
    const deb = () => {
      clearTimeout(t);
      t = setTimeout(onResize, 180);
    };
    window.addEventListener("resize", deb);
    setReady(true);
    return () => window.removeEventListener("resize", deb);
  }, []);

  useEffect(() => {
    if (!ready) return;
    document.documentElement.dataset.theme = theme;
    save({ theme });
  }, [theme, ready]);
  useEffect(() => void (ready && save({ scale, sound, view, bookmarks, music, musicVol })), [scale, sound, view, bookmarks, music, musicVol, ready]);

  /* ---------- background music ---------- */
  useEffect(() => setAmbientVolume(musicVol), [musicVol]);
  const toggleMusic = useCallback((on?: boolean) => {
    setMusic((m) => {
      const next = on ?? !m;
      if (next) {
        setAmbientVolume(musicVol);
        startAmbient();
        setMusicChip(true);
        setTimeout(() => setMusicChip(false), 3200);
      } else stopAmbient();
      return next;
    });
  }, [musicVol]);
  useEffect(() => {
    const first = () => {
      if (wantMusic.current) {
        wantMusic.current = false;
        toggleMusic(true);
      }
    };
    window.addEventListener("pointerdown", first, { once: true });
    window.addEventListener("keydown", first, { once: true });
    return () => {
      window.removeEventListener("pointerdown", first);
      window.removeEventListener("keydown", first);
    };
  }, [toggleMusic]);
  useEffect(() => () => stopAmbient(), []);

  /* ---------- the desk lamp and the book follow the cursor a little ---------- */
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let raf = 0;
    const move = (e: PointerEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = rootRef.current;
        if (!el) return;
        el.style.setProperty("--mx", ((e.clientX / window.innerWidth) * 2 - 1).toFixed(3));
        el.style.setProperty("--my", ((e.clientY / window.innerHeight) * 2 - 1).toFixed(3));
      });
    };
    window.addEventListener("pointermove", move);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
    };
  }, []);

  const layout: Layout | null = useMemo(
    () => (viewport ? computeLayout(viewport.w, viewport.h, scale, view) : null),
    [viewport, scale, view],
  );

  // If a web font finishes loading after typesetting, lay the book out again with true metrics.
  const [fontEpoch, setFontEpoch] = useState(0);
  const facesAtTypeset = useRef(0);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const onDone = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        if (!pagesRef.current.length) return;
        if (loadedFaces() > facesAtTypeset.current) setFontEpoch((e) => e + 1);
      }, 250);
    };
    document.fonts.addEventListener("loadingdone", onDone);
    return () => {
      clearTimeout(t);
      document.fonts.removeEventListener("loadingdone", onDone);
    };
  }, []);

  /* ---------- typesetting ---------- */
  const layoutKey = layout ? `${layout.contentW}x${layout.contentH}@${layout.fontSize}` : "";
  useEffect(() => {
    if (!layout || !hostRef.current) return;
    let cancelled = false;
    setTypesetting(true);
    // remember where we are before re-flowing
    if (pagesRef.current.length) posRef.current = posOf(pagesRef.current, page);
    (async () => {
      await document.fonts.ready;
      await Promise.all(
        [
          "400 1em 'Literata Variable'",
          "italic 400 1em 'Literata Variable'",
          "650 1em 'Literata Variable'",
          "italic 650 1em 'Literata Variable'",
          "1em 'JetBrains Mono Variable'",
          "600 1em 'Fraunces Variable'",
          "italic 500 1em 'Fraunces Variable'",
          "400 1em 'Inter Variable'",
          "700 1em 'Inter Variable'",
        ].map((f) =>
          document.fonts.load(f, "Aa ₹ – — … é ā ś → ✓").catch(() => null),
        ),
      );
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      if (cancelled || !hostRef.current) return;
      const t0 = performance.now();
      const res = paginateBook(book, hostRef.current);
      facesAtTypeset.current = loadedFaces();
      hostRef.current.innerHTML = "";
      if (cancelled) return;
      (window as unknown as { __tacTypesets?: number }).__tacTypesets = ((window as unknown as { __tacTypesets?: number }).__tacTypesets ?? 0) + 1;
      console.info(`[reader] typeset ${res.pages.length} pages in ${Math.round(performance.now() - t0)} ms`);
      (window as unknown as { __tacPages?: Page[] }).__tacPages = res.pages;
      setPages(res.pages);
      setSectionStart(res.sectionStart);
      setPage(pageOfPos(res.pages, posRef.current));
      setTypesetting(false);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey, book, fontEpoch]);

  /* ---------- derived ---------- */
  const N = pages.length;
  const double = layout?.mode === "double";
  const visible = useMemo(() => {
    if (!N) return [] as number[];
    if (!double) return [page];
    const s = Math.floor((page + 1) / 2);
    return [s === 0 ? -1 : 2 * s - 1, 2 * s].filter((i) => i >= 0 && i < N);
  }, [page, double, N]);
  const primary = visible.find((i) => pages[i]?.kind === "content") ?? visible[0] ?? 0;
  const section = useMemo(() => {
    for (const i of visible) if (pages[i] && pages[i].section >= 0) return pages[i].section;
    return -1;
  }, [visible, pages]);

  useEffect(() => {
    if (!N || typesetting) return;
    const t = setTimeout(() => save({ pos: posOf(pages, page) }), 300);
    return () => clearTimeout(t);
  }, [page, pages, N, typesetting]);

  const minutesLeft = useMemo(() => {
    if (section < 0) return null;
    let w = 0;
    const last = visible[visible.length - 1] ?? page;
    for (let i = last + 1; i < N && pages[i].section === section; i++) w += pages[i].words;
    return Math.max(0, Math.ceil(w / WPM));
  }, [section, visible, page, pages, N]);

  const bookmarkedPages = useMemo(() => new Set(bookmarks.map((b) => pageOfPos(pages, b.pos))), [bookmarks, pages]);
  const markedHere = visible.find((i) => bookmarkedPages.has(i));

  /* ---------- actions ---------- */
  const flash = useCallback((m: string) => {
    setToast(m);
    setTimeout(() => setToast((t) => (t === m ? null : t)), 1600);
  }, []);

  const goTo = useCallback((p: number) => bookRef.current?.goTo(p), []);
  const gotoSection = useCallback(
    (i: number) => {
      setPanel(null);
      if (sectionStart[i] !== undefined) goTo(sectionStart[i]);
    },
    [sectionStart, goTo],
  );

  const toggleBookmark = useCallback(() => {
    if (!N) return;
    if (markedHere !== undefined) {
      setBookmarks((bs) => bs.filter((b) => pageOfPos(pages, b.pos) !== markedHere));
      flash("Bookmark removed");
      return;
    }
    const p = pages[primary];
    const sec = p.section >= 0 ? book.sections[p.section] : null;
    const label = sec ? `${sec.number ? `Ch. ${sec.number} · ` : ""}${sec.title}` : p.kind === "toc" ? "Contents" : "Front matter";
    const snippet = p.text.replace(/\s+/g, " ").trim().slice(0, 110);
    setBookmarks((bs) => [...bs, { pos: posOf(pages, primary), label, snippet, section: p.section, created: Date.now() }]);
    flash("Page bookmarked");
  }, [N, markedHere, pages, primary, book.sections, flash]);

  const cycleTheme = useCallback(() => setTheme((t) => (t === "light" ? "dark" : t === "dark" ? "sepia" : "light")), []);
  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => null);
    else document.exitFullscreen?.();
  }, []);
  useEffect(() => {
    const f = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", f);
    return () => document.removeEventListener("fullscreenchange", f);
  }, []);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest("input,textarea,[contenteditable]");
      if (e.key === "Escape") {
        if (figure) setFigure(null);
        else setPanel(null);
        (document.activeElement as HTMLElement)?.blur?.();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPanel((p) => (p === "search" ? null : "search"));
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (figure) return;
      const k = e.key;
      if (k === "ArrowRight" || k === "PageDown" || (k === " " && !e.shiftKey)) {
        e.preventDefault();
        bookRef.current?.next();
      } else if (k === "ArrowLeft" || k === "PageUp" || (k === " " && e.shiftKey)) {
        e.preventDefault();
        bookRef.current?.prev();
      } else if (k === "Home") goTo(0);
      else if (k === "End") goTo(N - 1);
      else if (k === "t" || k === "T") setPanel((p) => (p === "toc" ? null : "toc"));
      else if (k === "/") {
        e.preventDefault();
        setPanel("search");
      } else if (k === "b" || k === "B") toggleBookmark();
      else if (k === "m" || k === "M") setPanel((p) => (p === "bookmarks" ? null : "bookmarks"));
      else if (k === "d" || k === "D") setTheme((t) => (t === "dark" ? "light" : "dark"));
      else if (k === "f" || k === "F") toggleFullscreen();
      else if (k === "s" || k === "S") setSound((v) => !v);
      else if (k === "n" || k === "N") toggleMusic();
      else if (k === "+" || k === "=") setScale((v) => Math.min(1.35, +(v + 0.05).toFixed(2)));
      else if (k === "-" || k === "_") setScale((v) => Math.max(0.8, +(v - 0.05).toFixed(2)));
      else if (k === "?") setPanel((p) => (p === "help" ? null : "help"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [figure, goTo, N, toggleBookmark, toggleFullscreen, toggleMusic]);

  /* ---------- hide chrome while reading ---------- */
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const wake = () => {
      setIdle(false);
      clearTimeout(t);
      t = setTimeout(() => setIdle(true), 3200);
    };
    wake();
    window.addEventListener("pointermove", wake);
    window.addEventListener("keydown", wake);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("keydown", wake);
    };
  }, []);

  /* ---------- search ---------- */
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    const out: { page: number; before: string; match: string; after: string }[] = [];
    for (let i = 0; i < N && out.length < 80; i++) {
      const raw = pages[i].text.replace(/\s+/g, " ");
      const low = raw.toLowerCase();
      let at = low.indexOf(q);
      let perPage = 0;
      while (at >= 0 && perPage < 3 && out.length < 80) {
        out.push({ page: i, before: raw.slice(Math.max(0, at - 50), at), match: raw.slice(at, at + q.length), after: raw.slice(at + q.length, at + q.length + 70) });
        at = low.indexOf(q, at + q.length);
        perPage++;
      }
    }
    return out;
  }, [query, pages, N]);

  // highlight the search term on the open pages (CSS Custom Highlight API)
  useEffect(() => {
    const H = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    if (!H || !reg) return;
    reg.delete("search");
    const q = query.trim().toLowerCase();
    if (q.length < 2) return;
    const id = setTimeout(() => {
      const ranges: Range[] = [];
      document.querySelectorAll(".stage .page-body").forEach((root) => {
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (w.nextNode()) {
          const n = w.currentNode as Text;
          const low = n.data.toLowerCase();
          let at = low.indexOf(q);
          while (at >= 0) {
            const r = new Range();
            r.setStart(n, at);
            r.setEnd(n, at + q.length);
            ranges.push(r);
            at = low.indexOf(q, at + q.length);
          }
        }
      });
      reg.set("search", new H(...ranges));
    }, 60);
    return () => clearTimeout(id);
  }, [query, page, pages]);

  /* ---------- render ---------- */
  const vars = layout
    ? ({
        "--pw": `${layout.pageW}px`,
        "--ph": `${layout.pageH}px`,
        "--px": `${layout.padX}px`,
        "--pt": `${layout.padTop}px`,
        "--pb": `${layout.padBottom}px`,
        "--cw": `${layout.contentW}px`,
        "--ch": `${layout.contentH}px`,
        "--fs": `${layout.fontSize}px`,
      } as React.CSSProperties)
    : undefined;

  const cur = pages[primary];
  const secObj = section >= 0 ? book.sections[section] : null;
  const scrubPage = scrub ?? page;
  const scrubSec = pages[scrubPage]?.section ?? -1;
  const lastFolio = [...pages].reverse().find((p) => p.kind === "content")?.folio;

  return (
    <div className={`reader ${idle && !panel ? "is-idle" : ""}`} style={vars} ref={rootRef}>
      <div className="desk" aria-hidden />
      <div className="lamp" aria-hidden />

      {/* top bar */}
      <header className="chrome chrome-top">
        <div className="bar-group">
          <IconBtn label="Contents (T)" onClick={() => setPanel(panel === "toc" ? null : "toc")} active={panel === "toc"}>
            <ListTree size={18} />
          </IconBtn>
          <IconBtn label="Search (/)" onClick={() => setPanel(panel === "search" ? null : "search")} active={panel === "search"}>
            <Search size={18} />
          </IconBtn>
        </div>
        <div className="bar-title" title={secObj?.title}>
          {secObj ? (
            <>
              <span className="bar-kicker">{secObj.kicker}</span>
              <span className="bar-name">{secObj.title}</span>
            </>
          ) : (
            <span className="bar-name">{book.title}</span>
          )}
        </div>
        <div className="bar-group">
          <IconBtn label={markedHere !== undefined ? "Remove bookmark (B)" : "Bookmark this page (B)"} onClick={toggleBookmark} active={markedHere !== undefined}>
            {markedHere !== undefined ? <BookmarkCheck size={18} /> : <BookmarkPlus size={18} />}
          </IconBtn>
          <IconBtn label="Bookmarks (M)" onClick={() => setPanel(panel === "bookmarks" ? null : "bookmarks")} active={panel === "bookmarks"} badge={bookmarks.length || undefined}>
            <BookMarked size={18} />
          </IconBtn>
          <span className="bar-sep" />
          <IconBtn label={music ? "Pause music (N)" : "Play calm music (N)"} onClick={() => toggleMusic()} active={music}>
            {music ? (
              <span className="eq" aria-hidden>
                <i />
                <i />
                <i />
                <i />
              </span>
            ) : (
              <Music2 size={18} />
            )}
          </IconBtn>
          <IconBtn label={`Theme: ${theme} (D)`} onClick={cycleTheme}>
            {theme === "dark" ? <Moon size={18} /> : theme === "sepia" ? <Coffee size={18} /> : <Sun size={18} />}
          </IconBtn>
          <IconBtn label="Reading settings" onClick={() => setPanel(panel === "settings" ? null : "settings")} active={panel === "settings"}>
            <ALargeSmall size={18} />
          </IconBtn>
          <IconBtn label="Fullscreen (F)" onClick={toggleFullscreen} className="hide-sm">
            {fullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </IconBtn>
        </div>
      </header>

      {/* the book */}
      <main className="stage-wrap">
        {layout && N > 0 && (
          <div className="tilt">
          <FlipBook
            ref={bookRef}
            pages={pages}
            book={book}
            layout={layout}
            page={page}
            onPage={setPage}
            sound={sound}
            bookmarkedPages={bookmarkedPages}
            onFigure={(src, caption) => setFigure({ src, caption })}
            onGotoSection={gotoSection}
          />
          </div>
        )}
        {typesetting && (
          <div className="typesetting">
            <div className="ts-spinner" />
            <span>Typesetting the book…</span>
          </div>
        )}
      </main>

      {/* bottom bar */}
      <footer className="chrome chrome-bottom">
        <IconBtn label="Previous page (←)" onClick={() => bookRef.current?.prev()} disabled={page === 0}>
          <ChevronLeft size={20} />
        </IconBtn>
        <div className="scrubber">
          <div className="scrub-track">
            <div className="scrub-fill" style={{ width: `${N > 1 ? (scrubPage / (N - 1)) * 100 : 0}%` }} />
            {sectionStart.map((st, i) => (
              <button
                key={i}
                className={`scrub-tick ${i === section ? "is-current" : ""}`}
                style={{ left: `${(st / Math.max(1, N - 1)) * 100}%` }}
                onClick={() => gotoSection(i)}
                aria-label={`Go to ${book.sections[i].title}`}
                title={`${book.sections[i].kicker}: ${book.sections[i].title}`}
              />
            ))}
            <input
              type="range"
              min={0}
              max={Math.max(0, N - 1)}
              value={scrubPage}
              aria-label="Page"
              onChange={(e) => setScrub(Number(e.target.value))}
              onPointerUp={() => {
                if (scrub !== null) goTo(scrub);
                setScrub(null);
              }}
              onKeyUp={() => {
                if (scrub !== null) goTo(scrub);
                setScrub(null);
              }}
            />
            {scrub !== null && (
              <div className="scrub-bubble" style={{ left: `${(scrub / Math.max(1, N - 1)) * 100}%` }}>
                <b>{scrubSec >= 0 ? book.sections[scrubSec].kicker : pages[scrub]?.kind === "toc" ? "Contents" : "Front matter"}</b>
                <span>{scrubSec >= 0 ? book.sections[scrubSec].title : book.title}</span>
                <em>{pages[scrub]?.folio ? `Page ${pages[scrub].folio}` : ""}</em>
              </div>
            )}
          </div>
          <div className="scrub-meta">
            <span>{cur?.folio ? `Page ${cur.folio}${lastFolio ? ` of ${lastFolio}` : ""}` : KIND_LABEL[cur?.kind ?? "blank"]}</span>
            <span>{N ? `${Math.round((page / Math.max(1, N - 1)) * 100)}% read` : ""}</span>
            <span className="hide-sm">{minutesLeft !== null ? (minutesLeft ? `${minutesLeft} min left in chapter` : "Last page of chapter") : ""}</span>
          </div>
        </div>
        <IconBtn label="Next page (→)" onClick={() => bookRef.current?.next()} disabled={page >= N - 1}>
          <ChevronRight size={20} />
        </IconBtn>
      </footer>

      {/* panels */}
      {panel && <div className="scrim" onClick={() => setPanel(null)} />}

      <aside className={`drawer drawer-left ${panel === "toc" ? "open" : ""}`} aria-hidden={panel !== "toc"}>
        <div className="drawer-head">
          <div>
            <div className="drawer-kicker">The Accidental CTO</div>
            <h2>Contents</h2>
          </div>
          <IconBtn label="Close" onClick={() => setPanel(null)}>
            <X size={18} />
          </IconBtn>
        </div>
        <ol className="toc-list">
          {book.sections.map((s, i) => {
            const start = sectionStart[i] ?? 0;
            const end = sectionStart[i + 1] ?? N;
            const done = page >= end ? 1 : page < start ? 0 : (page - start + 1) / Math.max(1, end - start);
            return (
              <li key={s.id}>
                <button className={`toc-item ${i === section ? "is-current" : ""}`} onClick={() => gotoSection(i)}>
                  <span className="ti-num">{s.number ?? "✦"}</span>
                  <span className="ti-body">
                    <span className="ti-title">{s.title}</span>
                    <span className="ti-meta">
                      {pages[start]?.folio ? `p. ${pages[start].folio}` : ""} · {Math.ceil(s.words / WPM)} min
                    </span>
                    <span className="ti-progress">
                      <span style={{ width: `${done * 100}%` }} />
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </aside>

      <aside className={`drawer drawer-right ${panel === "bookmarks" ? "open" : ""}`} aria-hidden={panel !== "bookmarks"}>
        <div className="drawer-head">
          <div>
            <div className="drawer-kicker">Saved places</div>
            <h2>Bookmarks</h2>
          </div>
          <IconBtn label="Close" onClick={() => setPanel(null)}>
            <X size={18} />
          </IconBtn>
        </div>
        {bookmarks.length === 0 ? (
          <div className="empty">
            <BookmarkPlus size={28} />
            <p>
              No bookmarks yet. Press <kbd>B</kbd> or the ribbon button to mark the page you are on.
            </p>
          </div>
        ) : (
          <ul className="bm-list">
            {[...bookmarks]
              .map((b) => ({ b, p: pageOfPos(pages, b.pos) }))
              .sort((x, y) => x.p - y.p)
              .map(({ b, p }) => (
                <li key={b.created}>
                  <button
                    className="bm-item"
                    onClick={() => {
                      setPanel(null);
                      goTo(p);
                    }}
                  >
                    <span className="bm-label">{b.label}</span>
                    <span className="bm-snippet">{b.snippet}…</span>
                    <span className="bm-meta">{pages[p]?.folio ? `Page ${pages[p].folio}` : ""}</span>
                  </button>
                  <button className="bm-del" aria-label="Delete bookmark" onClick={() => setBookmarks((bs) => bs.filter((x) => x.created !== b.created))}>
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
          </ul>
        )}
      </aside>

      {panel === "search" && (
        <div className="modal search-modal" role="dialog" aria-label="Search the book">
          <div className="search-box">
            <Search size={18} />
            <input autoFocus placeholder="Search the book… try “Kafka” or “3 AM”" value={query} onChange={(e) => setQuery(e.target.value)} />
            {query && (
              <button className="clear" onClick={() => setQuery("")} aria-label="Clear">
                <X size={16} />
              </button>
            )}
          </div>
          <div className="search-results">
            {query.trim().length < 2 ? (
              <div className="search-hint">Type at least two letters. Matches stay highlighted on the page after you jump.</div>
            ) : results.length === 0 ? (
              <div className="search-hint">Nothing found for “{query}”.</div>
            ) : (
              <>
                <div className="search-count">
                  {results.length >= 80 ? "80+" : results.length} matches
                </div>
                {results.map((r, i) => {
                  const p = pages[r.page];
                  const sec = p.section >= 0 ? book.sections[p.section] : null;
                  return (
                    <button
                      key={i}
                      className="result"
                      onClick={() => {
                        setPanel(null);
                        goTo(r.page);
                      }}
                    >
                      <span className="r-where">
                        {sec ? `${sec.kicker} · ${sec.title}` : "Front matter"}
                        <em>{p.folio ? `p. ${p.folio}` : ""}</em>
                      </span>
                      <span className="r-text">
                        …{r.before}
                        <mark>{r.match}</mark>
                        {r.after}…
                      </span>
                    </button>
                  );
                })}
              </>
            )}
          </div>
        </div>
      )}

      {panel === "settings" && (
        <div className="popover settings" role="dialog" aria-label="Reading settings">
          <div className="set-row">
            <label>Theme</label>
            <div className="seg-control">
              {(
                [
                  ["light", <Sun key="s" size={15} />, "Light"],
                  ["sepia", <Coffee key="c" size={15} />, "Sepia"],
                  ["dark", <Moon key="m" size={15} />, "Dark"],
                ] as const
              ).map(([t, icon, name]) => (
                <button key={t} className={theme === t ? "on" : ""} onClick={() => setTheme(t)}>
                  {icon}
                  {name}
                </button>
              ))}
            </div>
          </div>
          <div className="set-row">
            <label>Text size</label>
            <div className="size-row">
              <button onClick={() => setScale((v) => Math.max(0.8, +(v - 0.05).toFixed(2)))} aria-label="Smaller text">
                A−
              </button>
              <input type="range" min={0.8} max={1.35} step={0.05} value={scale} onChange={(e) => setScale(Number(e.target.value))} aria-label="Text size" />
              <button onClick={() => setScale((v) => Math.min(1.35, +(v + 0.05).toFixed(2)))} aria-label="Larger text">
                A+
              </button>
            </div>
          </div>
          <div className="set-row">
            <label>Pages</label>
            <div className="seg-control">
              {(
                [
                  ["auto", <Monitor key="a" size={15} />, "Auto"],
                  ["single", <Square key="s" size={15} />, "One"],
                  ["double", <Columns2 key="d" size={15} />, "Two"],
                ] as const
              ).map(([v, icon, name]) => (
                <button key={v} className={view === v ? "on" : ""} onClick={() => setView(v)}>
                  {icon}
                  {name}
                </button>
              ))}
            </div>
          </div>
          <div className="set-row">
            <label>Page-turn sound</label>
            <button className={`toggle ${sound ? "on" : ""}`} onClick={() => setSound((v) => !v)} aria-pressed={sound}>
              {sound ? <Volume2 size={15} /> : <VolumeX size={15} />}
              {sound ? "On" : "Off"}
            </button>
          </div>
          <div className="set-row">
            <label>Background music</label>
            <div className="size-row">
              <button className={`toggle ${music ? "on" : ""}`} onClick={() => toggleMusic()} aria-pressed={music}>
                {music ? <Volume2 size={15} /> : <Music2 size={15} />}
                {music ? "Playing" : "Off"}
              </button>
              <input type="range" min={0} max={1} step={0.05} value={musicVol} onChange={(e) => setMusicVol(Number(e.target.value))} aria-label="Music volume" />
            </div>
          </div>
          <button className="set-link" onClick={() => setPanel("help")}>
            <Keyboard size={15} /> Keyboard shortcuts
          </button>
        </div>
      )}

      {panel === "help" && (
        <div className="modal help-modal" role="dialog" aria-label="Keyboard shortcuts">
          <div className="drawer-head">
            <h2>Shortcuts</h2>
            <IconBtn label="Close" onClick={() => setPanel(null)}>
              <X size={18} />
            </IconBtn>
          </div>
          <dl className="keys">
            {[
              ["← →", "Turn the page"],
              ["Space", "Next page (Shift for previous)"],
              ["Home / End", "Cover / back cover"],
              ["T", "Contents"],
              ["/ or Ctrl K", "Search"],
              ["B", "Bookmark this page"],
              ["M", "Bookmarks list"],
              ["D", "Light ↔ dark"],
              ["+ / −", "Text size"],
              ["S", "Page-turn sound"],
              ["N", "Calm background music"],
              ["F", "Fullscreen"],
              ["Esc", "Close panels"],
            ].map(([k, d]) => (
              <div key={k}>
                <dt>
                  {k.split(" ").map((x, i) => (x === "/" || x === "or" ? <span key={i}> {x} </span> : <kbd key={i}>{x}</kbd>))}
                </dt>
                <dd>{d}</dd>
              </div>
            ))}
          </dl>
          <p className="help-foot">With a mouse, hover near a page&apos;s outer edge to lift its corner, then drag it across the spine. On touch screens, swipe.</p>
        </div>
      )}

      {figure && (
        <div className="lightbox" onClick={() => setFigure(null)} role="dialog" aria-label="Figure">
          <button className="lb-close" aria-label="Close">
            <X size={20} />
          </button>
          <figure onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={figure.src} alt={figure.caption} className={figure.src.endsWith(".svg") ? "is-diagram" : ""} />
            <figcaption>{figure.caption}</figcaption>
          </figure>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
      {musicChip && music && (
        <div className="music-chip">
          <span className="eq" aria-hidden>
            <i />
            <i />
            <i />
            <i />
          </span>
          Calm ambient music · press <kbd>N</kbd> to pause
        </div>
      )}

      {/* invisible page used to measure text while typesetting */}
      <div className="measure" aria-hidden>
        <div className="page page-content side-right">
          <div className="page-head" />
          <div className="page-body prose-book" ref={hostRef} />
          <div className="page-foot" />
        </div>
      </div>
    </div>
  );
}

function IconBtn({
  children,
  label,
  onClick,
  active,
  disabled,
  badge,
  className = "",
}: {
  children: React.ReactNode;
  label: string;
  onClick?: () => void;
  active?: boolean;
  disabled?: boolean;
  badge?: number;
  className?: string;
}) {
  return (
    <button className={`icon-btn ${active ? "is-active" : ""} ${className}`} onClick={onClick} disabled={disabled} aria-label={label} data-tip={label}>
      {children}
      {badge ? <span className="badge">{badge}</span> : null}
    </button>
  );
}
