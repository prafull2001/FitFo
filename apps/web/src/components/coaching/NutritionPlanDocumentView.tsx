"use client";

import { ShoppingCart } from "lucide-react";

import type { NutritionDocument, NutritionBlock, NutritionMeal } from "@/lib/nutritionDocument";

function BlockView({ block }: { block: NutritionBlock }) {
  if (block.type === "paragraph") {
    return <p className="text-[13px] leading-relaxed text-text-secondary">{block.text}</p>;
  }
  return (
    <ul className="space-y-1.5">
      {block.items.map((item) => (
        <li key={item} className="flex gap-2 text-[13px] leading-relaxed text-text-secondary">
          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-text-muted" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

function MealCard({ meal }: { meal: NutritionMeal }) {
  return (
    <div className="rounded-[16px] border border-border-soft bg-surface-muted/30 px-4 py-3.5">
      <p className="text-[13px] font-semibold text-text-primary">{meal.name}</p>
      <ul className="mt-2.5 space-y-1.5">
        {meal.foods.map((food) => (
          <li key={food} className="flex gap-2.5 text-[13px] leading-snug text-text-secondary">
            <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-text-muted" />
            <span>{food}</span>
          </li>
        ))}
      </ul>
      {meal.notes ? (
        <p className="mt-2.5 text-[12px] text-text-muted">{meal.notes}</p>
      ) : null}
    </div>
  );
}

export function NutritionPlanDocumentView({ document }: { document: NutritionDocument }) {
  const extraSections = document.sections.filter(
    (section) => section.id !== "meal_structure" && section.blocks.length > 0,
  );

  return (
    <div className="space-y-5">
      <div>
        <h3
          className="text-[20px] font-bold tracking-[-0.35px] text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {document.title}
        </h3>
        {document.subtitle ? (
          <p className="mt-1 text-[13px] text-text-secondary">&ldquo;{document.subtitle}&rdquo;</p>
        ) : null}
      </div>

      {document.client_snapshot.length ? (
        <section className="space-y-2.5">
          <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">From intake</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {document.client_snapshot.map((row) => (
              <div
                key={`${row.label}-${row.value}`}
                className="rounded-xl border border-border-soft bg-surface-muted/25 px-3.5 py-2.5"
              >
                <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">{row.label}</p>
                <p className="mt-1 text-[13px] leading-snug text-text-primary">{row.value}</p>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {document.meals.length ? (
        <section className="space-y-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">Daily meals</p>
            <p className="mt-1 text-[13px] text-text-secondary">
              Starting portions — adjust to hunger and training days.
            </p>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {document.meals.map((meal) => (
              <MealCard key={meal.name} meal={meal} />
            ))}
          </div>
        </section>
      ) : null}

      {document.shopping_list.length ? (
        <section className="space-y-3 rounded-[16px] border border-primary/25 bg-primary/5 px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-primary">
                <ShoppingCart size={13} />
                Weekly shopping list
              </p>
              <p className="mt-1 text-[13px] text-text-secondary">
                Everything for one week of these meals.
              </p>
            </div>
            {document.shopping_list_url ? (
              <a
                href={document.shopping_list_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-[13px] font-semibold text-black transition hover:opacity-90"
              >
                <ShoppingCart size={14} />
                Order on Instacart
              </a>
            ) : null}
          </div>
          <ul className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
            {document.shopping_list.map((row) => (
              <li
                key={`${row.item}-${row.quantity ?? ""}`}
                className="flex items-baseline justify-between gap-3 text-[13px] leading-snug"
              >
                <span className="text-text-primary">{row.item}</span>
                {row.quantity ? (
                  <span className="shrink-0 text-text-muted">
                    {row.quantity % 1 === 0 ? row.quantity : row.quantity.toFixed(1)}
                    {row.unit ? ` ${row.unit}` : ""}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {extraSections.map((section) => (
        <section key={section.id} className="space-y-2">
          <h4 className="text-[13px] font-semibold text-text-primary">{section.title}</h4>
          <div className="space-y-2">
            {section.blocks.map((block, index) => (
              <BlockView key={`${section.id}-${index}`} block={block} />
            ))}
          </div>
        </section>
      ))}

      <p className="text-[11px] text-text-muted">{document.disclaimer}</p>
    </div>
  );
}
