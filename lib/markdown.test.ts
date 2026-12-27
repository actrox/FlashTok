import { describe, expect, it } from "vitest";
import {
  chunkMarkdown,
  countChars,
  extractOutline,
  extractTitle,
  normalizeMarkdown,
  parseCloze,
  plainText,
  quoteSupported,
  quoteSupportedInSource,
} from "./markdown";
import { sha256Hex } from "./hash";

const longText = (char: string, count: number) => char.repeat(count);

describe("normalizeMarkdown / plainText", () => {
  it("strips BOM, normalises CRLF and removes front matter", () => {
    const md = "\uFEFF---\ntitle: Test\ntags: [a]\n---\n# Heading\r\n\r\nBody";
    const normalized = normalizeMarkdown(md);
    expect(normalized).not.toContain("title: Test");
    expect(normalized).toContain("# Heading\n\nBody");
  });

  it("keeps an unclosed front matter block as normal text", () => {
    const md = "---\nnot front matter without close\nbody";
    expect(normalizeMarkdown(md)).toBe(md);
  });

  it("extracts plain text from emphasis, links, code and lists", () => {
    const md = "**bold** and [link](https://example.com) and `code`\n\n- item one\n- item two";
    const text = plainText(md);
    expect(text).toContain("bold and link and code");
    expect(text).toContain("item one");
    expect(text).not.toContain("**");
    expect(text).not.toContain("https://example.com");
  });

  it("extracts H1 titles and headings for the editor outline", () => {
    const md = "# My Title\n\n## Section\n\n### Sub";
    expect(extractTitle(md)).toBe("My Title");
    expect(extractOutline(md)).toEqual([
      { depth: 1, text: "My Title" },
      { depth: 2, text: "Section" },
      { depth: 3, text: "Sub" },
    ]);
  });

  it("counts non-whitespace characters", () => {
    expect(countChars("你 好\nA B")).toBe(4);
  });
});

describe("quoteSupported", () => {
  it("matches plain text after Markdown markers are stripped", () => {
    const chunk = "**自注意力**对输入顺序不敏感，因此 Transformer 需要位置编码提供顺序信息。";
    const quote = "自注意力对输入顺序不敏感，因此 Transformer 需要位置编码提供顺序信息。";
    expect(quoteSupported(quote, chunk)).toBe(true);
  });

  it("normalises whitespace and supports quotes in source text", () => {
    const chunk = "第一句。\n第二句有  多余空白。";
    expect(quoteSupported("第一句。 第二句有 多余空白。", chunk)).toBe(true);
    expect(quoteSupportedInSource("第一句。 第二句有 多余空白。", chunk)).toBe(true);
  });

  it("rejects rewritten quotes and too-short quotes", () => {
    const chunk = "自注意力本身对输入顺序不敏感，因此需要位置编码。";
    expect(quoteSupported("自注意力对顺序不敏感，所以需要位置编码。", chunk)).toBe(false);
    expect(quoteSupported("太短", chunk)).toBe(false);
    expect(quoteSupported("自注意力本身对输入顺序不敏感", "不一样的内容")).toBe(false);
  });
});

describe("parseCloze", () => {
  it("parses exactly one blank whose content equals the answer", () => {
    expect(parseCloze("RAG 中常用 {{c1::rerank}} 重排。", "rerank")).toEqual({
      before: "RAG 中常用 ",
      blank: "rerank",
      after: " 重排。",
    });
  });

  it("rejects no blank, multiple blanks, empty blank and mismatched answer", () => {
    expect(parseCloze("没有挖空的问题", "x")).toBeNull();
    expect(parseCloze("{{c1::a}} 和 {{c1::b}}", "a")).toBeNull();
    expect(parseCloze("一个 {{c1::   }} 空", " ")).toBeNull();
    expect(parseCloze("一个 {{c1::rerank}} 空", "recall")).toBeNull();
  });
});

