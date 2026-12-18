"use client";
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Book, Page } from "@/lib/types";
import type { Layout } from "@/lib/paginate";
import { PageView } from "./PageView";
import { playFlip, playSettle } from "@/lib/sound";
import { createPortal } from "react-dom";

export type FlipHandle = {
  next: () => void;
  prev: () => void;
  goTo: (page: number) => void;
};

type Props = {
  ref?: React.Ref<FlipHandle>;
  pages: Page[];
  book: Book;
  layout: Layout;
  page: number;
  onPage: (page: number) => void;
  sound: boolean;
  bookmarkedPages: Set<number>;
  onFigure: (src: string, caption: string) => void;
  onGotoSection: (section: number) => void;
};

type Flip = { dir: 1 | -1; to: number };
type Mode = "idle" | "peek" | "drag" | "anim";

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** CSS-style cubic-bezier easing, used for the long, gliding click turn. */
const bezier = (x1: number, y1: number, x2: number, y2: number) => {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    let t = x;
    for (let i = 0; i < 6; i++) {
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= (sx(t) - x) / d;
    }
    return sy(Math.min(1, Math.max(0, t)));
  };
};
const glide = bezier(0.42, 0.02, 0.22, 1); // lift slowly, glide across, settle softly
const glideOut = bezier(0.25, 0.6, 0.3, 1); // after a drag: keep the hand's speed, then settle
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const PEEK = 0.11;
/** The turning sheet is a chain of thin hinged strips, so it can bend like paper. */
const SEGS = 11;
const CURL = 58; // how far (degrees) the free edge can lead or trail the spine side
const RIPPLE = 5.5; // degrees of the travelling ripple along the sheet

