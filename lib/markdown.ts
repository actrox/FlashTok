import type { Nodes, Root, RootContent } from "mdast";
import { toString } from "mdast-util-to-string";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { sha256Hex } from "./hash";
import type { SourceChunk } from "./schema";

const parser = unified().use(remarkParse).use(remarkGfm);

const TARGET_CHUNK_CHARS = 1500;
const LONG_NODE_CHARS = 2000;
const MAX_CODE_CHARS = 4000;
const MIN_CHUNK_CHARS = 80;
const MAX_MERGED_CHARS = 2200;
const HARD_SPLIT_CHARS = 1800;

export function parseMarkdown(markdown: string): Root {
  return parser.parse(normalizeMarkdown(markdown)) as Root;
}

/** Normalise newlines, drop a BOM and strip YAML front matter. */
export function normalizeMarkdown(input: string): string {
  let text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (text.startsWith("---\n")) {
    const end = text.indexOf("\n---", 4);
    if (end !== -1) {
      const after = end + 4;
      if (after >= text.length || text[after] === "\n") {
        text = text.slice(after >= text.length ? after : after + 1);
      }
    }
  }
  return text;
}

/** Plain text of a Markdown fragment (headings, emphasis, links and code markers removed). */
export function plainText(markdown: string): string {
  try {
    return toString(parseMarkdown(markdown));
  } catch {
    return markdown;
  }
}

export function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function countChars(text: string): number {
  return Array.from(text.replace(/\s+/g, "")).length;
}

/** Chunk source char count uses plain text, ignoring whitespace. */
export function countPlainChars(markdown: string): number {
  return countChars(plainText(markdown));
}

/**
 * A quote is valid only when it is long enough and appears verbatim (after
 * whitespace normalisation) in the chunk's plain text. Markdown markers may be
 * removed by the model, but the words may not be rewritten.
 */
export function quoteSupported(quote: string, chunkMarkdown: string): boolean {
  const q = normalizeWhitespace(quote);
  if (q.length < 8 || q.length > 300) return false;
  return normalizeWhitespace(plainText(chunkMarkdown)).includes(q);
}

export function quoteSupportedInSource(quote: string, sourceMarkdown: string): boolean {
  return quoteSupported(quote, sourceMarkdown);
}

const CLOZE_RE = /\{\{c1::(.+?)\}\}/g;

export interface ClozeParts {
  before: string;
  blank: string;
  after: string;
}

/** Parse a cloze question. Exactly one {{c1::…}} placeholder is required and the
 *  answer must equal the hidden text. */
export function parseCloze(question: string, answer: string): ClozeParts | null {
  const matches = [...question.matchAll(CLOZE_RE)];
  if (matches.length !== 1) return null;
  const match = matches[0];
  const blank = match[1];
  if (!blank.trim()) return null;
  if (blank.trim() !== answer.trim()) return null;
  const index = match.index ?? 0;
  return {
    before: question.slice(0, index),
    blank,
    after: question.slice(index + match[0].length),
  };
}

export function clozeAnswers(question: string): string[] {
  return [...question.matchAll(CLOZE_RE)].map((match) => match[1]);
}

/* -------------------------------------------------------------------------- */
/* Chunking                                                                   */
/* -------------------------------------------------------------------------- */

interface Piece {
  text: string;
  plainChars: number;
  truncated: boolean;
}

interface RawChunk {
  headingPath: string[];
  text: string;
  truncated: boolean;
}

function nodeText(content: string, node: Nodes): string {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (typeof start !== "number" || typeof end !== "number") return "";
  return content.slice(start, end).trim();
}

function finishFence(raw: string, fence: string): string {
  return raw.endsWith("\n") ? raw : `${raw}\n`;
}

/** Truncate an oversized code block while keeping the fence balanced. */
function truncateCodeBlock(raw: string): { text: string; truncated: boolean } {
  if (raw.length <= MAX_CODE_CHARS) return { text: raw, truncated: false };
  const lines = raw.split("\n");
  const fenceMatch = /^(\s*)(`{3,}|~{3,})/.exec(lines[0] ?? "");
  const fence = fenceMatch ? fenceMatch[2] : "```";
  const kept: string[] = [];
  let size = 0;
  for (const line of lines) {
    if (size + line.length + 1 > MAX_CODE_CHARS - 40) break;
    kept.push(line);
    size += line.length + 1;
  }
  let text = `${kept.join("\n").trimEnd()}\n…（代码块过长，已截断）\n${fence}`;
  text = finishFence(text, fence);
  return { text, truncated: true };
}

function hardSplit(text: string, maxChars: number): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf("\n", maxChars);
    if (cut < maxChars * 0.6) cut = rest.lastIndexOf(" ", maxChars);
    if (cut < maxChars * 0.6) cut = maxChars;
    pieces.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).replace(/^\s+/, "");
  }
  if (rest.trim()) pieces.push(rest.trim());
  return pieces.filter(Boolean);
}

