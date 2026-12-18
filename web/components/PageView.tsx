"use client";
import { memo } from "react";
import type { Book, Page } from "@/lib/types";

type Props = {
  page: Page | null | undefined;
  index: number;
  side: "left" | "right" | "single";
  book: Book;
  bookmarked?: boolean;
  isBack?: boolean;
};

function Inner({ page, side, book, bookmarked }: Props) {
  if (!page) return null;
  const k = page.kind;

  if (k === "cover")
    return (
      <div className="page page-cover">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="cover.webp" alt={`${book.title} cover`} draggable={false} />
        <div className="cover-hinge" />
        <div className="cover-sheen" />
      </div>
    );

  if (k === "backcover")
    return (
      <div className="page page-backcover">
        <div className="back-inner">
          <div className="back-kicker">{book.tagline}</div>
          <div className="back-title">{book.title}</div>
          <p className="back-blurb">{book.blurb}</p>
          <div className="back-rule" />
          <div className="back-author">{book.author}</div>
        </div>
        <div className="cover-hinge back" />
      </div>
    );

  if (k === "endpaper")
    return (
      <div className={`page page-endpaper side-${side}`}>
        <div className="endpaper-mark">
          <span>The</span>
          <strong>Accidental CTO</strong>
        </div>
      </div>
    );

  let body: React.ReactNode = null;
  if (k === "title")
    body = (
      <div className="title-page">
        <div className="tp-kicker">{book.tagline}</div>
        <h1 className="tp-title">
          <span>The</span> Accidental CTO
        </h1>
        <div className="tp-ornament" aria-hidden>
          <span />◆<span />
        </div>
        <p className="tp-sub">{book.subtitle}</p>
        <div className="tp-author">{book.author}</div>
      </div>
    );
  else if (k === "epigraph")
    body = (
      <div className="howto">
        <div className="opener-kicker">Before you begin</div>
        <h2>How to read this book</h2>
        <ul>
          <li>
            <b>Grab any page</b> with your mouse or finger and drag it across the spine, the way you would a paper book.
          </li>
          <li>
            Or simply <b>click</b> the right page to go forward and the left page to go back.
          </li>
          <li>
            <kbd>←</kbd> <kbd>→</kbd> or <kbd>Space</kbd> turn pages · <kbd>/</kbd> searches · <kbd>T</kbd> opens contents
          </li>
          <li>
            <kbd>B</kbd> bookmarks the page · <kbd>D</kbd> switches light and dark · <kbd>N</kbd> plays calm music · <kbd>?</kbd> lists every shortcut
          </li>
          <li>Click any figure to look at it up close. Your place is saved automatically.</li>
        </ul>
      </div>
    );
  else if (k === "end")
    body = (
      <div className="end-page">
        <div className="tp-ornament" aria-hidden>
          <span />◆<span />
        </div>
        <div className="end-title">The End</div>
        <p>Thank you for reading.</p>
        <div className="end-actions">
          <button className="end-btn" data-goto-page="0">
            Back to the cover
          </button>
        </div>
      </div>
    );

  const showHead = (k === "content" || k === "toc") && !page.opener && page.runningHead;
  const head = side === "left" ? book.title : page.runningHead;

  return (
    <div className={`page page-${k} side-${side}`}>
      <div className="page-head">{showHead ? head : ""}</div>
      {body ? (
        <div className="page-body">{body}</div>
      ) : (
        <div className="page-body prose-book" dangerouslySetInnerHTML={{ __html: page.html }} />
      )}
      <div className="page-foot">{page.folio ?? ""}</div>
      {bookmarked && <div className="ribbon" aria-label="Bookmarked" />}
    </div>
  );
}

export const PageView = memo(Inner);
