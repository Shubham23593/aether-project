import re
import tiktoken
from app.document_processing.cleaner import clean_text

_HEADING_RE = re.compile(
    r"^(?:#{1,6}\s+.+|\d+(?:\.\d+)*[.)]?\s+[A-Z][^\n]{2,90}|(?:SECTION|CHAPTER|APPENDIX)\s+[\w.]+[:\s-]*[^\n]*|[A-Z][A-Z0-9\s&/-]{4,60})$"
)


def _is_heading(line: str) -> bool:
    stripped = line.strip()
    if not stripped or len(stripped) > 100:
        return False
    if stripped.endswith(".") and not stripped.startswith("#"):
        return False
    return bool(_HEADING_RE.match(stripped))


def chunk_text_structured(
    text: str,
    chunk_size: int = 500,
    overlap: int = 50,
    page_number: int | None = None,
) -> list[dict]:
    """Split text into heading-aware, section-aware, paragraph-preserving token chunks."""
    if chunk_size <= 0 or overlap < 0 or overlap >= chunk_size:
        raise ValueError("Overlap must be smaller than the positive chunk size")

    cleaned = clean_text(text)
    if not cleaned:
        return []

    tokenizer = tiktoken.get_encoding("cl100k_base")
    raw_lines = [line.strip() for line in cleaned.splitlines() if line.strip()]

    sections: list[tuple[str | None, list[str]]] = []
    current_section: str | None = None
    current_paragraphs: list[str] = []

    for line in raw_lines:
        if _is_heading(line):
            if current_paragraphs:
                sections.append((current_section, current_paragraphs))
                current_paragraphs = []
            current_section = line.lstrip("#").strip()[:120]
            continue
        current_paragraphs.append(line)

    if current_paragraphs:
        sections.append((current_section, current_paragraphs))

    # Fallback if text had no line breaks or only headings.
    if not sections:
        sections = [(None, [cleaned])]

    results: list[dict] = []
    for section_title, paragraphs in sections:
        buffer: list[str] = []
        buffer_tokens = 0
        paragraph_start = 0

        for idx, paragraph in enumerate(paragraphs):
            p_tokens = tokenizer.encode(paragraph)
            if len(p_tokens) > chunk_size:
                if buffer:
                    results.append({
                        "text": "\n".join(buffer),
                        "section": section_title,
                        "pageNumber": page_number,
                        "paragraphIndex": paragraph_start,
                    })
                    buffer = []
                    buffer_tokens = 0
                start = 0
                while start < len(p_tokens):
                    end = start + chunk_size
                    piece = tokenizer.decode(p_tokens[start:end]).strip()
                    if piece:
                        results.append({
                            "text": piece,
                            "section": section_title,
                            "pageNumber": page_number,
                            "paragraphIndex": idx,
                        })
                    if end >= len(p_tokens):
                        break
                    start = end - overlap
                paragraph_start = idx + 1
                continue

            if buffer and buffer_tokens + len(p_tokens) > chunk_size:
                results.append({
                    "text": "\n".join(buffer),
                    "section": section_title,
                    "pageNumber": page_number,
                    "paragraphIndex": paragraph_start,
                })
                # Carry trailing overlap paragraph if it fits within overlap budget.
                tail = buffer[-1]
                tail_tokens = len(tokenizer.encode(tail))
                if overlap > 0 and tail_tokens <= overlap * 2:
                    buffer = [tail, paragraph]
                    buffer_tokens = tail_tokens + len(p_tokens)
                    paragraph_start = max(0, idx - 1)
                else:
                    buffer = [paragraph]
                    buffer_tokens = len(p_tokens)
                    paragraph_start = idx
            else:
                if not buffer:
                    paragraph_start = idx
                buffer.append(paragraph)
                buffer_tokens += len(p_tokens)

        if buffer:
            results.append({
                "text": "\n".join(buffer),
                "section": section_title,
                "pageNumber": page_number,
                "paragraphIndex": paragraph_start,
            })

    return results


def chunk_text(
    text: str,
    chunk_size: int = 500,
    overlap: int = 50
) -> list[str]:
    """Backward-compatible wrapper returning plain text chunks using heading-aware splitting."""
    return [item["text"] for item in chunk_text_structured(text, chunk_size=chunk_size, overlap=overlap)]
