import { GeneratedCardEnvelopeSchema, type CardType, type GeneratedCard, type SourceChunk } from "../schema";
import {
  type ChatMessage,
  type ChatUsage,
  type AiConfig,
  chatCompletion,
} from "./client";
import { SYSTEM_PROMPT, buildRepairInstruction, buildUserPrompt } from "./prompt";
import {
  REJECT_REASON_ORDER,
  type RejectReason,
  type RejectedCard,
  validateGeneratedCards,
} from "./validate";

export interface ChunkGenerationInput {
  config: AiConfig;
  chunk: SourceChunk;
  sourceTitle: string;
  types: CardType[];
  cardsPerChunk: number | "auto";
  existingQuestions: string[];
  existingHashes: Set<string>;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface ChunkGenerationResult {
  accepted: GeneratedCard[];
  rejected: RejectedCard[];
  usage: ChatUsage;
  attempts: number;
  /** Present when the chunk failed (request/parse/validation). Cancellation throws. */
  error?: string;
  /** AI returned a valid empty array: not an error, just low information. */
  empty: boolean;
}

export function autoCardsPerChunk(charCount: number): number {
  return Math.min(6, Math.max(2, Math.round(charCount / 350)));
}

export function resolveCardsPerChunk(cardsPerChunk: number | "auto", charCount: number): number {
  if (cardsPerChunk === "auto") return autoCardsPerChunk(charCount);
  return Math.min(8, Math.max(1, Math.round(cardsPerChunk)));
}

export function stripJsonFence(content: string): string {
  let text = content.replace(/^\uFEFF/, "").trim();
  if (text.startsWith("```")) {
    text = text.replace(/^```(?:json|JSON)?\s*\n?/, "");
    const closing = text.lastIndexOf("```");
    if (closing !== -1) text = text.slice(0, closing);
  }
  return text.trim();
}

/** Parse the model output: strip fences, take first { … last }, JSON.parse, envelope check. */
export function parseCardsPayload(content: string): unknown[] {
  const text = stripJsonFence(content);
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("没有找到 JSON 对象");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch (error) {
    throw new Error(`JSON 解析失败：${error instanceof Error ? error.message : "未知错误"}`);
  }
  const envelope = GeneratedCardEnvelopeSchema.safeParse(parsed);
  if (!envelope.success) {
    const issue = envelope.error.issues[0];
    throw new Error(`输出结构不符合 {"cards":[…]}: ${issue?.message ?? "格式错误"}`);
  }
  return envelope.data.cards;
}

export function summarizeRejections(rejected: RejectedCard[]): string {
  if (rejected.length === 0) return "";
  const counts = new Map<RejectReason, number>();
  for (const item of rejected) counts.set(item.reason, (counts.get(item.reason) || 0) + 1);
  return REJECT_REASON_ORDER.filter((reason) => counts.has(reason))
    .map((reason) => {
      const label = { type: "题型不符", format: "格式错误", quote: "引用对不上", duplicate: "重复" }[reason];
      return `${label} ${counts.get(reason)} 张`;
    })
    .join("；");
}

/** Aggregate rejections for GenerationRecord.rejected. */
export function aggregateRejections(
  rejected: { reason: string }[],
): { reason: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const item of rejected) counts.set(item.reason, (counts.get(item.reason) || 0) + 1);
  return REJECT_REASON_ORDER.map((reason) => ({ reason, count: counts.get(reason) || 0 })).filter(
    (item) => item.count > 0,
  );
}

/**
 * Generate cards for one chunk. Request errors are thrown (the UI marks the chunk
 * failed and may retry); parse/validation failures trigger at most ONE automatic
 * repair round, then return a result with rejected reasons / error.
 */
export async function generateChunkCards(input: ChunkGenerationInput): Promise<ChunkGenerationResult> {
  const {
    config,
    chunk,
    sourceTitle,
    types,
    cardsPerChunk,
    existingQuestions,
    existingHashes,
    signal,
    fetchImpl,
    timeoutMs,
  } = input;

  const count = resolveCardsPerChunk(cardsPerChunk, chunk.charCount);
  const maxTokens = Math.min(8000, 700 + count * 650);
  const baseMessages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: buildUserPrompt({
        title: sourceTitle,
        headingPath: chunk.headingPath,
        chunkText: chunk.text,
        count,
        types,
        existingQuestions,
      }),
    },
  ];
  const messages: ChatMessage[] = [...baseMessages];
  const usage: ChatUsage = { input: 0, output: 0 };
  let attempts = 0;
  let lastRejected: RejectedCard[] = [];

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    attempts = attempt;
    const result = await chatCompletion({
      config,
      messages,
      maxTokens,
      temperature: 0.2,
      timeoutMs,
      signal,
      fetchImpl,
    });
    usage.input = (usage.input ?? 0) + (result.usage?.input ?? 0);
    usage.output = (usage.output ?? 0) + (result.usage?.output ?? 0);

    let rawCards: unknown[];
    try {
      rawCards = parseCardsPayload(result.content);
    } catch (error) {
      const message = error instanceof Error ? error.message : "AI 输出解析失败";
      if (attempt === 1) {
        messages.push(
          { role: "assistant", content: result.content.slice(0, 6000) },
          { role: "user", content: buildRepairInstruction(message) },
        );
        continue;
      }
      return {
        accepted: [],
        rejected: lastRejected,
        usage,
        attempts,
        error: `AI 输出解析失败：${message}`,
        empty: false,
      };
    }

    const validation = validateGeneratedCards(rawCards, {
      types,
      chunkText: chunk.text,
      existingHashes,
    });

    if (validation.accepted.length > 0) {
      return {
        accepted: validation.accepted,
        rejected: validation.rejected,
        usage,
        attempts,
        empty: false,
      };
    }

    if (rawCards.length === 0) {
      return { accepted: [], rejected: [], usage, attempts, empty: true };
    }

    lastRejected = validation.rejected;
    if (attempt === 1) {
      const problem = summarizeRejections(validation.rejected) || "全部卡片未通过校验";
      messages.push(
        { role: "assistant", content: result.content.slice(0, 6000) },
        { role: "user", content: buildRepairInstruction(problem) },
      );
      continue;
    }

    return {
      accepted: [],
      rejected: lastRejected,
      usage,
      attempts,
      error: `所有卡片都未通过校验（${summarizeRejections(validation.rejected)}）`,
      empty: false,
    };
  }

  return {
    accepted: [],
    rejected: lastRejected,
    usage,
    attempts,
    error: "生成失败",
    empty: false,
  };
}
