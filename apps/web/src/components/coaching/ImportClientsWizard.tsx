"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Mail,
  Upload,
  Users,
  XCircle,
} from "lucide-react";

import {
  commitClientMigration,
  createClientMigration,
  fetchClientMigration,
  fetchMigrationFields,
  saveMigrationMappings,
  sendMigrationInvitations,
  type MigrationFieldOption,
  type MigrationInviteCode,
  type MigrationJob,
  type MigrationRow,
} from "@/lib/coachingApi";

type Step = "upload" | "map" | "review" | "done";

const SKIP = "skip";

export function ImportClientsWizard({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: () => void;
}) {
  const [step, setStep] = useState<Step>("upload");
  const [job, setJob] = useState<MigrationJob | null>(null);
  const [fields, setFields] = useState<MigrationFieldOption[]>([]);
  const [mappings, setMappings] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inviteResult, setInviteResult] = useState<{
    sent: number;
    minted: number;
    skipped: number;
    codes: MigrationInviteCode[];
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    fetchMigrationFields()
      .then((r) => setFields(r.fields))
      .catch(() => setFields([]));
  }, []);

  const upload = async (file: File) => {
    // Mirror the backend caps so oversized files fail fast with a clear message.
    const isPdf = file.name.toLowerCase().endsWith(".pdf");
    const maxBytes = isPdf ? 50 * 1024 * 1024 : 20 * 1024 * 1024;
    if (file.size > maxBytes) {
      setError(
        isPdf
          ? "This PDF is over the 50 MB limit. Compress it (e.g. export at lower quality) and try again."
          : "This spreadsheet is over the 20 MB limit. Split it into smaller files and try again.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await createClientMigration(file);
      setJob(created);
      const initial: Record<string, string> = {};
      for (const header of created.headers) {
        initial[header] = created.mappings[header] ?? SKIP;
      }
      setMappings(initial);
      // PDFs come back pre-mapped and validated — jump straight to review.
      setStep(created.status === "ready_to_import" ? "review" : "map");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  };

  const confirmMappings = async () => {
    if (!job) return;
    setBusy(true);
    setError(null);
    try {
      const clean: Record<string, string> = {};
      for (const [header, field] of Object.entries(mappings)) {
        if (field !== SKIP) clean[header] = field;
      }
      const updated = await saveMigrationMappings(job.id, clean);
      setJob(updated);
      setStep("review");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not validate the file.");
    } finally {
      setBusy(false);
    }
  };

  const runImport = async () => {
    if (!job) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await commitClientMigration(job.id);
      setJob(updated);
      setStep("done");
      onImported();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  };

  const sendInvites = async () => {
    if (!job) return;
    setBusy(true);
    setError(null);
    try {
      const result = await sendMigrationInvitations(job.id);
      setInviteResult({
        sent: result.sent,
        minted: result.minted ?? result.codes?.length ?? 0,
        skipped: result.skipped,
        codes: result.codes ?? [],
      });
      // Refresh so invite_code sticks on each row if the coach reopens later.
      try {
        setJob(await fetchClientMigration(job.id));
      } catch {
        /* non-fatal */
      }
      onImported();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create access codes.");
    } finally {
      setBusy(false);
    }
  };

  const copyCode = async (display: string) => {
    try {
      await navigator.clipboard.writeText(display);
      setCopiedCode(display);
      window.setTimeout(() => setCopiedCode(null), 2000);
    } catch {
      setError("Could not copy — select the code manually.");
    }
  };

  const usedFields = useMemo(() => {
    const used = new Map<string, string>();
    for (const [header, field] of Object.entries(mappings)) {
      if (field !== SKIP) used.set(field, header);
    }
    return used;
  }, [mappings]);

  const importable = job
    ? job.rows.filter(
        (r) => !r.client_id && (r.validation_status === "ready" || r.validation_status === "warning"),
      ).length
    : 0;
  const importedRows = job
    ? job.rows.filter((r) => r.validation_status === "imported" && Boolean(r.client_id))
    : [];
  const emailInvitable = importedRows.filter((r) => {
    const email = String((r.normalized as Record<string, unknown> | null)?.email ?? "");
    return email.includes("@") && !email.includes("@import.fitfo");
  }).length;
  const codeable = importedRows.length;

  const stepIndex = { upload: 0, map: 1, review: 2, done: 3 }[step];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-clients-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border-soft bg-bg shadow-2xl">
        <div className="border-b border-border-soft px-6 py-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 id="import-clients-title" className="text-[18px] font-semibold text-text-primary">
                Import clients from a file
              </h2>
              <p className="mt-1 text-[13px] text-text-secondary">
                Upload a roster or client workbook, review what we found, and invite everyone in
                one go.
              </p>
            </div>
            <div className="hidden items-center gap-1.5 sm:flex">
              {["Upload", "Map", "Review", "Invite"].map((label, i) => (
                <span
                  key={label}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                    i === stepIndex
                      ? "bg-primary text-black"
                      : i < stepIndex
                        ? "bg-primary/15 text-primary"
                        : "bg-surface text-text-muted"
                  }`}
                >
                  {label}
                </span>
              ))}
            </div>
          </div>
          {error ? (
            <p className="mt-2 flex items-center gap-1.5 text-[13px] text-red-400">
              <XCircle size={14} className="shrink-0" />
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {step === "upload" ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void upload(file);
              }}
              className={`flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-14 text-center transition ${
                dragOver ? "border-primary bg-primary/5" : "border-border-soft bg-surface"
              }`}
            >
              {busy ? (
                <>
                  <Loader2 size={28} className="animate-spin text-primary" />
                  <p className="text-[14px] font-medium text-text-primary">
                    Reading your file with AI…
                  </p>
                  <p className="max-w-sm text-[12.5px] text-text-muted">
                    Pulling out profile, goals, and diet targets (calories + macros) so they land
                    on the client’s Diet tab.
                  </p>
                  <p className="text-[12.5px] text-text-muted">
                    Pulling out client details and matching them to FitFo fields (a few seconds —
                    PDFs can take a little longer).
                  </p>
                </>
              ) : (
                <>
                  <FileSpreadsheet size={28} className="text-primary" />
                  <p className="text-[14px] font-medium text-text-primary">
                    Drop a CSV, Excel, or PDF file here
                  </p>
                  <p className="text-[12.5px] text-text-muted">
                    Spreadsheet rosters or client workbook PDFs (intake docs, coaching templates) —
                    we&apos;ll pull out names, goals, stats, and notes automatically.
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-1 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-[14px] font-semibold text-black transition hover:bg-primary-bright"
                  >
                    <Upload size={15} />
                    Choose file
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.xlsx,.pdf,text/csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void upload(file);
                      e.target.value = "";
                    }}
                  />
                </>
              )}
            </div>
          ) : null}

          {step === "map" && job ? (
            <div className="space-y-4">
              <p className="text-[13px] text-text-secondary">
                We matched {Object.values(mappings).filter((f) => f !== SKIP).length} of{" "}
                {job.headers.length} columns from{" "}
                <span className="font-medium text-text-primary">
                  {job.original_filename || "your file"}
                </span>
                . Fix anything that looks off — columns set to “Don’t import” are ignored.
              </p>
              <div className="overflow-hidden rounded-xl border border-border-soft">
                <table className="w-full text-left text-[13px]">
                  <thead className="bg-surface text-[11.5px] uppercase tracking-wide text-text-muted">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Your column</th>
                      <th className="px-4 py-2.5 font-semibold">Example</th>
                      <th className="px-4 py-2.5 font-semibold">Imports as</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-soft">
                    {job.headers.map((header) => {
                      const sample =
                        job.rows
                          .map((r) => (r.raw?.[header] ?? "").toString().trim())
                          .find(Boolean) ?? "—";
                      const current = mappings[header] ?? SKIP;
                      return (
                        <tr key={header}>
                          <td className="px-4 py-2.5 font-medium text-text-primary">{header}</td>
                          <td className="max-w-[180px] truncate px-4 py-2.5 text-text-muted">
                            {sample}
                          </td>
                          <td className="px-4 py-2.5">
                            <select
                              value={current}
                              onChange={(e) =>
                                setMappings((prev) => ({ ...prev, [header]: e.target.value }))
                              }
                              className="w-full max-w-[220px] rounded-lg border border-border-soft bg-surface px-2.5 py-1.5 text-[13px] text-text-primary outline-none focus:border-primary/50"
                            >
                              <option value={SKIP}>Don’t import</option>
                              {fields.map((f) => {
                                const takenBy = usedFields.get(f.field);
                                const taken = takenBy !== undefined && takenBy !== header;
                                return (
                                  <option key={f.field} value={f.field} disabled={taken}>
                                    {f.label}
                                    {taken ? ` (used by ${takenBy})` : ""}
                                  </option>
                                );
                              })}
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {step === "review" && job ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <ReviewStat label="Ready" value={job.ready_rows} tone="good" />
                <ReviewStat label="Warnings" value={job.warning_rows} tone="warn" />
                <ReviewStat label="Errors" value={job.error_rows} tone="bad" />
                <ReviewStat label="Already on roster" value={job.duplicate_rows} tone="muted" />
              </div>
              <div className="overflow-hidden rounded-xl border border-border-soft">
                <table className="w-full text-left text-[13px]">
                  <thead className="bg-surface text-[11.5px] uppercase tracking-wide text-text-muted">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Client</th>
                      <th className="hidden px-4 py-2.5 font-semibold sm:table-cell">Email</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-soft">
                    {job.rows.map((row) => (
                      <ReviewRow key={row.id} row={row} />
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[12.5px] text-text-muted">
                Rows with errors are skipped. Existing clients matched by name or email get their
                diet targets and profile updated from this file. New rows import as draft clients —
                nothing is emailed until you invite them.
              </p>
            </div>
          ) : null}

          {step === "done" && job ? (
            <div className="flex flex-col items-center gap-4 py-8 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/15">
                <Users size={26} className="text-primary" />
              </span>
              <div>
                <p className="text-[17px] font-semibold text-text-primary">
                  {job.imported_rows} client{job.imported_rows === 1 ? "" : "s"} on your roster
                </p>
                <p className="mt-1 text-[13px] text-text-secondary">
                  They’re on your roster. Create access codes to share — email when available, or
                  copy codes to send yourself when there’s no email.
                </p>
              </div>
              {inviteResult ? (
                <div className="w-full max-w-md space-y-3">
                  <p className="flex items-center justify-center gap-1.5 text-[13.5px] font-medium text-primary">
                    <CheckCircle2 size={15} />
                    {inviteResult.sent > 0
                      ? `${inviteResult.sent} email invite${inviteResult.sent === 1 ? "" : "s"} sent`
                      : `${inviteResult.codes.length} access code${inviteResult.codes.length === 1 ? "" : "s"} ready`}
                  </p>
                  {inviteResult.codes.length > 0 ? (
                    <div className="space-y-2 text-left">
                      <p className="text-center text-[12px] text-text-muted">
                        Share each code in text/iMessage — they redeem it in the FitFo app under
                        Community → Join with access code.
                      </p>
                      {inviteResult.codes.map((c) => (
                        <div
                          key={c.row_id}
                          className="flex items-center gap-2 rounded-xl border border-border-soft bg-surface px-3 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13px] font-semibold text-text-primary">
                              {c.name}
                            </p>
                            <p className="font-mono text-[14px] tracking-wide text-primary">
                              {c.claim_code_display}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void copyCode(c.claim_code_display)}
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border-soft px-2.5 py-1.5 text-[12px] font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary"
                          >
                            <Copy size={13} />
                            {copiedCode === c.claim_code_display ? "Copied" : "Copy"}
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : codeable > 0 ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void sendInvites()}
                  className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-[14px] font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : emailInvitable > 0 ? (
                    <Mail size={15} />
                  ) : (
                    <KeyRound size={15} />
                  )}
                  {emailInvitable > 0
                    ? `Email ${emailInvitable} invite${emailInvitable === 1 ? "" : "s"}`
                    : `Create ${codeable} access code${codeable === 1 ? "" : "s"}`}
                </button>
              ) : (
                <p className="text-[13px] text-text-muted">
                  No imported clients to invite. Close and check your Clients list.
                </p>
              )}
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border-soft px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-border-soft px-4 py-2.5 text-[14px] font-medium text-text-secondary hover:text-text-primary"
          >
            {step === "done" ? "Close" : "Cancel"}
          </button>
          {step === "map" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void confirmMappings()}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-[14px] font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
            >
              {busy ? <Loader2 size={15} className="animate-spin" /> : null}
              Continue to review
            </button>
          ) : null}
          {step === "review" ? (
            <button
              type="button"
              disabled={busy || importable === 0}
              onClick={() => void runImport()}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-[14px] font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
            >
              {busy ? <Loader2 size={15} className="animate-spin" /> : null}
              Import {importable} client{importable === 1 ? "" : "s"}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ReviewStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "good" | "warn" | "bad" | "muted";
}) {
  const toneClass = {
    good: "text-primary",
    warn: "text-amber-400",
    bad: "text-red-400",
    muted: "text-text-muted",
  }[tone];
  return (
    <div className="rounded-xl border border-border-soft bg-surface px-4 py-3">
      <p className={`text-[20px] font-bold ${toneClass}`}>{value}</p>
      <p className="text-[11.5px] font-medium uppercase tracking-wide text-text-muted">{label}</p>
    </div>
  );
}

function formatHeightInches(raw: unknown): string | null {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  const feet = Math.floor(n / 12);
  const inches = Math.round(n % 12);
  return `${feet}'${inches}"`;
}

function ReviewRow({ row }: { row: MigrationRow }) {
  const normalized = (row.normalized ?? {}) as Record<string, unknown>;
  const name = String(normalized.name ?? "").trim() || `Row ${row.row_number}`;
  const email = String(normalized.email ?? "").trim();
  const issueText = (row.issues ?? [])
    .map((i) => i.message)
    .filter(Boolean)
    .join(" · ");

  const calories = normalized.calories != null ? Number(normalized.calories) : null;
  const protein = normalized.protein_g != null ? Number(normalized.protein_g) : null;
  const carbs = normalized.carbs_g != null ? Number(normalized.carbs_g) : null;
  const fat = normalized.fat_g != null ? Number(normalized.fat_g) : null;
  const hasDiet =
    calories != null || protein != null || carbs != null || fat != null;
  const dietSummary = hasDiet
    ? [
        calories != null && !Number.isNaN(calories) ? `${calories} kcal` : null,
        [
          protein != null && !Number.isNaN(protein) ? `P${protein}` : null,
          carbs != null && !Number.isNaN(carbs) ? `C${carbs}` : null,
          fat != null && !Number.isNaN(fat) ? `F${fat}` : null,
        ]
          .filter(Boolean)
          .join("/"),
        normalized.water_oz != null ? `${normalized.water_oz} oz water` : null,
        normalized.steps != null ? `${normalized.steps} steps` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  const profileBits = [
    normalized.weight_lbs != null ? `${normalized.weight_lbs} lb` : null,
    formatHeightInches(normalized.height_in),
    normalized.age != null ? `age ${normalized.age}` : null,
    normalized.sex ? String(normalized.sex) : null,
    normalized.check_in_day ? `check-in ${String(normalized.check_in_day)}` : null,
  ].filter(Boolean);
  const goal = String(normalized.goal ?? "").trim();
  const motivation = String(normalized.motivation ?? "").trim();

  const badge = {
    ready: { label: "Ready", cls: "bg-primary/15 text-primary", icon: CheckCircle2 },
    imported: { label: "Imported", cls: "bg-primary/15 text-primary", icon: CheckCircle2 },
    warning: { label: "Warning", cls: "bg-amber-500/15 text-amber-400", icon: AlertTriangle },
    error: { label: "Error", cls: "bg-red-500/15 text-red-400", icon: XCircle },
    duplicate: { label: "On roster", cls: "bg-surface-muted text-text-muted", icon: Users },
    skipped: { label: "Skipped", cls: "bg-surface-muted text-text-muted", icon: XCircle },
    pending: { label: "Pending", cls: "bg-surface-muted text-text-muted", icon: Loader2 },
  }[row.validation_status] ?? {
    label: row.validation_status,
    cls: "bg-surface-muted text-text-muted",
    icon: Users,
  };
  const Icon = badge.icon;

  return (
    <tr>
      <td className="px-4 py-2.5">
        <p className="font-medium text-text-primary">{name}</p>
        {dietSummary ? (
          <p className="mt-0.5 text-[12px] font-medium text-primary">{dietSummary}</p>
        ) : null}
        {profileBits.length ? (
          <p className="mt-0.5 text-[12px] text-text-secondary">{profileBits.join(" · ")}</p>
        ) : null}
        {goal ? (
          <p className="mt-0.5 line-clamp-2 text-[12px] text-text-muted">
            <span className="font-medium text-text-secondary">Goals: </span>
            {goal}
          </p>
        ) : null}
        {motivation ? (
          <p className="mt-0.5 line-clamp-2 text-[12px] text-text-muted">
            <span className="font-medium text-text-secondary">Why: </span>
            {motivation}
          </p>
        ) : null}
        {issueText ? <p className="mt-1 text-[11.5px] text-text-faint">{issueText}</p> : null}
      </td>
      <td className="hidden max-w-[220px] truncate px-4 py-2.5 text-text-muted sm:table-cell">
        {email && !email.includes("@import.fitfo") ? email : "—"}
      </td>
      <td className="px-4 py-2.5">
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold ${badge.cls}`}
        >
          <Icon size={11} />
          {badge.label}
        </span>
      </td>
    </tr>
  );
}
