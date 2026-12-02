import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import { GITHUB_URL } from "@/lib/api";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Groundwork: AI assistant that answers from your docs, with citations",
  description:
    "Production-style RAG chatbot: hybrid search, reranking, cited answers, refusal when unsure, lead capture and an embeddable widget. Try it on your own document.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col font-sans">
        <header className="sticky top-0 z-10 border-b border-gray-200/70 bg-white/80 backdrop-blur">
          <nav className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-3 text-sm">
            <Link href="/" className="font-semibold tracking-tight">
              ◆ Groundwork
            </Link>
            <Link href="/#how" className="text-gray-600 hover:text-gray-900">How it works</Link>
            <Link href="/#evals" className="text-gray-600 hover:text-gray-900">Evals</Link>
            <Link href="/demo" className="text-gray-600 hover:text-gray-900">Widget demo</Link>
            <div className="ml-auto flex items-center gap-3">
              <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className="text-gray-600 hover:text-gray-900">GitHub</a>
              <Link href="/console" className="rounded-lg bg-gray-900 px-3 py-1.5 font-medium text-white hover:bg-gray-700">
                Try with your docs
              </Link>
            </div>
          </nav>
        </header>
        <main className="flex-1">{children}</main>
      </body>
    </html>
  );
}
