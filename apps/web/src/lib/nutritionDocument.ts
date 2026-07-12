export type NutritionBlock =
  | { type: "paragraph"; text: string }
  | { type: "bullets"; items: string[] };

export interface NutritionDocumentSnapshotRow {
  label: string;
  value: string;
}

export interface NutritionMacroRow {
  macro: string;
  amount: string;
  notes?: string | null;
}

export interface NutritionMeal {
  name: string;
  foods: string[];
  notes?: string | null;
}

export interface NutritionDocumentSection {
  id: string;
  title: string;
  blocks: NutritionBlock[];
}

export interface NutritionShoppingItem {
  item: string;
  quantity?: number | null;
  unit?: string | null;
}

export interface NutritionDocument {
  version: number;
  title: string;
  subtitle?: string | null;
  client_snapshot: NutritionDocumentSnapshotRow[];
  macro_table: {
    title: string;
    rows: NutritionMacroRow[];
  };
  meals: NutritionMeal[];
  shopping_list: NutritionShoppingItem[];
  shopping_list_url?: string | null;
  sections: NutritionDocumentSection[];
  disclaimer: string;
}

const SECTION_ORDER = [
  "meal_structure",
  "training_days",
  "grocery_ideas",
  "adherence",
] as const;

const SECTION_TITLES: Record<(typeof SECTION_ORDER)[number], string> = {
  meal_structure: "Meal Structure",
  training_days: "Training Day Guidance",
  grocery_ideas: "Grocery Staples",
  adherence: "Adherence Tips",
};

const MEAL_NAME_HINTS = [
  "breakfast",
  "lunch",
  "dinner",
  "snack",
  "pre-workout",
  "post-workout",
  "morning",
  "afternoon",
  "evening",
];

function cleanText(value: unknown, limit = 2000): string {
  return String(value ?? "").trim().slice(0, limit);
}

function titleCaseMeal(name: string): string {
  const cleaned = name.trim().replace(/\s+/g, " ");
  return cleaned ? cleaned.replace(/\b\w/g, (c) => c.toUpperCase()) : "Meal";
}

function parseMealFoods(value: string): string[] {
  return value
    .split(/[,;•]+|\s+and\s+/i)
    .map((part) => cleanText(part, 120))
    .filter(Boolean)
    .slice(0, 8);
}

function parseMealFromText(text: string): NutritionMeal | null {
  const line = cleanText(text, 500);
  if (!line) return null;
  const bold = line.match(/^\*\*(.+?)\*\*:?\s*(.+)$/);
  if (bold) {
    const foods = parseMealFoods(bold[2]);
    if (foods.length) return { name: titleCaseMeal(bold[1]), foods, notes: null };
  }
  for (const sep of [":", "—", "–", "-"]) {
    const idx = line.indexOf(sep);
    if (idx < 0) continue;
    const left = line.slice(0, idx).trim();
    const right = line.slice(idx + 1).trim();
    const leftKey = left.toLowerCase();
    if (MEAL_NAME_HINTS.some((hint) => leftKey.includes(hint)) || left.length < 24) {
      const foods = parseMealFoods(right);
      if (foods.length) return { name: titleCaseMeal(left), foods, notes: null };
    }
  }
  return null;
}

function normalizeBlocks(raw: unknown): NutritionBlock[] {
  if (!Array.isArray(raw)) return [];
  const blocks: NutritionBlock[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const type = cleanText((item as NutritionBlock).type, 20).toLowerCase();
    if (type === "paragraph") {
      const text = cleanText((item as { text?: string }).text, 1200);
      if (text) blocks.push({ type: "paragraph", text });
    } else if (type === "bullets") {
      const items = Array.isArray((item as { items?: unknown[] }).items)
        ? (item as { items: unknown[] }).items
            .map((entry) => cleanText(entry, 400))
            .filter(Boolean)
            .slice(0, 12)
        : [];
      if (items.length) blocks.push({ type: "bullets", items });
    }
  }
  return blocks;
}

