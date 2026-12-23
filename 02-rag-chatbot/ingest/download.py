"""Download the official by-law PDFs listed in data/sources.json."""

from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path

import httpx

from ingest.net import USER_AGENT

DATA = Path(__file__).resolve().parent.parent / "data"
RAW = DATA / "raw"


def load_sources() -> list[dict]:
    return json.loads((DATA / "sources.json").read_text(encoding="utf-8"))["bylaws"]


def download_all(force: bool = False) -> list[dict]:
    """Fetch each PDF once, sequentially, and return a manifest with hashes."""
    RAW.mkdir(parents=True, exist_ok=True)
    manifest = []
    with httpx.Client(headers={"User-Agent": USER_AGENT}, timeout=60, follow_redirects=True) as client:
        for source in load_sources():
            path = RAW / f"{source['slug']}.pdf"
            if force or not path.exists():
                for attempt in range(3):
                    try:
                        response = client.get(source["url"])
                        response.raise_for_status()
                        break
                    except httpx.HTTPError as err:
                        if attempt == 2:
                            raise RuntimeError(f"Could not download {source['url']}: {err}") from err
                        time.sleep(2 * (attempt + 1))
                if not response.content.startswith(b"%PDF"):
                    raise RuntimeError(f"{source['url']} did not return a PDF")
                path.write_bytes(response.content)
                time.sleep(0.5)  # be gentle with the municipal server
            data = path.read_bytes()
            manifest.append({**source, "path": str(path), "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)})
    return manifest


if __name__ == "__main__":
    for item in download_all():
        print(f"{item['bytes']:>9,}  {item['slug']}")