/** Split a long non-code node by paragraphs, then sentences, then hard boundaries. */
function splitLongText(raw: string, maxChars = HARD_SPLIT_CHARS): string[] {
  if (raw.length <= maxChars) return [raw.trim()].filter(Boolean);

  const parts: string[] = [];
  const paragraphs = raw.split(/\n{2,}/);
  for (const paragraph of paragraphs) {
    const trimmed = paragraph.trim();
    if (!trimmed) continue;
    if (trimmed.length <= maxChars) {
      parts.push(trimmed);
      continue;
    }
    // Split at sentence boundaries (Chinese and Latin punctuation), keeping the punctuation.
    const sentences = trimmed.split(/(?<=[。！？!?；;\.])\s*/).filter(Boolean);
    let current = "";
    for (const sentence of sentences) {
      if (!current) {
        if (sentence.length <= maxChars) {
          current = sentence;
        } else {
          parts.push(...hardSplit(sentence, maxChars));
        }
        continue;
      }
      if (current.length + sentence.length + 1 <= maxChars) {
        current = `${current}${sentence}`;
      } else {
        parts.push(current.trim());
        current = sentence;
      }
    }
    if (current.trim()) parts.push(current.trim());
  }
  // Re-pack tiny fragments produced by sentence splitting.
  const packed: string[] = [];
  let current = "";
  for (const part of parts) {
    if (part.length > maxChars) {
      if (current) {
        packed.push(current);
        current = "";
      }
      packed.push(...hardSplit(part, maxChars));
    } else if (!current) {
      current = part;
    } else if (current.length + part.length + 2 <= maxChars) {
      current = `${current}\n\n${part}`;
    } else {
      packed.push(current);
      current = part;
    }
  }
  if (current) packed.push(current);
  return packed.filter((part) => part.trim().length > 0);
}

function splitTable(raw: string, maxChars: number): string[] {
  const lines = raw.split("\n");
  if (lines.length < 3) return splitLongText(raw, maxChars);
  const header = lines.slice(0, 2);
  const headerLen = header.join("\n").length;
  const rows = lines.slice(2);
  const out: string[] = [];
  let current: string[] = [];
  let currentLen = headerLen;
  for (const row of rows) {
    if (current.length > 0 && currentLen + row.length + 1 > maxChars) {
      out.push([...header, ...current].join("\n"));
      current = [];
      currentLen = headerLen;
    }
    current.push(row);
    currentLen += row.length + 1;
  }
  if (current.length > 0) out.push([...header, ...current].join("\n"));
  return out;
}

function splitLongNode(raw: string, node: RootContent): string[] {
  if (node.type === "table") return splitTable(raw, HARD_SPLIT_CHARS);
  if (node.type === "list") {
    // Keep list structure where possible; split on line boundaries between items.
    const lines = raw.split("\n");
    const parts: string[] = [];
    let current = "";
    for (const line of lines) {
      if (current && current.length + line.length + 1 > HARD_SPLIT_CHARS) {
        parts.push(current.trimEnd());
        current = "";
      }
      current += `${current ? "\n" : ""}${line}`;
    }
    if (current.trim()) parts.push(current.trimEnd());
    return parts;
  }
  return splitLongText(raw, HARD_SPLIT_CHARS);
}

function toPieces(raw: string, node: RootContent): Piece[] {
  if (!raw) return [];
  if (node.type === "code") {
    const { text, truncated } = truncateCodeBlock(raw);
    return [{ text, plainChars: countPlainChars(text), truncated }];
  }
  if (raw.length > LONG_NODE_CHARS) {
    const pieces = splitLongNode(raw, node);
    return pieces.map((text) => ({ text, plainChars: countPlainChars(text), truncated: false }));
  }
  return [{ text: raw, plainChars: countPlainChars(raw), truncated: false }];
}

function finalizeChunks(chunks: RawChunk[]): RawChunk[] {
  const result: RawChunk[] = [];
  let i = 0;
  while (i < chunks.length) {
    const current = chunks[i];
    const next = chunks[i + 1];
    const small = countPlainChars(current.text) < MIN_CHUNK_CHARS;
    const sameSection =
      next && current.headingPath.join("\u0000") === next.headingPath.join("\u0000");
    const mergedLength = current.text.length + next?.text.length + 2;
    if (small && sameSection && next && mergedLength <= MAX_MERGED_CHARS) {
      result.push({
        headingPath: current.headingPath,
        text: `${current.text}\n\n${next.text}`,
        truncated: current.truncated || next.truncated,
      });
      i += 2;
      continue;
    }
    result.push(current);
    i += 1;
  }
  return result;
}

/**
 * Split Markdown into semantic chunks:
 * - H2/H3 start a new chunk; H1 acts as the document title (not part of headingPath)
 * - code blocks stay atomic (truncated only beyond ~4000 chars)
 * - long nodes split on paragraph/sentence boundaries
 * - chunks target 800–1500 chars, tiny tail chunks merge with their neighbour
 */
