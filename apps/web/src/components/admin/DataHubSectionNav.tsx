"use client";

const SECTIONS = [
  { id: "data-posthog", label: "Button taps" },
  { id: "data-user-dump", label: "User data" },
  { id: "data-product", label: "Product" },
  { id: "data-revenue", label: "Revenue" },
  { id: "data-more", label: "More" },
] as const;

export function DataHubSectionNav() {
  return (
    <nav className="sticky top-0 z-20 -mx-1 mb-6 flex gap-1 overflow-x-auto border-b border-border bg-background/95 px-1 pb-px backdrop-blur-sm">
      {SECTIONS.map((section) => (
        <a
          key={section.id}
          href={`#${section.id}`}
          className="shrink-0 border-b-2 border-transparent px-3 py-2.5 text-sm text-text-muted transition hover:text-text-primary focus-visible:border-text-secondary focus-visible:text-text-primary"
        >
          {section.label}
        </a>
      ))}
    </nav>
  );
}
