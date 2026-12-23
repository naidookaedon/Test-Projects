from ingest.chunk import MAX_CHUNK_CHARS, chunk_document, parse_sections, split_section
from ingest.clean import EM_DASH, REPLACEMENT, clean_page, repair_glyphs


class TestClean:
    def test_strips_gazette_furniture_and_page_numbers(self):
        page = (
            "PROVINSIALE KOERANT, BUITENGEWOON, 4 JULIE 2019\n"
            "No. 2097\n"
            "25\n"
            "(d) include a locality plan;\n"
            "This gazette is also available free online at www.gpwonline.co.za\n"
        )
        assert clean_page(page) == "(d) include a locality plan;"

    def test_repairs_unmapped_quote_and_dash_glyphs(self):
        bad = REPLACEMENT
        assert repair_glyphs(f"builder{bad}s material") == "builder's material"
        assert repair_glyphs(f"{bad}municipal manager{bad} means a person") == '"municipal manager" means a person'
        newline = chr(10)
        assert repair_glyphs(f"to{bad}{newline}(a) interfere") == f"to{EM_DASH}{newline}(a) interfere"

    def test_removes_control_characters(self):
        assert clean_page(f"No{chr(0)} person{chr(7)} may") == "No person may"

    def test_joins_words_broken_across_lines(self):
        assert clean_page("the regu-\nlations apply") == "the regulations apply"
        assert clean_page("Non-\nMotorised Transport") == "Non-Motorised Transport"


class TestSections:
    PAGES = [
        "ETHEKWINI MUNICIPALITY\nNUISANCES BY-LAW\nTABLE OF CONTENTS\n1. Definitions\n2. Vegetation\n3. Noise",
        "CHAPTER 1\nINTERPRETATION\nDefinitions\n1. In this By-law, unless the context indicates otherwise—\n"
        '"Municipality" means the eThekwini Municipality;',
        "Vegetation\n2.(1) No person may allow any tree on premises under his or her control to become a danger.\n"
        "(2) The Municipality may by written notice direct the owner to prune it.",
        "3. Noise\n(1) No person may make excessive noise overnight.\n"
        "[S. 3 amended by MN 12 of 2019.]\n"
        "4. Use of and Damage to Streets.—(1) No person shall damage any street.",
    ]

    def test_finds_numbered_sections_with_headings_chapters_and_pages(self):
        sections = {s.number: s for s in parse_sections(self.PAGES) if s.number}
        assert list(sections) == ["1", "2", "3", "4"]
        assert sections["1"].heading == "Definitions"
        assert sections["1"].chapter == "Chapter 1: Interpretation"
        assert sections["2"].heading == "Vegetation"
        assert sections["2"].page_start == 3
        assert sections["3"].heading == "Noise"  # heading on the same line as the number
        assert sections["4"].heading == "Use of and Damage to Streets"  # inline old-style heading
        assert sections["4"].text.startswith("(1) No person shall damage")

    def test_discards_the_table_of_contents(self):
        sections = [s for s in parse_sections(self.PAGES) if s.number == "1"]
        assert len(sections) == 1
        assert "unless the context" in sections[0].text

    def test_amendment_notes_are_not_mistaken_for_headings(self):
        sections = {s.number: s for s in parse_sections(self.PAGES) if s.number}
        assert "[S. 3 amended" in sections["3"].text

    def test_editorial_notes_are_not_used_as_headings(self):
        pages = ["Fees\n1. A fee is payable.\n2. Another rule.\n(74 of 1987 repealed MN 70 of 1987.)\n3. Play is by the rules of golf."]
        sections = {s.number: s for s in parse_sections(pages) if s.number}
        assert sections["3"].heading == "Section 3"

    def test_ignores_numbered_lines_that_jump_far_ahead(self):
        pages = ["1. First rule applies.\n2. Second rule applies.\n3. Third rule.\n2026. Not a section."]
        assert [s.number for s in parse_sections(pages) if s.number] == ["1", "2", "3"]


class TestChunking:
    def test_long_sections_split_at_subsections_within_the_limit(self):
        body = "\n".join(f"({i}) " + "The owner must comply with the notice. " * 12 for i in range(1, 12))
        pages = [f"Duties\n1.(1) Start.\n{body}\nOther\n2. A short rule.\nMore\n3. Another rule."]
        chunks = chunk_document(pages)
        first = [c for c in chunks if c.section == "1"]
        assert len(first) > 1
        assert all(len(c.text) <= MAX_CHUNK_CHARS for c in chunks)
        assert all(c.text.startswith("(") or c.text.startswith("Start") for c in first)

    def test_definitions_split_at_definition_boundaries(self):
        defs = "\n".join(f'"term{i}" means ' + "a very long explanation of the term. " * 8 for i in range(12))
        from ingest.chunk import Section

        section = Section("1", "Definitions", None, 1, 1, [defs])
        pieces = split_section(section)
        assert len(pieces) > 1
        assert all(p.startswith('"term') for p in pieces)

    def test_documents_without_sections_fall_back_to_pages(self):
        chunks = chunk_document(["Schedule of charges\nParking: R10 per hour", "Landing fees\nR500 per aircraft"])
        assert [c.heading for c in chunks] == ["Page 1", "Page 2"]
        assert all(c.section is None for c in chunks)
