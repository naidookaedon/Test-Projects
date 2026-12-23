"""Clean text extracted from Provincial Gazette and municipal by-law PDFs."""

from __future__ import annotations

import re

REPLACEMENT = chr(0xFFFD)  # what PDF extraction emits for glyphs with no Unicode mapping
EM_DASH = chr(0x2014)
NBSP = chr(0xA0)

# Running headers and footers printed by the KwaZulu-Natal Provincial Gazette.
_NOISE_LINES = [
    re.compile(r"^PROVIN(?:SIALE|CIAL) (?:KOERANT|GAZETTE)\b.*$", re.I),
    re.compile(r"^(?:No\.|Nr\.)\s*\d{3,5}\s*\d*$", re.I),
    re.compile(r"^This gazette is also available free online at .*$", re.I),
    re.compile(r"^www\.gpwonline\.co\.za$", re.I),
    re.compile(r"^\d{1,3}$"),  # bare page numbers
    re.compile(r"^Page \d+ of \d+$", re.I),
]

# NUL and other control characters (keeping tab and newline), which Postgres text rejects.
_CONTROL = re.compile("[" + "".join(chr(c) for c in [*range(0, 9), 11, 12, *range(14, 32), 127]) + "]")


def is_noise(line: str) -> bool:
    return any(p.match(line) for p in _NOISE_LINES)


def repair_glyphs(text: str) -> str:
    """Replace U+FFFD left by PDFs whose fonts have no Unicode mapping for curly quotes and dashes."""
    r = re.escape(REPLACEMENT)
    # Between letters it was an apostrophe: builder's
    text = re.sub(rf"(?<=[A-Za-z]){r}(?=[A-Za-z])", "'", text)
    # Before a word it opened a quoted term: "municipal manager"
    text = re.sub(rf"{r}(?=[A-Za-z])", '"', text)
    # After a term and before "means" it closed the quote.
    text = re.sub(rf"(?<=[A-Za-z.)]){r}(?=\s+(?:means|includes|has|refers)\b)", '"', text)
    # Anything left (usually "means" followed by a list) was a dash.
    return text.replace(REPLACEMENT, EM_DASH)


def clean_page(text: str) -> str:
    """Normalise one page: drop furniture lines, fix glyphs, join hyphenated breaks."""
    text = repair_glyphs(text)
    text = _CONTROL.sub("", text)
    lines = [ln.strip() for ln in text.replace(NBSP, " ").splitlines()]
    kept = [ln for ln in lines if ln and not is_noise(ln)]
    joined = "\n".join(kept)
    # Words broken across lines: "regu-\nlations" -> "regulations". A capital after
    # the break usually means a real compound ("Non-\nMotorised"), so keep the hyphen.
    joined = re.sub(r"([a-z])-\n([A-Za-z])", lambda m: m.group(1) + ("-" if m.group(2).isupper() else "") + m.group(2), joined)
    joined = re.sub(r"[ \t]{2,}", " ", joined)
    return joined.strip()
