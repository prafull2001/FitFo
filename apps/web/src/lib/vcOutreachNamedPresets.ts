/** Paste-ready Apollo name-search lines: Name | Company | Title */

export type NamedTargetPreset = {
  id: string;
  label: string;
  lines: string;
};

const SLOW_TEAM = `Megan Lightcap | Slow Creator | Founder and Partner
Kevin Colleran | Slow Ventures | Managing Director
Sam Lessin | Slow Ventures | General Partner
Eddie DeDomenico | Slow Creator | Associate
Jack Raines | Slow Ventures | Associate`;

const SIGNALFIRE_INVESTMENT = `Chris Farmer | SignalFire | Partner & CEO
Chris Scoggins | SignalFire | Partner
Ellen Blix | SignalFire | Partner & Head of Investor Relations
Ilya Kirnos | SignalFire | Partner & CTO
Jonathan Lim | SignalFire | Partner
Mike Mangini | SignalFire | Partner
Sooah Cho | SignalFire | Partner
Tony Pezzullo | SignalFire | Partner
Ryan Wexler | SignalFire | Principal
Sahir Raoof | SignalFire | Principal
Varun Ramakrishnan | SignalFire | Principal
Josh Constine | SignalFire | Venture Partner
Taylor Barada | SignalFire | Venture Partner
Jim Stoneham | SignalFire | Operating Partner
Tawni Cranz | SignalFire | Operating Partner
Nir Polak | SignalFire | Board Partner
Aayush Sharma | SignalFire | Senior Associate
Jordan Clark | SignalFire | Senior Associate, Investor Relations`;

const SIGNALFIRE_FULL = `${SIGNALFIRE_INVESTMENT}
Andrew Reid | SignalFire | Director, GTM Recruiting
Asher Bantock | SignalFire | Head of Research
Emma Hanley | SignalFire | Success Operations Lead
Gana Rajasegaran | SignalFire | Director, Technical Talent
Ginny Curley | SignalFire | Talent Operations Manager
Heliya Sohrabi | SignalFire | Controller
Jasmine Tong | SignalFire | Operations Manager
Lauren Nguyen | SignalFire | Head of Marketing
Liana Renati | SignalFire | Office Coordinator
Libby Hadzima Perkins | SignalFire | General Counsel
Mario Espindola | SignalFire | Senior Director, Talent
Max Friedman | SignalFire | Principal Software Engineer
Michael Abramson | SignalFire | Senior Legal Counsel
Michelle Gandhi | SignalFire | Managing Director, Investor Relations
Mimi Do | SignalFire | Manager, Events
Mitchell Yee | SignalFire | Head of Events
Nik Shkrob | SignalFire | Principal Software Engineer
Rachelle Sisco | SignalFire | Assistant Controller
Sadasia McCutchen | SignalFire | Head of Ecosystem
Spencer Ackermann | SignalFire | CFO & CCO
Tina Wang | SignalFire | Senior Data Engineer
Trips Reddy | SignalFire | Head of Content`;

const SEVEN_SEVEN_SIX_INVESTMENT = `Alexis Ohanian | Seven Seven Six | General Partner, Founder
Katelin Holloway | Seven Seven Six | Founding Partner
Chris Vanzetta | Seven Seven Six | Partner`;

const SEVEN_SEVEN_SIX_FULL = `${SEVEN_SEVEN_SIX_INVESTMENT}
Harry Chiang | Seven Seven Six | Outcomes Manager
Marlon Primous | Seven Seven Six | Outcomes Associate
Brianna Zuniga | Seven Seven Six | Outcomes Analyst
Michael Cho | Seven Seven Six | Head of Finance & Compliance
Keny Nguyen | Seven Seven Six | Finance Manager
Elizabeth Gray | Seven Seven Six | Finance Manager
Asif Ahmed | Seven Seven Six | Lead Software/Design Engineer
Savanna Goodwin | Seven Seven Six | Operations Manager
Maggi Comeaux | Seven Seven Six | Head of Events & Administration
Nefitieri Moncur | Seven Seven Six | Executive Assistant to Alexis Ohanian
Sarah Boles | Seven Seven Six | Executive Assistant to Katelin Holloway
Ashraf Shemirani | Seven Seven Six | Executive Assistant to Alexis Ohanian`;