function normalizeShoppingList(raw: unknown): NutritionShoppingItem[] {
  if (!Array.isArray(raw)) return [];
  const rows: NutritionShoppingItem[] = [];
  for (const entry of raw) {
    if (typeof entry === "string") {
      const item = cleanText(entry, 120);
      if (item) rows.push({ item, quantity: null, unit: null });
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const item = cleanText(record.item ?? record.name, 120);
    if (!item) continue;
    const quantityRaw = Number(record.quantity ?? record.amount);
    const quantity = Number.isFinite(quantityRaw) && quantityRaw > 0 ? quantityRaw : null;
    const unit = cleanText(record.unit, 24) || null;
    rows.push({ item, quantity, unit });
  }
  return rows.slice(0, 40);
}

function normalizeMeals(raw: unknown): NutritionMeal[] {
  if (!Array.isArray(raw)) return [];
  const meals: NutritionMeal[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const name = titleCaseMeal(cleanText((item as { name?: string }).name, 60));
    const foods = Array.isArray((item as { foods?: unknown[] }).foods)
      ? (item as { foods: unknown[] }).foods
          .map((entry) => cleanText(entry, 120))
          .filter(Boolean)
          .slice(0, 8)
      : [];
    const notes = cleanText((item as { notes?: string }).notes, 200) || null;
    if (name && foods.length) meals.push({ name, foods, notes });
  }
  return meals.slice(0, 6);
}

function inferMealsFromSections(sections: NutritionDocumentSection[]): NutritionMeal[] {
  const meals: NutritionMeal[] = [];
  for (const section of sections) {
    if (section.id !== "meal_structure") continue;
    for (const block of section.blocks) {
      if (block.type === "bullets") {
        for (const item of block.items) {
          const parsed = parseMealFromText(item);
          if (parsed) meals.push(parsed);
        }
      } else {
        const parsed = parseMealFromText(block.text);
        if (parsed) meals.push(parsed);
      }
    }
  }
  return meals.slice(0, 6);
}

function defaultMealsFromTargets(
  targets: Record<string, unknown>,
  restrictions = "",
): NutritionMeal[] {
  const protein = targets.protein_g;
  let mealsPerDay = Number(targets.meals_per_day) || 3;
  if (!Number.isFinite(mealsPerDay)) mealsPerDay = 3;
  mealsPerDay = Math.max(3, Math.min(mealsPerDay, 5));
  const vegetarian = /vegetarian|vegan/i.test(restrictions);
  const proteinMain = vegetarian ? "tofu or tempeh" : "chicken breast or fish";
  const eggs = vegetarian ? "tofu scramble" : "2 eggs";
  const meals: NutritionMeal[] = [
    {
      name: "Breakfast",
      foods: [eggs, "Greek yogurt or protein shake", "fruit or oats"],
      notes: protein ? "Hit ~25–35g protein" : null,
    },
    {
      name: "Lunch",
      foods: [`6 oz ${proteinMain}`, "rice or potatoes", "vegetables"],
      notes: null,
    },
    {
      name: "Dinner",
      foods: [`6 oz ${proteinMain}`, "salad or roasted vegetables", "olive oil or avocado"],
      notes: null,
    },
  ];
  if (mealsPerDay >= 4) {
    meals.push({
      name: "Snack",
      foods: ["protein bar or shake", "nuts or fruit"],
      notes: "Use on training days or between meals",
    });
  }
  return meals;
}

export function normalizeNutritionDocument(
  raw: unknown,
  fallbackTitle = "Nutrition Plan",
  targets?: Record<string, unknown> | null,
): NutritionDocument {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const sectionsRaw = Array.isArray(source.sections) ? source.sections : [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const section of sectionsRaw) {
    if (section && typeof section === "object") {
      const id = cleanText((section as { id?: string }).id, 40);
      if (id) byId.set(id, section as Record<string, unknown>);
    }
  }

  const sections: NutritionDocumentSection[] = SECTION_ORDER.map((id) => {
    const section = byId.get(id) ?? {};
    return {
      id,
      title: cleanText(section.title, 80) || SECTION_TITLES[id],
      blocks: normalizeBlocks(section.blocks),
    };
  });

  const snapshot = Array.isArray(source.client_snapshot)
    ? source.client_snapshot
        .map((row) => {
          if (!row || typeof row !== "object") return null;
          const label = cleanText((row as { label?: string }).label, 80);
          const value = cleanText((row as { value?: string }).value, 500);
          return label && value ? { label, value } : null;
        })
        .filter(Boolean)
        .slice(0, 16) as NutritionDocumentSnapshotRow[]
    : [];

  const macroRaw =
    source.macro_table && typeof source.macro_table === "object"
      ? (source.macro_table as Record<string, unknown>)
      : {};
  const macroRows = Array.isArray(macroRaw.rows)
    ? macroRaw.rows
        .map((row) => {
          if (!row || typeof row !== "object") return null;
          const macro = cleanText((row as { macro?: string }).macro, 40);
          const amount = cleanText((row as { amount?: string }).amount, 80);
          if (!macro || !amount) return null;
          const notes = cleanText((row as { notes?: string }).notes, 300) || null;
          return { macro, amount, notes };
        })
        .filter(Boolean)
        .slice(0, 8) as NutritionMacroRow[]
    : [];

  let meals = normalizeMeals(source.meals);
  if (!meals.length) meals = inferMealsFromSections(sections);
  if (!meals.length && targets && Object.keys(targets).length) {
    const restrictions =
      snapshot.find((row) => row.label.toLowerCase() === "food restrictions")?.value ?? "";
    meals = defaultMealsFromTargets(targets, restrictions);
  }

  const shoppingListUrl = cleanText(source.shopping_list_url, 600);
  return {
    version: 1,
    title: cleanText(source.title, 160) || fallbackTitle,
    subtitle: cleanText(source.subtitle, 120) || null,
    client_snapshot: snapshot,
    macro_table: {
      title: cleanText(macroRaw.title, 120) || "Daily Macro Targets (Starting Point)",
      rows: macroRows,
    },
    meals,
    shopping_list: normalizeShoppingList(source.shopping_list),
    shopping_list_url: shoppingListUrl.startsWith("http") ? shoppingListUrl : null,
    sections,
    disclaimer:
      cleanText(source.disclaimer, 400) ||
      "General fitness nutrition guidance — not medical advice.",
  };
}

export function resolveNutritionDocument(
  document: unknown,
  markdown: string | null | undefined,
  clientName: string,
  targets?: Record<string, unknown> | null,
): NutritionDocument {
  const normalized = document
    ? normalizeNutritionDocument(document, `Nutrition Plan for ${clientName}`, targets)
    : null;
  if (
    normalized &&
    (normalized.meals.length > 0 ||
      normalized.client_snapshot.length > 0 ||
      normalized.sections.some((section) => section.blocks.length > 0))
  ) {
    return normalized;
  }
  if (markdown?.trim()) {
    return parseLegacyNutritionMarkdown(markdown, `Nutrition Plan for ${clientName}`, targets);
  }
  return normalizeNutritionDocument({}, `Nutrition Plan for ${clientName}`, targets);
}

function parseBulletSnapshot(line: string): NutritionDocumentSnapshotRow | null {
  const bold = line.match(/^[-*]\s+\*\*(.+?):\*\*\s*(.+)$/);
  if (bold) return { label: bold[1].trim(), value: bold[2].trim() };
  const plain = line.match(/^[-*]\s+(.+?):\s+(.+)$/);
  if (plain && plain[1].length < 40) return { label: plain[1].trim(), value: plain[2].trim() };
  return null;
}

export function parseLegacyNutritionMarkdown(
  markdown: string,
  fallbackTitle = "Nutrition Plan",
  targets?: Record<string, unknown> | null,
): NutritionDocument {
  const lines = markdown.split("\n");
  let title = fallbackTitle;
  if (lines[0]?.startsWith("# ")) {
    title = lines[0].slice(2).trim();
  }

  const snapshot: NutritionDocumentSnapshotRow[] = [];
  const macroRows: NutritionMacroRow[] = [];
  const parsedMeals: NutritionMeal[] = [];
  const shoppingList: NutritionShoppingItem[] = [];
  let shoppingListUrl: string | null = null;
  let currentMeal: NutritionMeal | null = null;
  const sectionBlocks: { title: string; blocks: NutritionBlock[] }[] = [];
  let disclaimer = "General fitness nutrition guidance — not medical advice.";
  let current: { title: string; blocks: NutritionBlock[] } | null = null;
  let inMacroTable = false;
  let inShoppingList = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("# ")) continue;
    const instacartLink = line.match(/\[[^\]]*\]\((https?:\/\/[^)]+)\)/);
    if (instacartLink && /instacart/i.test(line)) {
      shoppingListUrl = instacartLink[1];
      continue;
    }
    if (line.startsWith("### ")) {
      if (currentMeal?.foods.length) parsedMeals.push(currentMeal);
      currentMeal = { name: titleCaseMeal(line.slice(4).trim()), foods: [], notes: null };
      inMacroTable = false;
      inShoppingList = false;
      continue;
    }
    if (line.startsWith("## ")) {
      if (currentMeal?.foods.length) {
        parsedMeals.push(currentMeal);
        currentMeal = null;
      }
      if (current) sectionBlocks.push(current);
      const heading = line.slice(3).trim();
      if (heading.toLowerCase().includes("macro")) {
        current = null;
        inMacroTable = true;
        inShoppingList = false;
      } else if (heading.toLowerCase().includes("shopping")) {
        current = null;
        inMacroTable = false;
        inShoppingList = true;
      } else {
        inMacroTable = false;
        inShoppingList = false;
        current = { title: heading, blocks: [] };
      }
      continue;
    }
    if (inShoppingList && (line.startsWith("-") || line.startsWith("*"))) {
      const entry = line.replace(/^[-*]\s+/, "").trim();
      const [itemPart, amountPart] = entry.split(" — ");
      const amountMatch = amountPart?.match(/^([\d.]+)\s*(.*)$/);
      shoppingList.push({
        item: itemPart.trim(),
        quantity: amountMatch ? Number(amountMatch[1]) || null : null,
        unit: amountMatch?.[2]?.trim() || null,
      });
      continue;
    }
    if (line.startsWith("|") && inMacroTable) {
      if (line.toLowerCase().startsWith("| macro") || line.startsWith("|---")) continue;
      const cells = line
        .split("|")
        .map((cell) => cell.trim())
        .filter(Boolean);
      if (cells.length >= 2) {
        macroRows.push({
          macro: cells[0],
          amount: cells[1],
          notes: cells[2] || null,
        });
      }
      continue;
    }
    if (line.startsWith("_") && line.endsWith("_")) {
      if (currentMeal) currentMeal.notes = line.slice(1, -1).trim();
      else disclaimer = line.slice(1, -1).trim();
      continue;
    }
    const snap = parseBulletSnapshot(line);
    if (snap && !current && !currentMeal) {
      snapshot.push(snap);
      continue;
    }
    if (currentMeal) {
      if (line.startsWith("-") || line.startsWith("*")) {
        const item = line.replace(/^[-*]\s+/, "").trim();
        if (item) currentMeal.foods.push(item);
      }
      continue;
    }
    if (!current) continue;
    if (line.startsWith("-") || line.startsWith("*")) {
      const item = line.replace(/^[-*]\s+/, "").trim();
      const last = current.blocks[current.blocks.length - 1];
      if (last?.type === "bullets") last.items.push(item);
      else current.blocks.push({ type: "bullets", items: [item] });
    } else {
      current.blocks.push({ type: "paragraph", text: line });
    }
  }
  if (current) sectionBlocks.push(current);
  if (currentMeal?.foods.length) parsedMeals.push(currentMeal);

  const sections: NutritionDocumentSection[] = SECTION_ORDER.map((id, index) => ({
    id,
    title: sectionBlocks[index]?.title || SECTION_TITLES[id],
    blocks: sectionBlocks[index]?.blocks ?? [],
  }));

  return normalizeNutritionDocument(
    {
      title,
      client_snapshot: snapshot,
      macro_table: { title: "Daily Macro Targets (Starting Point)", rows: macroRows },
      meals: parsedMeals,
      shopping_list: shoppingList,
      shopping_list_url: shoppingListUrl,
      sections,
      disclaimer,
    },
    title,
    targets,
  );
}
