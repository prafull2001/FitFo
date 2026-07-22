"use client";

import Link from "next/link";
import {
  ArrowRight,
  Camera,
  Check,
  Clock3,
  Code2,
  FileText,
  GitBranch,
  UploadCloud,
  UserRound,
  Video,
} from "lucide-react";
import {
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import { SiteFullLogo } from "@/components/site/SiteFullLogo";

// Keep the public deadline aligned with the API's server-side enforcement.
const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(
  /\/$/,
  "",
);
const DEADLINE = new Date(
  process.env.NEXT_PUBLIC_DEVELOPER_APPLICATION_DEADLINE ||
    "2026-07-23T23:59:00-04:00",
);
const MAX_RESUME_BYTES = 10 * 1024 * 1024;
const inputClass =
  "mt-2 w-full rounded-xl border border-white/[0.09] bg-white/[0.045] px-4 py-3.5 text-[15px] text-white outline-none transition placeholder:text-white/28 hover:border-white/[0.16] focus:border-[#ff6a2c] focus:bg-white/[0.065] focus:ring-4 focus:ring-[#ff5a14]/10";

type Fields = {
  fullName: string;
  email: string;
  age: string;
  school: string;
  githubUrl: string;
  portfolioUrl: string;
  linkedinUrl: string;
  instagramUrl: string;
  videoUrl: string;
};

const INITIAL_FIELDS: Fields = {
  fullName: "",
  email: "",
  age: "",
  school: "",
  githubUrl: "",
  portfolioUrl: "",
  linkedinUrl: "",
  instagramUrl: "",
  videoUrl: "",
};

function deadlineLabel(): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(DEADLINE);
}

