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

export interface NutritionDocumentSection {
  id: string;
  title: string;
  blocks: NutritionBlock[];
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

function cleanText(value: unknown, limit = 2000): string {
  return String(value ?? "").trim().slice(0, limit);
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

export function normalizeNutritionDocument(
  raw: unknown,
  fallbackTitle = "Nutrition Plan",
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

  return {
    version: 1,
    title: cleanText(source.title, 160) || fallbackTitle,
    subtitle: cleanText(source.subtitle, 120) || null,
    client_snapshot: snapshot,
    macro_table: {
      title: cleanText(macroRaw.title, 120) || "Daily Macro Targets (Starting Point)",
      rows: macroRows,
    },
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
): NutritionDocument {
  const normalized = document ? normalizeNutritionDocument(document, `Nutrition Plan for ${clientName}`) : null;
  if (
    normalized &&
    (normalized.client_snapshot.length > 0 ||
      normalized.sections.some((section) => section.blocks.length > 0))
  ) {
    return normalized;
  }
  if (markdown?.trim()) {
    return parseLegacyNutritionMarkdown(markdown, `Nutrition Plan for ${clientName}`);
  }
  return normalizeNutritionDocument({}, `Nutrition Plan for ${clientName}`);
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
): NutritionDocument {
  const lines = markdown.split("\n");
  let title = fallbackTitle;
  if (lines[0]?.startsWith("# ")) {
    title = lines[0].slice(2).trim();
  }

  const snapshot: NutritionDocumentSnapshotRow[] = [];
  const macroRows: NutritionMacroRow[] = [];
  const sectionBlocks: { title: string; blocks: NutritionBlock[] }[] = [];
  let disclaimer =
    "General fitness nutrition guidance — not medical advice.";
  let current: { title: string; blocks: NutritionBlock[] } | null = null;
  let inMacroTable = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("# ")) continue;
    if (line.startsWith("## ")) {
      if (current) sectionBlocks.push(current);
      const heading = line.slice(3).trim();
      if (heading.toLowerCase().includes("macro")) {
        current = null;
        inMacroTable = true;
      } else {
        inMacroTable = false;
        current = { title: heading, blocks: [] };
      }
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
      disclaimer = line.slice(1, -1).trim();
      continue;
    }
    const snap = parseBulletSnapshot(line);
    if (snap && !current) {
      snapshot.push(snap);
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
      sections,
      disclaimer,
    },
    title,
  );
}