describe("chunkMarkdown", () => {
  it("starts a new chunk on each H2/H3 and keeps heading paths", () => {
    const md = `# Document title

## 一、RAG

${longText("甲", 100)}

### 1.1 重排

${longText("乙", 100)}

## 二、评测

${longText("丙", 100)}`;

    const chunks = chunkMarkdown("source-1", md);
    expect(chunks).toHaveLength(3);
    expect(chunks.map((chunk) => chunk.headingPath)).toEqual([
      ["一、RAG"],
      ["一、RAG", "1.1 重排"],
      ["二、评测"],
    ]);
    expect(chunks.every((chunk) => !chunk.text.includes("Document title"))).toBe(true);
    expect(chunks.map((chunk) => chunk.order)).toEqual([0, 1, 2]);
    expect(chunks.every((chunk, index) => chunk.id.startsWith("chunk-") && chunk.sourceId === "source-1")).toBe(
      true,
    );
    expect(chunks.every((chunk) => chunk.hash === sha256Hex(chunk.text))).toBe(true);
  });

  it("keeps H1 out of headingPath and treats H4 as body content", () => {
    const md = `# Title

#### 细节标题

${longText("字", 100)}`;
    const chunks = chunkMarkdown("s", md);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].headingPath).toEqual([]);
    expect(chunks[0].text).toContain("#### 细节标题");
  });

  it("keeps fenced code blocks atomic", () => {
    const code = "```ts\nexport function hello() {\n  return 'hi';\n}\n```";
    const md = `## 代码\n\n${longText("说明", 120)}\n\n${code}\n\n${longText("更多说明", 120)}`;
    const chunks = chunkMarkdown("s", md);
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    expect(chunks.some((chunk) => chunk.text.includes("export function hello()") && chunk.text.includes("```"))).toBe(
      true,
    );
    expect(chunks.every((chunk) => chunk.truncated !== true)).toBe(true);
  });

  it("truncates code blocks longer than 4000 chars and marks them", () => {
    const code = `\`\`\`js\n${longText("const value = 1;\n", 400)}\`\`\``;
    const chunks = chunkMarkdown("s", `## 长代码\n\n${code}`);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].truncated).toBe(true);
    expect(chunks[0].text).toContain("代码块过长，已截断");
    expect(chunks[0].text.length).toBeLessThan(4200);
  });

  it("splits a long paragraph into chunks near the target size without losing content", () => {
    const text = longText("这是一个很长的段落。", 600); // 6000 chars
    const chunks = chunkMarkdown("s", text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.text.length <= 1900)).toBe(true);
    expect(chunks.every((chunk, index) => chunk.order === index)).toBe(true);
    const total = chunks.reduce((sum, chunk) => sum + chunk.text.replace(/\s+/g, "").length, 0);
    expect(total).toBe(text.length);
  });

  it("packs headings-free documents by paragraphs", () => {
    const paragraphs = Array.from({ length: 16 }, (_, index) =>
      `第 ${index} 段讲一个独立的知识点。${longText("内容", 80)}`,
    );
    const chunks = chunkMarkdown("s", paragraphs.join("\n\n"));
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks.every((chunk) => chunk.headingPath.length === 0)).toBe(true);
    expect(chunks.every((chunk) => chunk.charCount > 0)).toBe(true);
  });

  it("merges a tiny tail into the previous chunk of the same section", () => {
    const big = longText("这是一个较长的句子。", 140); // 1400 chars
    const tail = "最后一句很短。";
    const chunks = chunkMarkdown("s", `## 标题\n\n${big}\n\n${tail}`);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toContain(tail);
  });

  it("does not merge across heading boundaries", () => {
    const md = `## A\n\n短句一。\n\n## B\n\n短句二。`;
    const chunks = chunkMarkdown("s", md);
    expect(chunks).toHaveLength(2);
    expect(chunks.map((chunk) => chunk.headingPath[0])).toEqual(["A", "B"]);
  });

  it("ignores blank documents, thematic breaks and empty sections", () => {
    expect(chunkMarkdown("s", "")).toEqual([]);
    expect(chunkMarkdown("s", "   \n\n")).toEqual([]);
    expect(chunkMarkdown("s", "---\n\n## Empty\n\n## Next\n\n内容在这里，足够长一些再放进去。")).toHaveLength(1);
  });

  it("produces stable ids for identical content and different ids across sources", () => {
    const md = `## A\n\n${longText("内容", 100)}`;
    const first = chunkMarkdown("s1", md);
    const again = chunkMarkdown("s1", md);
    const other = chunkMarkdown("s2", md);
    expect(first.map((chunk) => chunk.id)).toEqual(again.map((chunk) => chunk.id));
    expect(first[0].id).not.toBe(other[0].id);
  });

  it("splits tables with a repeated header and long lists on line boundaries", () => {
    const rows = Array.from({ length: 120 }, (_, index) => `| row ${index} | ${longText("值", 30)} |`);
    const table = ["| 列一 | 列二 |", "| --- | --- |", ...rows].join("\n");
    const tableChunks = chunkMarkdown("s", `## 表\n\n${table}`);
    expect(tableChunks.length).toBeGreaterThan(1);
    expect(tableChunks.every((chunk) => chunk.text.startsWith("| 列一 | 列二 |"))).toBe(true);
    const list = Array.from({ length: 200 }, (_, index) => `- item ${index} ${longText("内容", 20)}`).join("\n");
    const listChunks = chunkMarkdown("s", `## 列表\n\n${list}`);
    expect(listChunks.length).toBeGreaterThan(1);
    expect(listChunks.every((chunk) => chunk.text.includes("- item"))).toBe(true);
  });
});
