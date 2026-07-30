import type { Metadata } from "next";

// Linked from the site footer. `robots: noindex` keeps it out of search results
// even if a crawler finds the URL. Used to confirm team identity for vendors
// (e.g. Twilio) who need a public link to verify a requester acts for Fitfo.
export const metadata: Metadata = {
  title: "Team",
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

const TEAM = [
  {
    name: "Nirvaan Nagaldinne",
    role: "CEO",
    bio: "Leads product and company direction.",
  },
  {
    name: "Arjun Kulkarni",
    role: "CTO",
    bio: "Leads engineering and technical architecture.",
  },
  {
    name: "Rohan Kulkarni",
    role: "CIO",
    bio: "Leads infrastructure and information systems.",
  },
  {
    name: "Vivaan Shahani",
    role: "COO",
    bio: "Leads operations and business execution.",
  },
  {
    name: "Jacob Oestreicher",
    role: "Chief Coaching Officer",
    bio: "Leads coaching programs and creator partnerships.",
  },
  {
    name: "Nuno",
    role: "Chief Brand Officer",
    bio: "Leads brand growth and creator community.",
  },
  {
    name: "Ethan Wolk",
    role: "Chief GTM Officer",
    bio: "Leads go-to-market strategy and growth.",
  },
  {
    name: "Onkare Gore",
    role: "CMO & Head of Media",
    bio: "Leads marketing, media production, and content.",
  },
];

export default function TeamOfFitfoPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] px-5 py-20">
      <div className="w-full max-w-sm">
        <h1
          className="text-center text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          The Fitfo Team
        </h1>
        <p className="mt-1 text-center text-[12px] text-[var(--text-muted)]">
          FitFo is managed by Vaayu Athletics Inc
        </p>

        <div className="mt-8 divide-y divide-[var(--border-soft)] rounded-2xl border border-[var(--border-soft)] bg-[var(--surface)]">
          {TEAM.map((member) => (
            <div key={member.name} className="p-5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                  {member.name}
                </span>
                <span className="text-[12px] font-medium text-[var(--primary-bright)]">
                  {member.role}
                </span>
              </div>
              <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                {member.bio}
              </p>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