export function chunkMarkdown(sourceId: string, markdown: string): SourceChunk[] {
  const content = normalizeMarkdown(markdown);
  if (!content.trim()) return [];
  const tree = parseMarkdown(content);

  const headingStack: { depth: number; text: string }[] = [];
  const rawChunks: RawChunk[] = [];

  let currentPath: string[] = [];
  let sectionPieces: Piece[] = [];
  let buffer = "";
  let bufferTruncated = false;

  const currentBuffer = (): Piece | null => {
    if (!buffer.trim()) return null;
    const text = buffer.trim();
    return { text, plainChars: countPlainChars(text), truncated: bufferTruncated };
  };

  const flushBuffer = () => {
    const piece = currentBuffer();
    if (piece) sectionPieces.push(piece);
    buffer = "";
    bufferTruncated = false;
  };

  const pushSection = () => {
    flushBuffer();
    if (sectionPieces.length === 0) return;
    const merged = finalizeChunks(
      sectionPieces.map((piece) => ({
        headingPath: currentPath,
        text: piece.text,
        truncated: piece.truncated,
      })),
    );
    rawChunks.push(...merged);
    sectionPieces = [];
  };

  const addPiece = (piece: Piece) => {
    const text = piece.text.trim();
    if (!text) return;
    if (buffer.trim() && buffer.length + 2 + text.length > TARGET_CHUNK_CHARS) {
      flushBuffer();
    }
    if (buffer.trim()) {
      buffer = `${buffer}\n\n${text}`;
      bufferTruncated = bufferTruncated || piece.truncated;
    } else {
      buffer = text;
      bufferTruncated = piece.truncated;
    }
  };

  for (const node of tree.children) {
    if (node.type === "thematicBreak") continue;
    if (node.type === "heading" && node.depth <= 3) {
      pushSection();
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].depth >= node.depth) {
        headingStack.pop();
      }
      headingStack.push({
        depth: node.depth,
        text: normalizeWhitespace(toString(node)),
      });
      currentPath = headingStack.filter((heading) => heading.depth >= 2).map((heading) => heading.text);
      continue;
    }
    const raw = nodeText(content, node);
    if (!raw) continue;
    for (const piece of toPieces(raw, node)) addPiece(piece);
  }
  pushSection();

  const chunks: SourceChunk[] = rawChunks.map((chunk, index) => {
    const hash = sha256Hex(chunk.text);
    const id = `chunk-${sha256Hex(`${sourceId}|${chunk.headingPath.join(" > ")}|${chunk.text}`).slice(0, 16)}`;
    return {
      id,
      sourceId,
      order: index,
      headingPath: chunk.headingPath,
      text: chunk.text,
      hash,
      charCount: countPlainChars(chunk.text),
      sourceRevision: 0,
      ...(chunk.truncated ? { truncated: true } : {}),
    };
  });
  return chunks;
}

/** Extract an approximate outline for the editor. */
export function extractOutline(markdown: string): { depth: number; text: string }[] {
  try {
    const tree = parseMarkdown(markdown);
    return tree.children
      .filter((node): node is Extract<RootContent, { type: "heading" }> => node.type === "heading")
      .map((node) => ({ depth: node.depth, text: normalizeWhitespace(toString(node)) }))
      .filter((item) => item.text);
  } catch {
    return [];
  }
}

/** Best-effort title from the first H1 heading, then the first non-empty line. */
export function extractTitle(markdown: string, fallback = "未命名文档"): string {
  const outline = extractOutline(markdown).find((item) => item.depth === 1);
  if (outline) return outline.text.slice(0, 120);
  const firstLine = normalizeMarkdown(markdown)
    .split("\n")
    .map((line) => line.replace(/^#+\s*/, "").trim())
    .find(Boolean);
  return (firstLine || fallback).slice(0, 120);
}

/** Locate a quote in a source: prefer an exact plain-text match; returns the
 *  nearest heading context when possible. */
export function locateQuoteInSource(
  quote: string,
  sourceMarkdown: string,
): { found: boolean; headingPath?: string[] } {
  const q = normalizeWhitespace(quote);
  const tree = parseMarkdown(sourceMarkdown);
  const content = normalizeMarkdown(sourceMarkdown);
  const stack: { depth: number; text: string }[] = [];
  for (const node of tree.children) {
    if (node.type === "heading" && node.depth <= 3) {
      while (stack.length > 0 && stack[stack.length - 1].depth >= node.depth) stack.pop();
      stack.push({ depth: node.depth, text: normalizeWhitespace(toString(node)) });
      continue;
    }
    const raw = nodeText(content, node);
    if (raw && normalizeWhitespace(toString(node)).includes(q)) {
      return { found: true, headingPath: stack.filter((h) => h.depth >= 2).map((h) => h.text) };
    }
  }
  return { found: false };
}

export { MIN_CHUNK_CHARS, TARGET_CHUNK_CHARS };
