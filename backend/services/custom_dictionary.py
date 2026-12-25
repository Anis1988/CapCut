from __future__ import annotations

import difflib
import json
import re
from pathlib import Path
from typing import Any

MAKEUP_STARTER_TERMS: list[str] = [
    "Fenty Beauty",
    "Charlotte Tilbury",
    "NARS",
    "Rare Beauty",
    "Huda Beauty",
    "Sephora",
    "MAC",
    "Tarte",
    "Too Faced",
    "Laura Mercier",
    "Anastasia Beverly Hills",
    "Maybelline",
    "L'Oreal",
    "NYX",
    "e.l.f.",
    "Dior",
    "YSL",
    "Pillow Talk",
    "Pro Filt'r",
    "concealer",
    "bronzer",
    "contour",
    "highlighter",
    "setting powder",
    "lip liner",
    "cut crease",
    "waterline",
    "SPF",
]

NURSING_STARTER_TERMS: list[str] = [
    "NCLEX",
    "ATI",
    "HESI",
    "SBAR",
    "HIPAA",
    "ABG",
    "SpO2",
    "EKG",
    "ECG",
    "PRN",
    "NPO",
    "IV piggyback",
    "Foley catheter",
    "pathophysiology",
    "pharmacology",
    "auscultation",
    "metoprolol",
    "furosemide",
    "Lasix",
    "vancomycin",
    "lisinopril",
    "heparin",
    "warfarin",
    "insulin",
    "hyperglycemia",
    "hypokalemia",
    "tachycardia",
    "bradycardia",
    "dyspnea",
    "hypertension",
    "triage",
]

_WORD_CLEAN_RE = re.compile(r"^([^A-Za-z0-9']*)([A-Za-z0-9][A-Za-z0-9'.\-/]*)([^A-Za-z0-9']*)$")


def load_dictionary(dict_file: Path) -> list[str]:
    if not dict_file.exists():
        return []
    try:
        data = json.loads(dict_file.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return [str(x).strip() for x in data if str(x).strip()]
    except Exception:
        pass
    return []


def save_dictionary(dict_file: Path, terms: list[str]) -> list[str]:
    seen: set[str] = set()
    cleaned: list[str] = []
    for raw in terms:
        item = str(raw).strip()
        if not item:
            continue
        key = item.lower()
        if key not in seen:
            seen.add(key)
            cleaned.append(item)
    dict_file.parent.mkdir(parents=True, exist_ok=True)
    dict_file.write_text(json.dumps(cleaned, indent=2), encoding="utf-8")
    return cleaned


def _split_punct(token: str) -> tuple[str, str, str]:
    m = _WORD_CLEAN_RE.match(token)
    if not m:
        return "", token, ""
    return m.group(1), m.group(2), m.group(3)


def _best_single_term_match(core: str, single_terms: list[str]) -> str | None:
    low = core.lower()
    if len(low) < 2:
        return None
    for term in single_terms:
        if term.lower() == low:
            return term

    # Fuzzy spell-correction only for longer domain words (brands / medical drugs)
    if len(low) < 4:
        return None

    best_term: str | None = None
    best_ratio = 0.0
    for term in single_terms:
        t_low = term.lower()
        if abs(len(t_low) - len(low)) > 2:
            continue
        if t_low[0] != low[0]:
            continue
        ratio = difflib.SequenceMatcher(None, low, t_low).ratio()
        if ratio >= 0.84 and ratio > best_ratio:
            best_ratio = ratio
            best_term = term
    return best_term


def apply_dictionary_to_text(text: str, terms: list[str]) -> str:
    if not text or not terms:
        return text

    multi_terms = [t for t in terms if " " in t]
    single_terms = [t for t in terms if " " not in t]

    out = text
    # 1. Exact case-insensitive phrase replacements (e.g. "charlotte tilbury" -> "Charlotte Tilbury")
    for phrase in sorted(multi_terms, key=len, reverse=True):
        pattern = re.compile(rf"(?i)\b{re.escape(phrase)}\b")
        out = pattern.sub(phrase, out)

    # 2. Single-word exact & high-confidence fuzzy corrections
    if single_terms:
        parts = out.split(" ")
        fixed: list[str] = []
        for p in parts:
            pre, core, post = _split_punct(p)
            match = _best_single_term_match(core, single_terms)
            fixed.append(f"{pre}{match}{post}" if match else p)
        out = " ".join(fixed)

    return out


def apply_dictionary_to_transcript(
    words: list[Any],
    subtitles: list[Any],
    terms: list[str],
) -> tuple[list[Any], list[Any], int]:
    """Applies saved Makeup & Nursing vocabulary corrections to words and subtitle cues."""
    if not terms:
        return words, subtitles, 0

    single_terms = [t for t in terms if " " not in t]
    multi_terms = [t for t in terms if " " in t]
    corrections = 0

    updated_words: list[Any] = []
    for w in words:
        w_dict = w.model_dump() if hasattr(w, "model_dump") else dict(w)
        orig = str(w_dict.get("text", ""))
        pre, core, post = _split_punct(orig)
        match = _best_single_term_match(core, single_terms)
        if match and match != core:
            w_dict["text"] = f"{pre}{match}{post}"
            corrections += 1
        updated_words.append(w.model_copy(update={"text": w_dict["text"]}) if hasattr(w, "model_copy") else w_dict)

    # Multi-word phrase alignment across adjacent word tokens
    if multi_terms and updated_words:
        for phrase in multi_terms:
            p_tokens = phrase.split()
            plen = len(p_tokens)
            if plen < 2 or plen > len(updated_words):
                continue
            p_low = [t.lower() for t in p_tokens]
            for i in range(len(updated_words) - plen + 1):
                window_cores = [
                    _split_punct(
                        updated_words[i + j].text if hasattr(updated_words[i + j], "text") else updated_words[i + j]["text"]
                    )[1].lower()
                    for j in range(plen)
                ]
                if window_cores == p_low:
                    for j in range(plen):
                        tok = updated_words[i + j]
                        orig = tok.text if hasattr(tok, "text") else tok["text"]
                        pre, core, post = _split_punct(orig)
                        if core != p_tokens[j]:
                            new_val = f"{pre}{p_tokens[j]}{post}"
                            if hasattr(tok, "model_copy"):
                                updated_words[i + j] = tok.model_copy(update={"text": new_val})
                            else:
                                tok["text"] = new_val
                            corrections += 1

    updated_subs: list[Any] = []
    for cue in subtitles:
        c_dict = cue.model_dump() if hasattr(cue, "model_dump") else dict(cue)
        orig_text = str(c_dict.get("text", ""))
        new_text = apply_dictionary_to_text(orig_text, terms)
        if new_text != orig_text:
            corrections += 1

        new_cue_words = []
        for cw in c_dict.get("words", []):
            cw_dict = cw.model_dump() if hasattr(cw, "model_dump") else dict(cw)
            orig_cw = str(cw_dict.get("text", ""))
            pre, core, post = _split_punct(orig_cw)
            match = _best_single_term_match(core, single_terms)
            if match and match != core:
                cw_dict["text"] = f"{pre}{match}{post}"
            new_cue_words.append(cw.model_copy(update={"text": cw_dict["text"]}) if hasattr(cw, "model_copy") else cw_dict)

        if hasattr(cue, "model_copy"):
            updated_subs.append(cue.model_copy(update={"text": new_text, "words": new_cue_words}))
        else:
            c_dict["text"] = new_text
            c_dict["words"] = new_cue_words
            updated_subs.append(c_dict)

    return updated_words, updated_subs, corrections
