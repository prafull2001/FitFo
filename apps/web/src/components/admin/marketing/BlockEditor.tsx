"use client";

/**
 * The visual block canvas — the "Canva-like" half of the message editor.
 *
 * A step's `blocks` array is the one source of truth (see StepEditor); this
 * component never keeps its own copy of block content, only transient UI
 * state (which row is selected, whether a palette/menu is open). Every edit
 * flows out through `onChange` as a brand-new array so the parent's dirty
 * tracking and the live preview's debounce both see it as a real change.
 */

import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  GripVertical,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";

import { BLOCK_PALETTE } from "./api";
import type { Block, BlockType, MergeTag } from "./types";
import { EmptyState, Field, InfoNote, Select, TextInput, Toggle, cardClass, labelClass } from "./ui";

const BLOCK_LABELS = Object.fromEntries(
  BLOCK_PALETTE.map((entry) => [entry.type, entry.label]),
) as Record<BlockType, string>;

// Columns render only one level deep (see _render_columns in
// marketing_blocks.py) — a column can't hold another two-column block, so the
// nested "add block" palette leaves it out entirely rather than letting an
// editor build something the renderer would silently drop.
const NESTED_PALETTE = BLOCK_PALETTE.filter((entry) => entry.type !== "columns");

function arrayMove<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = list.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

function replaceAt<T>(list: T[], index: number, value: T): T[] {
  return list.map((item, i) => (i === index ? value : item));
}

function removeAt<T>(list: T[], index: number): T[] {
  return list.filter((_, i) => i !== index);
}

function insertAt<T>(list: T[], index: number, value: T): T[] {
  const next = list.slice();
  next.splice(index, 0, value);
  return next;
}

function trimText(value: string | undefined, max = 64): string {
  const clean = (value ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function summarize(block: Block): string {
  switch (block.type) {
    case "heading":
      return trimText(block.text) || "Empty heading";
    case "text":
      return trimText(block.html ?? block.text) || "Empty text block";
    case "image":
      return block.url ? trimText(block.url) : "No image set";
    case "button":
      return `${trimText(block.label || "Button", 28)} → ${trimText(block.url || "no link", 28)}`;
    case "list": {
      const count = (block.items ?? []).length;
      return `${count} item${count === 1 ? "" : "s"} · ${block.style ?? "bullet"}`;
    }
    case "quote":
      return trimText(block.text) || "Empty quote";
    case "callout":
      return trimText(block.title || block.text) || "Empty callout";
    case "promo":
      return trimText(block.headline) || "Promo card";
    case "divider":
      return "Horizontal rule";
    case "spacer":
      return `${block.height ?? 24}px gap`;
    case "video":
      return block.url ? trimText(block.url) : "No video link set";
    case "columns": {
      const a = (block.columns?.[0] ?? []).length;
      const b = (block.columns?.[1] ?? []).length;
      return `${a} + ${b} block${a + b === 1 ? "" : "s"}`;
    }
    case "social": {
      const count = (block.links ?? []).length;
      return `${count} link${count === 1 ? "" : "s"}`;
    }
    case "html":
      return "Custom HTML";
    default:
      return "";
  }
}

// ---------------------------------------------------------------------------
// Shared field primitives
// ---------------------------------------------------------------------------

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  hint,
}: {
  label: string;
  value: number | undefined;
  onChange: (value: number | undefined) => void;
  min?: number;
  max?: number;
  hint?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      <TextInput
        type="number"
        min={min}
        max={max}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
      />
    </Field>
  );
}

