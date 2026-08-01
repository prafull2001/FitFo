"use client";

import { Check } from "lucide-react";

import type { PromoMode } from "../types";
import { ErrorNote, InfoNote, WarnNote, ghostButtonClass, primaryButtonClass } from "../ui";
import type { CampaignKind } from "./types";

export type ReadinessPreview = { ready: boolean; blockers: string[]; warnings: string[] };

export function ReviewStep(props: {
  summary: { label: string; value: string }[];
  coachId: string | null;
  kind: CampaignKind;
  promoMode: PromoMode;
  readinessPreview: ReadinessPreview;
  onCreateDraft: () => void;
  onCreateAndActivate: () => void;
  busy: boolean;
}): React.JSX.Element {
  const { summary, coachId, kind, promoMode, readinessPreview, onCreateDraft, onCreateAndActivate, busy } = props;

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-xl border border-border-soft bg-surface-muted/30 p-4">
        <dl className="flex flex-col gap-2">
          {summary.map((row) => (
            <div key={row.label} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
              <dt className="text-xs font-medium text-text-muted">{row.label}</dt>
              <dd className="text-sm font-medium text-text-primary">{row.value}</dd>
            </div>
          ))}
        </dl>
      </div>

      {kind === "sequence" ? (
        <InfoNote>
          You&apos;re creating message 1 of this sequence. Add the rest after — click{" "}
          <span className="font-medium text-text-secondary">+ Add message</span> on the campaign&apos;s Content tab
          once it&apos;s created.
        </InfoNote>
      ) : null}

      <div className="flex flex-col gap-2">
        {readinessPreview.blockers.length === 0 ? (
          <InfoNote>
            <span className="inline-flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5" /> Ready — nothing blocks activation.
            </span>
          </InfoNote>
        ) : (
          readinessPreview.blockers.map((b, i) => <ErrorNote key={i} message={b} />)
        )}
        {readinessPreview.warnings.map((w, i) => (
          <WarnNote key={i}>{w}</WarnNote>
        ))}

        {promoMode === "derived" ? (
          coachId ? (
            <WarnNote>
              Offer uses a derived discount code — since this campaign belongs to a creator, a
              real redeemable code will be minted automatically on activation.
            </WarnNote>
          ) : (
            <WarnNote>
              No coach storefront to attach a derived code to — this campaign is platform-wide, so
              pick &quot;fixed&quot; or &quot;none&quot; for the offer, or this discount won&apos;t
              redeem at checkout.
            </WarnNote>
          )
        ) : null}
      </div>

      <p className="text-xs text-text-muted">
        Creating this always makes a <span className="font-semibold text-text-secondary">draft</span> first — nothing
        sends until you (or the button below) explicitly activates it.
      </p>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onCreateDraft} disabled={busy} className={ghostButtonClass}>
          {busy ? "Working…" : "Create as draft"}
        </button>
        <button
          type="button"
          onClick={onCreateAndActivate}
          disabled={busy || readinessPreview.blockers.length > 0}
          title={readinessPreview.blockers.length > 0 ? "Resolve the blockers above first." : undefined}
          className={primaryButtonClass}
        >
          {busy ? "Working…" : "Create and activate now"}
        </button>
      </div>
    </div>
  );
}
