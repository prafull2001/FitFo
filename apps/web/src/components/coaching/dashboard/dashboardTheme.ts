/** Design tokens from FitFo Coach Dashboard.dc.html */
export const DASHBOARD = {
  accent: "#ff5a14",
  accentSoft: "#ff8a4c",
  accentMutedBg: "rgba(255,90,20,0.12)",
  accentTagBg: "rgba(255,90,20,0.14)",
  pageBg: "#000000",
  sidebarBg: "#0a0a0b",
  card: "#151517",
  cardAlt: "#101012",
  cardDeep: "#0d0d0e",
  elevated: "#1f1f22",
  border: "rgba(255,255,255,0.08)",
  borderSubtle: "rgba(255,255,255,0.05)",
  borderStrong: "rgba(255,255,255,0.1)",
  text: "#f5f5f4",
  textSecondary: "#a1a1aa",
  textMuted: "#71717a",
  textFaint: "#52525b",
  green: "#34d399",
  greenBg: "rgba(34,197,94,0.14)",
  blue: "#38bdf8",
  blueBg: "rgba(56,189,248,0.14)",
  yellow: "#fbbf24",
  yellowBg: "rgba(234,179,8,0.14)",
  red: "#f87171",
  redBg: "rgba(239,68,68,0.16)",
  gray: "#a1a1aa",
  grayBg: "rgba(255,255,255,0.07)",
  sidebarWidth: 224,
  topBarHeight: 60,
  drawerWidth: 460,
} as const;

export const dash = {
  page: "bg-black text-[#f5f5f4] font-[family-name:var(--font-sans)]",
  sidebar:
    "flex h-full w-[224px] shrink-0 flex-col border-r border-white/[0.08] bg-[#0a0a0b]",
  topBar:
    "relative z-40 flex h-[60px] shrink-0 items-center gap-3 border-b border-white/[0.08] bg-black/90 px-7 backdrop-blur-md",
  card: "rounded-xl border border-white/[0.08] bg-[#151517]",
  cardAlt: "rounded-xl border border-white/[0.08] bg-[#101012]",
  input:
    "h-[34px] rounded-[9px] border border-white/[0.08] bg-[#151517] px-3 text-[13px] text-[#f5f5f4] outline-none placeholder:text-[#71717a]",
  btnAccent:
    "inline-flex h-[34px] items-center justify-center rounded-[9px] bg-[#ff5a14] px-3.5 text-[13px] font-bold text-black hover:bg-[#ff6a2c]",
  btnGhost:
    "inline-flex items-center justify-center rounded-[9px] border border-white/10 bg-[#1f1f22] px-3.5 py-2 text-[13px] font-bold text-[#f5f5f4]",
  sectionLabel:
    "px-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#52525b]",
  navActive: "bg-[#1f1f22] font-bold text-[#f5f5f4]",
  navIdle: "font-medium text-[#8a8a93] hover:bg-white/[0.03]",
} as const;