export function FlipBook({ ref, pages, book, layout, page, onPage, sound, bookmarkedPages, onFigure, onGotoSection }: Props) {
  const N = pages.length;
  const double = layout.mode === "double";
  const pw = layout.pageW;

  const spreadOf = useCallback((p: number) => (double ? Math.floor((p + 1) / 2) : p), [double]);
  const pageOfSpread = useCallback((s: number) => (double ? (s === 0 ? 0 : 2 * s - 1) : s), [double]);
  const slots = useCallback(
    (s: number) => (double ? { L: s === 0 ? null : 2 * s - 1, R: 2 * s <= N - 1 ? 2 * s : null } : { L: null, R: s }),
    [double, N],
  );
  const lastSpread = double ? Math.floor(N / 2) : N - 1;
  const s = clamp(spreadOf(page), 0, lastSpread);

  const shiftOf = useCallback(
    (sp: number) => {
      if (!double) return 0;
      const { L, R } = slots(sp);
      if (L === null) return -pw / 2;
      if (R === null) return pw / 2;
      return 0;
    },
    [double, slots, pw],
  );

  const [flip, setFlip] = useState<Flip | null>(null);
  const flipRef = useRef<Flip | null>(null);
  flipRef.current = flip;
  const sRef = useRef(s);
  sRef.current = s;

  const stageRef = useRef<HTMLDivElement>(null);
  const leafRef = useRef<HTMLDivElement>(null);
  const underRef = useRef<HTMLDivElement>(null);
  const coveredRef = useRef<HTMLDivElement>(null);
  const hintRef = useRef<HTMLDivElement>(null);
  const segRefs = useRef<(HTMLDivElement | null)[]>([]);
  const targetRef = useRef(0);
  const followingRef = useRef(false);
  const pRef = useRef(0);
  const modeRef = useRef<Mode>("idle");
  const rafRef = useRef(0);
  const pendingRef = useRef<{ to: number; dur: number; ease: (t: number) => number; done?: () => void } | null>(null);
  const dragRef = useRef<{ x: number; y: number; t: number; id: number; r: number; dir: 0 | 1 | -1; vx: number; lx: number; lt: number; moved: boolean } | null>(null);

  /* ---------- drawing a frame ---------- */
  const apply = useCallback(() => {
    const f = flipRef.current;
    const stage = stageRef.current;
    if (!stage) return;
    const p = pRef.current;
    if (!f) {
      stage.style.transform = `translateX(${shiftOf(sRef.current)}px)`;
      return;
    }
    const ang = double ? (f.dir === 1 ? -180 * p : 180 * p) : f.dir === 1 ? -180 * p : -180 * (1 - p);
    const sgn = f.dir === 1 ? -1 : 1; // the free edge leads in the direction of travel
    const lift = Math.sin(Math.PI * clamp(p, 0, 1));
    // The wave: early in the turn the corner leads (the page lifts), late in the turn the free edge
    // trails and floats down. The fold travels from the free edge toward the spine, and a small
    // ripple runs along the sheet, so the paper never moves as one stiff board.
    const pc = clamp(p, 0, 1);
    const total = CURL * (0.3 * Math.sin(Math.PI * pc) + 0.78 * Math.sin(2 * Math.PI * pc)) * sgn;
    const centre = 0.85 - 0.55 * pc;
    const w: number[] = [];
    let wSum = 0;
    for (let i = 1; i < SEGS; i++) {
      const x = i / (SEGS - 1);
      const wi = Math.exp(-Math.pow((x - centre) / 0.38, 2)) + 0.15;
      w.push(wi);
      wSum += wi;
    }
    const bends = [0, ...w.map((wi, k) => {
      const x = (k + 1) / (SEGS - 1);
      return (total * wi) / wSum + RIPPLE * lift * Math.sin(2 * Math.PI * x - 3 * Math.PI * pc) * sgn;
    })];
    const leaf = leafRef.current;
    let tip = 0; // how far the free edge reaches from the spine, on the sheet's own side (+) or across it (-)
    if (leaf) {
      leaf.style.transform = `rotateY(${ang}deg)`;
      const sw = pw / SEGS;
      // Light comes from the reader: a face turned edge-on goes dark, and a band near 50° catches a glint.
      // Shading is worked out at each fold line and blended across the strip, so no banding shows.
      const light = (th: number) => {
        const cz = Math.abs(Math.cos((th * Math.PI) / 180));
        return [(1 - cz) * 0.34, lift * 0.22 * Math.exp(-Math.pow((cz - 0.64) / 0.14, 2))];
      };
      let theta = ang;
      for (let i = 0; i < SEGS; i++) {
        const seg = segRefs.current[i];
        const bend = bends[i];
        const nextBend = bends[i + 1] ?? bend;
        if (i > 0) theta += bend;
        tip += sw * Math.cos((theta * Math.PI) / 180);
        if (!seg) continue;
        if (i > 0) seg.style.transform = `rotateY(${bend.toFixed(3)}deg)`;
        // the strip itself is flat, so it has one angle; blend toward its neighbours' angles at each edge
        const [a0, h0] = light(theta - bend / 2);
        const [a1, h1] = light(theta + nextBend / 2);
        seg.style.setProperty("--a", a0.toFixed(3));
        seg.style.setProperty("--b", a1.toFixed(3));
        seg.style.setProperty("--ha", h0.toFixed(3));
        seg.style.setProperty("--hb", h1.toFixed(3));
      }
    }
    const s1 = 0.5 * lift + 0.08;
    const grad = (dir: string, at: number, strength: number) =>
      `linear-gradient(to ${dir}, transparent ${at}px, rgba(0,0,0,${strength.toFixed(3)}) ${at}px, rgba(0,0,0,${(strength * 0.35).toFixed(3)}) ${at + pw * 0.07}px, transparent ${at + pw * 0.34}px)`;
    const underDir = double && f.dir === -1 ? "left" : "right";
    if (underRef.current) underRef.current.style.background = p <= 0.001 ? "none" : grad(underDir, Math.max(0, tip), s1);
    if (coveredRef.current) {
      const coveredDir = f.dir === 1 ? "left" : "right";
      coveredRef.current.style.background = tip < 0 ? grad(coveredDir, -tip, s1) : grad(coveredDir, 0, 0.3 * p);
    }
    const a = shiftOf(sRef.current);
    const b = shiftOf(f.to);
    stage.style.transform = `translateX(${a + (b - a) * easeInOut(clamp(p, 0, 1))}px)`;
  }, [double, shiftOf, pw]);

  useLayoutEffect(() => {
    apply();
  });

  /* ---------- animation ---------- */
  const tween = useCallback(
    (to: number, dur: number, ease: (t: number) => number, done?: () => void) => {
      cancelAnimationFrame(rafRef.current);
      const from = pRef.current;
      const t0 = performance.now();
      const step = (now: number) => {
        const t = clamp((now - t0) / dur, 0, 1);
        pRef.current = from + (to - from) * ease(t);
        apply();
        if (t < 1) rafRef.current = requestAnimationFrame(step);
        else done?.();
      };
      rafRef.current = requestAnimationFrame(step);
    },
    [apply],
  );

  const finish = useCallback(
    (commit: boolean) => {
      const f = flipRef.current;
      if (!f) return;
      modeRef.current = "anim";
      followingRef.current = false;
      cancelAnimationFrame(rafRef.current);
      const target = commit ? 1 : 0;
      const remaining = Math.abs(target - pRef.current);
      if (commit && sound) playFlip(0.45, 0.28 + remaining * 0.2);
      tween(target, 300 + remaining * 700, commit ? glideOut : easeOut, () => {
        modeRef.current = "idle";
        pRef.current = 0;
        if (commit && sound) playSettle(0.22);
        if (commit) onPage(pageOfSpread(f.to));
        setFlip(null);
      });
    },
    [tween, onPage, pageOfSpread, sound],
  );

  // Run an animation queued before the leaf existed in the DOM.
  useLayoutEffect(() => {
    const job = pendingRef.current;
    if (!flip || !job) return;
    pendingRef.current = null;
    apply();
    tween(job.to, job.dur, job.ease, job.done);
  }, [flip, apply, tween]);

  const start = useCallback(
    (to: number, then?: { to: number; dur: number; ease: (t: number) => number; done?: () => void }) => {
      const cur = sRef.current;
      if (to === cur || to < 0 || to > lastSpread) return false;
      const dir: 1 | -1 = to > cur ? 1 : -1;
      pRef.current = 0;
      if (then) pendingRef.current = then;
      const next = { dir, to };
      flipRef.current = next; // visible to a release that arrives before React re-renders
      setFlip(next);
      return true;
    },
    [lastSpread],
  );

  const turnTo = useCallback(
    (targetSpread: number) => {
      if (modeRef.current === "anim" || modeRef.current === "drag") return;
      const cur = sRef.current;
      const f = flipRef.current;
      const dist = Math.abs(targetSpread - cur);
      const dur = dist > 1 ? 1250 : 1100;
      const done = () => {
        modeRef.current = "idle";
        pRef.current = 0;
        if (sound) playSettle(0.22);
        onPage(pageOfSpread(targetSpread));
        setFlip(null);
      };
      if (sound) playFlip(0.45, dist > 1 ? 0.5 : 0.36);
      // continue from a peek in the same direction
      if (f && f.to === targetSpread) {
        modeRef.current = "anim";
        tween(1, dur * (1 - pRef.current), glide, done);
        return;
      }
      cancelAnimationFrame(rafRef.current);
      modeRef.current = "anim";
      if (!start(targetSpread, { to: 1, dur, ease: glide, done })) modeRef.current = "idle";
    },
    [onPage, pageOfSpread, sound, start, tween],
  );

  useImperativeHandle(
    ref,
    () => ({
      next: () => turnTo(Math.min(lastSpread, sRef.current + 1)),
      prev: () => turnTo(Math.max(0, sRef.current - 1)),
      goTo: (p: number) => turnTo(clamp(spreadOf(p), 0, lastSpread)),
    }),
    [turnTo, lastSpread, spreadOf],
  );

  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  /* ---------- pointer interaction ---------- */
  const geometry = () => {
    const r = stageRef.current!.getBoundingClientRect();
    return { left: r.left, spine: double ? r.left + pw : r.left, top: r.top, bottom: r.bottom };
  };
  const canFwd = s < lastSpread;
  const canBack = s > 0;

  const zoneOf = (x: number) => {
    const g = geometry();
    const { L, R } = slots(sRef.current);
    if (double) {
      if (x >= g.spine && R !== null) return { side: "right" as const, rel: (x - g.spine) / pw };
      if (x < g.spine && L !== null) return { side: "left" as const, rel: (g.spine - x) / pw };
      return null;
    }
    return { side: "single" as const, rel: (x - g.left) / pw };
  };

  const setHint = (x: number, y: number, dir: 0 | 1 | -1) => {
    const h = hintRef.current;
    if (!h) return;
    h.style.transform = `translate(${x + 18}px, ${y + 18}px)`;
    h.dataset.dir = String(dir);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (t.closest("a,button,input,[data-noflip]")) return;
    if (modeRef.current === "anim") return;
    dragRef.current = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, r: pw, dir: 0, vx: 0, lx: e.clientX, lt: performance.now(), moved: false };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    const z = zoneOf(e.clientX);

    if (!d) {
      if (e.pointerType !== "mouse") return;
      // hover: lift the corner a little when the cursor nears the outer edge
      let peek: 0 | 1 | -1 = 0;
      if (z && modeRef.current !== "anim") {
        if ((z.side === "right" || z.side === "single") && z.rel > 0.86 && canFwd) peek = 1;
        else if (z.side === "left" && z.rel > 0.86 && canBack) peek = -1;
      }
      const dirHint: 0 | 1 | -1 = !z ? 0 : z.side === "left" ? (canBack ? -1 : 0) : z.side === "right" ? (canFwd ? 1 : 0) : z.rel < 0.35 ? (canBack ? -1 : 0) : canFwd ? 1 : 0;
      setHint(e.clientX, e.clientY, dirHint);
      if (modeRef.current === "anim" || modeRef.current === "drag") return;
      if (peek) {
        const to = sRef.current + peek;
        if (!flipRef.current || flipRef.current.to !== to) {
          modeRef.current = "peek";
          cancelAnimationFrame(rafRef.current);
          start(to, { to: PEEK, dur: 260, ease: easeOut });
        }
        return;
      }
      if (modeRef.current === "peek" && flipRef.current) {
        modeRef.current = "anim";
        tween(0, 220, easeOut, () => {
          modeRef.current = "idle";
          setFlip(null);
        });
      }
      return;
    }

    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    const now = performance.now();
    d.vx = d.vx * 0.4 + ((e.clientX - d.lx) / Math.max(1, now - d.lt)) * 0.6;
    d.lx = e.clientX;
    d.lt = now;

    if (!d.dir) {
      if (Math.abs(dx) < 7 || Math.abs(dx) < Math.abs(dy)) return;
      const dir: 1 | -1 = dx < 0 ? 1 : -1;
      if ((dir === 1 && !canFwd) || (dir === -1 && !canBack)) return;
      const g = geometry();
      d.r = double
        ? dir === 1
          ? Math.max(pw * 0.35, d.x - g.spine)
          : Math.max(pw * 0.35, g.spine - d.x)
        : Math.max(pw * 0.35, d.x - g.left);
      d.dir = dir;
      d.moved = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      cancelAnimationFrame(rafRef.current);
      const to = sRef.current + dir;
      if (!flipRef.current || flipRef.current.to !== to) start(to);
      modeRef.current = "drag";
      hintRef.current?.setAttribute("data-dir", "0");
    }

    // map the cursor to how far the sheet has turned, so the grabbed point follows the pointer
    let p: number;
    if (double || d.dir === 1) {
      const signed = d.dir === 1 ? dx : -dx;
      p = Math.acos(clamp((d.r + signed) / d.r, -1, 1)) / Math.PI;
    } else {
      p = clamp(dx / (pw * 0.9), 0, 1);
    }
    targetRef.current = clamp(p, 0, 1);
    if (!followingRef.current) {
      followingRef.current = true;
      cancelAnimationFrame(rafRef.current);
      let last = performance.now();
      const follow = (now: number) => {
        if (modeRef.current !== "drag") {
          followingRef.current = false;
          return;
        }
        const dt = Math.min(48, now - last);
        last = now;
        const k = 1 - Math.exp(-dt / 55); // critically damped-ish, frame-rate independent
        pRef.current += (targetRef.current - pRef.current) * k;
        apply();
        rafRef.current = requestAnimationFrame(follow);
      };
      rafRef.current = requestAnimationFrame(follow);
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    if (d.dir && modeRef.current === "drag") {
      const fling = d.dir === 1 ? -d.vx : d.vx; // px/ms in the direction of travel
      const where = Math.max(pRef.current, targetRef.current);
      const commit = where > 0.5 || (fling > 0.22 && where > 0.04);
      finish(commit && !(fling < -0.3));
      return;
    }
    if (d.moved) return;
    // a plain click
    const t = e.target as HTMLElement;
    const fig = t.closest("figure");
    if (fig) {
      const img = fig.querySelector("img");
      if (img) return onFigure(img.getAttribute("src") ?? "", fig.querySelector("figcaption")?.textContent ?? "");
    }
    const z = zoneOf(e.clientX);
    if (!z) return;
    if (z.side === "right") canFwd && turnTo(sRef.current + 1);
    else if (z.side === "left") canBack && turnTo(sRef.current - 1);
    else if (z.rel < 0.35) canBack && turnTo(sRef.current - 1);
    else canFwd && turnTo(sRef.current + 1);
  };

  const onPointerCancel = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (d?.dir) finish(false);
  };

  const onPointerLeave = (e: React.PointerEvent) => {
    hintRef.current?.setAttribute("data-dir", "0");
    if (!dragRef.current && modeRef.current === "peek") onPointerMove({ ...e, clientX: -99999 } as React.PointerEvent);
  };

  const onClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    const toc = t.closest<HTMLElement>("[data-goto]");
    if (toc) {
      e.preventDefault();
      onGotoSection(Number(toc.dataset.goto));
      return;
    }
    const gp = t.closest<HTMLElement>("[data-goto-page]");
    if (gp) {
      e.preventDefault();
      turnTo(spreadOf(Number(gp.dataset.gotoPage)));
      return;
    }
    const a = t.closest("a");
    if (a && a.getAttribute("href")?.startsWith("#")) e.preventDefault();
  };

  // trackpad / wheel
  const wheelRef = useRef({ acc: 0, until: 0 });
  const onWheel = (e: React.WheelEvent) => {
    const w = wheelRef.current;
    const now = performance.now();
    if (now < w.until) return;
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    w.acc += delta;
    if (Math.abs(w.acc) > 60) {
      const dir = w.acc > 0 ? 1 : -1;
      w.acc = 0;
      w.until = now + 650;
      turnTo(clamp(sRef.current + dir, 0, lastSpread));
    }
  };

  /* ---------- what goes where ---------- */
  const cur = slots(s);
  let staticL: number | null = cur.L;
  let staticR: number | null = cur.R;
  let leafFront: number | null = null;
  let leafBack: number | null = null;
  let leafSide: "left" | "right" = "right";
  let underSide: "left" | "right" | null = null;

  if (flip) {
    const nxt = slots(flip.to);
    if (double) {
      if (flip.dir === 1) {
        staticR = nxt.R;
        leafFront = cur.R;
        leafBack = nxt.L;
        leafSide = "right";
        underSide = "right";
      } else {
        staticL = nxt.L;
        leafFront = cur.L;
        leafBack = nxt.R;
        leafSide = "left";
        underSide = "left";
      }
    } else {
      if (flip.dir === 1) {
        staticR = flip.to;
        leafFront = s;
      } else {
        staticR = s;
        leafFront = flip.to;
      }
      leafBack = leafFront;
      underSide = "right";
    }
  }

  // Page-edge stacks: how much of the book lies on each side.
  const frac = lastSpread ? s / lastSpread : 0;
  const maxStack = clamp(Math.round(N / 28), 4, 14);
  const leftStack = double && cur.L !== null ? Math.max(2, Math.round(frac * maxStack)) : 0;
  const rightStack = cur.R !== null ? Math.max(2, Math.round((1 - frac) * maxStack)) : 0;

  const pv = (idx: number | null, side: "left" | "right" | "single") =>
    idx === null ? null : <PageView page={pages[idx]} index={idx} side={side} book={book} bookmarked={bookmarkedPages.has(idx)} />;

  const sideFor = (pos: "left" | "right") => (double ? pos : "single");

  const open = double && cur.L !== null && cur.R !== null && pages[cur.L]?.kind !== "backcover" && pages[cur.R]?.kind !== "cover";
  const hingeLeft = !(double && leafSide === "left");
  const sw = pw / SEGS;
  const frontPV = flip ? pv(leafFront, double ? leafSide : "single") : null;
  const backPV = flip ? pv(leafBack, double ? (leafSide === "right" ? "left" : "right") : "single") : null;
  const renderSeg = (i: number): React.ReactNode => {
    const fo = hingeLeft ? -i * sw : -(pw - (i + 1) * sw);
    const bo = hingeLeft ? -(pw - (i + 1) * sw) : -i * sw;
    const pos = hingeLeft ? { left: i === 0 ? 0 : "100%" } : { right: i === 0 ? 0 : "100%" };
    return (
      <div
        className={`seg ${hingeLeft ? "h-left" : "h-right"}`}
        ref={(el) => {
          segRefs.current[i] = el;
        }}
        style={{ width: sw, ...pos }}
      >
        <div className="seg-face front">
          <div className="seg-page" style={{ left: fo, width: pw }}>
            {frontPV}
          </div>
          <div className="seg-shade" />
        </div>
        <div className={`seg-face back ${double ? "" : "bleed"}`}>
          <div className="seg-page" style={{ left: bo, width: pw }}>
            {backPV}
          </div>
          <div className="seg-shade" />
        </div>
        {i < SEGS - 1 && renderSeg(i + 1)}
      </div>
    );
  };

  return (
    <>
      <div
        className={`stage ${double ? "is-double" : "is-single"} ${flip ? "is-flipping" : ""}`}
        ref={stageRef}
        style={{ width: double ? pw * 2 : pw, height: layout.pageH }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={onPointerLeave}
        onClick={onClick}
        onWheel={onWheel}
        role="region"
        aria-label="Book"
        aria-roledescription="flip book"
      >
        <div className="book-shadow" />
        {leftStack > 0 && <div className="stack stack-left" style={{ width: leftStack, left: -leftStack }} />}
        {rightStack > 0 && <div className="stack stack-right" style={{ width: rightStack, right: double ? -rightStack : -rightStack }} />}

        {double && (
          <div className="slot slot-left" key={`L${staticL}`}>
            {pv(staticL, "left")}
            {staticL !== null && underSide === "left" && <div className="under-shade from-right" ref={underRef} />}
            {staticL !== null && flip?.dir === 1 && <div className="covered-shade from-right" ref={coveredRef} />}
          </div>
        )}
        <div className="slot slot-right" key={`R${staticR}`}>
          {pv(staticR, sideFor("right"))}
          {staticR !== null && underSide === "right" && <div className="under-shade from-left" ref={underRef} />}
          {staticR !== null && double && flip?.dir === -1 && <div className="covered-shade from-left" ref={coveredRef} />}
        </div>

        {open && <div className="silk" aria-hidden />}

        {flip && leafFront !== null && (
          <div className={`leaf leaf-${double ? leafSide : "single"}`} ref={leafRef}>
            {renderSeg(0)}
          </div>
        )}
      </div>
      {typeof document !== "undefined" &&
        createPortal(
          <div className="cursor-hint" ref={hintRef} data-dir="0" aria-hidden>
            <ChevronLeft className="ch-l" size={16} />
            <ChevronRight className="ch-r" size={16} />
          </div>,
          document.body,
        )}
    </>
  );
}
