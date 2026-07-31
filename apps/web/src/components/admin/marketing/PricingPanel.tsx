"use client";

/**
 * Daily send caps, the country rate table, and the message cost calculator.
 *
 * marketing_pricing.py is explicit that this rate table is a maintained
 * snapshot (Telnyx publishes no pricing API) and that the SMS cap counts
 * segments, not messages, because that's what T-Mobile actually meters for an
 * unvetted 10DLC brand. Both facts are surfaced here rather than presented as
 * live, authoritative numbers.
 */

import { useCallback, useEffect, useMemo, useState } from "react";

import type { CapStatus, CountryRate } from "./types";
import { marketingApi } from "./api";
import {
  Card,
  ConfirmModal,
  EmptyState,
  Field,
  InfoNote,
  Metric,
  Select,
  TextArea,
  TextInput,
  WarnNote,
  dangerButtonClass,
  ghostButtonClass,
  primaryButtonClass,
  formatUsd,
  useDebounced,
} from "./ui";

type UsageResponse = Awaited<ReturnType<typeof marketingApi.usage>>;
type RatesResponse = Awaited<ReturnType<typeof marketingApi.rates>>;
type EstimateResponse = Awaited<ReturnType<typeof marketingApi.estimate>>;
type CalcMessageType = "sms" | "mms" | "rcs" | "email";

const fmtNum = (value: number) => value.toLocaleString();

