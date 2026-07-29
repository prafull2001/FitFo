/** Design tokens from FitFo Coach Dashboard.dc.html */
export const DASHBOARD = {
  accent: "#ff5a14",
  accentSoft: "#ff8a4c",
  accentMutedBg: "rgba(255,90,20,0.12)",
  accentTagBg: "rgba(255,90,20,0.14)",
  pageBg: "#080808",
  sidebarBg: "#0e0e0f",
  card: "#171717",
  cardAlt: "#111112",
  cardDeep: "#0d0d0e",
  elevated: "#222224",
  border: "rgba(255,255,255,0.14)",
  borderSubtle: "rgba(255,255,255,0.09)",
  borderStrong: "rgba(255,255,255,0.2)",
  text: "#f5f5f4",
  textSecondary: "#c2c2ca",
  textMuted: "#b0b0b9",
  textFaint: "#9c9ca6",
  green: "#34d399",
  greenBg: "rgba(34,197,94,0.14)",
  blue: "#38bdf8",
  blueBg: "rgba(56,189,248,0.14)",
  yellow: "#fbbf24",
  yellowBg: "rgba(234,179,8,0.14)",
  red: "#f87171",
  redBg: "rgba(239,68,68,0.16)",
  gray: "#b0b0b9",
  grayBg: "rgba(255,255,255,0.07)",
  sidebarWidth: 272,
  topBarHeight: 72,
  drawerWidth: 460,
} as const;

export const dash = {
  page: "bg-[#080808] text-[#f5f5f4] font-[family-name:var(--font-sans)]",
  sidebar:
    "flex h-full w-[min(88vw,360px)] shrink-0 flex-col border-r border-white/[0.1] bg-[#0e0e0f] xl:w-[272px]",
  topBar:
    "relative z-40 flex h-[72px] shrink-0 items-center gap-3 border-b border-white/[0.1] bg-[#080808]/90 px-4 backdrop-blur-md sm:px-6 xl:px-8",
  card: "rounded-2xl border border-white/[0.12] bg-[#171717]",
  cardAlt: "rounded-2xl border border-white/[0.12] bg-[#111112]",
  input:
    "h-[34px] rounded-[9px] border border-white/[0.12] bg-[#151517] px-3 text-[13px] text-[#f5f5f4] outline-none transition placeholder:text-[#9c9ca6] focus:border-[#ff5a14]/70 focus:ring-2 focus:ring-[#ff5a14]/20",
  btnAccent:
    "inline-flex h-[34px] items-center justify-center rounded-[9px] bg-[#ff5a14] px-3.5 text-[13px] font-bold text-black transition hover:bg-[#ff6a2c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/70",
  btnGhost:
    "inline-flex items-center justify-center rounded-[9px] border border-white/[0.18] bg-[#1f1f22] px-3.5 py-2 text-[13px] font-bold text-[#f5f5f4] transition hover:bg-white/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/60",
  sectionLabel:
    "px-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#9c9ca6]",
  navActive: "bg-[#1f1f22] font-bold text-[#f5f5f4]",
  navIdle: "font-medium text-[#b0b0b9] hover:bg-white/[0.05] hover:text-[#f5f5f4]",
} as const;
