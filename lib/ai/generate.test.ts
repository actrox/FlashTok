import { describe, expect, it } from "vitest";
import { cardContentHash } from "../hash";
import { chunkMarkdown } from "../markdown";
import type { AiConfig } from "./client";
import {
  aggregateRejections,
  autoCardsPerChunk,
  generateChunkCards,
  parseCardsPayload,
  resolveCardsPerChunk,
  stripJsonFence,
  summarizeRejections,
  type ChunkGenerationInput,
} from "./generate";

const config: AiConfig = {
  provider: "mock",
  baseUrl: "https://mock.test/v1",
  model: "mock-model",
  apiKey: "sk-test",
  jsonMode: true,
};

const markdown = `## 自注意力

**自注意力**对输入顺序不敏感：如果把 token 换序，输出也会随之换序，但模型无法区分原始顺序。因此 Transformer 需要位置编码注入顺序信息。`;

const [chunk] = chunkMarkdown("source-1", markdown);

const goodCard = {
  type: "qa",
  question: "没有位置编码的 Transformer 为什么分不清词序？",
  answer: "因为自注意力对输入顺序不敏感，需要位置编码注入顺序信息。",
  explanation: "自注意力按内容相关性聚合信息，本身不含位置；位置编码补上了顺序信息。",
  quote: "自注意力对输入顺序不敏感：如果把 token 换序，输出也会随之换序，但模型无法区分原始顺序。",
  tags: ["位置编码"],
  difficulty: 2,
};

function aiResponse(cards: unknown[], status = 200): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ cards }) } }],
      usage: { prompt_tokens: 12, completion_tokens: 34 },
    }),
    { status, headers: { "Content-Type": "application/json" } },
  );
}

function input(overrides: Partial<ChunkGenerationInput> = {}): ChunkGenerationInput {
  return {
    config,
    chunk,
    sourceTitle: "AI 基础",
    types: ["qa"],
    cardsPerChunk: 1,
    existingQuestions: [],
    existingHashes: new Set<string>(),
    ...overrides,
  };
}

describe("payload parsing", () => {
  it("strips JSON fences and returns cards", () => {
    const fenced = "```json\n" + JSON.stringify({ cards: [goodCard] }) + "\n```";
    expect(stripJsonFence(fenced).startsWith("{")).toBe(true);
    expect(parseCardsPayload(fenced)).toHaveLength(1);
  });

  it("accepts explanatory text around the JSON object", () => {
    expect(parseCardsPayload(`Here you go: ${JSON.stringify({ cards: [] })} thanks`)).toEqual([]);
  });

  it("throws on invalid JSON or a wrong envelope", () => {
    expect(() => parseCardsPayload("not json")).toThrow();
    expect(() => parseCardsPayload('{"items":[]}')).toThrow();
    expect(() => parseCardsPayload('{"cards":"nope"}')).toThrow();
  });
});

describe("card counts", () => {
  it("uses auto = clamp(round(chars / 350), 2, 6)", () => {
    expect(autoCardsPerChunk(100)).toBe(2);
    expect(autoCardsPerChunk(700)).toBe(2);
    expect(autoCardsPerChunk(1400)).toBe(4);
    expect(autoCardsPerChunk(5000)).toBe(6);
    expect(resolveCardsPerChunk("auto", 1400)).toBe(4);
    expect(resolveCardsPerChunk(99, 1400)).toBe(8);
    expect(resolveCardsPerChunk(0, 1400)).toBe(1);
  });
});

describe("generateChunkCards", () => {
  it("returns accepted cards and usage with one request", async () => {
    let calls = 0;
    const fakeFetch = (async () => {
      calls += 1;
      return aiResponse([goodCard]);
    }) as typeof fetch;
    const result = await generateChunkCards(input({ fetchImpl: fakeFetch }));
    expect(calls).toBe(1);
    expect(result.accepted).toHaveLength(1);
    expect(result.rejected).toEqual([]);
    expect(result.attempts).toBe(1);
    expect(result.error).toBeUndefined();
    expect(result.usage).toEqual({ input: 12, output: 34 });
  });

  it("retries once with an error message after invalid JSON", async () => {
    let calls = 0;
    const bodies: string[] = [];
    const fakeFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      bodies.push(String(init?.body));
      if (calls === 1) {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: "这不是 JSON" } }] }),
          { status: 200 },
        );
      }
      return aiResponse([goodCard]);
    }) as typeof fetch;
    const result = await generateChunkCards(input({ fetchImpl: fakeFetch }));
    expect(calls).toBe(2);
    expect(result.attempts).toBe(2);
    expect(result.accepted).toHaveLength(1);
    expect(bodies[1]).toContain("未通过校验");
  });

  it("retries once when all cards fail validation, then reports rejected reasons", async () => {
    let calls = 0;
    const bad = { ...goodCard, quote: "这句话完全没有出现在资料片段中。" };
    const fakeFetch = (async () => {
      calls += 1;
      return aiResponse([bad]);
    }) as typeof fetch;
    const result = await generateChunkCards(input({ fetchImpl: fakeFetch }));
    expect(calls).toBe(2);
    expect(result.attempts).toBe(2);
    expect(result.accepted).toHaveLength(0);
    expect(result.rejected[0].reason).toBe("quote");
    expect(result.error).toContain("引用");
  });

  it("accepts partial results without a second call", async () => {
    let calls = 0;
    const fakeFetch = (async () => {
      calls += 1;
      return aiResponse([goodCard, { ...goodCard, question: "另一个问题？", quote: "无关内容" }]);
    }) as typeof fetch;
    const result = await generateChunkCards(input({ fetchImpl: fakeFetch }));
    expect(calls).toBe(1);
    expect(result.accepted).toHaveLength(1);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0].reason).toBe("quote");
  });

  it("treats an empty cards array as a valid, non-retried empty result", async () => {
    let calls = 0;
    const fakeFetch = (async () => {
      calls += 1;
      return aiResponse([]);
    }) as typeof fetch;
    const result = await generateChunkCards(input({ fetchImpl: fakeFetch }));
    expect(calls).toBe(1);
    expect(result.empty).toBe(true);
    expect(result.error).toBeUndefined();
  });

  it("deduplicates against hashes passed by the caller", async () => {
    let calls = 0;
    const fakeFetch = (async () => {
      calls += 1;
      return aiResponse([goodCard]);
    }) as typeof fetch;
    const result = await generateChunkCards(
      input({
        fetchImpl: fakeFetch,
        existingHashes: new Set([cardContentHash(goodCard.question)]),
      }),
    );
    expect(calls).toBe(2);
    expect(result.accepted).toHaveLength(0);
    expect(result.rejected[0].reason).toBe("duplicate");
  });

  it("propagates a fixed HTTP error instead of retrying forever", async () => {
    const fakeFetch = (async () => new Response("{}", { status: 500 })) as typeof fetch;
    await expect(generateChunkCards(input({ fetchImpl: fakeFetch }))).rejects.toMatchObject({
      name: "AiError",
      status: 500,
    });
  });
});

describe("rejection summaries", () => {
  it("aggregates and labels reasons", () => {
    expect(
      aggregateRejections([
        { reason: "quote" },
        { reason: "quote" },
        { reason: "duplicate" },
      ]),
    ).toEqual([
      { reason: "quote", count: 2 },
      { reason: "duplicate", count: 1 },
    ]);
    expect(
      summarizeRejections([
        { reason: "quote", message: "a" },
        { reason: "duplicate", message: "b" },
      ]),
    ).toContain("引用对不上 1 张");
  });
});
