"""Turn uploaded files and HTML into a list of Sections (heading + text + optional page)."""

import io
import re
from dataclasses import dataclass

from bs4 import BeautifulSoup


@dataclass
class Section:
    text: str
    heading: str | None = None
    page: int | None = None


SUPPORTED_EXTENSIONS = {".pdf", ".docx", ".md", ".markdown", ".txt", ".csv", ".html", ".htm"}


class UnsupportedFileError(ValueError):
    pass


def parse_file(filename: str, data: bytes) -> list[Section]:
    ext = "." + filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext == ".pdf":
        return _parse_pdf(data)
    if ext == ".docx":
        return _parse_docx(data)
    if ext in {".md", ".markdown"}:
        return parse_markdown(_decode(data))
    if ext in {".html", ".htm"}:
        return parse_html(_decode(data))
    if ext in {".txt", ".csv"}:
        return [Section(text=_decode(data))]
    raise UnsupportedFileError(f"Unsupported file type '{ext or filename}'.")


def _decode(data: bytes) -> str:
    for enc in ("utf-8", "utf-16", "latin-1"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="ignore")


def _parse_pdf(data: bytes) -> list[Section]:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    sections = []
    for i, page in enumerate(reader.pages, start=1):
        text = (page.extract_text() or "").strip()
        if text:
            sections.append(Section(text=text, page=i))
    return sections


def _parse_docx(data: bytes) -> list[Section]:
    import docx

    document = docx.Document(io.BytesIO(data))
    sections: list[Section] = []
    heading: str | None = None
    buf: list[str] = []
    for para in document.paragraphs:
        text = para.text.strip()
        if not text:
            continue
        if para.style is not None and para.style.name.lower().startswith("heading"):
            if buf:
                sections.append(Section(text="\n".join(buf), heading=heading))
                buf = []
            heading = text
        else:
            buf.append(text)
    if buf:
        sections.append(Section(text="\n".join(buf), heading=heading))
    return sections


_MD_HEADING = re.compile(r"^(#{1,6})\s+(.*)$")


def parse_markdown(text: str) -> list[Section]:
    """Split markdown on headings, keeping a breadcrumb path like 'Billing > Refunds'."""
    sections: list[Section] = []
    path: list[tuple[int, str]] = []
    buf: list[str] = []

    def flush() -> None:
        body = "\n".join(buf).strip()
        if body:
            sections.append(Section(text=body, heading=" > ".join(h for _, h in path) or None))
        buf.clear()

    for line in text.splitlines():
        m = _MD_HEADING.match(line)
        if m:
            flush()
            level, title = len(m.group(1)), m.group(2).strip()
            path = [(lvl, h) for lvl, h in path if lvl < level] + [(level, title)]
        else:
            buf.append(line)
    flush()
    return sections


def parse_html(html: str) -> list[Section]:
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup(["script", "style", "nav", "footer", "header", "noscript", "svg", "form", "aside"]):
        tag.decompose()
    root = soup.find("main") or soup.find("article") or soup.body or soup
    sections: list[Section] = []
    heading: str | None = None
    buf: list[str] = []
    for el in root.find_all(["h1", "h2", "h3", "h4", "p", "li", "td", "pre", "blockquote"]):
        text = el.get_text(" ", strip=True)
        if not text:
            continue
        if el.name in {"h1", "h2", "h3", "h4"}:
            if buf:
                sections.append(Section(text="\n".join(buf), heading=heading))
                buf = []
            heading = text
        else:
            buf.append(text)
    if buf:
        sections.append(Section(text="\n".join(buf), heading=heading))
    return sections


def html_title(html: str) -> str | None:
    soup = BeautifulSoup(html, "html.parser")
    if soup.title and soup.title.string:
        return soup.title.string.strip()
    return None
