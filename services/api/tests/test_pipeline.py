import pytest

from app.rag.chunking import chunk_sections, embedding_text
from app.rag.crawl import BlockedURLError, assert_public_url
from app.rag.generation import HANDOFF_MARKER, _MarkerFilter, build_citations, is_small_talk
from app.rag.parsing import Section, parse_html, parse_markdown
from app.rag.retrieval import Retrieved, _or_query, rrf_fuse


def test_markdown_keeps_heading_breadcrumbs():
    sections = parse_markdown("# Billing\nintro\n## Refunds\nAnnual plans within 30 days.\n# Other\nx")
    assert [s.heading for s in sections] == ["Billing", "Billing > Refunds", "Other"]
    assert "30 days" in sections[1].text


def test_html_drops_navigation_and_scripts():
    html = "<nav>Menu</nav><main><h2>Plans</h2><p>Pro costs $29.</p><script>x()</script></main>"
    sections = parse_html(html)
    assert len(sections) == 1 and sections[0].heading == "Plans" and "Menu" not in sections[0].text


def test_chunking_respects_size_and_overlaps():
    text = "\n\n".join(f"Paragraph {i}. " + "word " * 60 for i in range(20))
    chunks = chunk_sections([Section(text=text, heading="H")], max_chars=800, overlap_chars=100)
    assert len(chunks) > 3
    assert all(len(c.content) <= 800 + 100 + 2 for c in chunks)
    assert [c.ordinal for c in chunks] == list(range(len(chunks)))
    assert embedding_text(chunks[0], "Doc").startswith("Doc > H\n")


def test_rrf_rewards_agreement_between_retrievers():
    scores = rrf_fuse({"vector": ["a", "b", "c"], "keyword": ["b", "d"]})
    assert max(scores, key=scores.get) == "b"
    assert scores["a"] > scores["d"]


def test_or_query_is_safe_for_tsquery():
    assert _or_query("Can I get a refund?! (yearly)") == "can | get | refund | yearly"
    assert _or_query("a ?") is None


def _chunk(i):
    return Retrieved(id=f"c{i}", document_id="d", document_title="Doc", source_url=None,
                     heading=None, page=None, content=f"content {i}")


def test_citations_ignore_invented_source_numbers():
    cites = build_citations("Pro is $29 [2]. Also [9] and [2] again [1].", [_chunk(1), _chunk(2)])
    assert [c["n"] for c in cites] == [2, 1]


@pytest.mark.parametrize("pieces", [
    ["Sure, connecting you now. [[HAND", "OFF]]"],
    ["Sure, connecting you now. [", "[", "HANDOFF", "]]"],
    ["Sure, connecting you now. " + HANDOFF_MARKER],
])
def test_marker_filter_hides_handoff_marker_across_chunks(pieces):
    f = _MarkerFilter(HANDOFF_MARKER)
    out = "".join(f.feed(p) for p in pieces) + f.flush()
    assert out == "Sure, connecting you now. " and f.found


def test_marker_filter_passes_normal_brackets():
    f = _MarkerFilter(HANDOFF_MARKER)
    out = f.feed("Costs $29 [1") + f.feed("].") + f.flush()
    assert out == "Costs $29 [1]." and not f.found


def test_small_talk_detection():
    assert is_small_talk("Hi!") and is_small_talk("thank you")
    assert not is_small_talk("Hi, how much is Pro?")


@pytest.mark.asyncio
@pytest.mark.parametrize("url", ["http://127.0.0.1/admin", "http://localhost:8000", "http://169.254.169.254/latest",
                                 "file:///etc/passwd", "http://10.0.0.5/"])
async def test_ssrf_guard_blocks_internal_urls(url):
    with pytest.raises(BlockedURLError):
        await assert_public_url(url)


@pytest.mark.parametrize("text,expected", [
    ("I want to talk to a real person about my billing please", True),
    ("Can I speak to someone from sales?", True),
    ("connect me with a human", True),
    ("How do I add a team member?", False),
    ("How do I connect Slack to my team channel?", False),
    ("How do I contact support?", False),
    ("How many users can I have on Pro?", False),
])
def test_wants_human(text, expected):
    from app.rag.generation import wants_human

    assert wants_human(text) is expected


def test_history_citations_are_stripped():
    from app.rag.generation import strip_citations

    assert strip_citations("Pro is $29 [1]. Trial is 14 days [4][2].") == "Pro is $29. Trial is 14 days."
