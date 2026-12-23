"""End-to-end ingestion: download -> OCR scans -> extract -> clean -> chunk -> embed -> load.

Usage:
    python -m ingest.pipeline               # process new or changed by-laws
    python -m ingest.pipeline --force       # rebuild everything
    python -m ingest.pipeline --production  # load the hosted database (PRODUCTION_DATABASE_URL)
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import time
from pathlib import Path

import ingest.net  # noqa: F401  (OS trust store for HTTPS)
from app.db import connection
from app.embeddings import embed_passages
from ingest.chunk import chunk_document
from ingest.download import DATA, download_all
from ingest.extract import extract_pages, needs_ocr

OCR_IMAGE = "jbarlow83/ocrmypdf:latest"


def ocr_pdf(slug: str) -> Path:
    """OCR a scanned PDF with OCRmyPDF in Docker, adding a text layer and keeping existing text."""
    out_dir = DATA / "ocr"
    out_dir.mkdir(exist_ok=True)
    target = out_dir / f"{slug}.pdf"
    if target.exists():
        return target
    if not shutil.which("docker"):
        raise RuntimeError(f"{slug} is a scanned PDF and needs OCR. Install Docker, or run OCRmyPDF yourself into {target}.")
    subprocess.run(
        [
            "docker", "run", "--rm", "-v", f"{DATA.resolve()}:/data", OCR_IMAGE,
            "--skip-text", "--rotate-pages", "--deskew", "-l", "eng", "--jobs", "4",
            f"/data/raw/{slug}.pdf", f"/data/ocr/{slug}.pdf",
        ],
        check=True,
        capture_output=True,
    )
    return target


def embedding_text(title: str, section: str | None, heading: str, content: str) -> str:
    """What gets embedded: the passage plus where it sits, so "noise" finds the Nuisances by-law."""
    where = f"Section {section}: {heading}" if section else heading
    return f"{title}. {where}\n{content}"


def run(force: bool = False) -> None:
    started = time.time()
    manifest = download_all()
    with connection() as conn:
        existing = {r["slug"]: r["sha256"] for r in conn.execute("SELECT slug, sha256 FROM documents").fetchall()}

    stats = {"processed": 0, "skipped": 0, "chunks": 0, "ocr": 0}
    for doc in manifest:
        slug = doc["slug"]
        if not force and existing.get(slug) == doc["sha256"]:
            stats["skipped"] += 1
            continue

        scanned = needs_ocr(Path(doc["path"]))
        if scanned:
            ocr_pdf(slug)
            stats["ocr"] += 1
        pages = extract_pages(slug)
        chunks = chunk_document(pages)
        vectors = embed_passages([embedding_text(doc["title"], c.section, c.heading, c.text) for c in chunks])

        with connection() as conn, conn.transaction():
            conn.execute("DELETE FROM documents WHERE slug = %s", (slug,))
            conn.execute(
                "INSERT INTO documents (slug, title, source_url, sha256, pages, ocr) VALUES (%s, %s, %s, %s, %s, %s)",
                (slug, doc["title"], doc["url"], doc["sha256"], len(pages), scanned),
            )
            with conn.cursor() as cur:
                cur.executemany(
                    """INSERT INTO chunks (document_slug, ordinal, section, heading, chapter, page_start, page_end, content, embedding)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                    [
                        (slug, c.ordinal, c.section, c.heading, c.chapter, c.page_start, c.page_end, c.text, v)
                        for c, v in zip(chunks, vectors)
                    ],
                )
        stats["processed"] += 1
        stats["chunks"] += len(chunks)
        print(f"  {slug}: {len(pages)} pages, {len(chunks)} chunks{' (OCR)' if scanned else ''}")

    # Remove by-laws that are no longer in the source list.
    slugs = [d["slug"] for d in manifest]
    with connection() as conn:
        removed = conn.execute("DELETE FROM documents WHERE NOT (slug = ANY(%s))", (slugs,)).rowcount
        conn.commit()
    print(f"Done in {time.time() - started:.0f}s: {stats}, removed {removed}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--force", action="store_true", help="re-process every by-law")
    parser.add_argument(
        "--production",
        action="store_true",
        help="load into PRODUCTION_DATABASE_URL from .env instead of the local database",
    )
    args = parser.parse_args()
    if args.production:
        from app.config import get_settings

        settings = get_settings()
        if not settings.production_database_url:
            raise SystemExit("Add PRODUCTION_DATABASE_URL to .env first.")
        settings.database_url = settings.production_database_url
    run(force=args.force)