const FORERUNNER_INVESTMENT = `Kirsten Green | Forerunner Ventures | Founder, Managing Partner
Eurie Kim | Forerunner Ventures | Managing Partner
Nicole Johnson | Forerunner Ventures | Partner
Jason Bornstein | Forerunner Ventures | Partner, Head of Research
Fawzi Itani | Forerunner Ventures | Principal
Sam O'Donnell | Forerunner Ventures | Partner Associate
Tess Krensky | Forerunner Ventures | Partner Associate
Jennifer Mariska | Forerunner Ventures | Partner, COO`;

const FORERUNNER_FULL = `${FORERUNNER_INVESTMENT}
Kira McCroden | Forerunner Ventures | VP, Head of Marketing & Communications
Tandis Moeni | Forerunner Ventures | VP, Finance
Anthony Perez | Forerunner Ventures | VP, Finance
Alicia Prodromou | Forerunner Ventures | Executive Assistant`;

const LERER_HIPPEAU_INVESTMENT = `Ben Lerer | Lerer Hippeau | Managing Partner
Eric Hippeau | Lerer Hippeau | Managing Partner
Graham Brown | Lerer Hippeau | Managing Partner
Isabelle Phelps | Lerer Hippeau | Partner
Andrea Hippeau | Lerer Hippeau | Partner
Ron Zori | Lerer Hippeau | Venture Partner
Joe Medved | Lerer Hippeau | Partner, Fund Strategy
Stephanie Manning | Lerer Hippeau | Operating Partner
Will McKelvey | Lerer Hippeau | Principal
Madeleine Goldberg | Lerer Hippeau | Investor
Maurice Russo | Lerer Hippeau | Investor`;

const LERER_HIPPEAU_FULL = `${LERER_HIPPEAU_INVESTMENT}
Emily Libresco | Lerer Hippeau | Head of Marketing & Communications
Dan Rochkind | Lerer Hippeau | CFO
Max Wechter | Lerer Hippeau | Director of Strategy
Brigitte Bonebrake | Lerer Hippeau | Assistant Controller
Matt Hoff | Lerer Hippeau | Executive Assistant
Laura D'Amico | Lerer Hippeau | Executive Assistant
Ranim Selim | Lerer Hippeau | Executive Assistant
Megan Noble | Lerer Hippeau | Executive Assistant & Office Coordinator`;

const TIER1_INVESTMENT = `${SLOW_TEAM}
${SIGNALFIRE_INVESTMENT}
${SEVEN_SEVEN_SIX_INVESTMENT}
${FORERUNNER_INVESTMENT}
${LERER_HIPPEAU_INVESTMENT}`;

export const NAMED_TARGET_PRESETS: NamedTargetPreset[] = [
  { id: "slow", label: "Slow team", lines: SLOW_TEAM },
  { id: "signalfire_investment", label: "SignalFire · investment", lines: SIGNALFIRE_INVESTMENT },
  { id: "signalfire_full", label: "SignalFire · full team", lines: SIGNALFIRE_FULL },
  { id: "776_investment", label: "776 · investment", lines: SEVEN_SEVEN_SIX_INVESTMENT },
  { id: "776_full", label: "776 · full team", lines: SEVEN_SEVEN_SIX_FULL },
  { id: "forerunner_investment", label: "Forerunner · investment", lines: FORERUNNER_INVESTMENT },
  { id: "forerunner_full", label: "Forerunner · full team", lines: FORERUNNER_FULL },
  { id: "lerer_investment", label: "Lerer Hippeau · investment", lines: LERER_HIPPEAU_INVESTMENT },
  { id: "lerer_full", label: "Lerer Hippeau · full team", lines: LERER_HIPPEAU_FULL },
  {
    id: "tier1_investment",
    label: "Tier 1 + Forerunner + LH",
    lines: TIER1_INVESTMENT,
  },
];

export const DEFAULT_NAMED_TARGETS = NAMED_TARGET_PRESETS.find(
  (preset) => preset.id === "tier1_investment",
)!.lines;

export function mergeNamedTargetLines(existing: string, addition: string): string {
  const seen = new Set(
    existing
      .split("\n")
      .map((line) => line.trim().toLowerCase())
      .filter(Boolean),
  );
  const extra = addition
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !seen.has(line.toLowerCase()));
  if (!existing.trim()) {
    return addition.trim();
  }
  if (!extra.length) {
    return existing.trim();
  }
  return `${existing.trim()}\n${extra.join("\n")}`;
}

export function countNamedTargetLines(text: string): number {
  return text.split("\n").map((line) => line.trim()).filter(Boolean).length;
}
