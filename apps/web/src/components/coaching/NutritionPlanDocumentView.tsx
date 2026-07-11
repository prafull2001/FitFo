"use client";

import type { NutritionDocument, NutritionBlock } from "@/lib/nutritionDocument";

function BlockView({ block }: { block: NutritionBlock }) {
  if (block.type === "paragraph") {
    return <p className="text-[14px] leading-relaxed text-text-secondary">{block.text}</p>;
  }
  return (
    <ul className="space-y-2">
      {block.items.map((item) => (
        <li key={item} className="flex gap-2.5 text-[14px] leading-relaxed text-text-secondary">
          <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

export function NutritionPlanDocumentView({ document }: { document: NutritionDocument }) {
  return (
    <div className="space-y-6">
      <div>
        <h3
          className="text-[22px] font-bold tracking-[-0.4px] text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {document.title}
        </h3>
        {document.subtitle ? (
          <p className="mt-1 text-[14px] text-text-muted">&ldquo;{document.subtitle}&rdquo;</p>
        ) : null}
      </div>

      {document.client_snapshot.length ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {document.client_snapshot.map((row) => (
            <div
              key={`${row.label}-${row.value}`}
              className="rounded-xl border border-border-soft bg-surface-muted/40 px-3.5 py-2.5"
            >
              <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">{row.label}</p>
              <p className="mt-1 text-[13px] leading-snug text-text-primary">{row.value}</p>
            </div>
          ))}
        </div>
      ) : null}

      {document.macro_table.rows.length ? (
        <div className="overflow-hidden rounded-2xl border border-border-soft">
          <div className="border-b border-border-soft bg-surface-muted/50 px-4 py-3">
            <p className="text-[12px] font-bold uppercase tracking-wide text-text-primary">
              {document.macro_table.title}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-[13px]">
              <thead>
                <tr className="border-b border-border-soft text-[10px] font-bold uppercase tracking-wide text-text-muted">
                  <th className="px-4 py-2.5">Macro</th>
                  <th className="px-4 py-2.5">Amount</th>
                  <th className="px-4 py-2.5">Notes</th>
                </tr>
              </thead>
              <tbody>
                {document.macro_table.rows.map((row) => (
                  <tr key={row.macro} className="border-b border-border-soft/70 last:border-0">
                    <td className="px-4 py-3 font-semibold text-text-primary">{row.macro}</td>
                    <td className="px-4 py-3 text-text-primary">{row.amount}</td>
                    <td className="px-4 py-3 text-text-secondary">{row.notes || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {document.sections.map((section) =>
        section.blocks.length ? (
          <section key={section.id} className="space-y-3">
            <h4 className="text-[15px] font-bold text-text-primary">{section.title}</h4>
            <div className="space-y-3">
              {section.blocks.map((block, index) => (
                <BlockView key={`${section.id}-${index}`} block={block} />
              ))}
            </div>
          </section>
        ) : null,
      )}

      <p className="text-[12px] italic text-text-muted">{document.disclaimer}</p>
    </div>
  );
}
