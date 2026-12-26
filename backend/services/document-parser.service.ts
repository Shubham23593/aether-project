import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";

export type ParsedDocumentResult = {
  text: string;
  pageCount: number | null;
  isScannedPdf: boolean;
  contentHash: string;
};

export async function validateFileSignature(filePath: string, fileType: string): Promise<void> {
  const bytes = await fs.readFile(filePath);
  if (!bytes.length) throw new Error("EMPTY_FILE");

  if (fileType === "pdf") {
    const header = bytes.subarray(0, 5).toString("ascii");
    if (!header.startsWith("%PDF-")) throw new Error("INVALID_PDF_SIGNATURE");
    return;
  }

  if (fileType === "docx") {
    // DOCX is a ZIP container starting with PK\x03\x04
    if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      throw new Error("INVALID_DOCX_SIGNATURE");
    }
    return;
  }

  if (fileType === "txt" || fileType === "md") {
    if (bytes.includes(0)) throw new Error("BINARY_TEXT_FILE");
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return;
  }

  throw new Error(`Unsupported file extension: ${path.extname(filePath)}`);
}

export async function computeFileHash(filePath: string): Promise<string> {
  const data = await fs.readFile(filePath);
  return createHash("sha256").update(data).digest("hex");
}

export async function extractDocumentTextDetailed(filePath: string, fileType: string): Promise<ParsedDocumentResult> {
  await validateFileSignature(filePath, fileType);
  const contentHash = await computeFileHash(filePath);

  if (fileType === "txt" || fileType === "md") {
    const text = (await fs.readFile(filePath, "utf8")).trim();
    if (!text) throw new Error("EMPTY_TEXT");
    return { text, pageCount: null, isScannedPdf: false, contentHash };
  }

  if (fileType === "docx") {
    const result = await mammoth.extractRawText({ path: filePath });
    const text = result.value.trim();
    if (!text) throw new Error("EMPTY_TEXT");
    return { text, pageCount: null, isScannedPdf: false, contentHash };
  }

  if (fileType === "pdf") {
    const data = await fs.readFile(filePath);
    const parser = new PDFParse({ data });
    try {
      const result = await parser.getText();
      const text = result.text.trim();
      const pageCount = Array.isArray((result as { pages?: unknown[] }).pages)
        ? (result as { pages: unknown[] }).pages.length
        : null;
      const isScannedPdf = text.length === 0 || (pageCount !== null && pageCount > 0 && text.length / pageCount < 25);
      return { text, pageCount, isScannedPdf, contentHash };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (/password|encrypted/i.test(msg)) throw new Error("PASSWORD_PROTECTED_PDF");
      throw new Error("CORRUPTED_PDF");
    } finally {
      await parser.destroy();
    }
  }

  throw new Error(`Unsupported file extension: ${path.extname(filePath)}`);
}

export async function extractDocumentText(filePath: string, fileType: string) {
  const result = await extractDocumentTextDetailed(filePath, fileType);
  return result.text;
}
