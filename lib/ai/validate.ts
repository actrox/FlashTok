import { z } from "zod";
import { cardContentHash, normalizeQuestion } from "../hash";
import { parseCloze, quoteSupported } from "../markdown";
import type { CardType, GeneratedCard } from "../schema";

export type RejectReason = "type" | "format" | "quote" | "duplicate";

export const REJECT_REASON_LABELS: Record<RejectReason, string> = {
  type: "题型不符",
  format: "格式错误",
  quote: "引用对不上",
  duplicate: "重复",
};

export const REJECT_REASON_ORDER: RejectReason[] = ["type", "format", "quote", "duplicate"];

export interface RejectedCard {
  reason: RejectReason;
  message: string;
}

const RawGeneratedCardSchema = z.object({
  type: z.string(),
  question: z.string(),
  answer: z.string(),
  options: z.array(z.string()).optional(),
  answerIndex: z.unknown().optional(),
  explanation: z.string(),
  quote: z.string(),
  tags: z.array(z.string()).optional(),
  difficulty: z.unknown().optional(),
});

const SELF_REFERENCE_PATTERNS = [
  /上文/,
  /上述/,
  /文中/,
  /该段/,
  /本段/,
  /上一段/,
  /这段/,
  /本文/,
  /前述/,
  /前面提到/,
  /the above/i,
  /above passage/i,
  /this passage/i,
  /this section/i,
  /the preceding/i,
];

export const BANNED_MCQ_OPTION_PATTERNS = [
  /以上都对/,
  /以上都不对/,
  /以上均对/,
  /以上均不对/,
  /以上全部正确/,
  /以上全部错误/,
  /all of the above/i,
  /none of the above/i,
  /all the above/i,
];

export function hasSelfReference(text: string): boolean {
  return SELF_REFERENCE_PATTERNS.some((pattern) => pattern.test(text));
}

function hasBannedOption(option: string): boolean {
  return BANNED_MCQ_OPTION_PATTERNS.some((pattern) => pattern.test(option));
}

function checkCoreLengths(card: {
  question: string;
  answer: string;
  explanation: string;
}): string | null {
  if (card.question.length < 5 || card.question.length > 300) {
    return "question 需为 5–300 字";
  }
  if (card.answer.length < 1 || card.answer.length > 500) {
    return "answer 需为 1–500 字";
  }
  if (card.explanation.length < 10 || card.explanation.length > 800) {
    return "explanation 需为 10–800 字";
  }
  return null;
}

function isQuoteLengthValid(quote: string): boolean {
  return quote.length >= 8 && quote.length <= 300;
}

/** Validate the type-specific shape. No quote/source checks here; those live in
 *  validateGeneratedCards because they need the chunk. */
function validateTypeShape(
  type: CardType,
  question: string,
  answer: string,
  optionsInput: string[] | undefined,
  answerIndexInput: unknown,
): { options?: [string, string, string, string]; answerIndex?: 0 | 1 | 2 | 3 } | { error: string } {
  if (!question || !answer) return { error: "question / answer 不能为空" };

  if (type === "qa") {
    return {};
  }

  if (type === "cloze") {
    if (!parseCloze(question, answer)) {
      return { error: "cloze 必须恰好包含一个 {{c1::…}}，且 answer 必须等于挖空内容" };
    }
    return {};
  }

  const options = (optionsInput ?? []).map((option) => option.trim());
  if (options.length !== 4) return { error: "mcq 必须恰好有 4 个选项" };
  if (options.some((option) => option.length === 0)) return { error: "mcq 选项不能为空" };
  if (new Set(options).size !== 4) return { error: "mcq 的 4 个选项必须互不相同" };
  if (options.some(hasBannedOption)) return { error: "mcq 不能使用“以上都对 / 以上都不对”类选项" };
  if (
    typeof answerIndexInput !== "number" ||
    !Number.isInteger(answerIndexInput) ||
    answerIndexInput < 0 ||
    answerIndexInput > 3
  ) {
    return { error: "mcq 的 answerIndex 必须是 0–3 的整数" };
  }
  return {
    options: options as [string, string, string, string],
    answerIndex: answerIndexInput as 0 | 1 | 2 | 3,
  };
}

function normalizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const tags = value
    .filter((tag): tag is string => typeof tag === "string")
    .map((tag) => tag.trim())
    .filter(Boolean);
  return [...new Set(tags)].slice(0, 3);
}

function normalizeDifficulty(value: unknown): 1 | 2 | 3 {
  if (value === 1 || value === 2 || value === 3) return value;
  const number = Number(value);
  if (number === 1 || number === 2 || number === 3) return number;
  return 2;
}

export interface ValidateCardsOptions {
  /** When provided, the card type must be one of these. */
  types?: CardType[];
  /** Chunk Markdown used to verify quote support. */
  chunkText: string;
  /** contentHashes already present in the database. */
  existingHashes?: Set<string>;
  /** Enforce the quote must appear in the chunk. Defaults to true. */
  checkQuote?: boolean;
}

