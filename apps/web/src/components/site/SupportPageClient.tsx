"use client";

import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  ChevronDown,
  CreditCard,
  Grid3X3,
  Lock,
  Search,
  Smartphone,
  UserRound,
  Video,
  ArrowRight,
} from "lucide-react";

export type SupportArticle = {
  id: string;
  q: string;
  a: ReactNode;
  searchText: string;
};

export type SupportCategory = {
  id: string;
  title: string;
  icon: "card" | "user" | "video" | "grid" | "phone" | "lock";
  articles: SupportArticle[];
};

const ICONS = {
  card: CreditCard,
  user: UserRound,
  video: Video,
  grid: Grid3X3,
  phone: Smartphone,
  lock: Lock,
} as const;

export function SupportPageClient({ categories }: { categories: SupportCategory[] }) {
  const [query, setQuery] = useState("");
  const [openCategory, setOpenCategory] = useState<string | null>(null);
  const [openArticle, setOpenArticle] = useState<string | null>(null);

  const allArticles = useMemo(
    () => categories.flatMap((c) => c.articles.map((a) => ({ ...a, categoryId: c.id }))),
    [categories],
  );

  const trimmed = query.trim().toLowerCase();
  const isSearching = trimmed.length > 0;

  const searchHits = useMemo(() => {
    if (!isSearching) return [];
    return allArticles.filter(
      (a) =>
        a.q.toLowerCase().includes(trimmed) || a.searchText.toLowerCase().includes(trimmed),
    );
  }, [allArticles, isSearching, trimmed]);

  const onSubmitSearch = (e: FormEvent) => {
    e.preventDefault();
    const el = document.getElementById("help-articles");
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
    if (searchHits.length === 1) {
      setOpenArticle(searchHits[0].id);
      setOpenCategory(searchHits[0].categoryId);
    }
  };

  return (
    <main className="flex flex-1 flex-col">
      <section className="relative overflow-hidden px-5 pb-16 pt-16 sm:px-8 sm:pb-20 sm:pt-24">
        <div
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-[7.5rem] h-[280px] w-[min(720px,100%)] -translate-x-1/2 bg-[radial-gradient(ellipse_at_center,_rgba(255,90,20,0.22)_0%,_rgba(255,90,20,0.06)_40%,_transparent_70%)]"
        />

        <div className="relative mx-auto max-w-2xl text-center">
          <h1
            className="text-[2.5rem] font-bold tracking-[-0.04em] text-text-primary sm:text-[3.25rem]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            FitFo Support
          </h1>

          <form
            onSubmit={onSubmitSearch}
            className="mx-auto mt-10 max-w-xl rounded-2xl border border-white/10 bg-white/[0.04] p-4 shadow-[0_0_80px_rgba(255,90,20,0.08)] backdrop-blur-sm sm:p-5"
          >
            <label className="sr-only" htmlFor="support-search">
              Search help articles
            </label>
            <div className="flex items-end gap-3">
              <div className="relative min-w-0 flex-1">
                <Search
                  className="pointer-events-none absolute left-0 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
                  strokeWidth={2}
                />
                <input
                  id="support-search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search for help"
                  autoComplete="off"
                  className="w-full border-0 bg-transparent py-3 pl-7 pr-2 text-[15px] text-text-primary outline-none placeholder:text-text-muted"
                />
              </div>
              <button
                type="submit"
                aria-label="Search"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-black transition hover:bg-primary-bright"
              >
                <ArrowRight size={18} strokeWidth={2.4} />
              </button>
            </div>
          </form>

          <p className="mt-5 text-[13px] text-text-muted">
            Or email{" "}
            <a href="mailto:support@fitfo.app" className="text-primary-bright underline underline-offset-2">
              support@fitfo.app
            </a>
          </p>
        </div>
      </section>

      <section id="help-articles" className="scroll-mt-24 px-5 pb-24 sm:px-8">
        <div className="mx-auto max-w-2xl">
          <h2
            className="text-[1.35rem] font-bold tracking-[-0.02em] text-text-primary sm:text-[1.5rem]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {isSearching ? "Search results" : "Browse help articles"}
          </h2>

          {isSearching ? (
            <div className="mt-6 border-t border-white/10">
              {searchHits.length === 0 ? (
                <p className="py-10 text-[14px] text-text-muted">
                  No articles match. Try another search or email{" "}
                  <a href="mailto:support@fitfo.app" className="text-primary-bright underline underline-offset-2">
                    support@fitfo.app
                  </a>
                  .
                </p>
              ) : (
                searchHits.map((article) => (
                  <ArticleRow
                    key={article.id}
                    article={article}
                    open={openArticle === article.id}
                    onToggle={() =>
                      setOpenArticle((id) => (id === article.id ? null : article.id))
                    }
                  />
                ))
              )}
            </div>
          ) : (
            <div className="mt-6 border-t border-white/10">
              {categories.map((category) => {
                const Icon = ICONS[category.icon];
                const open = openCategory === category.id;
                return (
                  <div key={category.id} className="border-b border-white/10">
                    <button
                      type="button"
                      onClick={() =>
                        setOpenCategory((id) => (id === category.id ? null : category.id))
                      }
                      className="flex w-full items-center gap-4 py-5 text-left transition hover:opacity-90"
                      aria-expanded={open}
                    >
                      <Icon className="h-5 w-5 shrink-0 text-primary" strokeWidth={1.75} />
                      <span className="min-w-0 flex-1 text-[15px] font-medium text-text-primary sm:text-[16px]">
                        {category.title}
                      </span>
                      <ChevronDown
                        className={`h-5 w-5 shrink-0 text-text-secondary transition ${
                          open ? "rotate-180" : ""
                        }`}
                        strokeWidth={1.75}
                      />
                    </button>
                    {open ? (
                      <div className="pb-2 pl-9">
                        {category.articles.map((article) => (
                          <ArticleRow
                            key={article.id}
                            article={article}
                            open={openArticle === article.id}
                            onToggle={() =>
                              setOpenArticle((id) => (id === article.id ? null : article.id))
                            }
                            nested
                          />
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}

          <p id="faq" className="mt-12 scroll-mt-28 text-[13px] text-text-muted">
            Still stuck?{" "}
            <a href="mailto:support@fitfo.app" className="text-primary-bright underline underline-offset-2">
              support@fitfo.app
            </a>{" "}
            ·{" "}
            <a href="/status" className="text-primary-bright underline underline-offset-2">
              System status
            </a>
          </p>
        </div>
      </section>
    </main>
  );
}

function ArticleRow({
  article,
  open,
  onToggle,
  nested = false,
}: {
  article: SupportArticle;
  open: boolean;
  onToggle: () => void;
  nested?: boolean;
}) {
  return (
    <div className={nested ? "border-t border-white/[0.06]" : "border-b border-white/10"}>
      <button
        type="button"
        onClick={onToggle}
        className={`flex w-full items-start justify-between gap-4 text-left ${
          nested ? "py-3.5" : "py-5"
        }`}
        aria-expanded={open}
      >
        <span
          className={`min-w-0 flex-1 font-medium text-text-primary ${
            nested ? "text-[14px]" : "text-[15px] sm:text-[16px]"
          }`}
        >
          {article.q}
        </span>
        <ChevronDown
          className={`mt-0.5 h-4 w-4 shrink-0 text-text-muted transition ${open ? "rotate-180" : ""}`}
          strokeWidth={1.75}
        />
      </button>
      {open ? (
        <div className="max-w-2xl pb-5 text-[13.5px] leading-relaxed text-text-secondary [&_a]:text-primary-bright [&_a]:underline [&_a]:underline-offset-2 [&_strong]:font-semibold [&_strong]:text-text-primary [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5">
          {article.a}
        </div>
      ) : null}
    </div>
  );
}
