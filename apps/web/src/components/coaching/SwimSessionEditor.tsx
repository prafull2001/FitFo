"use client";

import { GripVertical, Plus, Trash2, X } from "lucide-react";

import type { SwimBlock, SwimSession } from "@/lib/coachingApi";
import {
  SWIM_BLOCK_KINDS,
  emptySwimBlock,
  sumBlockDistance,
} from "@/lib/swimProgram";

const fieldInput =
  "rounded-lg border border-border-soft bg-bg px-2.5 py-2 text-[13px] text-text-primary outline-none transition focus:border-primary/50";

export interface SwimSessionEditorProps {
  session: SwimSession;
  onChange: (next: SwimSession) => void;
}

/**
 * Coach editor for one swim session's blocks + session meta.
 * Keeps the TrainingPeaks-style plain-text `blocks[].text` the member sees.
 */
export function SwimSessionEditor({ session, onChange }: SwimSessionEditorProps) {
  const unit = String(session.unit ?? "yd").toLowerCase() === "m" ? "m" : "yd";
  const blockSum = sumBlockDistance(session);

  const patch = (partial: Partial<SwimSession>) => {
    onChange({ ...session, ...partial });
  };

  const updateBlock = (index: number, partial: Partial<SwimBlock>) => {
    const blocks = [...(session.blocks ?? [])];
    blocks[index] = { ...blocks[index], ...partial };
    patch({ blocks });
  };

  return (
    <div className="space-y-3 px-4 py-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="block text-[10px] font-semibold uppercase tracking-wide text-text-muted">
          Unit
          <select
            value={unit}
            onChange={(event) =>
              patch({ unit: event.target.value === "m" ? "m" : "yd" })
            }
            className={`${fieldInput} mt-1 w-full`}
          >
            <option value="yd">Yards</option>
            <option value="m">Meters</option>
          </select>
        </label>
        <label className="block text-[10px] font-semibold uppercase tracking-wide text-text-muted">
          Pool
          <input
            type="number"
            min={1}
            value={session.pool_length ?? 25}
            onChange={(event) =>
              patch({ pool_length: Number(event.target.value) || 25 })
            }
            className={`${fieldInput} mt-1 w-full`}
          />
        </label>
        <label className="block text-[10px] font-semibold uppercase tracking-wide text-text-muted">
          Minutes
          <input
            type="number"
            min={1}
            value={session.estimated_minutes ?? ""}
            onChange={(event) =>
              patch({
                estimated_minutes: event.target.value
                  ? Number(event.target.value)
                  : undefined,
              })
            }
            placeholder="60"
            className={`${fieldInput} mt-1 w-full`}
          />
        </label>
        <label className="block text-[10px] font-semibold uppercase tracking-wide text-text-muted">
          Target RPE
          <input
            type="number"
            min={1}
            max={10}
            step={0.5}
            value={session.target_rpe ?? ""}
            onChange={(event) =>
              patch({
                target_rpe: event.target.value
                  ? Number(event.target.value)
                  : undefined,
              })
            }
            placeholder="6"
            className={`${fieldInput} mt-1 w-full`}
          />
        </label>
      </div>

      <label className="block text-[10px] font-semibold uppercase tracking-wide text-text-muted">
        Session rationale
        <span className="ml-1.5 font-normal normal-case tracking-normal text-text-muted/80">
          why this session exists
        </span>
        <textarea
          value={session.rationale ?? ""}
          onChange={(event) => patch({ rationale: event.target.value })}
          rows={2}
          placeholder="e.g. Builds aerobic base while grooving catch timing."
          className={`${fieldInput} mt-1.5 w-full resize-none text-[13px] text-text-secondary`}
        />
      </label>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">
            Sets
          </p>
          <p className="text-[12px] text-text-muted">
            {blockSum > 0 ? `${blockSum} ${unit} from blocks` : "Add distances on sets"}
          </p>
        </div>

        {(session.blocks ?? []).map((block, bi) => (
          <div
            key={bi}
            className="space-y-2 rounded-xl border border-border-soft bg-surface-muted/20 p-3"
          >
            <div className="flex flex-wrap items-center gap-2">
              <GripVertical size={14} className="hidden text-text-muted sm:block" />
              <select
                value={String(block.kind || "main")}
                onChange={(event) => {
                  const kind = event.target.value;
                  const label =
                    SWIM_BLOCK_KINDS.find((k) => k.value === kind)?.label ??
                    block.label;
                  updateBlock(bi, { kind, label });
                }}
                className={`${fieldInput} w-[120px]`}
              >
                {SWIM_BLOCK_KINDS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <input
                value={block.label}
                onChange={(event) => updateBlock(bi, { label: event.target.value })}
                placeholder="Label"
                className={`${fieldInput} min-w-0 flex-1`}
              />
              <input
                type="number"
                min={0}
                value={block.distance ?? ""}
                onChange={(event) =>
                  updateBlock(bi, {
                    distance: event.target.value
                      ? Number(event.target.value)
                      : undefined,
                  })
                }
                placeholder={unit}
                className={`${fieldInput} w-[88px] text-center`}
              />
              <button
                type="button"
                onClick={() => {
                  const blocks = [...(session.blocks ?? [])];
                  blocks.splice(bi, 1);
                  patch({ blocks });
                }}
                className="text-text-muted transition hover:text-red-400"
                aria-label="Remove set"
              >
                <X size={16} />
              </button>
            </div>
            <textarea
              value={block.text}
              onChange={(event) => updateBlock(bi, { text: event.target.value })}
              rows={3}
              placeholder="400 easy free, breathe every 3"
              className={`${fieldInput} w-full resize-y font-mono text-[13px] leading-relaxed text-text-primary`}
            />
            <input
              value={block.rationale ?? ""}
              onChange={(event) =>
                updateBlock(bi, { rationale: event.target.value })
              }
              placeholder="Why this set (optional)"
              className={`${fieldInput} w-full text-[12.5px] text-text-secondary`}
            />
          </div>
        ))}

        <button
          type="button"
          onClick={() =>
            patch({
              blocks: [...(session.blocks ?? []), emptySwimBlock("main")],
            })
          }
          className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-primary-bright transition hover:text-primary"
        >
          <Plus size={15} /> Add set
        </button>
      </div>

      <label className="block text-[10px] font-semibold uppercase tracking-wide text-text-muted">
        Total distance ({unit})
        <span className="ml-1.5 font-normal normal-case tracking-normal text-text-muted/80">
          leave blank to use block sum ({blockSum || 0})
        </span>
        <input
          type="number"
          min={0}
          value={session.total_distance ?? ""}
          onChange={(event) =>
            patch({
              total_distance: event.target.value
                ? Number(event.target.value)
                : undefined,
            })
          }
          placeholder={String(blockSum || "")}
          className={`${fieldInput} mt-1.5 w-full sm:w-40`}
        />
      </label>

      {(session.blocks ?? []).length === 0 ? (
        <p className="flex items-center gap-1.5 text-[12.5px] text-amber-200/90">
          <Trash2 size={13} />
          Add at least one set with text before saving.
        </p>
      ) : null}
    </div>
  );
}
