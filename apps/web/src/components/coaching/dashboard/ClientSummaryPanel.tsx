"use client";

import { X } from "lucide-react";

import { DASHBOARD } from "./dashboardTheme";

export interface ClientSummaryPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

export function ClientSummaryPanel({ isOpen, onClose }: ClientSummaryPanelProps) {
  return (
    <>
      <div
        className={`fixed inset-0 z-40 bg-black/40 transition-opacity duration-300 ${
          isOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="AI Summary of Client"
        className={`fixed inset-y-0 right-0 z-50 w-[30vw] border-l shadow-2xl transition-transform duration-300 ${
          isOpen ? "translate-x-0" : "translate-x-full"
        }`}
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: DASHBOARD.borderSubtle }}
        >
          <h3 className="text-[15px] font-extrabold text-[#f5f5f4]">
            AI Summary of Client
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/70"
            style={{
              borderColor: DASHBOARD.borderStrong,
              background: DASHBOARD.elevated,
              color: DASHBOARD.text,
            }}
          >
            <X size={15} />
          </button>
        </div>
      </div>
    </>
  );
}
