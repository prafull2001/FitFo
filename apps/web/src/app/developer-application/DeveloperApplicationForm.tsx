"use client";

import Image from "next/image";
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
import * as tus from "tus-js-client";

import { SiteFullLogo } from "@/components/site/SiteFullLogo";

// Keep the public deadline aligned with the API's server-side enforcement.
const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(
  /\/$/,
  "",
);
const DEADLINE = new Date(
  process.env.NEXT_PUBLIC_DEVELOPER_APPLICATION_DEADLINE ||
    "2026-07-24T23:59:00-04:00",
);
const MAX_RESUME_BYTES = 10 * 1024 * 1024;
const CONFIGURED_MAX_VIDEO_BYTES = Number(
  process.env.NEXT_PUBLIC_DEVELOPER_APPLICATION_VIDEO_MAX_BYTES ||
    50 * 1024 * 1024,
);
const MAX_VIDEO_BYTES =
  Number.isFinite(CONFIGURED_MAX_VIDEO_BYTES) && CONFIGURED_MAX_VIDEO_BYTES > 0
    ? Math.min(CONFIGURED_MAX_VIDEO_BYTES, 1024 * 1024 * 1024)
    : 50 * 1024 * 1024;
const VIDEO_CONTENT_TYPES: Record<string, string> = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  m4v: "video/x-m4v",
  webm: "video/webm",
  avi: "video/x-msvideo",
  mpeg: "video/mpeg",
  mpg: "video/mpeg",
  "3gp": "video/3gpp",
};
const VIDEO_EXTENSIONS = Object.keys(VIDEO_CONTENT_TYPES);
const VIDEO_UPLOAD_OPTIONAL_WARNING =
  "Your application and resume are saved. The optional video did not finish uploading, so you do not need to submit again. You can send the team a public video link separately if you want.";
const inputClass =
  "mt-2 w-full rounded-xl border border-white/[0.09] bg-white/[0.045] px-4 py-3.5 text-[15px] text-white outline-none transition placeholder:text-white/28 hover:border-white/[0.16] focus:border-[#ff6a2c] focus:bg-white/[0.065] focus:ring-4 focus:ring-[#ff5a14]/10";

type Fields = {
  fullName: string;
  email: string;
  phone: string;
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
  phone: "",
  age: "",
  school: "",
  githubUrl: "",
  portfolioUrl: "",
  linkedinUrl: "",
  instagramUrl: "",
  videoUrl: "",
};

type VideoUploadTicket = {
  token: string;
  endpoint: string;
  bucket: string;
  path: string;
  max_bytes: number;
};

