"""FitFo raise priority targets — tier-1/2 funds and strategic operator angels."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

# Partner/GP titles for VC funds.
FUND_PERSON_TITLES = [
    "Partner",
    "General Partner",
    "Managing Partner",
    "Principal",
    "Investor",
    "Managing Director",
]

FUND_PERSON_SENIORITIES = ["partner", "c_suite", "vp", "director"]

# Operator angels at strategic companies.
ANGEL_PERSON_TITLES = [
    "Founder",
    "Co-Founder",
    "Co-founder",
    "CEO",
    "CTO",
    "COO",
    "Chief",
    "VP",
    "Vice President",
    "Head of",
    "Director",
    "General Partner",
    "Partner",
    "Angel Investor",
    "Investor",
    "Operator",
]

ANGEL_PERSON_SENIORITIES = ["owner", "founder", "c_suite", "vp", "director", "partner"]

DEFAULT_PERSON_LOCATIONS = ["United States"]


@dataclass(frozen=True)
class FundTarget:
    name: str
    domains: tuple[str, ...]
    tier: int
    rationale: str


# Tier 1 — best strategic fit for FitFo.
TIER1_FUND_TARGETS: tuple[FundTarget, ...] = (
    FundTarget(
        "Night Ventures",
        ("nightventures.com",),
        1,
        "Products + internet distribution and creator attention.",
    ),
    FundTarget(
        "Slow Ventures",
        ("slow.co", "slowventures.com"),
        1,
        "Dedicated creator fund; creators as businesses.",
    ),
    FundTarget(
        "CreatorLed",
        ("creatorled.vc",),
        1,
        "Creator economy, marketplaces, vertical SaaS.",
    ),
    FundTarget(
        "SignalFire",
        ("signalfire.com",),
        1,
        "Creator economy + AI; data-enabled VC.",
    ),
    FundTarget(
        "Seven Seven Six",
        ("sevensevensix.com", "776.vc"),
        1,
        "Consumer/community; heavy founder support.",
    ),
)

# Tier 2 — strong consumer / creator fit.
TIER2_FUND_TARGETS: tuple[FundTarget, ...] = (
    FundTarget(
        "Forerunner Ventures",
        ("forerunnerventures.com",),
        2,
        "Consumer category-building (Oura, Hims, Glossier, Faire, Eight Sleep).",
    ),
    FundTarget(
        "Lerer Hippeau",
        ("lererhippeau.com",),
        2,
        "Early-stage consumer, marketplace, media.",
    ),
    FundTarget(
        "Creator Ventures",
        ("creator.ventures", "creatorventures.com"),
        2,
        "Creator monetization and consumer subscriptions.",
    ),
)

# Strategic operator angels — search leaders at these companies.
@dataclass(frozen=True)
class AngelCompanyBatch:
    label: str
    domains: tuple[str, ...]


STRATEGIC_ANGEL_BATCHES: tuple[AngelCompanyBatch, ...] = (
    AngelCompanyBatch(
        "Creator commerce",
        (
            "patreon.com",
            "kajabi.com",
            "teachable.com",
            "substack.com",
            "gumroad.com",
            "linktr.ee",
            "cameo.com",
            "whop.com",
            "stan.store",
        ),
    ),
    AngelCompanyBatch(
        "Fitness subscriptions",
        (
            "myfitnesspal.com",
            "strava.com",
            "whoop.com",
            "ouraring.com",
            "eightsleep.com",
            "classpass.com",
            "future.co",
            "joinladder.com",
            "onepeloton.com",
        ),
    ),
)


def fund_search_jobs() -> list[dict[str, Any]]:
    """One Apollo search per fund target."""
    jobs: list[dict[str, Any]] = []
    for target in (*TIER1_FUND_TARGETS, *TIER2_FUND_TARGETS):
        jobs.append(
            {
                "kind": "fund",
                "label": target.name,
                "tier": target.tier,
                "domains": list(target.domains),
                "person_titles": FUND_PERSON_TITLES,
                "person_seniorities": FUND_PERSON_SENIORITIES,
            }
        )
    return jobs


def angel_search_jobs() -> list[dict[str, Any]]:
    """One Apollo search per strategic company batch."""
    jobs: list[dict[str, Any]] = []
    for batch in STRATEGIC_ANGEL_BATCHES:
        jobs.append(
            {
                "kind": "angel",
                "label": batch.label,
                "tier": 0,
                "domains": list(batch.domains),
                "person_titles": ANGEL_PERSON_TITLES,
                "person_seniorities": ANGEL_PERSON_SENIORITIES,
            }
        )
    return jobs


def all_priority_search_jobs() -> list[dict[str, Any]]:
    return fund_search_jobs() + angel_search_jobs()


# Foundersuite "enterprise, SaaS" search (Jul 2026) — scrape everyone at each firm.
FOUNDERSUITE_SAAS_FUND_TARGETS: tuple[FundTarget, ...] = (
    FundTarget(
        "Sound Bioventures",
        ("soundbioventures.com",),
        3,
        "Clinical biotech; Foundersuite enterprise/SaaS filter match.",
    ),
    FundTarget(
        "AZ-VC",
        ("azvc.com", "copperskycapital.com"),
        3,
        "Rebranded Copper Sky Capital; seed/Series A software.",
    ),
    FundTarget(
        "HC9 Ventures",
        ("hc9.vc", "hc9ventures.com"),
        3,
        "Finance-focused early-stage VC.",
    ),
    FundTarget(
        "Inception Capital",
        ("inception.capital",),
        3,
        "Early-stage fintech / digital assets.",
    ),
    FundTarget(
        "Nava Ventures",
        ("nava.vc",),
        3,
        "San Francisco early-stage VC.",
    ),
    FundTarget(
        "Provenance",
        ("provenanceconsumer.com",),
        3,
        "Growth equity for DTC / omnichannel brands.",
    ),
    FundTarget(
        "RBF Ventures",
        ("rbf.vc",),
        3,
        "Cross-border early-stage VC.",
    ),
    FundTarget(
        "Pendulum Holdings",
        ("pendulumholdings.com",),
        3,
        "Strategic growth opportunities.",
    ),
    FundTarget(
        "Tercera",
        ("tercera.com",),
        3,
        "Growth consulting + investing.",
    ),
    FundTarget(
        "Ncubate Capital Partners",
        ("ncubate.com",),
        3,
        "India / Singapore early-stage.",
    ),
    FundTarget(
        "GreyBird Ventures",
        ("greybirdventures.com", "greybird.vc"),
        3,
        "Medtech / precision medicine.",
    ),
    FundTarget(
        "Jurassic Capital",
        ("jurassiccapital.com",),
        3,
        "Growth equity in B2B SaaS.",
    ),
    FundTarget(
        "Upekkha AI SaaS Fund",
        ("upekkha.io", "upekkha.in"),
        3,
        "B2B enterprise SaaS + AI accelerator.",
    ),
    FundTarget(
        "Xontogeny",
        ("xontogeny.com",),
        3,
        "Biotech / IT accelerator.",
    ),
    FundTarget(
        "Ego Death Capital",
        ("egodeath.capital",),
        3,
        "Early-stage sector-agnostic.",
    ),
    FundTarget(
        "Lobby Capital",
        ("lobby.vc",),
        3,
        "Series A fintech / enterprise SaaS (ex-August Capital).",
    ),
    FundTarget(
        "Valor Capital Ventures",
        ("valorcapital.hu",),
        3,
        "Hungary-based IT / green energy early-stage.",
    ),
)


def _fund_targets_to_jobs(
    targets: tuple[FundTarget, ...],
    *,
    global_search: bool = False,
) -> list[dict[str, Any]]:
    jobs: list[dict[str, Any]] = []
    for target in targets:
        jobs.append(
            {
                "kind": "fund",
                "label": target.name,
                "tier": target.tier,
                "domains": list(target.domains),
                "organization_names": [target.name],
                "person_titles": FUND_PERSON_TITLES,
                "person_seniorities": FUND_PERSON_SENIORITIES,
                "global_search": global_search,
            }
        )
    return jobs


def foundersuite_saas_fund_search_jobs() -> list[dict[str, Any]]:
    """One Apollo org-domain search per Foundersuite SaaS/enterprise fund."""
    return _fund_targets_to_jobs(FOUNDERSUITE_SAAS_FUND_TARGETS, global_search=True)