const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function ColorField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const swatch = HEX_RE.test(value) ? value : HEX_RE.test(placeholder ?? "") ? (placeholder as string) : "#000000";
  return (
    <Field label={label}>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label} swatch`}
          value={swatch}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 w-9 shrink-0 cursor-pointer rounded-lg border border-border bg-transparent p-0.5"
        />
        <TextInput
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder ?? "#000000"}
          className="font-mono"
        />
      </div>
    </Field>
  );
}

function AlignField({
  value,
  onChange,
}: {
  value: Block["align"];
  onChange: (value: NonNullable<Block["align"]>) => void;
}) {
  const options: NonNullable<Block["align"]>[] = ["left", "center", "right"];
  return (
    <Field label="Alignment">
      <div className="inline-flex rounded-lg border border-border p-0.5">
        {options.map((opt) => (
          <button
            key={opt}
            type="button"
            onClick={() => onChange(opt)}
            className={`flex-1 rounded-md px-3 py-1 text-xs font-medium capitalize ${
              (value ?? "left") === opt
                ? "bg-primary text-black"
                : "text-text-secondary hover:text-text-primary"
            }`}
          >
            {opt}
          </button>
        ))}
      </div>
    </Field>
  );
}

/** A text field with a merge-tag "Insert" menu that drops `{{tag}}` at the cursor. */
function MergeField({
  label,
  value,
  onChange,
  mergeTags,
  multiline,
  rows = 3,
  mono,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  mergeTags: MergeTag[];
  multiline?: boolean;
  rows?: number;
  mono?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = useState(false);

  const insertTag = (tag: string) => {
    const token = `{{${tag}}}`;
    const el = multiline ? textareaRef.current : inputRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    onChange(`${value.slice(0, start)}${token}${value.slice(end)}`);
    setOpen(false);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className={labelClass}>{label}</span>
        {mergeTags.length > 0 ? (
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-primary hover:bg-primary-soft"
            >
              <Sparkles className="h-3 w-3" /> Insert
            </button>
            {open ? (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
                <div className="absolute right-0 top-full z-20 mt-1 max-h-56 w-60 overflow-y-auto rounded-lg border border-border bg-surface-raised p-1 shadow-xl">
                  {mergeTags.map((tag) => (
                    <button
                      key={tag.tag}
                      type="button"
                      onClick={() => insertTag(tag.tag)}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs text-text-secondary hover:bg-surface-muted hover:text-text-primary"
                    >
                      <span className="truncate">{tag.label}</span>
                      <span className="shrink-0 font-mono text-[10px] text-text-muted">{`{{${tag.tag}}}`}</span>
                    </button>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
      {multiline ? (
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={rows}
          className={`w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50 resize-y ${mono ? "font-mono" : ""}`}
        />
      ) : (
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50 ${mono ? "font-mono" : ""}`}
        />
      )}
    </div>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  tone,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: "danger";
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={`rounded-md p-1 disabled:opacity-30 ${
        tone === "danger" ? "text-text-muted hover:text-red-400" : "text-text-muted hover:text-text-primary"
      }`}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// List-shaped fields: list items, social links
// ---------------------------------------------------------------------------

function StringListEditor({
  label,
  items,
  mergeTags,
  onChange,
}: {
  label: string;
  items: string[];
  mergeTags: MergeTag[];
  onChange: (items: string[]) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <span className={labelClass}>{label}</span>
      {items.map((item, index) => (
        <div key={index} className="flex items-start gap-1.5">
          <div className="flex-1">
            <MergeField
              label={`Item ${index + 1}`}
              value={item}
              onChange={(v) => onChange(replaceAt(items, index, v))}
              mergeTags={mergeTags}
            />
          </div>
          <div className="mt-5 flex shrink-0 items-center gap-0.5">
            <IconButton
              label="Move up"
              onClick={() => onChange(arrayMove(items, index, index - 1))}
              disabled={index === 0}
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </IconButton>
            <IconButton
              label="Move down"
              onClick={() => onChange(arrayMove(items, index, index + 1))}
              disabled={index === items.length - 1}
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </IconButton>
            <IconButton label="Remove" onClick={() => onChange(removeAt(items, index))} tone="danger">
              <Trash2 className="h-3.5 w-3.5" />
            </IconButton>
          </div>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...items, "New point"])}
        className="flex items-center justify-center gap-1 rounded-lg border border-dashed border-border-soft py-1.5 text-[11px] font-medium text-text-secondary hover:border-primary/50 hover:text-primary"
      >
        <Plus className="h-3 w-3" /> Add item
      </button>
    </div>
  );
}

