"""Extract per-page text from by-law PDFs, preferring OCR'd copies of scanned documents."""

from __future__ import annotations

from pathlib import Path

import pymupdf

from ingest.clean import clean_page

DATA = Path(__file__).resolve().parent.parent / "data"
MIN_TEXT_CHARS = 80


def needs_ocr(pdf: Path) -> bool:
    """True when most pages have no text layer, i.e. the PDF is a scan."""
    with pymupdf.open(pdf) as doc:
        empty = sum(1 for page in doc if len(page.get_text().strip()) < MIN_TEXT_CHARS)
        return empty / max(doc.page_count, 1) > 0.5


def source_pdf(slug: str) -> Path:
    ocr = DATA / "ocr" / f"{slug}.pdf"
    return ocr if ocr.exists() else DATA / "raw" / f"{slug}.pdf"


def extract_pages(slug: str) -> list[str]:
    with pymupdf.open(source_pdf(slug)) as doc:
        return [clean_page(page.get_text()) for page in doc]
