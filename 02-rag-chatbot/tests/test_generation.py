import json

from app.generation import DONT_KNOW, answer_question, build_prompt, parse_model_output
from app.retrieval import Passage, fuse


def passage(n: int, similarity: float = 0.8, section: str | None = "6", content: str = "No person may allow a tree to become a danger.") -> Passage:
    return Passage(
        chunk_id=n,
        document_slug="nuisances",
        bylaw_title="Nuisances By-law",
        source_url="https://example.gov.za/nuisances.pdf",
        section=section,
        heading="Vegetation",
        chapter=None,
        page_start=10,
        page_end=10,
        content=content,
        similarity=similarity,
        score=0.1,
    )


class FakeLLM:
    def __init__(self, reply: dict | str):
        self.reply = reply if isinstance(reply, str) else json.dumps(reply)
        self.calls = 0

    def generate(self, system: str, prompt: str) -> str:
        self.calls += 1
        self.prompt = prompt
        return self.reply


def test_grounded_answer_keeps_valid_citations():
    passages = [passage(1), passage(2)]
    out = parse_model_output(
        json.dumps({"answerable": True, "answer": "Trees may not become a danger [1].", "cited_sources": [1]}),
        passages,
    )
    assert out.status == "answered"
    assert [c.number for c in out.citations] == [1]
    assert out.citations[0].url == "https://example.gov.za/nuisances.pdf#page=10"
    assert out.citations[0].label == "Nuisances By-law, section 6 (Vegetation)"


def test_inline_citations_count_even_if_the_list_is_incomplete():
    out = parse_model_output(
        json.dumps({"answerable": True, "answer": "See [1] and [2].", "cited_sources": []}),
        [passage(1), passage(2)],
    )
    assert [c.number for c in out.citations] == [1, 2]


def test_citations_to_sources_that_were_not_given_are_removed():
    out = parse_model_output(
        json.dumps({"answerable": True, "answer": "Trees [1] and fines [7].", "cited_sources": [1, 7]}),
        [passage(1)],
    )
    assert [c.number for c in out.citations] == [1]
    assert "[7]" not in out.text


def test_answer_without_any_valid_citation_becomes_i_dont_know():
    out = parse_model_output(
        json.dumps({"answerable": True, "answer": "Probably yes.", "cited_sources": [9]}),
        [passage(1)],
    )
    assert out.status == "unknown"
    assert out.text == DONT_KNOW
    assert out.reason == "no_valid_citations"


def test_model_declining_is_reported_as_unknown():
    out = parse_model_output(json.dumps({"answerable": False, "answer": "", "cited_sources": []}), [passage(1)])
    assert (out.status, out.reason) == ("unknown", "model_said_unanswerable")


def test_malformed_model_output_is_handled():
    out = parse_model_output("Sure! Here's the answer:", [passage(1)])
    assert (out.status, out.reason) == ("unknown", "unparseable_model_output")


def test_weak_retrieval_refuses_without_calling_the_model():
    llm = FakeLLM({"answerable": True, "answer": "x [1]", "cited_sources": [1]})
    out = answer_question("What is the capital of France?", [passage(1, similarity=0.3)], llm)
    assert out.status == "unknown"
    assert out.reason == "low_retrieval_similarity"
    assert llm.calls == 0


def test_strong_retrieval_calls_the_model_with_numbered_sources():
    llm = FakeLLM({"answerable": True, "answer": "Yes [1].", "cited_sources": [1]})
    out = answer_question("Can trees be a nuisance?", [passage(1)], llm)
    assert out.status == "answered"
    assert llm.calls == 1
    assert "[1] Nuisances By-law, section 6 (Vegetation) (page 10)" in llm.prompt
    assert "Question: Can trees be a nuisance?" in llm.prompt


def test_prompt_labels_page_based_chunks_without_a_section():
    prompt = build_prompt("q", [passage(1, section=None)])
    assert "[1] Nuisances By-law, Vegetation (page 10)" in prompt


def test_reciprocal_rank_fusion_rewards_agreement():
    scores = fuse([[1, 2, 3], [3, 1, 4]])
    # 1 and 3 appear in both lists, so they beat 2 and 4, which appear once.
    assert sorted(scores, key=scores.get, reverse=True) == [1, 3, 2, 4]