export function DeveloperApplicationForm() {
  const [fields, setFields] = useState<Fields>(INITIAL_FIELDS);
  const [resume, setResume] = useState<File | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const closed = Date.now() > DEADLINE.getTime();

  const update = (key: keyof Fields, value: string) => {
    setFields((current) => ({ ...current, [key]: value }));
  };

  const valid = useMemo(() => {
    const age = Number(fields.age);
    return (
      fields.fullName.trim().length > 0 &&
      /\S+@\S+\.\S+/.test(fields.email.trim()) &&
      Number.isInteger(age) &&
      age >= 13 &&
      age <= 100 &&
      fields.school.trim().length > 0 &&
      /^https?:\/\//i.test(fields.videoUrl.trim()) &&
      Boolean(resume) &&
      agreed &&
      !closed
    );
  }, [agreed, closed, fields, resume]);

  const chooseResume = (file?: File) => {
    setError(null);
    if (!file) {
      setResume(null);
      return;
    }
    const suffix = file.name.toLowerCase().split(".").pop();
    if (!suffix || !["pdf", "doc", "docx"].includes(suffix)) {
      setResume(null);
      setError("Upload your resume as a PDF, DOC, or DOCX file.");
      return;
    }
    if (file.size > MAX_RESUME_BYTES) {
      setResume(null);
      setError("Your resume must be smaller than 10 MB.");
      return;
    }
    setResume(file);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!valid || !resume || submitting) return;

    setSubmitting(true);
    setError(null);
    const body = new FormData();
    body.set("full_name", fields.fullName.trim());
    body.set("email", fields.email.trim());
    body.set("age", fields.age);
    body.set("school", fields.school.trim());
    body.set("github_url", fields.githubUrl.trim());
    body.set("portfolio_url", fields.portfolioUrl.trim());
    body.set("linkedin_url", fields.linkedinUrl.trim());
    body.set("instagram_url", fields.instagramUrl.trim());
    body.set("video_url", fields.videoUrl.trim());
    body.set("agree_review", String(agreed));
    body.set("resume", resume);

    try {
      const response = await fetch(`${API_BASE}/feedback/developer-application`, {
        method: "POST",
        body,
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(
          typeof payload?.detail === "string"
            ? payload.detail
            : "We couldn't submit your application. Please try again.",
        );
      }
      setDone(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (exception) {
      setError(
        exception instanceof Error
          ? exception.message
          : "We couldn't submit your application. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (done) return <SuccessState email={fields.email} />;

  return (
    <main className="relative min-h-dvh overflow-hidden bg-[#070707] text-white">
      <Background />

      <header className="relative z-10 mx-auto flex w-full max-w-[1240px] items-center justify-between px-5 py-5 sm:px-8 lg:px-10">
        <Link href="/" aria-label="FitFo home">
          <SiteFullLogo className="h-9 w-auto sm:h-10" priority />
        </Link>
        <div className="flex items-center gap-2 rounded-full border border-white/[0.09] bg-black/40 px-3 py-2 text-[11px] font-bold uppercase tracking-[0.16em] text-white/55 backdrop-blur-xl">
          <span className="h-1.5 w-1.5 rounded-full bg-[#ff5a14] shadow-[0_0_12px_#ff5a14]" />
          Developer intake
        </div>
      </header>

      <div className="relative z-10 mx-auto grid w-full max-w-[1240px] gap-12 px-5 pb-24 pt-8 sm:px-8 lg:grid-cols-[0.82fr_1.18fr] lg:gap-16 lg:px-10 lg:pt-16">
        <aside className="lg:sticky lg:top-12 lg:self-start">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#ff6a2c]/25 bg-[#ff5a14]/10 px-3 py-2 text-xs font-bold text-[#ff9a6e]">
            <Clock3 size={14} />
            Due {deadlineLabel()}
          </div>
          <h1 className="mt-7 max-w-[620px] text-[clamp(3rem,7vw,5.8rem)] font-black leading-[0.88] tracking-[-0.065em]">
            Build what fitness becomes <span className="text-[#ff5a14]">next.</span>
          </h1>
          <p className="mt-7 max-w-lg text-base leading-7 text-white/58 sm:text-lg">
            FitFo is building the operating system for creator-led fitness. We move
            fast, ship real product, and care deeply about the people using it.
          </p>

          <div className="mt-9 grid max-w-lg gap-3 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
            <Stat number="01" label="Application" />
            <Stat number="01:00" label="Intro video" />
            <Stat number="48h" label="Application window" />
          </div>

          <div className="mt-10 max-w-lg border-l border-white/10 pl-5">
            <p className="text-xs font-black uppercase tracking-[0.18em] text-white/35">
              What happens next
            </p>
            <p className="mt-3 text-sm leading-6 text-white/52">
              We review applications Friday and begin interviews Monday. If your
              work and energy match what we&apos;re building, we&apos;ll reach out by email.
            </p>
          </div>
        </aside>

        <section className="rounded-[28px] border border-white/[0.09] bg-[#101010]/90 p-5 shadow-2xl shadow-black/50 backdrop-blur-xl sm:p-8 lg:p-10">
          {closed ? (
            <ClosedState />
          ) : (
            <form onSubmit={submit} className="space-y-10">
              <div>
                <p className="text-[11px] font-black uppercase tracking-[0.2em] text-[#ff7c42]">
                  Developer application
                </p>
                <h2 className="mt-3 text-3xl font-black tracking-[-0.04em] sm:text-4xl">
                  Tell us who you are.
                </h2>
                <p className="mt-3 max-w-xl text-sm leading-6 text-white/48">
                  Required fields are marked with an asterisk. Profile links are
                  optional, but heavily recommended — they help us understand your work.
                </p>
              </div>

              <FormSection number="01" title="The basics">
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label="Full name" htmlFor="full-name" required>
                    <input
                      id="full-name"
                      className={inputClass}
                      value={fields.fullName}
                      onChange={(event) => update("fullName", event.target.value)}
                      placeholder="Your name"
                      autoComplete="name"
                      maxLength={200}
                      required
                    />
                  </Field>
                  <Field label="Email" htmlFor="email" required>
                    <input
                      id="email"
                      type="email"
                      className={inputClass}
                      value={fields.email}
                      onChange={(event) => update("email", event.target.value)}
                      placeholder="you@email.com"
                      autoComplete="email"
                      maxLength={320}
                      required
                    />
                  </Field>
                  <Field label="Age" htmlFor="age" required>
                    <input
                      id="age"
                      type="number"
                      className={inputClass}
                      value={fields.age}
                      onChange={(event) => update("age", event.target.value)}
                      placeholder="20"
                      inputMode="numeric"
                      min={13}
                      max={100}
                      required
                    />
                  </Field>
                  <Field label="School" htmlFor="school" required>
                    <input
                      id="school"
                      className={inputClass}
                      value={fields.school}
                      onChange={(event) => update("school", event.target.value)}
                      placeholder="School or university"
                      autoComplete="organization"
                      maxLength={240}
                      required
                    />
                  </Field>
                </div>
              </FormSection>

              <FormSection
                number="02"
                title="Your work online"
                note="Optional · heavily recommended"
              >
                <div className="grid gap-5 sm:grid-cols-2">
                  <UrlField
                    id="github"
                    label="GitHub"
                    icon={<GitBranch size={15} />}
                    value={fields.githubUrl}
                    onChange={(value) => update("githubUrl", value)}
                    placeholder="https://github.com/you"
                  />
                  <UrlField
                    id="portfolio"
                    label="Portfolio / website"
                    icon={<Code2 size={15} />}
                    value={fields.portfolioUrl}
                    onChange={(value) => update("portfolioUrl", value)}
                    placeholder="https://yourwork.com"
                  />
                  <UrlField
                    id="linkedin"
                    label="LinkedIn"
                    icon={<UserRound size={15} />}
                    value={fields.linkedinUrl}
                    onChange={(value) => update("linkedinUrl", value)}
                    placeholder="https://linkedin.com/in/you"
                  />
                  <UrlField
                    id="instagram"
                    label="Instagram"
                    icon={<Camera size={15} />}
                    value={fields.instagramUrl}
                    onChange={(value) => update("instagramUrl", value)}
                    placeholder="https://instagram.com/you"
                  />
                </div>
              </FormSection>

              <FormSection number="03" title="Application materials">
                <div className="space-y-5">
                  <Field
                    label="Resume"
                    htmlFor="resume"
                    required
                    hint="PDF, DOC, or DOCX · 10 MB max"
                  >
                    <input
                      ref={fileInput}
                      id="resume"
                      type="file"
                      accept=".pdf,.doc,.docx"
                      className="sr-only"
                      onChange={(event) => chooseResume(event.target.files?.[0])}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => fileInput.current?.click()}
                      className={`mt-2 flex w-full items-center gap-4 rounded-2xl border border-dashed px-4 py-5 text-left transition ${
                        resume
                          ? "border-emerald-400/35 bg-emerald-400/[0.06]"
                          : "border-white/[0.14] bg-white/[0.025] hover:border-[#ff6a2c]/60 hover:bg-[#ff5a14]/[0.04]"
                      }`}
                    >
                      <span
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                          resume
                            ? "bg-emerald-400/10 text-emerald-300"
                            : "bg-white/[0.06] text-white/55"
                        }`}
                      >
                        {resume ? <Check size={20} /> : <UploadCloud size={20} />}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-bold text-white/85">
                          {resume ? resume.name : "Choose your resume"}
                        </span>
                        <span className="mt-1 block text-xs text-white/36">
                          {resume
                            ? `${(resume.size / 1024 / 1024).toFixed(2)} MB · click to replace`
                            : "Upload one file from your device"}
                        </span>
                      </span>
                    </button>
                  </Field>

                  <Field
                    label="One-minute intro video"
                    htmlFor="video-url"
                    required
                    hint="Loom, Drive, YouTube, or another public link"
                  >
                    <div className="relative">
                      <Video
                        size={16}
                        className="pointer-events-none absolute left-4 top-[26px] text-white/32"
                      />
                      <input
                        id="video-url"
                        type="url"
                        className={`${inputClass} pl-11`}
                        value={fields.videoUrl}
                        onChange={(event) => update("videoUrl", event.target.value)}
                        placeholder="https://loom.com/share/..."
                        maxLength={1000}
                        required
                      />
                    </div>
                    <div className="mt-3 rounded-xl border border-[#ff6a2c]/15 bg-[#ff5a14]/[0.055] px-4 py-3 text-xs leading-5 text-white/53">
                      Talk about <strong className="text-white/80">yourself</strong>, your{" "}
                      <strong className="text-white/80">experience</strong>, and{" "}
                      <strong className="text-white/80">why you want to join FitFo</strong>.
                      Keep the link accessible to anyone with the link.
                    </div>
                  </Field>
                </div>
              </FormSection>

              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/[0.08] bg-white/[0.025] p-4 text-sm leading-6 text-white/50">
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={(event) => setAgreed(event.target.checked)}
                  className="mt-1 h-4 w-4 shrink-0 accent-[#ff5a14]"
                  required
                />
                <span>
                  I confirm this application is my own and agree that the FitFo team
                  and its review tools may process these materials and contact me
                  about this role.
                </span>
              </label>

              {error ? (
                <p
                  role="alert"
                  className="rounded-xl border border-red-400/25 bg-red-500/10 px-4 py-3 text-sm text-red-200"
                >
                  {error}
                </p>
              ) : null}

              <div className="flex flex-col gap-4 border-t border-white/[0.07] pt-7 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs leading-5 text-white/32">
                  Submit by Thursday at 11:59 PM Eastern.
                  <br />We&apos;ll contact selected applicants by email.
                </p>
                <button
                  type="submit"
                  disabled={!valid || submitting}
                  className="group inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#ff5a14] px-6 text-sm font-black text-white shadow-[0_12px_36px_rgba(255,90,20,0.24)] transition hover:bg-[#ff6a2c] disabled:cursor-not-allowed disabled:opacity-35"
                >
                  {submitting ? "Submitting…" : "Submit application"}
                  {!submitting ? (
                    <ArrowRight
                      size={17}
                      className="transition group-hover:translate-x-0.5"
                    />
                  ) : null}
                </button>
              </div>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}

function FormSection({
  number,
  title,
  note,
  children,
}: {
  number: string;
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="mb-5 flex items-end justify-between gap-4 border-b border-white/[0.07] pb-3">
        <div className="flex items-center gap-3">
          <span className="font-mono text-[11px] text-[#ff6a2c]">{number}</span>
          <h3 className="text-lg font-black tracking-[-0.02em]">{title}</h3>
        </div>
        {note ? (
          <span className="text-right text-[10px] font-bold uppercase tracking-[0.12em] text-white/28">
            {note}
          </span>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function Field({
  label,
  htmlFor,
  required,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  required?: boolean;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={htmlFor} className="text-xs font-bold text-white/70">
          {label} {required ? <span className="text-[#ff6a2c]">*</span> : null}
        </label>
        {hint ? <span className="text-[10px] text-white/28">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}

function UrlField({
  id,
  label,
  icon,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  label: string;
  icon: ReactNode;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <Field label={label} htmlFor={id}>
      <div className="relative">
        <span className="pointer-events-none absolute left-4 top-[26px] text-white/32">
          {icon}
        </span>
        <input
          id={id}
          type="url"
          className={`${inputClass} pl-11`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          maxLength={1000}
        />
      </div>
    </Field>
  );
}

function Stat({ number, label }: { number: string; label: string }) {
  return (
    <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] px-4 py-4">
      <p className="font-mono text-lg font-bold text-white/85">{number}</p>
      <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.14em] text-white/28">
        {label}
      </p>
    </div>
  );
}

function Background() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      <div className="absolute -right-52 -top-72 h-[760px] w-[760px] rounded-full bg-[#ff5a14]/[0.11] blur-[140px]" />
      <div className="absolute -left-52 top-[55%] h-[600px] w-[600px] rounded-full bg-[#e14400]/[0.07] blur-[150px]" />
      <div
        className="absolute inset-0 opacity-[0.16]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,.055) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.055) 1px, transparent 1px)",
          backgroundSize: "54px 54px",
          maskImage: "linear-gradient(to bottom, black, transparent 72%)",
        }}
      />
    </div>
  );
}

function SuccessState({ email }: { email: string }) {
  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-[#070707] px-5 text-white">
      <Background />
      <div className="relative z-10 w-full max-w-lg rounded-[30px] border border-white/[0.09] bg-[#101010]/90 p-8 text-center shadow-2xl sm:p-12">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-400/10 text-emerald-300">
          <Check size={30} strokeWidth={2.5} />
        </div>
        <p className="mt-7 text-[10px] font-black uppercase tracking-[0.24em] text-[#ff6a2c]">
          Application received
        </p>
        <h1 className="mt-3 text-4xl font-black tracking-[-0.045em]">
          You&apos;re in the queue.
        </h1>
        <p className="mt-4 text-sm leading-6 text-white/50">
          We sent your application to the FitFo team for review. If we&apos;d like to
          move forward, we&apos;ll contact you at{" "}
          <span className="font-bold text-white/75">{email}</span>.
        </p>
        <div className="mt-7 flex items-center justify-center gap-2 text-xs text-white/35">
          <FileText size={14} /> Resume saved
          <span className="text-white/15">·</span>
          <Video size={14} /> Video linked
        </div>
        <Link
          href="/"
          className="mt-9 inline-flex items-center gap-2 rounded-xl border border-white/10 px-5 py-3 text-sm font-bold text-white/65 transition hover:border-white/20 hover:text-white"
        >
          Back to FitFo <ArrowRight size={15} />
        </Link>
      </div>
    </main>
  );
}

function ClosedState() {
  return (
    <div className="py-16 text-center sm:py-24">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-white/[0.05] text-white/45">
        <Clock3 size={24} />
      </div>
      <h2 className="mt-6 text-3xl font-black tracking-[-0.04em]">
        Applications are closed.
      </h2>
      <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-white/45">
        The developer application deadline was {deadlineLabel()}. Thanks to everyone
        who applied — our team is reviewing submissions now.
      </p>
      <Link
        href="/"
        className="mt-8 inline-flex items-center gap-2 text-sm font-bold text-[#ff7c42] hover:text-[#ff9a6e]"
      >
        Return to FitFo <ArrowRight size={15} />
      </Link>
    </div>
  );
}