function fileSizeLabel(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function videoContentType(file: File): string {
  const suffix = file.name.toLowerCase().split(".").pop() || "";
  return file.type || VIDEO_CONTENT_TYPES[suffix] || "video/mp4";
}

function uploadVideoResumable(
  file: File,
  ticket: VideoUploadTicket,
  onProgress: (percent: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const upload = new tus.Upload(file, {
      endpoint: ticket.endpoint,
      retryDelays: [0, 3_000, 5_000, 10_000, 20_000],
      headers: { "x-signature": ticket.token },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      chunkSize: 6 * 1024 * 1024,
      metadata: {
        bucketName: ticket.bucket,
        objectName: ticket.path,
        contentType: videoContentType(file),
        cacheControl: "3600",
      },
      onError: reject,
      onProgress: (uploaded, total) => {
        onProgress(total > 0 ? Math.round((uploaded / total) * 100) : 0);
      },
      onSuccess: () => resolve(),
    });

    void upload.findPreviousUploads().then((previous) => {
      if (previous.length) upload.resumeFromPreviousUpload(previous[0]);
      upload.start();
    }, reject);
  });
}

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
  const [started, setStarted] = useState(false);
  const [fields, setFields] = useState<Fields>(INITIAL_FIELDS);
  const [resume, setResume] = useState<File | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [pendingVideoUpload, setPendingVideoUpload] = useState<{
    id: string;
    ticket: VideoUploadTicket;
  } | null>(null);
  const [videoProgress, setVideoProgress] = useState(0);
  const [videoTransferComplete, setVideoTransferComplete] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [videoSaved, setVideoSaved] = useState(false);
  const [videoWarning, setVideoWarning] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const closed = Date.now() > DEADLINE.getTime();

  const update = (key: keyof Fields, value: string) => {
    setFields((current) => ({ ...current, [key]: value }));
  };

  const valid = useMemo(() => {
    const age = Number(fields.age);
    return (
      fields.fullName.trim().length > 0 &&
      /\S+@\S+\.\S+/.test(fields.email.trim()) &&
      fields.phone.replace(/\D/g, "").length >= 7 &&
      Number.isInteger(age) &&
      age >= 13 &&
      age <= 100 &&
      fields.school.trim().length > 0 &&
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

  const chooseVideo = (file?: File) => {
    if (pendingVideoUpload) return;
    setError(null);
    setVideoProgress(0);
    setVideoTransferComplete(false);
    if (!file) {
      setVideoFile(null);
      return;
    }
    const suffix = file.name.toLowerCase().split(".").pop();
    if (!suffix || !VIDEO_EXTENSIONS.includes(suffix)) {
      setVideoFile(null);
      setError("Upload an MP4, MOV, M4V, WebM, AVI, MPEG, or 3GP video.");
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      setVideoFile(null);
      setError(
        "This video is over the current 50 MB upload limit. Upload it to YouTube, Loom, Google Drive, or Dropbox and paste a public link below.",
      );
      return;
    }
    setVideoFile(file);
    update("videoUrl", "");
  };

  const finishVideoUpload = async (
    id: string,
    ticket: VideoUploadTicket,
    file: File,
    skipTransfer = false,
  ) => {
    if (!skipTransfer) {
      await uploadVideoResumable(file, ticket, setVideoProgress);
      setVideoTransferComplete(true);
    }
    const completion = await fetch(
      `${API_BASE}/feedback/developer-application/${id}/video-complete`,
      { method: "POST" },
    );
    if (!completion.ok) {
      const payload = await completion.json().catch(() => null);
      throw new Error(
        payload?.detail || "The video uploaded, but we couldn't verify it. Retry once.",
      );
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!valid || !resume || submitting) return;

    setSubmitting(true);
    setError(null);
    if (pendingVideoUpload && videoFile) {
      try {
        await finishVideoUpload(
          pendingVideoUpload.id,
          pendingVideoUpload.ticket,
          videoFile,
          videoTransferComplete,
        );
        setVideoSaved(true);
        setDone(true);
        window.scrollTo({ top: 0, behavior: "smooth" });
      } catch {
        setVideoWarning(VIDEO_UPLOAD_OPTIONAL_WARNING);
        setDone(true);
        window.scrollTo({ top: 0, behavior: "smooth" });
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const body = new FormData();
    body.set("full_name", fields.fullName.trim());
    body.set("email", fields.email.trim());
    body.set("phone", fields.phone.trim());
    body.set("age", fields.age);
    body.set("school", fields.school.trim());
    body.set("github_url", fields.githubUrl.trim());
    body.set("portfolio_url", fields.portfolioUrl.trim());
    body.set("linkedin_url", fields.linkedinUrl.trim());
    body.set("instagram_url", fields.instagramUrl.trim());
    body.set("video_url", videoFile ? "" : fields.videoUrl.trim());
    if (videoFile) {
      body.set("video_filename", videoFile.name);
      body.set("video_content_type", videoContentType(videoFile));
      body.set("video_size_bytes", String(videoFile.size));
    }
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
      const payload = await response.json();
      setVideoSaved(
        Boolean(
          fields.videoUrl.trim() ||
            payload.video_link_saved ||
            payload.video_already_uploaded,
        ),
      );
      if (videoFile && !payload.video_already_uploaded) {
        const ticket = payload.video_upload as VideoUploadTicket | undefined;
        if (!ticket) {
          if (!payload.video_link_saved) {
            setVideoWarning(VIDEO_UPLOAD_OPTIONAL_WARNING);
          }
        } else {
          const pending = { id: String(payload.id), ticket };
          setPendingVideoUpload(pending);
          try {
            await finishVideoUpload(pending.id, pending.ticket, videoFile);
            setVideoSaved(true);
          } catch {
            setVideoWarning(VIDEO_UPLOAD_OPTIONAL_WARNING);
          }
        }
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

  if (done) {
    return (
      <SuccessState
        email={fields.email}
        videoSaved={videoSaved}
        videoWarning={videoWarning}
      />
    );
  }
  if (!started) {
    return (
      <OverviewScreen
        closed={closed}
        onBegin={() => {
          setStarted(true);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />
    );
  }

  return (
    <main className="relative min-h-dvh overflow-hidden bg-[#070707] text-white">
      <Background />

      <header className="relative z-10 mx-auto flex w-full max-w-[1240px] items-center justify-between px-5 py-5 sm:px-8 lg:px-10">
        <Link href="/" aria-label="FitFo home">
          <SiteFullLogo className="h-9 w-auto sm:h-10" priority />
        </Link>
        <div className="flex items-center gap-2 rounded-full border border-white/[0.09] bg-black/40 px-3 py-2 text-[11px] font-bold uppercase tracking-[0.16em] text-white/55 backdrop-blur-xl">
          <span className="h-1.5 w-1.5 rounded-full bg-[#ff5a14] shadow-[0_0_12px_#ff5a14]" />
          Application 02 / 02
        </div>
      </header>

      <div className="relative z-10 mx-auto grid w-full max-w-[1240px] gap-12 px-5 pb-24 pt-8 sm:px-8 lg:grid-cols-[0.82fr_1.18fr] lg:gap-16 lg:px-10 lg:pt-16">
        <aside className="lg:sticky lg:top-12 lg:self-start">
          <button
            type="button"
            disabled={submitting}
            onClick={() => {
              setStarted(false);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            className="mb-5 flex w-fit items-center gap-2 text-xs font-bold text-white/42 transition hover:text-white/75 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ArrowRight size={14} className="rotate-180" /> Back to role overview
          </button>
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
            <Stat number="01:00" label="Recommended video" />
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
                  optional, but heavily recommended. They help us understand your work.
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
                  <Field label="Phone number" htmlFor="phone" required>
                    <input
                      id="phone"
                      type="tel"
                      className={inputClass}
                      value={fields.phone}
                      onChange={(event) => update("phone", event.target.value)}
                      placeholder="+1 555 123 4567"
                      autoComplete="tel"
                      maxLength={60}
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
                  <div className="sm:col-span-2">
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
                </div>
              </FormSection>

              <FormSection
                number="02"
                title="Your work online"
                note={
                  <>
                    Optional ·{" "}
                    <span className="text-[#ff7c42]">Heavily recommended</span>
                  </>
                }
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
                    htmlFor="video-file"
                    hint={
                      <>
                        Optional ·{" "}
                        <span className="text-[#ff7c42]">Recommended</span>
                      </>
                    }
                  >
                    <input
                      ref={videoInput}
                      id="video-file"
                      type="file"
                      accept="video/*,.m4v,.avi,.mpeg,.mpg,.3gp"
                      className="sr-only"
                      onChange={(event) => chooseVideo(event.target.files?.[0])}
                    />
                    <button
                      type="button"
                      disabled={Boolean(pendingVideoUpload)}
                      onClick={() => videoInput.current?.click()}
                      className={`mt-2 flex w-full items-center gap-4 rounded-2xl border border-dashed px-4 py-5 text-left transition disabled:cursor-not-allowed ${
                        videoFile
                          ? "border-emerald-400/35 bg-emerald-400/[0.06]"
                          : "border-white/[0.14] bg-white/[0.025] hover:border-[#ff6a2c]/60 hover:bg-[#ff5a14]/[0.04]"
                      }`}
                    >
                      <span
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                          videoFile
                            ? "bg-emerald-400/10 text-emerald-300"
                            : "bg-white/[0.06] text-white/55"
                        }`}
                      >
                        {videoFile ? <Check size={20} /> : <Video size={20} />}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-bold text-white/85">
                          {videoFile ? videoFile.name : "Upload your intro video"}
                        </span>
                        <span className="mt-1 block text-xs text-white/36">
                          {videoFile
                            ? `${fileSizeLabel(videoFile.size)} · ${
                                pendingVideoUpload
                                  ? "upload ready to retry"
                                  : "click to replace"
                              }`
                            : "Up to 50 MB · use a public link for larger videos"}
                        </span>
                      </span>
                    </button>

                    {videoFile && (submitting || videoProgress > 0) ? (
                      <div className="mt-3">
                        <div className="mb-1.5 flex justify-between text-[10px] font-bold uppercase tracking-wide text-white/36">
                          <span>
                            {videoProgress >= 100
                              ? "Verifying upload"
                              : "Uploading directly to secure storage"}
                          </span>
                          <span>{videoProgress}%</span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
                          <div
                            className="h-full rounded-full bg-[#ff5a14] transition-[width] duration-300"
                            style={{ width: `${videoProgress}%` }}
                          />
                        </div>
                      </div>
                    ) : null}

                    <div className="relative my-4">
                      <VideoPersonalityCallout className="absolute right-[calc(100%+3.5rem)] top-1/2 z-20 hidden w-[min(380px,34vw)] -translate-y-1/2 lg:block" />
                      <div className="flex items-center gap-3">
                        <span className="h-px flex-1 bg-white/[0.07]" />
                        <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/25">
                          or use a link
                        </span>
                        <span className="h-px flex-1 bg-white/[0.07]" />
                      </div>
                    </div>
                    <div className="relative">
                      <Video
                        size={16}
                        className="pointer-events-none absolute left-4 top-[18px] text-white/32"
                      />
                      <input
                        id="video-url"
                        type="url"
                        className={`${inputClass} mt-0 pl-11`}
                        value={fields.videoUrl}
                        onChange={(event) => {
                          update("videoUrl", event.target.value);
                          if (event.target.value) setVideoFile(null);
                        }}
                        placeholder="https://loom.com/share/..."
                        maxLength={1000}
                        disabled={Boolean(pendingVideoUpload)}
                      />
                    </div>
                    <VideoPersonalityCallout
                      showPointer={false}
                      className="mt-4 lg:hidden"
                    />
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
                  Submit by Friday at 11:59 PM Eastern.
                  <br />We&apos;ll contact selected applicants by email.
                </p>
                <button
                  type="submit"
                  disabled={!valid || submitting}
                  className="group inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#ff5a14] px-6 text-sm font-black text-white shadow-[0_12px_36px_rgba(255,90,20,0.24)] transition hover:bg-[#ff6a2c] disabled:cursor-not-allowed disabled:opacity-35"
                >
                  {submitting
                    ? videoFile
                      ? videoProgress > 0
                        ? `Uploading video · ${videoProgress}%`
                        : "Saving application…"
                      : "Submitting…"
                    : pendingVideoUpload
                      ? "Retry video upload"
                      : "Submit application"}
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

const CREATOR_PARTNERS = [
  {
    name: "Jacob",
    handle: "@jacoboestreichercoaching",
    followers: "2M+ followers",
    image: "/assets/team/jacob.jpg",
  },
  {
    name: "Nuno",
    handle: "@nunoliftz",
    followers: "600K+ followers",
    image: "/assets/team/nuno.png",
  },
  {
    name: "Jesse",
    handle: "@jesse_wilson7",
    followers: "600K+ followers",
    image: "/assets/team/jesse.jpg",
  },
];

const TECH_STACK = [
  "TypeScript",
  "React",
  "Next.js",
  "React Native",
  "Expo",
  "Python",
  "FastAPI",
  "Postgres",
  "Supabase",
  "OpenAI",
  "Redis",
  "Stripe",
];

function OverviewScreen({
  closed,
  onBegin,
}: {
  closed: boolean;
  onBegin: () => void;
}) {
  return (
    <main className="relative min-h-dvh overflow-hidden bg-[#070707] text-white">
      <Background />

      <header className="relative z-10 mx-auto flex w-full max-w-[1240px] items-center justify-between px-5 py-5 sm:px-8 lg:px-10">
        <Link href="/" aria-label="FitFo home">
          <SiteFullLogo className="h-9 w-auto sm:h-10" priority />
        </Link>
        <div className="flex items-center gap-2 rounded-full border border-white/[0.09] bg-black/40 px-3 py-2 text-[11px] font-bold uppercase tracking-[0.16em] text-white/55 backdrop-blur-xl">
          <span className="h-1.5 w-1.5 rounded-full bg-[#ff5a14] shadow-[0_0_12px_#ff5a14]" />
          Role overview 01 / 02
        </div>
      </header>

      <div className="relative z-10 mx-auto w-full max-w-[1240px] px-5 pb-24 pt-8 sm:px-8 lg:px-10 lg:pt-14">
        <section className="grid items-end gap-10 lg:grid-cols-[1.15fr_0.85fr] lg:gap-16">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[#ff6a2c]/25 bg-[#ff5a14]/10 px-3 py-2 text-xs font-bold text-[#ff9a6e]">
              <Clock3 size={14} /> Due {deadlineLabel()}
            </div>
            <p className="mt-8 text-[11px] font-black uppercase tracking-[0.22em] text-white/35">
              Join the FitFo engineering team
            </p>
            <h1 className="mt-4 max-w-[820px] text-[clamp(3.3rem,7.6vw,7rem)] font-black leading-[0.86] tracking-[-0.07em]">
              Build the future of <span className="text-[#ff5a14]">coaching.</span>
            </h1>
            <p className="mt-7 max-w-2xl text-base leading-7 text-white/58 sm:text-xl sm:leading-8">
              FitFo gives creators the systems to turn their audience into a scalable
              coaching business. We are starting in fitness, then taking the model into
              new creator led verticals.
            </p>
            <button
              type="button"
              disabled={closed}
              onClick={() =>
                document.getElementById("begin-application")?.scrollIntoView({
                  behavior: "smooth",
                  block: "center",
                })
              }
              className="group mt-7 inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#ff6a2c]/35 bg-[#ff5a14]/10 px-5 text-sm font-black text-[#ff9a6e] transition hover:border-[#ff6a2c]/65 hover:bg-[#ff5a14]/15 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              {closed ? "Applications closed" : "Skip to begin application"}
              {!closed ? (
                <ArrowRight
                  size={16}
                  className="rotate-90 transition group-hover:translate-y-0.5"
                />
              ) : null}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <GrowthStat value="27K+" label="Users" />
            <GrowthStat value="$200K+" label="ARR" />
            <GrowthStat value="8" label="Weeks post launch" />
            <GrowthStat value="$500K" label="Angel funded" />
            <div className="col-span-2">
              <GrowthStat value="$500K+" label="Soft closed" />
            </div>
          </div>
        </section>

        <section className="mt-16 overflow-hidden rounded-[30px] border border-white/[0.09] bg-[#101010]/90 shadow-2xl shadow-black/40 lg:mt-24">
          <div className="grid lg:grid-cols-[0.95fr_1.05fr]">
            <div className="border-b border-white/[0.08] p-6 sm:p-9 lg:border-b-0 lg:border-r lg:p-12">
              <p className="text-[11px] font-black uppercase tracking-[0.2em] text-[#ff7c42]">
                What we are building
              </p>
              <h2 className="mt-4 text-3xl font-black leading-tight tracking-[-0.045em] sm:text-5xl">
                Agentic systems that let great coaches scale.
              </h2>
              <p className="mt-6 text-sm leading-7 text-white/52 sm:text-base">
                Our goal is to use agentic systems to help creators grow their coaching
                businesses without losing the personal experience that makes their
                coaching valuable. Product, automation, communication, programming, and
                operations should work together as one intelligent system.
              </p>
              <p className="mt-4 text-sm leading-7 text-white/52 sm:text-base">
                Fitness is our starting point. The larger opportunity is a platform that
                can power expert led businesses across many verticals.
              </p>
            </div>

            <div className="p-6 sm:p-9 lg:p-12">
              <p className="text-[11px] font-black uppercase tracking-[0.2em] text-white/35">
                Work with top fitness creators
              </p>
              <div className="mt-6 grid gap-3 sm:grid-cols-3">
                {CREATOR_PARTNERS.map((creator) => (
                  <div
                    key={creator.name}
                    className="group relative min-h-64 overflow-hidden rounded-2xl border border-white/[0.09] bg-white/[0.03]"
                  >
                    <Image
                      src={creator.image}
                      alt={`${creator.name}, FitFo fitness creator`}
                      fill
                      loading={creator.name === "Jacob" ? "eager" : "lazy"}
                      sizes="(max-width: 640px) 100vw, 220px"
                      className="object-cover object-top transition duration-500 group-hover:scale-[1.03]"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black via-black/10 to-transparent" />
                    <div className="absolute inset-x-0 bottom-0 p-4">
                      <div className="flex items-end justify-between gap-2">
                        <p className="text-lg font-black">{creator.name}</p>
                        <p className="pb-0.5 text-[9px] font-black uppercase tracking-[0.08em] text-[#ff8a57]">
                          {creator.followers}
                        </p>
                      </div>
                      <p className="mt-0.5 truncate text-[10px] text-white/48">
                        {creator.handle}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
              <p className="mt-5 text-sm font-bold text-white/42">
                Jacob, Nuno, Jesse, and more creators to come.
              </p>
            </div>
          </div>
        </section>

        <section className="mt-5 grid gap-5 lg:grid-cols-[1.05fr_0.95fr]">
          <div className="rounded-[28px] border border-white/[0.09] bg-[#101010]/90 p-6 sm:p-9 lg:p-10">
            <p className="text-[11px] font-black uppercase tracking-[0.2em] text-[#ff7c42]">
              What we are looking for
            </p>
            <h2 className="mt-4 text-3xl font-black tracking-[-0.04em]">
              Startup energy with real ownership.
            </h2>
            <div className="mt-7 grid gap-3 sm:grid-cols-2">
              {[
                "Fast moving and startup minded",
                "Works well with a close team",
                "Ships, learns, and takes ownership",
                "Communicates clearly and takes feedback",
                "Has several focused hours to contribute every day",
                "Can join calls and move quickly when needed",
              ].map((trait) => (
                <div
                  key={trait}
                  className="flex items-start gap-3 rounded-xl border border-white/[0.07] bg-white/[0.025] p-4 text-sm leading-5 text-white/62"
                >
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#ff5a14]/12 text-[#ff8a57]">
                    <Check size={12} strokeWidth={3} />
                  </span>
                  {trait}
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-[28px] border border-white/[0.09] bg-[#101010]/90 p-6 sm:p-9 lg:p-10">
            <p className="text-[11px] font-black uppercase tracking-[0.2em] text-[#ff7c42]">
              Our stack
            </p>
            <h2 className="mt-4 text-3xl font-black tracking-[-0.04em]">
              Modern tools. Production problems.
            </h2>
            <p className="mt-4 text-sm leading-6 text-white/48">
              You do not need to know every tool on day one. You should be able to learn
              fast, work across the stack, and use AI as a serious engineering tool.
            </p>
            <div className="mt-7 flex flex-wrap gap-2">
              {TECH_STACK.map((technology) => (
                <span
                  key={technology}
                  className="rounded-lg border border-white/[0.09] bg-white/[0.04] px-3 py-2 font-mono text-[11px] font-bold text-white/62"
                >
                  {technology}
                </span>
              ))}
            </div>
          </div>
        </section>

        <section
          id="begin-application"
          className="mt-5 flex scroll-mt-6 flex-col gap-6 rounded-[28px] border border-[#ff6a2c]/25 bg-[#ff5a14]/[0.08] p-6 sm:flex-row sm:items-center sm:justify-between sm:p-9 lg:p-10"
        >
          <div>
            <p className="text-[11px] font-black uppercase tracking-[0.2em] text-[#ff9a6e]">
              Developer application
            </p>
            <h2 className="mt-2 text-2xl font-black tracking-[-0.035em] sm:text-3xl">
              Ready to build with us?
            </h2>
            <p className="mt-2 text-sm text-white/48">
              A resume is required. A one minute introduction video is recommended.
            </p>
          </div>
          <button
            type="button"
            onClick={onBegin}
            disabled={closed}
            className="group inline-flex min-h-14 shrink-0 items-center justify-center gap-3 rounded-xl bg-[#ff5a14] px-7 text-sm font-black text-white shadow-[0_12px_36px_rgba(255,90,20,0.25)] transition hover:bg-[#ff6a2c] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {closed ? "Applications closed" : "Begin application"}
            {!closed ? (
              <ArrowRight
                size={17}
                className="transition group-hover:translate-x-0.5"
              />
            ) : null}
          </button>
        </section>
      </div>
    </main>
  );
}

function GrowthStat({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-2xl border border-white/[0.09] bg-[#101010]/85 p-5 sm:p-6">
      <p className="font-mono text-2xl font-black tracking-[-0.04em] text-white sm:text-3xl">
        {value}
      </p>
      <p className="mt-2 text-[10px] font-bold uppercase tracking-[0.15em] text-white/32">
        {label}
      </p>
    </div>
  );
}

function VideoPersonalityCallout({
  className = "",
  showPointer = true,
}: {
  className?: string;
  showPointer?: boolean;
}) {
  return (
    <div
      role="note"
      className={`rounded-2xl border border-[#ff6a2c]/25 bg-[#1a100d] px-5 py-5 shadow-[0_18px_50px_rgba(0,0,0,0.3)] ${className}`}
    >
      {showPointer ? (
        <span
          aria-hidden
          className="absolute right-[-9px] top-1/2 h-4 w-4 -translate-y-1/2 rotate-45 border-r border-t border-[#ff6a2c]/25 bg-[#1a100d]"
        />
      ) : null}
      <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.18em] text-[#ff7c42]">
        <Video size={14} /> For your intro video
      </div>
      <p className="mt-3 text-sm font-bold leading-6 text-white/76">
        Don&apos;t stress it. Act like yourself. Be funny if that&apos;s you. We just want
        to understand what kind of person you are and how you interact with people.
      </p>
      <p className="mt-3 text-xs leading-5 text-white/42">
        In one minute, tell us about yourself, your experience, and why you want to
        join FitFo.
      </p>
    </div>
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
  note?: ReactNode;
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
  hint?: ReactNode;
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

function SuccessState({
  email,
  videoSaved,
  videoWarning,
}: {
  email: string;
  videoSaved: boolean;
  videoWarning: string | null;
}) {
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
        {videoWarning ? (
          <p className="mt-5 rounded-xl border border-[#ff6a2c]/25 bg-[#ff5a14]/[0.08] px-4 py-3 text-left text-xs leading-5 text-[#ffb08d]">
            {videoWarning}
          </p>
        ) : null}
        <div className="mt-7 flex items-center justify-center gap-2 text-xs text-white/35">
          <FileText size={14} /> Resume saved
          {videoSaved ? (
            <>
              <span className="text-white/15">·</span>
              <Video size={14} /> Video saved
            </>
          ) : null}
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
        who applied. Our team is reviewing submissions now.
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