export interface ValidateCardsResult {
  accepted: GeneratedCard[];
  rejected: RejectedCard[];
}

/** Validate AI-generated cards one by one. A bad card never discards the good ones. */
export function validateGeneratedCards(
  rawCards: unknown[],
  { types, chunkText, existingHashes = new Set<string>(), checkQuote = true }: ValidateCardsOptions,
): ValidateCardsResult {
  const accepted: GeneratedCard[] = [];
  const rejected: RejectedCard[] = [];
  const seen = new Set(existingHashes);
  const allowedTypes = types && types.length > 0 ? new Set(types) : null;

  for (const raw of rawCards) {
    const parsed = RawGeneratedCardSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      rejected.push({
        reason: "format",
        message: `${issue?.path.join(".") || "card"}: ${issue?.message || "格式错误"}`,
      });
      continue;
    }
    const data = parsed.data;
    const type = data.type.trim() as CardType;

    if (!["qa", "cloze", "mcq"].includes(type) || (allowedTypes && !allowedTypes.has(type))) {
      rejected.push({ reason: "type", message: `不允许的题型：${data.type}` });
      continue;
    }

    const question = data.question.trim();
    const answer = data.answer.trim();
    const explanation = data.explanation.trim();
    const quote = data.quote.trim();

    if (!isQuoteLengthValid(quote)) {
      rejected.push({ reason: "quote", message: "quote 需为 8–300 字" });
      continue;
    }

    const lengthError = checkCoreLengths({ question, answer, explanation });
    if (lengthError) {
      rejected.push({ reason: "format", message: lengthError });
      continue;
    }

    if (hasSelfReference(question)) {
      rejected.push({ reason: "format", message: "问题包含指代（上文 / 上述 / 文中 / 该段 / 本段…）" });
      continue;
    }

    const shape = validateTypeShape(type, question, answer, data.options, data.answerIndex);
    if ("error" in shape) {
      rejected.push({ reason: "format", message: shape.error });
      continue;
    }

    if (checkQuote) {
      if (!quoteSupported(quote, chunkText)) {
        rejected.push({ reason: "quote", message: "quote 在资料片段中找不到（改写或过短）" });
        continue;
      }
    }

    const contentHash = cardContentHash(question);
    if (seen.has(contentHash)) {
      rejected.push({ reason: "duplicate", message: `重复问题：${question.slice(0, 40)}` });
      continue;
    }

    seen.add(contentHash);
    accepted.push({
      type,
      question,
      answer,
      explanation,
      quote,
      ...(shape.options ? { options: shape.options } : {}),
      ...(shape.answerIndex !== undefined ? { answerIndex: shape.answerIndex } : {}),
      tags: normalizeTags(data.tags),
      difficulty: normalizeDifficulty(data.difficulty),
    });
  }

  return { accepted, rejected };
}

export interface EditableCardFields {
  type: CardType;
  question: string;
  answer: string;
  explanation: string;
  quote: string;
  options?: string[];
  answerIndex?: number;
  tags?: string[];
  difficulty?: number;
}

export type EditValidation =
  | { ok: true; fields: Required<Pick<GeneratedCard, "type" | "question" | "answer" | "explanation" | "quote" | "tags" | "difficulty">> & { options?: [string, string, string, string]; answerIndex?: 0 | 1 | 2 | 3 } }
  | { ok: false; error: string };

/** Validate user edits. Quote is checked for shape only (it is read-only in the UI). */
export function validateEditedCard(input: EditableCardFields): EditValidation {
  const question = input.question.trim();
  const answer = input.answer.trim();
  const explanation = input.explanation.trim();
  const quote = input.quote.trim();
  if (!question || !answer) return { ok: false, error: "问题和答案不能为空" };
  const lengthError = checkCoreLengths({ question, answer, explanation });
  if (lengthError) return { ok: false, error: lengthError };
  if (!isQuoteLengthValid(quote)) return { ok: false, error: "quote 需为 8–300 字" };
  if (hasSelfReference(question)) {
    return { ok: false, error: "问题必须自包含，不能包含“上文 / 上述 / 文中 / 该段 / 本段”等指代" };
  }
  const shape = validateTypeShape(input.type, question, answer, input.options, input.answerIndex);
  if ("error" in shape) return { ok: false, error: shape.error };
  return {
    ok: true,
    fields: {
      type: input.type,
      question,
      answer,
      explanation,
      quote,
      ...(shape.options ? { options: shape.options } : {}),
      ...(shape.answerIndex !== undefined ? { answerIndex: shape.answerIndex } : {}),
      tags: normalizeTags(input.tags),
      difficulty: normalizeDifficulty(input.difficulty),
    },
  };
}

export function questionHash(question: string): string {
  return cardContentHash(normalizeQuestion(question));
}
