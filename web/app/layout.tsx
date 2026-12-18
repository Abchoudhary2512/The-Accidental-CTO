import type { Metadata, Viewport } from "next";
import "@fontsource-variable/literata";
import "@fontsource-variable/fraunces";
import "@fontsource-variable/fraunces/wght-italic.css";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";

export const metadata: Metadata = {
  title: "The Accidental CTO — Subhash Choudhary",
  description:
    "How I scaled from zero to a million stores on Dukaan, without a CS degree. A story-driven system design handbook you can read like a real book.",
  openGraph: {
    title: "The Accidental CTO",
    description: "A story-driven system design handbook by Subhash Choudhary.",
    images: ["/cover.webp"],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#e6e1d6" },
    { media: "(prefers-color-scheme: dark)", color: "#0d0f13" },
  ],
};

// Set the theme before first paint so there is no flash.
const themeScript = `try{var s=JSON.parse(localStorage.getItem('tac-reader-v2')||'{}');var t=s.theme||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme='light'}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
