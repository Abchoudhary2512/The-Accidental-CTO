export type Section = {
  id: string;
  kicker: string; // "Chapter 3" | "Backmatter" | "Afterword"
  number: number | null;
  title: string;
  html: string;
  words: number;
};

export type Book = {
  title: string;
  subtitle: string;
  author: string;
  tagline: string;
  blurb: string;
  sections: Section[];
};

export type PageKind =
  | "cover"
  | "endpaper"
  | "title"
  | "epigraph"
  | "toc"
  | "content"
  | "blank"
  | "end"
  | "backcover";

export type Page = {
  kind: PageKind;
  html: string;
  /** index into book.sections, or -1 for front/back matter */
  section: number;
  /** printed page number (null = unnumbered) */
  folio: string | null;
  runningHead: string | null;
  /** ids of source blocks that start on this page, used to keep your place across re-layouts */
  anchors: string[];
  text: string;
  words: number;
  opener?: boolean;
};

export type Theme = "light" | "sepia" | "dark";

export type Bookmark = { pos: { a: string; o: number }; label: string; snippet: string; section: number; created: number };
