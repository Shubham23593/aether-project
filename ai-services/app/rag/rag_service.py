
from app.gemini_client import generate_content_with_fallback, get_gemini_client
from app.rag.prompt import build_rag_prompt
from app.retrieval.vector_search import search_similar_chunks
import asyncio

# Step 1: Generate answer using Gemini
def generate_answer(question: str, context: str) -> str:

    if not question.strip():
        raise ValueError("Question cannot be empty")

    prompt = build_rag_prompt(question, context)

    try:
        response = generate_content_with_fallback(
            client=get_gemini_client(),
            contents=prompt,
        )

        answer = response.text if response is not None else None

        if not answer:
            raise ValueError("Gemini returned an empty response")

        return answer.strip()

    except Exception as error:
        raise RuntimeError(
            f"Gemini API request failed: {error}"
        ) from error


# Step 2: Complete RAG pipeline
async def run_rag_pipeline(
    question: str,
    project_id: str,
    token: str,
    top_k: int = 5
) -> dict:

    if not question.strip():
        raise ValueError("Question cannot be empty")

    # Retrieve relevant chunks
    retrieved_chunks = await search_similar_chunks(
        question=question,
        project_id=project_id,
        token=token,
        top_k=top_k
    )

    # Handle no relevant results
    if not retrieved_chunks:
        return {
            "answer": "I could not find relevant information in the project documents.",
            "sources": []
        }

    # Combine retrieved chunks into context with section & page citations
    def _label(index: int, chunk: dict) -> str:
        parts = [f"Source {index}", f"document {chunk['documentId']}"]
        if chunk.get("pageNumber"):
            parts.append(f"page {chunk['pageNumber']}")
        if chunk.get("section"):
            parts.append(f"section {chunk['section']}")
        parts.append(f"chunk {chunk['chunkIndex']}")
        return "[" + " | ".join(parts) + "]"

    context = "\n\n".join(
        f"{_label(index, chunk)}\n{chunk['text']}"
        for index, chunk in enumerate(retrieved_chunks, start=1)
    )

    # Generate answer using Gemini
    answer = await asyncio.to_thread(generate_answer, question, context)

    # Prepare source information
    sources = [
        {
            "sourceNumber": index,
            "documentId": chunk["documentId"],
            "chunkIndex": chunk["chunkIndex"],
            "similarity": chunk["similarity"],
            "text": chunk["text"],
            "section": chunk.get("section"),
            "pageNumber": chunk.get("pageNumber"),
        }
        for index, chunk in enumerate(retrieved_chunks, start=1)
    ]

    return {
        "answer": answer,
        "sources": sources
    }
