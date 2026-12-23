"""Split cleaned by-law text into citeable sections and retrieval-sized chunks."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

MAX_CHUNK_CHARS = 1500
MIN_SECTIONS_FOR_STRUCTURE = 3

# "6.(1) No person", "23. (1) The Municipality", "5. A person may", "12A. Exemptions"
SECTION_START = re.compile(r"^(\d{1,3}[A-Z]?)\.\s*(?=\(\d+[A-Za-z]?\)|[A-Z\"'“(])(.*)$")
CHAPTER = re.compile(r"^CHAPTER\s+(\d+|[IVXL]+)\b\s*[:.\-—]?\s*(.*)$", re.I)
# Older by-laws put the heading inline: "4. Use of and Damage to Streets.—(1) In erecting ..."
INLINE_HEADING = re.compile(r"^([A-Z][^.—]{2,90}?)\.\s*[—\-]+\s*(.*)$")
# Editorial notes such as "(74 of 1987 repealed MN 70 of 1987.)" or "[S. 3 amended by ...]"
AMENDMENT_NOTE = re.compile(r"\b(?:repealed|inserted|amended|substituted|deleted)\b", re.I)
SUBSECTION_BREAK = re.compile(r"\n(?=\(\d+[A-Za-z]?\)\s)")
DEFINITION_BREAK = re.compile(r"\n(?=[\"'“][^\"'”]{1,80}[\"'”]\s+(?:or\s+[\"'“].{1,60}?[\"'”]\s+)?(?:means|includes|has|refers))")


@dataclass
class Line:
    text: str
    page: int  # 1-based


@dataclass
class Section:
    number: str | None
    heading: str
    chapter: str | None
    page_start: int
    page_end: int
    lines: list[str] = field(default_factory=list)

    @property
    def text(self) -> str:
        return "\n".join(self.lines).strip()


@dataclass
class Chunk:
    section: str | None
    heading: str
    chapter: str | None
    page_start: int
    page_end: int
    text: str
    ordinal: int  # position within the by-law, for stable ordering


def _section_key(number: str) -> int:
    return int(re.match(r"\d+", number).group())  # type: ignore[union-attr]


def _looks_like_heading(line: str) -> bool:
    return (
        0 < len(line) <= 90
        and not line.endswith((".", ";", ":", ",", "—", "-"))
        and not line.startswith(("(", "[", '"', "'", "“"))
        and not line.endswith("]")
        and not line[0].isdigit()
        and not AMENDMENT_NOTE.search(line)
        and not CHAPTER.match(line)
        and not SECTION_START.match(line)
        and any(c.isalpha() for c in line)
    )


def parse_sections(pages: list[str]) -> list[Section]:
    """Turn cleaned pages into sections, discarding a numbered table of contents if present."""
    lines = [Line(t.strip(), i + 1) for i, page in enumerate(pages) for t in page.splitlines() if t.strip()]
    if not lines:
        return []

    sections: list[Section] = [Section(None, "Title and preamble", None, lines[0].page, lines[0].page)]
    chapter: str | None = None
    pending_chapter_title = False
    runs: list[list[int]] = [[]]  # indexes into `sections`, grouped by numbering runs

    for i, line in enumerate(lines):
        current = sections[-1]
        m_chapter = CHAPTER.match(line.text)
        if m_chapter:
            chapter = f"Chapter {m_chapter.group(1)}"
            title = m_chapter.group(2).strip()
            if title:
                chapter += f": {title.capitalize()}"
            pending_chapter_title = not title
            current.lines.append(line.text)
            continue
        if pending_chapter_title and line.text.isupper():
            chapter = f"{chapter}: {line.text.capitalize()}"
            pending_chapter_title = False
            current.lines.append(line.text)
            continue
        pending_chapter_title = False

        m_section = SECTION_START.match(line.text)
        if m_section:
            number, rest = m_section.group(1), m_section.group(2).strip()
            last_numbered = next((s for s in reversed(sections) if s.number), None)
            restart = last_numbered is not None and _section_key(number) < _section_key(last_numbered.number or "0")
            jump = last_numbered is not None and _section_key(number) > _section_key(last_numbered.number or "0") + 5
            first = last_numbered is None and _section_key(number) > 3
            if not (jump or first):
                if restart:
                    runs.append([])
                heading = ""
                # Heading on the line above ("Vegetation" / "6.(1) ...")
                if current.lines and _looks_like_heading(current.lines[-1]):
                    heading = current.lines.pop()
                    # An ALL-CAPS line is a part title ("PRIVATE CEMETERIES"), not a section heading.
                    if heading.isupper() and len(heading) > 3:
                        chapter = heading.capitalize()
                        heading = ""
                    # A heading wrapped onto two lines: the second half starts lowercase.
                    if heading and heading[0].islower() and current.lines and _looks_like_heading(current.lines[-1]):
                        heading = f"{current.lines.pop()} {heading}"
                # Heading on the same line ("6. Vegetation" then "(1) ...")
                next_line = lines[i + 1].text if i + 1 < len(lines) else ""
                body_first = rest
                inline = INLINE_HEADING.match(rest) if not heading else None
                if inline:
                    heading, body_first = inline.group(1).strip(), inline.group(2).strip()
                elif not heading and rest and _looks_like_heading(rest) and next_line.startswith("("):
                    heading, body_first = rest, ""
                section = Section(number, heading or f"Section {number}", chapter, line.page, line.page)
                if body_first:
                    section.lines.append(body_first)
                sections.append(section)
                runs[-1].append(len(sections) - 1)
                continue

        current.lines.append(line.text)
        current.page_end = line.page

    # A numbering run whose sections are almost empty is a table of contents: drop it.
    drop: set[int] = set()
    for run in runs:
        if run and run is not runs[-1]:
            bodies = [len(sections[i].text) for i in run]
            if sum(bodies) / len(bodies) < 120:
                drop.update(run)
    # Later runs that restart numbering (schedules, annexures) stay as sections but
    # are labelled so they never collide with the main body's section numbers.
    kept = [s for i, s in enumerate(sections) if i not in drop]
    seen: dict[str, int] = {}
    for s in kept:
        if s.number:
            seen[s.number] = seen.get(s.number, 0) + 1
            if seen[s.number] > 1:
                s.heading = f"{s.heading} (schedule item)"
                s.number = None
    return [s for s in kept if s.text or s.heading]


def _pack(pieces: list[str], limit: int) -> list[str]:
    """Greedily join pieces into chunks of at most `limit` characters."""
    chunks: list[str] = []
    buf = ""
    for piece in pieces:
        piece = piece.strip()
        if not piece:
            continue
        if len(piece) > limit:
            if buf:
                chunks.append(buf)
                buf = ""
            # Fall back to line boundaries, then hard splits.
            for line in piece.split("\n"):
                while len(line) > limit:
                    chunks.append(line[:limit])
                    line = line[limit:]
                if len(buf) + len(line) + 1 > limit and buf:
                    chunks.append(buf)
                    buf = ""
                buf = f"{buf}\n{line}" if buf else line
            continue
        if len(buf) + len(piece) + 1 > limit and buf:
            chunks.append(buf)
            buf = ""
        buf = f"{buf}\n{piece}" if buf else piece
    if buf:
        chunks.append(buf)
    return chunks


def split_section(section: Section, limit: int = MAX_CHUNK_CHARS) -> list[str]:
    text = section.text
    if len(text) <= limit:
        return [text] if text else []
    is_definitions = "definition" in section.heading.lower() or len(DEFINITION_BREAK.findall(text)) >= 3
    pattern = DEFINITION_BREAK if is_definitions else SUBSECTION_BREAK
    return _pack(pattern.split(text), limit)


def chunk_document(pages: list[str]) -> list[Chunk]:
    sections = parse_sections(pages)
    numbered = [s for s in sections if s.number]
    chunks: list[Chunk] = []
    if len(numbered) < MIN_SECTIONS_FOR_STRUCTURE:
        # No usable section structure (tariff tables, short notices): chunk by page.
        for page_no, page in enumerate(pages, start=1):
            for piece in _pack(page.split("\n\n"), MAX_CHUNK_CHARS):
                chunks.append(Chunk(None, f"Page {page_no}", None, page_no, page_no, piece, len(chunks)))
        return chunks
    for s in sections:
        for piece in split_section(s):
            if len(piece) < 40 and s.number is None:
                continue  # stray fragments in the preamble
            chunks.append(Chunk(s.number, s.heading, s.chapter, s.page_start, s.page_end, piece, len(chunks)))
    return chunks