type SocialLink = { platform?: string; label?: string; url?: string };

function SocialLinksEditor({
  links,
  mergeTags,
  onChange,
}: {
  links: SocialLink[];
  mergeTags: MergeTag[];
  onChange: (links: SocialLink[]) => void;
}) {
  const patchLink = (index: number, value: Partial<SocialLink>) => {
    onChange(replaceAt(links, index, { ...links[index], ...value }));
  };
  return (
    <div className="flex flex-col gap-3">
      <span className={labelClass}>Links</span>
      {links.map((link, index) => (
        <div key={index} className="rounded-lg border border-border-soft p-2.5">
          <div className="flex items-center gap-2">
            <TextInput
              value={link.platform ?? ""}
              onChange={(e) => patchLink(index, { platform: e.target.value })}
              placeholder="Platform (e.g. Instagram)"
              className="flex-1"
            />
            <IconButton
              label="Remove link"
              onClick={() => onChange(removeAt(links, index))}
              tone="danger"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </IconButton>
          </div>
          <div className="mt-2 flex flex-col gap-2">
            <MergeField
              label="Label"
              value={link.label ?? ""}
              onChange={(v) => patchLink(index, { label: v })}
              mergeTags={mergeTags}
            />
            <MergeField
              label="URL"
              value={link.url ?? ""}
              onChange={(v) => patchLink(index, { url: v })}
              mergeTags={mergeTags}
            />
          </div>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...links, { label: "New link", url: "https://" }])}
        className="flex items-center justify-center gap-1 rounded-lg border border-dashed border-border-soft py-1.5 text-[11px] font-medium text-text-secondary hover:border-primary/50 hover:text-primary"
      >
        <Plus className="h-3 w-3" /> Add link
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Per-type inspector fields
// ---------------------------------------------------------------------------

function BlockFields({
  block,
  mergeTags,
  accent,
  onChange,
}: {
  block: Block;
  mergeTags: MergeTag[];
  accent?: string;
  onChange: (patch: Partial<Block>) => void;
}) {
  const tint = accent ?? "#ff5a14";

  switch (block.type) {
    case "heading":
      return (
        <div className="flex flex-col gap-3">
          <MergeField label="Text" value={block.text ?? ""} onChange={(v) => onChange({ text: v })} mergeTags={mergeTags} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Level">
              <Select value={String(block.level ?? 2)} onChange={(e) => onChange({ level: Number(e.target.value) })}>
                <option value="1">H1 — largest</option>
                <option value="2">H2 — default</option>
                <option value="3">H3 — smallest</option>
              </Select>
            </Field>
            <NumberField label="Size override (px)" value={block.size} onChange={(v) => onChange({ size: v })} />
          </div>
          <ColorField label="Color" value={block.color ?? ""} onChange={(v) => onChange({ color: v })} placeholder={tint} />
          <AlignField value={block.align} onChange={(v) => onChange({ align: v })} />
        </div>
      );
    case "text":
      return (
        <div className="flex flex-col gap-3">
          <MergeField
            label="Text"
            value={block.text ?? ""}
            onChange={(v) => onChange({ text: v })}
            mergeTags={mergeTags}
            multiline
            rows={6}
          />
          <div className="grid grid-cols-2 gap-3">
            <NumberField label="Size (px)" value={block.size} onChange={(v) => onChange({ size: v })} />
            <ColorField label="Color" value={block.color ?? ""} onChange={(v) => onChange({ color: v })} placeholder="#18181b" />
          </div>
          <AlignField value={block.align} onChange={(v) => onChange({ align: v })} />
        </div>
      );
    case "image":
      return (
        <div className="flex flex-col gap-3">
          <MergeField label="Image URL" value={block.url ?? ""} onChange={(v) => onChange({ url: v })} mergeTags={mergeTags} />
          <MergeField label="Alt text" value={block.alt ?? ""} onChange={(v) => onChange({ alt: v })} mergeTags={mergeTags} />
          <MergeField
            label="Link URL (optional)"
            value={block.link_url ?? ""}
            onChange={(v) => onChange({ link_url: v })}
            mergeTags={mergeTags}
          />
          <div className="grid grid-cols-2 gap-3">
            <NumberField label="Width %" value={block.width_pct} onChange={(v) => onChange({ width_pct: v })} min={10} max={100} />
            <NumberField label="Corner radius" value={block.radius} onChange={(v) => onChange({ radius: v })} min={0} />
          </div>
          <AlignField value={block.align ?? "center"} onChange={(v) => onChange({ align: v })} />
        </div>
      );
    case "button":
      return (
        <div className="flex flex-col gap-3">
          <MergeField label="Label" value={block.label ?? ""} onChange={(v) => onChange({ label: v })} mergeTags={mergeTags} />
          <MergeField label="URL" value={block.url ?? ""} onChange={(v) => onChange({ url: v })} mergeTags={mergeTags} />
          <div className="grid grid-cols-2 gap-3">
            <ColorField
              label="Background"
              value={block.background ?? ""}
              onChange={(v) => onChange({ background: v })}
              placeholder={tint}
            />
            <ColorField label="Text color" value={block.color ?? ""} onChange={(v) => onChange({ color: v })} placeholder="#ffffff" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <NumberField label="Corner radius" value={block.radius} onChange={(v) => onChange({ radius: v })} min={0} />
            <AlignField value={block.align ?? "center"} onChange={(v) => onChange({ align: v })} />
          </div>
          <Toggle
            checked={Boolean(block.full_width)}
            onChange={(next) => onChange({ full_width: next })}
            label="Full width"
            hint="Stretches the button to the content width instead of hugging its label."
          />
        </div>
      );
    case "list":
      return (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Style">
              <Select value={block.style ?? "bullet"} onChange={(e) => onChange({ style: e.target.value as Block["style"] })}>
                <option value="bullet">Bullet</option>
                <option value="check">Checkmark</option>
                <option value="cross">Cross</option>
                <option value="arrow">Arrow</option>
                <option value="number">Numbered</option>
              </Select>
            </Field>
            <NumberField label="Text size (px)" value={block.size} onChange={(v) => onChange({ size: v })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <ColorField label="Text color" value={block.color ?? ""} onChange={(v) => onChange({ color: v })} placeholder="#18181b" />
            <ColorField
              label="Marker color"
              value={block.marker_color ?? ""}
              onChange={(v) => onChange({ marker_color: v })}
              placeholder={tint}
            />
          </div>
          <StringListEditor
            label="Items"
            items={block.items ?? []}
            mergeTags={mergeTags}
            onChange={(items) => onChange({ items })}
          />
        </div>
      );
    case "quote":
      return (
        <div className="flex flex-col gap-3">
          <MergeField
            label="Quote text"
            value={block.text ?? ""}
            onChange={(v) => onChange({ text: v })}
            mergeTags={mergeTags}
            multiline
            rows={4}
          />
          <MergeField label="Attribution" value={block.author ?? ""} onChange={(v) => onChange({ author: v })} mergeTags={mergeTags} />
          <ColorField label="Accent" value={block.accent ?? ""} onChange={(v) => onChange({ accent: v })} placeholder={tint} />
        </div>
      );
    case "callout":
      return (
        <div className="flex flex-col gap-3">
          <MergeField label="Title (optional)" value={block.title ?? ""} onChange={(v) => onChange({ title: v })} mergeTags={mergeTags} />
          <MergeField
            label="Text"
            value={block.text ?? ""}
            onChange={(v) => onChange({ text: v })}
            mergeTags={mergeTags}
            multiline
            rows={4}
          />
          <div className="grid grid-cols-2 gap-3">
            <ColorField
              label="Background"
              value={block.background ?? ""}
              onChange={(v) => onChange({ background: v })}
              placeholder="#fff4ed"
            />
            <ColorField label="Border/accent" value={block.border ?? ""} onChange={(v) => onChange({ border: v })} placeholder={tint} />
          </div>
        </div>
      );
    case "promo":
      return (
        <div className="flex flex-col gap-3">
          <MergeField label="Headline" value={block.headline ?? ""} onChange={(v) => onChange({ headline: v })} mergeTags={mergeTags} />
          <MergeField label="Code" value={block.code ?? ""} onChange={(v) => onChange({ code: v })} mergeTags={mergeTags} mono />
          <MergeField
            label="Terms (optional)"
            value={block.terms ?? ""}
            onChange={(v) => onChange({ terms: v })}
            mergeTags={mergeTags}
            multiline
            rows={3}
          />
          <ColorField label="Accent" value={block.accent ?? ""} onChange={(v) => onChange({ accent: v })} placeholder={tint} />
          <InfoNote>
            Renders nothing if both the code and headline resolve empty — a step with promo mode
            &quot;none&quot; will not show a blank coupon.
          </InfoNote>
        </div>
      );
    case "divider":
      return (
        <div className="flex flex-col gap-3">
          <ColorField label="Color" value={block.color ?? ""} onChange={(v) => onChange({ color: v })} placeholder="#e4e4e7" />
          <NumberField label="Thickness (px)" value={block.thickness} onChange={(v) => onChange({ thickness: v })} min={1} max={10} />
        </div>
      );
    case "spacer":
      return (
        <NumberField
          label="Height (px)"
          value={block.height}
          onChange={(v) => onChange({ height: v })}
          min={0}
          max={200}
          hint="Capped at 200px."
        />
      );
    case "video":
      return (
        <div className="flex flex-col gap-3">
          <MergeField label="Video URL" value={block.url ?? ""} onChange={(v) => onChange({ url: v })} mergeTags={mergeTags} />
          <MergeField
            label="Thumbnail URL"
            value={block.thumbnail_url ?? ""}
            onChange={(v) => onChange({ thumbnail_url: v })}
            mergeTags={mergeTags}
          />
          <MergeField label="Alt text" value={block.alt ?? ""} onChange={(v) => onChange({ alt: v })} mergeTags={mergeTags} />
          <div className="grid grid-cols-2 gap-3">
            <NumberField label="Width %" value={block.width_pct} onChange={(v) => onChange({ width_pct: v })} min={10} max={100} />
            <NumberField label="Corner radius" value={block.radius} onChange={(v) => onChange({ radius: v })} min={0} />
          </div>
          <InfoNote>Email clients cannot play embedded video — this renders as a thumbnail that links out.</InfoNote>
        </div>
      );
    case "social":
      return <SocialLinksEditor links={block.links ?? []} mergeTags={mergeTags} onChange={(links) => onChange({ links })} />;
    case "html":
      return (
        <MergeField
          label="Raw HTML"
          value={block.html ?? ""}
          onChange={(v) => onChange({ html: v })}
          mergeTags={mergeTags}
          multiline
          rows={8}
          mono
        />
      );
    case "columns":
      // The Inspector wrapper below handles "columns" before it ever reaches
      // here — this only fires if a column block somehow nests another
      // columns block, which the restricted nested palette prevents.
      return <InfoNote>Nested two-column blocks aren&apos;t supported.</InfoNote>;
    default:
      return <InfoNote>This block type isn&apos;t supported by the visual editor yet.</InfoNote>;
  }
}

// ---------------------------------------------------------------------------
// Columns: one nested pane per side, one level deep only
// ---------------------------------------------------------------------------

function ColumnPane({
  label,
  blocks,
  mergeTags,
  accent,
  onChange,
}: {
  label: string;
  blocks: Block[];
  mergeTags: MergeTag[];
  accent?: string;
  onChange: (blocks: Block[]) => void;
}) {
  const [selected, setSelected] = useState<number | null>(blocks.length ? 0 : null);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    // Clamps selection to a column swapped in from outside (a step switch),
    // not just this pane's own edits — a plain render-time clamp can't tell
    // those apart from here, since `blocks` is this pane's whole identity.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelected((current) => {
      if (blocks.length === 0) return null;
      if (current === null) return 0;
      return Math.min(current, blocks.length - 1);
    });
  }, [blocks]);

  const patch = (index: number, value: Partial<Block>) => {
    onChange(replaceAt(blocks, index, { ...blocks[index], ...value } as Block));
  };
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= blocks.length) return;
    onChange(arrayMove(blocks, index, target));
    setSelected(target);
  };
  const duplicate = (index: number) => {
    const clone: Block = JSON.parse(JSON.stringify(blocks[index]));
    onChange(insertAt(blocks, index + 1, clone));
    setSelected(index + 1);
  };
  const remove = (index: number) => onChange(removeAt(blocks, index));
  const toggleHidden = (index: number) => patch(index, { hidden: !blocks[index].hidden });
  const insert = (make: () => Block) => {
    const at = selected !== null ? selected + 1 : blocks.length;
    onChange(insertAt(blocks, at, make()));
    setSelected(at);
    setPaletteOpen(false);
  };

  const active = selected !== null ? blocks[selected] : null;

  return (
    <div className="rounded-xl border border-border-soft p-3">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">{label}</p>
      {blocks.length === 0 ? (
        <p className="text-[11px] text-text-muted">Empty — add a block below.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {blocks.map((block, index) => (
            <li
              key={index}
              onClick={() => setSelected(index)}
              className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs ${
                selected === index ? "border-primary/60 bg-primary-soft/40" : "border-border-soft hover:border-border"
              } ${block.hidden ? "opacity-50" : ""}`}
            >
              <span className="min-w-0 flex-1 truncate text-text-primary">{BLOCK_LABELS[block.type]}</span>
              <div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                <IconButton label="Move up" onClick={() => move(index, -1)} disabled={index === 0}>
                  <ChevronUp className="h-3 w-3" />
                </IconButton>
                <IconButton label="Move down" onClick={() => move(index, 1)} disabled={index === blocks.length - 1}>
                  <ChevronDown className="h-3 w-3" />
                </IconButton>
                <IconButton label="Duplicate" onClick={() => duplicate(index)}>
                  <Copy className="h-3 w-3" />
                </IconButton>
                <IconButton label={block.hidden ? "Show" : "Hide"} onClick={() => toggleHidden(index)}>
                  {block.hidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                </IconButton>
                <IconButton label="Delete" onClick={() => remove(index)} tone="danger">
                  <Trash2 className="h-3 w-3" />
                </IconButton>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="relative mt-2">
        <button
          type="button"
          onClick={() => setPaletteOpen((o) => !o)}
          className="flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-border-soft py-1.5 text-[11px] font-medium text-text-secondary hover:border-primary/50 hover:text-primary"
        >
          <Plus className="h-3 w-3" /> Add block
        </button>
        {paletteOpen ? (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setPaletteOpen(false)} />
            <div className="absolute left-0 right-0 z-20 mt-1 grid grid-cols-2 gap-1 rounded-lg border border-border bg-surface-raised p-1.5 shadow-xl">
              {NESTED_PALETTE.map((entry) => (
                <button
                  key={entry.type}
                  type="button"
                  onClick={() => insert(entry.make)}
                  className="rounded-md border border-border-soft px-2 py-1.5 text-left text-[11px] font-medium text-text-secondary hover:border-primary/50 hover:text-text-primary"
                >
                  {entry.label}
                </button>
              ))}
            </div>
          </>
        ) : null}
      </div>

      {active ? (
        <div className="mt-3 border-t border-border-soft pt-3">
          <BlockFields block={active} mergeTags={mergeTags} accent={accent} onChange={(value) => patch(selected as number, value)} />
        </div>
      ) : null}
    </div>
  );
}

function Inspector({
  block,
  mergeTags,
  accent,
  onChange,
}: {
  block: Block;
  mergeTags: MergeTag[];
  accent?: string;
  onChange: (patch: Partial<Block>) => void;
}) {
  if (block.type === "columns") {
    const columns = block.columns ?? [[], []];
    return (
      <div className="flex flex-col gap-4">
        <NumberField label="Gap between columns (px)" value={block.gap} onChange={(v) => onChange({ gap: v })} min={0} max={64} />
        <div className="grid gap-4 sm:grid-cols-2">
          <ColumnPane
            label="Column 1"
            blocks={columns[0] ?? []}
            mergeTags={mergeTags}
            accent={accent}
            onChange={(next) => onChange({ columns: [next, columns[1] ?? []] })}
          />
          <ColumnPane
            label="Column 2"
            blocks={columns[1] ?? []}
            mergeTags={mergeTags}
            accent={accent}
            onChange={(next) => onChange({ columns: [columns[0] ?? [], next] })}
          />
        </div>
      </div>
    );
  }
  return <BlockFields block={block} mergeTags={mergeTags} accent={accent} onChange={onChange} />;
}

// ---------------------------------------------------------------------------
// Top-level row (drag + button reordering)
// ---------------------------------------------------------------------------

function BlockRow({
  block,
  selected,
  onSelect,
  onMoveUp,
  onMoveDown,
  onDuplicate,
  onToggleHidden,
  onDelete,
  onDragStart,
  onDragEnd,
  onDropOn,
  canMoveUp,
  canMoveDown,
}: {
  block: Block;
  selected: boolean;
  onSelect: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDuplicate: () => void;
  onToggleHidden: () => void;
  onDelete: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDropOn: () => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
}) {
  return (
    <li
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        onDropOn();
      }}
      onClick={onSelect}
      className={`flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors ${
        selected ? "border-primary/60 bg-primary-soft/40" : "border-border-soft hover:border-border"
      } ${block.hidden ? "opacity-50" : ""}`}
    >
      <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-text-muted" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-semibold text-text-primary">{BLOCK_LABELS[block.type]}</p>
        <p className="truncate text-[11px] text-text-muted">{summarize(block)}</p>
      </div>
      <div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
        <IconButton label="Move up" onClick={onMoveUp} disabled={!canMoveUp}>
          <ChevronUp className="h-3.5 w-3.5" />
        </IconButton>
        <IconButton label="Move down" onClick={onMoveDown} disabled={!canMoveDown}>
          <ChevronDown className="h-3.5 w-3.5" />
        </IconButton>
        <IconButton label="Duplicate" onClick={onDuplicate}>
          <Copy className="h-3.5 w-3.5" />
        </IconButton>
        <IconButton label={block.hidden ? "Show" : "Hide"} onClick={onToggleHidden}>
          {block.hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </IconButton>
        <IconButton label="Delete" onClick={onDelete} tone="danger">
          <Trash2 className="h-3.5 w-3.5" />
        </IconButton>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Top-level editor
// ---------------------------------------------------------------------------

export function BlockEditor(props: {
  blocks: Block[];
  onChange: (blocks: Block[]) => void;
  mergeTags: MergeTag[];
  accent?: string;
}): React.JSX.Element {
  const { blocks, onChange, mergeTags, accent } = props;
  const [selected, setSelected] = useState<number | null>(blocks.length ? 0 : null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  // Keep the selection valid across external swaps of the whole `blocks`
  // array (e.g. the operator switches to a different step) as well as our
  // own edits, without fighting the explicit setSelected calls below.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelected((current) => {
      if (blocks.length === 0) return null;
      if (current === null) return 0;
      return Math.min(current, blocks.length - 1);
    });
  }, [blocks]);

  const updateBlock = (index: number, patch: Partial<Block>) => {
    onChange(replaceAt(blocks, index, { ...blocks[index], ...patch } as Block));
  };

  const moveBlock = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= blocks.length) return;
    onChange(arrayMove(blocks, index, target));
    setSelected(target);
  };

  const duplicateBlock = (index: number) => {
    const clone: Block = JSON.parse(JSON.stringify(blocks[index]));
    onChange(insertAt(blocks, index + 1, clone));
    setSelected(index + 1);
  };

  const deleteBlock = (index: number) => {
    onChange(removeAt(blocks, index));
  };

  const toggleHidden = (index: number) => updateBlock(index, { hidden: !blocks[index].hidden });

  const insertBlock = (make: () => Block) => {
    const at = selected !== null ? selected + 1 : blocks.length;
    onChange(insertAt(blocks, at, make()));
    setSelected(at);
    setPaletteOpen(false);
  };

  const reorderByDrop = (from: number, to: number) => {
    onChange(arrayMove(blocks, from, to));
    setSelected(to);
  };

  const activeBlock = selected !== null ? blocks[selected] : null;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      <div className="flex flex-col gap-2">
        {blocks.length === 0 ? (
          <EmptyState title="No blocks yet" hint="Add a heading, text, or button to start the message." />
        ) : (
          <ul className="flex flex-col gap-1.5">
            {blocks.map((block, index) => (
              <BlockRow
                key={index}
                block={block}
                selected={selected === index}
                onSelect={() => setSelected(index)}
                onMoveUp={() => moveBlock(index, -1)}
                onMoveDown={() => moveBlock(index, 1)}
                onDuplicate={() => duplicateBlock(index)}
                onToggleHidden={() => toggleHidden(index)}
                onDelete={() => deleteBlock(index)}
                onDragStart={() => setDragIndex(index)}
                onDragEnd={() => setDragIndex(null)}
                onDropOn={() => {
                  if (dragIndex !== null) reorderByDrop(dragIndex, index);
                  setDragIndex(null);
                }}
                canMoveUp={index > 0}
                canMoveDown={index < blocks.length - 1}
              />
            ))}
          </ul>
        )}

        <div className="relative">
          <button
            type="button"
            onClick={() => setPaletteOpen((open) => !open)}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border-soft py-2.5 text-xs font-medium text-text-secondary hover:border-primary/50 hover:text-primary"
          >
            <Plus className="h-3.5 w-3.5" /> Add block
          </button>
          {paletteOpen ? (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setPaletteOpen(false)} />
              <div className="absolute left-0 right-0 z-20 mt-1 grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-surface-raised p-2 shadow-xl sm:grid-cols-3">
                {BLOCK_PALETTE.map((entry) => (
                  <button
                    key={entry.type}
                    type="button"
                    onClick={() => insertBlock(entry.make)}
                    className="rounded-lg border border-border-soft px-2.5 py-2 text-left text-xs font-medium text-text-secondary hover:border-primary/50 hover:text-text-primary"
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </div>
      </div>

      <div className={cardClass}>
        {activeBlock ? (
          <>
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-text-muted">
              {BLOCK_LABELS[activeBlock.type]}
            </p>
            <Inspector
              block={activeBlock}
              mergeTags={mergeTags}
              accent={accent}
              onChange={(patch) => updateBlock(selected as number, patch)}
            />
          </>
        ) : (
          <EmptyState title="Nothing selected" hint="Pick a block on the left to edit it." />
        )}
      </div>
    </div>
  );
}
