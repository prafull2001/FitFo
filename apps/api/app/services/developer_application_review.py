"""Evidence-focused AI assist for the developer recruiting review queue.

The model produces a reviewer aid, never an automated hiring decision. Age and
school prestige are deliberately excluded from its rubric.
"""

from __future__ import annotations

import io
import zipfile
from typing import Any, Mapping
from xml.etree import ElementTree

from app.services import document_workout, llm_json

_MAX_RESUME_CHARS = 14_000
_RECOMMENDATIONS = {
    "strong_interview",
    "interview",
    "further_review",
    "not_enough_evidence",
}

_SYSTEM_PROMPT = """
You assist human reviewers screening developer applications for FitFo, an
early-stage creator-led fitness product. Return JSON only.

Evaluate concrete evidence of:
- software shipped or contributed to;
- technical depth, ownership, and ability to learn;
- pace, resourcefulness, and comfort in a small team;
- clear motivation for FitFo.

Do not use the applicant's age, school prestige, name, social identity, or
other protected/sensitive traits as positive or negative evidence. Do not make
a final hiring decision. Missing optional profile links are not a negative.
Never invent facts and clearly flag missing evidence.

Return exactly:
{
  "score": integer 0-100,
  "recommendation": "strong_interview" | "interview" | "further_review" | "not_enough_evidence",
  "summary": "2-4 concise sentences grounded in the supplied material",
  "strengths": ["up to 4 evidence-based bullets"],
  "concerns": ["up to 4 evidence gaps or follow-up questions"]
}
""".strip()


def _docx_text(content: bytes) -> str:
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            xml = archive.read("word/document.xml")
        root = ElementTree.fromstring(xml)
    except Exception:
        return ""
    parts = [
        node.text.strip()
        for node in root.iter()
        if node.tag.endswith("}t") and node.text and node.text.strip()
    ]
    return " ".join(parts)


def extract_resume_text(
    content: bytes,
    *,
    content_type: str,
    filename: str,
) -> str:
    clean_type = (content_type or "").lower()
    clean_name = (filename or "").lower()
    if "pdf" in clean_type or clean_name.endswith(".pdf"):
        try:
            return document_workout.extract_text_from_pdf(
                content, max_chars=_MAX_RESUME_CHARS
            )[:_MAX_RESUME_CHARS]
        except Exception:
            return ""
    if "openxmlformats" in clean_type or clean_name.endswith(".docx"):
        return _docx_text(content)[:_MAX_RESUME_CHARS]
    # Legacy .doc is a binary compound format and is intentionally not parsed
    # here. The reviewer still gets a summary from the structured application.
    return ""


def _clean_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    result: list[str] = []
    for item in value:
        clean = str(item or "").strip()
        if clean:
            result.append(clean[:500])
        if len(result) == 4:
            break
    return result


async def review_application(
    application: Mapping[str, Any],
    *,
    resume_content: bytes,
) -> dict[str, Any]:
    resume_text = extract_resume_text(
        resume_content,
        content_type=str(application.get("resume_content_type") or ""),
        filename=str(application.get("resume_filename") or ""),
    )
    payload = {
        "applicant_materials": {
            "github_url": application.get("github_url"),
            "portfolio_url": application.get("portfolio_url"),
            "linkedin_url": application.get("linkedin_url"),
            "instagram_url": application.get("instagram_url"),
            "intro_video_provided": bool(
                application.get("video_url") or application.get("video_path")
            ),
            "resume_text": resume_text or "[Resume text could not be extracted]",
        },
        "review_context": (
            "Assess only the supplied evidence. The linked sites are not fetched, "
            "so do not infer their contents."
        ),
    }
    raw = await llm_json.chat_json(
        _SYSTEM_PROMPT,
        payload,
        label="developer_application_review",
        temperature=0.1,
        max_tokens=1200,
    )
    if not raw:
        raise RuntimeError("The AI reviewer did not return a usable response.")

    try:
        score = max(0, min(100, int(raw.get("score", 0))))
    except (TypeError, ValueError):
        score = 0
    recommendation = str(raw.get("recommendation") or "").strip().lower()
    if recommendation not in _RECOMMENDATIONS:
        recommendation = "further_review"
    summary = str(raw.get("summary") or "").strip()[:2000]
    if not summary:
        raise RuntimeError("The AI reviewer did not return a summary.")
    return {
        "ai_score": score,
        "ai_recommendation": recommendation,
        "ai_summary": summary,
        "ai_strengths": _clean_list(raw.get("strengths")),
        "ai_concerns": _clean_list(raw.get("concerns")),
        "ai_model": llm_json.model(),
    }
