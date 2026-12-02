"""Heading-aware chunking: split sections into ~max_chars pieces on paragraph/sentence boundaries."""

import re
from dataclasses import dataclass

from .parsing import Section


@dataclass
class Chunk:
    content: str
    heading: str | None
    page: int | None
    ordinal: int


_SENTENCE_END = re.compile(r"(?<=[.!?])\s+")


def _split_long(text: str, max_chars: int) -> list[str]:
    """Split one oversized paragraph on sentence boundaries, hard-cutting as a last resort."""
    pieces, current = [], ""
    for sentence in _SENTENCE_END.split(text):
        while len(sentence) > max_chars:
            pieces.append(sentence[:max_chars])
            sentence = sentence[max_chars:]
        if current and len(current) + len(sentence) + 1 > max_chars:
            pieces.append(current)
            current = sentence
        else:
            current = f"{current} {sentence}".strip()
    if current:
        pieces.append(current)
    return pieces


def chunk_sections(sections: list[Section], max_chars: int = 1200, overlap_chars: int = 150) -> list[Chunk]:
    chunks: list[Chunk] = []
    for section in sections:
        paragraphs: list[str] = []
        for para in re.split(r"\n\s*\n", section.text):
            para = re.sub(r"[ \t]+", " ", para).strip()
            if not para:
                continue
            paragraphs.extend(_split_long(para, max_chars) if len(para) > max_chars else [para])

        current = ""
        for para in paragraphs:
            if current and len(current) + len(para) + 2 > max_chars:
                chunks.append(Chunk(current, section.heading, section.page, len(chunks)))
                # Carry a short tail into the next chunk so facts split across a boundary stay retrievable.
                tail = current[-overlap_chars:]
                cut = tail.find(" ")
                current = (tail[cut + 1 :] if cut != -1 else tail) + "\n\n" + para
            else:
                current = f"{current}\n\n{para}" if current else para
        if current.strip():
            chunks.append(Chunk(current, section.heading, section.page, len(chunks)))
    return chunks


def embedding_text(chunk: Chunk, doc_title: str) -> str:
    """Prefix chunks with document title + heading so they embed with their context."""
    prefix = doc_title if not chunk.heading else f"{doc_title} > {chunk.heading}"
    return f"{prefix}\n{chunk.content}"
