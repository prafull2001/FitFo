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

/** Foundersuite enterprise/SaaS fund list (17 firms) — investment team only. */
const FOUNDERSUITE_SAAS_INVESTMENT = `Johan Kördel | Sound Bioventures | Managing Partner
Casper Breum | Sound Bioventures | Managing Partner
Bibhash Mukhopadhyay | Sound Bioventures | Partner
Jack Selby | Copper Sky Capital | Managing Director
Jason Pressman | Copper Sky Capital | Managing Director
Ashok Santhanam | Copper Sky Capital | Managing Director
Jessica Pacheco | Copper Sky Capital | Managing Director
Tyler Baldridge | Copper Sky Capital | Principal
Richard Lungen | HC9 Ventures | General Partner
Jon Gordon | HC9 Ventures | General Partner
Charlie Falcone | HC9 Ventures | General Partner
Helen Ciesielski | HC9 Ventures | Principal
David Gan | Inception Capital | Founding General Partner
John Fan | Inception Capital | Investment Partner
Felix Ke | Inception Capital | Head of Secondaries
Freddie Martignetti | Nava Ventures | Managing Partner
Cory Rellas | Nava Ventures | Managing Partner
Kevin Chenault | Nava Ventures | General Partner
Anthony Choe | Provenance | Founder & Managing Partner
Paula Sutter | Provenance | Partner
Anton Romash | Provenance | Partner
Bob Flynn | RBF Ventures | General Partner
Robbie Robinson | Pendulum Holdings | Co-Founder
D'Rita Robinson | Pendulum Holdings | Co-Founder
Kosha Shah | Pendulum Holdings | Managing Director
Chris Barbin | Tercera | CEO & Founder
Dan Lascell | Tercera | Partner
Lisa Burton | Tercera | Partner
Garrett Blank | Tercera | Partner
Michelle Swan | Tercera | Partner
Jeremy Lynch | Tercera | Capital Partner
Sumit Dhanuka | Ncubate Capital Partners | Co-Founder
Kamakshi Malhotra | Ncubate Capital Partners | Principal
Harsh Kr Dhanuka | Ncubate Capital Partners | Chief Investment Officer
Tom Miller | GreyBird Ventures | Founder & Managing Partner
Michael Devlin | GreyBird Ventures | Founder
G. Scott Gazelle | GreyBird Ventures | Co-Founder
Joe Colopy | Jurassic Capital | General Partner
Kevin Mosley | Jurassic Capital | General Partner
Chaz Felix | Jurassic Capital | Operating Partner
Prasanna Krishnamoorthy | Upekkha | Managing Partner
Shekar Nair | Upekkha | Managing Partner
Thiyagarajan Maruthavanan | Upekkha | Managing Partner
Gokul K S | Upekkha | Partner
Chris Garabedian | Xontogeny | Chairman & CEO
Fred Callori | Xontogeny | Senior Partner
Gianna Hoffman-Luca | Xontogeny | Partner
Jeff Booth | Ego Death Capital | Founding Partner
Nico Lechuga | Ego Death Capital | Founding Partner
Andi Pitt | Ego Death Capital | Founding Partner
Lyn Alden | Ego Death Capital | General Partner
Preston Pysh | Ego Death Capital | General Partner
David Hornik | Lobby Capital | General Partner
Eric Carlborg | Lobby Capital | General Partner
Buddy Arnheim | Lobby Capital | General Partner
Collin Wallace | Lobby Capital | General Partner
Gergely Szűcs | Valor Capital | CEO`;

const FOUNDERSUITE_SAAS_FULL = `${FOUNDERSUITE_SAAS_INVESTMENT}
Ester Sklarsky | Sound Bioventures | Principal
Avery Cannon | Copper Sky Capital | Chief Financial Officer
Tony Wells | Copper Sky Capital | Venture Partner
Jacob Mullins | Copper Sky Capital | Venture Partner
Hayley Hovious | HC9 Ventures | Head of Network and Community
Michael Kaushansky | HC9 Ventures | Head of Growth and Strategy
Rollins Stallworth III | Nava Ventures | Partner
Tiantian Fang | Nava Ventures | Principal
Chris Cross | Nava Ventures | Partner
Laura Roias | Nava Ventures | Partner
Mary Claire Bass | Provenance | Vice President
Shawnt Karakozian | Provenance | Vice President
Kirsten Prost | Tercera | Vice President
Philip Gronstedt | Tercera | Vice President
Atul Jalota | Ncubate Capital Partners | Group CFO
Vinod Abrol | Ncubate Capital Partners | Head of Private Investment Operations
Adam Zawati | Jurassic Capital | Analyst
Tanuka | Upekkha | Head, Program & Community
Fahad | Upekkha | Head, Investor Relations & Seed Funding
Bhavya | Upekkha | Manager, Investments
Takeru Furuya | Xontogeny | Principal
Adam Gebner | Ego Death Capital | Associate
Selina Tobaccowala | Lobby Capital | Venture Partner
Kevin Johnson | Lobby Capital | Venture Partner
Howard Hartenbaum | Lobby Capital | Venture Partner
Candice Faktor | Lobby Capital | Venture Partner`;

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
  {
    id: "foundersuite_saas_investment",
    label: "Foundersuite SaaS · investment",
    lines: FOUNDERSUITE_SAAS_INVESTMENT,
  },
  {
    id: "foundersuite_saas_full",
    label: "Foundersuite SaaS · full team",
    lines: FOUNDERSUITE_SAAS_FULL,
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