function ChannelCapBlock({ label, cap }: { label: string; cap: CapStatus }) {
  const percent = cap.cap ? Math.min(100, Math.round((cap.used / cap.cap) * 100)) : 0;
  return (
    <div>
      <p className="mb-2 text-sm font-semibold text-text-primary">{label}</p>
      <div className="grid grid-cols-3 gap-2">
        <Metric label="Used today" value={fmtNum(cap.used)} sub={cap.unit} />
        <Metric label="Daily cap" value={cap.cap ? fmtNum(cap.cap) : "None set"} />
        <Metric
          label="Remaining"
          value={cap.remaining !== null ? fmtNum(cap.remaining) : "Uncapped"}
          tone={cap.exhausted ? "bad" : cap.cap && percent >= 80 ? "warn" : "default"}
        />
      </div>
      {cap.cap ? (
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
          <div
            className={`h-full rounded-full ${cap.exhausted ? "bg-red-500" : percent >= 80 ? "bg-amber-500" : "bg-primary"}`}
            style={{ width: `${percent}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}

type RateDraft = {
  country_name: string;
  dial_prefix: string;
  sms_usd: string;
  mms_usd: string;
  rcs_usd: string;
  carrier_fee_usd: string;
  verified_on: string;
  source: string;
};

function toDraft(rate: CountryRate): RateDraft {
  return {
    country_name: rate.country_name,
    dial_prefix: rate.dial_prefix ?? "",
    sms_usd: rate.sms_usd?.toString() ?? "",
    mms_usd: rate.mms_usd?.toString() ?? "",
    rcs_usd: rate.rcs_usd?.toString() ?? "",
    carrier_fee_usd: rate.carrier_fee_usd?.toString() ?? "0",
    verified_on: rate.verified_on ?? "",
    source: rate.source ?? "",
  };
}

export function PricingPanel({
  onError,
  onNotice,
}: {
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}): React.JSX.Element {
  // ---- daily caps / usage ----
  const [usage, setUsage] = useState<UsageResponse | null>(null);

  const loadUsage = useCallback(async () => {
    try {
      setUsage(await marketingApi.usage());
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load usage.");
    }
  }, [onError]);

  useEffect(() => {
    void loadUsage();
  }, [loadUsage]);

  // ---- country rates ----
  const [ratesData, setRatesData] = useState<RatesResponse | null>(null);
  const [rates, setRates] = useState<CountryRate[]>([]);
  const [enabledOnly, setEnabledOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [draft, setDraft] = useState<RateDraft | null>(null);
  const [savingCode, setSavingCode] = useState<string | null>(null);
  const [seedBusy, setSeedBusy] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);

  const loadRates = useCallback(
    async (filterEnabled = enabledOnly) => {
      try {
        const result = await marketingApi.rates(filterEnabled);
        setRatesData(result);
        setRates(result.rates);
      } catch (err) {
        onError(err instanceof Error ? err.message : "Failed to load country rates.");
      }
    },
    [enabledOnly, onError],
  );

  useEffect(() => {
    void loadRates(enabledOnly);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabledOnly]);

  const visibleRates = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return rates;
    return rates.filter(
      (r) =>
        r.country_name.toLowerCase().includes(term) ||
        r.country_code.toLowerCase().includes(term) ||
        (r.dial_prefix ?? "").includes(term),
    );
  }, [rates, search]);

  const startEdit = (rate: CountryRate) => {
    setEditingCode(rate.country_code);
    setDraft(toDraft(rate));
  };

  const cancelEdit = () => {
    setEditingCode(null);
    setDraft(null);
  };

  const saveRate = useCallback(
    async (rate: CountryRate) => {
      if (!draft) return;
      setSavingCode(rate.country_code);
      try {
        const updated = await marketingApi.upsertRate({
          country_code: rate.country_code,
          country_name: draft.country_name.trim() || rate.country_code,
          dial_prefix: draft.dial_prefix.trim() || undefined,
          sms_usd: draft.sms_usd.trim() ? Number.parseFloat(draft.sms_usd) : null,
          mms_usd: draft.mms_usd.trim() ? Number.parseFloat(draft.mms_usd) : null,
          rcs_usd: draft.rcs_usd.trim() ? Number.parseFloat(draft.rcs_usd) : null,
          carrier_fee_usd: draft.carrier_fee_usd.trim() ? Number.parseFloat(draft.carrier_fee_usd) : 0,
          enabled: rate.enabled,
          verified_on: draft.verified_on.trim() || undefined,
          source: draft.source.trim() || undefined,
        });
        setRates((current) =>
          current.map((r) => (r.country_code === rate.country_code ? { ...r, ...updated } : r)),
        );
        onNotice(`${rate.country_code} rate saved.`);
        cancelEdit();
      } catch (err) {
        onError(err instanceof Error ? err.message : "Failed to save rate.");
      } finally {
        setSavingCode(null);
      }
    },
    [draft, onNotice, onError],
  );

  const toggleEnabled = useCallback(
    async (rate: CountryRate, next: boolean) => {
      try {
        const updated = await marketingApi.upsertRate({ ...rate, enabled: next });
        setRates((current) =>
          current.map((r) => (r.country_code === rate.country_code ? { ...r, ...updated } : r)),
        );
      } catch (err) {
        onError(err instanceof Error ? err.message : "Failed to update rate.");
      }
    },
    [onError],
  );

  const runSeed = useCallback(
    async (overwrite: boolean) => {
      setSeedBusy(true);
      try {
        const result = await marketingApi.seedRates(overwrite);
        onNotice(
          overwrite
            ? `Overwrote ${result.seeded} rate${result.seeded === 1 ? "" : "s"} with the seeded table.`
            : `Restored ${result.seeded} missing rate${result.seeded === 1 ? "" : "s"}${
                result.skipped ? ` (${result.skipped} already existed and were left alone)` : ""
              }.`,
        );
        await loadRates();
        setConfirmOverwrite(false);
      } catch (err) {
        onError(err instanceof Error ? err.message : "Failed to seed rates.");
      } finally {
        setSeedBusy(false);
      }
    },
    [onNotice, onError, loadRates],
  );

  // ---- message cost calculator ----
  const [calcBody, setCalcBody] = useState("");
  const [calcRecipients, setCalcRecipients] = useState("1000");
  const [calcSteps, setCalcSteps] = useState("1");
  const [calcMessageType, setCalcMessageType] = useState<CalcMessageType>("sms");
  const [calcResult, setCalcResult] = useState<EstimateResponse | null>(null);
  const [calcError, setCalcError] = useState<string | null>(null);
  const [calcLoading, setCalcLoading] = useState(false);

  const requestSignature = `${calcBody}::${calcRecipients}::${calcSteps}::${calcMessageType}`;
  const debouncedSignature = useDebounced(requestSignature, 450);

  useEffect(() => {
    let cancelled = false;
    setCalcLoading(true);
    setCalcError(null);
    const recipients = Number.parseInt(calcRecipients, 10);
    const steps = Number.parseInt(calcSteps, 10);
    marketingApi
      .estimate({
        body: calcBody,
        recipients: Number.isFinite(recipients) && recipients > 0 ? recipients : undefined,
        steps: Number.isFinite(steps) && steps > 0 ? steps : undefined,
        message_type: calcMessageType,
      })
      .then((result) => {
        if (!cancelled) setCalcResult(result);
      })
      .catch((err) => {
        if (!cancelled) setCalcError(err instanceof Error ? err.message : "Failed to estimate cost.");
      })
      .finally(() => {
        if (!cancelled) setCalcLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSignature]);

  const smsCap = usage?.today.sms;
  const emailCap = usage?.today.email;
  const carrierUnverified = smsCap ? !smsCap.carrier_verified : false;

  const history = usage?.history ?? [];

  return (
    <div className="flex flex-col gap-6">
      <Card title="Daily caps">
        {!usage ? (
          <p className="text-sm text-text-muted">Loading…</p>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2">
            {smsCap ? <ChannelCapBlock label="SMS (segments)" cap={smsCap} /> : null}
            {emailCap ? <ChannelCapBlock label="Email (messages)" cap={emailCap} /> : null}
          </div>
        )}
        {carrierUnverified ? (
          <div className="mt-4">
            <WarnNote>
              Carrier verification is pending. Until this 10DLC brand is vetted, T-Mobile caps an unvetted brand
              at 2,000 segments a day and silently drops anything past that — the engine will not know a message
              was dropped. External brand vetting (~$41.50, one-time) lifts the cap.
            </WarnNote>
          </div>
        ) : null}
      </Card>

      <Card title="Usage history" actions={<span className="text-xs text-text-muted">Last {history.length} rows</span>}>
        {history.length === 0 ? (
          <EmptyState title="No usage recorded yet" hint="Segments and messages sent will appear here by day." />
        ) : (
          <div className="max-h-72 overflow-y-auto overflow-x-auto">
            <table className="w-full min-w-[420px] text-left text-xs">
              <thead className="sticky top-0 bg-surface">
                <tr className="text-text-muted">
                  <th className="pb-2 pr-3 font-medium">Date</th>
                  <th className="pb-2 pr-3 font-medium">Channel</th>
                  <th className="pb-2 pr-3 text-right font-medium">Messages</th>
                  <th className="pb-2 pr-3 text-right font-medium">Segments</th>
                  <th className="pb-2 text-right font-medium">Cost</th>
                </tr>
              </thead>
              <tbody>
                {history.map((row, index) => (
                  <tr key={`${row.usage_date}-${row.channel}-${index}`} className="border-t border-border-soft">
                    <td className="py-1.5 pr-3 text-text-secondary">{row.usage_date}</td>
                    <td className="py-1.5 pr-3 text-text-secondary">{row.channel}</td>
                    <td className="py-1.5 pr-3 text-right text-text-primary">{fmtNum(row.messages)}</td>
                    <td className="py-1.5 pr-3 text-right text-text-primary">{fmtNum(row.segments)}</td>
                    <td className="py-1.5 text-right text-text-primary">{formatUsd(row.cost_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Message cost calculator">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Message body" className="sm:col-span-2">
            <TextArea
              value={calcBody}
              onChange={(e) => setCalcBody(e.target.value)}
              rows={4}
              placeholder="Type a message to estimate segments and cost…"
            />
          </Field>
          <Field label="Recipients">
            <TextInput
              type="number"
              min={0}
              value={calcRecipients}
              onChange={(e) => setCalcRecipients(e.target.value)}
            />
          </Field>
          <Field label="Steps in sequence">
            <TextInput type="number" min={1} value={calcSteps} onChange={(e) => setCalcSteps(e.target.value)} />
          </Field>
          <Field label="Channel / message type" className="sm:col-span-2">
            <Select value={calcMessageType} onChange={(e) => setCalcMessageType(e.target.value as CalcMessageType)}>
              <option value="sms">SMS</option>
              <option value="mms">MMS</option>
              <option value="rcs">RCS</option>
              <option value="email">Email</option>
            </Select>
          </Field>
        </div>

        {calcError ? <p className="mt-3 text-sm text-red-400">{calcError}</p> : null}

        {calcResult ? (
          <div className="mt-4 flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Metric label="Characters" value={fmtNum(calcResult.message.characters)} />
              <Metric label="Encoding" value={calcResult.message.encoding} />
              <Metric label="Segments" value={fmtNum(calcResult.message.segments)} />
              <Metric label="Chars until next segment" value={fmtNum(calcResult.message.chars_until_next_segment)} />
              <Metric label="Cost per message" value={formatUsd(calcResult.cost.cost_per_message_usd)} />
              <Metric label="Total estimated cost" value={formatUsd(calcResult.cost.total_usd)} tone="warn" />
            </div>
            {calcResult.message.non_gsm_characters.length > 0 ? (
              <WarnNote>
                Unicode characters force UCS-2 encoding, cutting the per-segment budget from 160 to 70 characters:{" "}
                <span className="font-mono">
                  {calcResult.message.non_gsm_characters.map((ch) => `"${ch}"`).join(", ")}
                </span>
                . Removing them lets the message stay in GSM-7 at 160 characters per segment.
              </WarnNote>
            ) : null}
            {calcResult.cost.blocked_countries && calcResult.cost.blocked_countries.length > 0 ? (
              <WarnNote>
                Recipients in {calcResult.cost.blocked_countries.join(", ")} are priced here but not enabled for
                live sending — they are included in this estimate but would not actually go out.
              </WarnNote>
            ) : null}
          </div>
        ) : calcLoading ? (
          <p className="mt-3 text-sm text-text-muted">Estimating…</p>
        ) : null}
      </Card>

      <Card
        title="Country rates"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void runSeed(false)} disabled={seedBusy} className={ghostButtonClass}>
              Restore seeded rates
            </button>
            <button
              type="button"
              onClick={() => setConfirmOverwrite(true)}
              disabled={seedBusy}
              className={dangerButtonClass}
            >
              Overwrite all with seeded rates
            </button>
          </div>
        }
      >
        {ratesData ? (
          <div className="mb-3">
            <InfoNote>{ratesData.note}</InfoNote>
          </div>
        ) : null}

        {ratesData ? (
          <div className="mb-4 rounded-xl border border-border-soft bg-surface-muted/40 px-3 py-2.5">
            <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">
              Live sending allowed prefixes
            </p>
            <p className="mt-1 flex flex-wrap gap-1.5">
              {ratesData.allowed_prefixes.map((prefix) => (
                <span key={prefix} className="rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary-soft-text">
                  {prefix}
                </span>
              ))}
            </p>
            <p className="mt-1.5 text-[11px] text-text-muted">
              A country priced below but not listed here will not send — the messaging profile does not permit
              that destination yet, regardless of what the rate table says.
            </p>
          </div>
        ) : null}

        <div className="mb-3 flex flex-wrap items-center gap-3">
          <TextInput
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search country, code, or prefix…"
            className="max-w-xs"
          />
          <label className="flex items-center gap-2 text-xs text-text-secondary">
            <input
              type="checkbox"
              checked={enabledOnly}
              onChange={(e) => setEnabledOnly(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-border-soft"
            />
            Enabled only
          </label>
        </div>

        {visibleRates.length === 0 ? (
          <EmptyState title="No rates match" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-left text-xs">
              <thead>
                <tr className="text-text-muted">
                  <th className="pb-2 pr-3 font-medium">Country</th>
                  <th className="pb-2 pr-3 font-medium">Prefix</th>
                  <th className="pb-2 pr-3 text-right font-medium">SMS</th>
                  <th className="pb-2 pr-3 text-right font-medium">MMS</th>
                  <th className="pb-2 pr-3 text-right font-medium">RCS</th>
                  <th className="pb-2 pr-3 text-right font-medium">Carrier fee</th>
                  <th className="pb-2 pr-3 text-right font-medium">All-in / segment</th>
                  <th className="pb-2 pr-3 font-medium">Enabled</th>
                  <th className="pb-2 pr-3 font-medium">Verified</th>
                  <th className="pb-2 pr-3 font-medium">Source</th>
                  <th className="pb-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {visibleRates.map((rate) => {
                  const isEditing = editingCode === rate.country_code;
                  const allIn = (rate.sms_usd ?? 0) + (rate.carrier_fee_usd ?? 0);
                  return (
                    <tr key={rate.country_code} className="border-t border-border-soft align-top">
                      <td className="py-2 pr-3">
                        {isEditing ? (
                          <TextInput
                            value={draft?.country_name ?? ""}
                            onChange={(e) => setDraft((d) => (d ? { ...d, country_name: e.target.value } : d))}
                            className="w-32"
                          />
                        ) : (
                          <span className="text-text-primary">
                            {rate.country_name} <span className="text-text-muted">({rate.country_code})</span>
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        {isEditing ? (
                          <TextInput
                            value={draft?.dial_prefix ?? ""}
                            onChange={(e) => setDraft((d) => (d ? { ...d, dial_prefix: e.target.value } : d))}
                            className="w-20"
                          />
                        ) : (
                          <span className="text-text-secondary">{rate.dial_prefix ?? "—"}</span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-right">
                        {isEditing ? (
                          <TextInput
                            type="number"
                            step="0.0001"
                            value={draft?.sms_usd ?? ""}
                            onChange={(e) => setDraft((d) => (d ? { ...d, sms_usd: e.target.value } : d))}
                            className="w-24 text-right"
                          />
                        ) : (
                          <span className="text-text-secondary">{formatUsd(rate.sms_usd)}</span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-right">
                        {isEditing ? (
                          <TextInput
                            type="number"
                            step="0.0001"
                            value={draft?.mms_usd ?? ""}
                            onChange={(e) => setDraft((d) => (d ? { ...d, mms_usd: e.target.value } : d))}
                            className="w-24 text-right"
                          />
                        ) : (
                          <span className="text-text-secondary">{formatUsd(rate.mms_usd)}</span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-right">
                        {isEditing ? (
                          <TextInput
                            type="number"
                            step="0.0001"
                            value={draft?.rcs_usd ?? ""}
                            onChange={(e) => setDraft((d) => (d ? { ...d, rcs_usd: e.target.value } : d))}
                            className="w-24 text-right"
                          />
                        ) : (
                          <span className="text-text-secondary">{formatUsd(rate.rcs_usd)}</span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-right">
                        {isEditing ? (
                          <TextInput
                            type="number"
                            step="0.0001"
                            value={draft?.carrier_fee_usd ?? ""}
                            onChange={(e) => setDraft((d) => (d ? { ...d, carrier_fee_usd: e.target.value } : d))}
                            className="w-24 text-right"
                          />
                        ) : (
                          <span className="text-text-secondary">{formatUsd(rate.carrier_fee_usd)}</span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-right font-semibold text-text-primary">{formatUsd(allIn)}</td>
                      <td className="py-2 pr-3">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={rate.enabled}
                          onClick={() => void toggleEnabled(rate, !rate.enabled)}
                          className={`inline-flex h-5 w-9 items-center rounded-full p-0.5 transition-colors ${
                            rate.enabled ? "bg-primary" : "bg-border"
                          }`}
                        >
                          <span
                            className={`h-4 w-4 rounded-full bg-white transition-transform ${
                              rate.enabled ? "translate-x-4" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </td>
                      <td className="py-2 pr-3">
                        {isEditing ? (
                          <TextInput
                            type="date"
                            value={draft?.verified_on ?? ""}
                            onChange={(e) => setDraft((d) => (d ? { ...d, verified_on: e.target.value } : d))}
                            className="w-32"
                          />
                        ) : (
                          <span className="text-text-secondary">{rate.verified_on ?? "—"}</span>
                        )}
                      </td>
                      <td className="max-w-[160px] py-2 pr-3">
                        {isEditing ? (
                          <TextInput
                            value={draft?.source ?? ""}
                            onChange={(e) => setDraft((d) => (d ? { ...d, source: e.target.value } : d))}
                            className="w-full"
                          />
                        ) : (
                          <span className="block truncate text-text-muted" title={rate.source ?? undefined}>
                            {rate.source ?? "—"}
                          </span>
                        )}
                      </td>
                      <td className="py-2">
                        {isEditing ? (
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => void saveRate(rate)}
                              disabled={savingCode === rate.country_code}
                              className={primaryButtonClass}
                            >
                              {savingCode === rate.country_code ? "…" : "Save"}
                            </button>
                            <button type="button" onClick={cancelEdit} className={ghostButtonClass}>
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button type="button" onClick={() => startEdit(rate)} className={ghostButtonClass}>
                            Edit
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmModal
        open={confirmOverwrite}
        title="Overwrite all rates with the seeded table?"
        confirmLabel="Overwrite all"
        requirePhrase="OVERWRITE RATES"
        danger
        busy={seedBusy}
        onCancel={() => setConfirmOverwrite(false)}
        onConfirm={() => void runSeed(true)}
      >
        <p>
          Every hand-edited rate, including anything verified against the Telnyx portal, will be replaced by the
          built-in seed values. This cannot be undone.
        </p>
      </ConfirmModal>
    </div>
  );
}
