# The Accidental CTO — flip-book reader

A Next.js + React app that turns `The Accidental CTO.md` into a real, page-turning book.

## Run it

```bash
cd web
npm install
npm run dev        # http://localhost:3000
npm run build && npm start
```

`npm run dev` and `npm run build` first run `scripts/sync-content.mjs`, which copies the manuscript, `figures/`, `images/` and the cover from the repo root. Edit the Markdown at the root and the book re-typesets itself.

Static hosting (GitHub Pages, Netlify, S3):

```bash
STATIC_EXPORT=1 npm run build              # writes ./out
STATIC_EXPORT=1 RELATIVE_ASSETS=1 npm run build   # same, but works from a sub-path
```

## What it does

- **Open-book layout** with a two-page spread on wide screens and one page on phones; page-edge stacks grow and shrink as you read.
- **Drag to turn pages** with the mouse or a finger. The sheet is built from thin hinged strips, so it curls like paper as it turns; each strip is lit by its own angle and the free edge casts a moving shadow on the page beneath. Release past halfway (or flick) to turn, otherwise it settles back with a soft paper sound.
- **Cursor feedback**: hovering near a page's outer edge lifts its corner, a small arrow follows the cursor to show which way a click will turn, and the desk lamp and book tilt gently toward the cursor.
- **Calm background music** (`N`), generated live in the browser with the Web Audio API: slow pad chords, a low drone and sparse music-box notes through soft reverb. No audio files, volume in settings.
- Click either page, use `←` `→` / `Space`, or scroll the wheel/trackpad to turn.
- **Real typesetting**: text is measured and split across pages in the browser (paragraphs split by word, code by line, lists by item), with drop caps, running heads, folios, headings kept with their text and figures floated so text fills the page. Re-flows on resize or text-size change without losing your place.
- **Light, sepia and dark** paper themes (diagrams are recoloured for dark mode).
- Contents drawer with per-chapter progress and reading time, a printed contents page with live page numbers, full-text search with on-page highlights, bookmarks with a ribbon on the page, figure lightbox, text size, one/two-page toggle, fullscreen, synthesised page-turn sound, auto-hiding toolbars, and resume-where-you-left-off.

## Shortcuts

| Key | Action |
| --- | --- |
| `←` `→` / `Space` | Turn the page |
| `Home` / `End` | Cover / back cover |
| `T` | Contents |
| `/` or `Ctrl K` | Search |
| `B` / `M` | Bookmark / bookmarks list |
| `D` | Light ↔ dark |
| `+` / `−` | Text size |
| `S` | Page-turn sound |
| `N` | Background music |
| `F` | Fullscreen |
| `?` | All shortcuts |

## Where things live

| File | Purpose |
| --- | --- |
| `lib/ambient.ts` | Generative ambient soundtrack |
| `lib/book.ts` | Server-side: splits the Markdown into chapters and renders HTML (GFM, syntax highlighting, sized figures) |
| `lib/paginate.ts` | Client-side typesetter: page size per screen, splitting blocks across pages |
| `components/FlipBook.tsx` | The 3D page-turn engine (pointer drag, peek, fling, wheel, animated jumps) |
| `components/PageView.tsx` | One page: cover, endpapers, title, contents, chapter pages, back cover |
| `components/Reader.tsx` | Toolbars, panels, search, bookmarks, settings, keyboard shortcuts |
| `app/globals.css` | Themes, paper, typography and the 3D leaf styles |
