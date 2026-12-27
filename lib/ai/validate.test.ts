import { describe, expect, it } from "vitest";
import { cardContentHash } from "../hash";
import { validateEditedCard, validateGeneratedCards } from "./validate";

const CHUNK =
  "**自注意力**对输入顺序不敏感：如果把 token 换序，输出也会随之换序，但模型无法区分原始顺序。因此 Transformer 需要位置编码注入顺序信息。";

const qaCard = {
  type: "qa",
  question: "没有位置编码的 Transformer 为什么分不清词序？",
  answer: "因为自注意力对输入顺序不敏感，需要位置编码注入顺序信息。",
  explanation: "自注意力按内容相关性聚合信息，本身不含位置；位置编码补上了顺序信息。",
  quote: "自注意力对输入顺序不敏感：如果把 token 换序，输出也会随之换序，但模型无法区分原始顺序。",
  tags: ["位置编码"],
  difficulty: 2,
};

const options = ["SFT", "RLHF", "DPO", "预训练"];

const mcqCard = {
  type: "mcq",
  question: "以下哪种偏好对齐方法不需要单独训练奖励模型？",
  answer: "DPO",
  options,
  answerIndex: 2,
  explanation: "DPO 直接使用偏好数据优化策略，不需要单独的奖励模型。",
  quote: "因此 Transformer 需要位置编码注入顺序信息。",
  tags: ["DPO"],
  difficulty: 2,
};

describe("validateGeneratedCards", () => {
  it("accepts a valid QA card and strips Markdown markers from the quote check", () => {
    const result = validateGeneratedCards([qaCard], { types: ["qa"], chunkText: CHUNK });
    expect(result.rejected).toEqual([]);
    expect(result.accepted).toHaveLength(1);
    expect(result.accepted[0].question).toBe(qaCard.question);
  });

  it("rejects a rewritten quote, a too-short quote and an unrelated quote", () => {
    for (const quote of [
      "自注意力对顺序不敏感，需要位置编码。",
      "太短",
      "这句话完全没有出现在资料片段中。",
    ]) {
      const result = validateGeneratedCards(
        [{ ...qaCard, quote }],
        { chunkText: CHUNK, types: ["qa"] },
      );
      expect(result.accepted).toHaveLength(0);
      expect(result.rejected[0].reason).toBe("quote");
    }
  });

  it("rejects questions with self references", () => {
    for (const phrase of ["上述", "上文", "文中", "该段", "本段", "上一段", "这段", "本文"]) {
      const result = validateGeneratedCards(
        [{ ...qaCard, question: `根据${phrase}，Transformer 为什么需要位置编码？` }],
        { chunkText: CHUNK, types: ["qa"] },
      );
      expect(result.rejected[0].reason).toBe("format");
    }
  });

  it("rejects type mismatch", () => {
    const result = validateGeneratedCards([qaCard], { types: ["mcq"], chunkText: CHUNK });
    expect(result.accepted).toHaveLength(0);
    expect(result.rejected[0].reason).toBe("type");
  });

  it("rejects invalid lengths", () => {
    const shortQuestion = validateGeneratedCards(
      [{ ...qaCard, question: "为什么？" }],
      { chunkText: CHUNK, types: ["qa"] },
    );
    expect(shortQuestion.rejected[0].reason).toBe("format");
    const shortExplanation = validateGeneratedCards(
      [{ ...qaCard, explanation: "太短" }],
      { chunkText: CHUNK, types: ["qa"] },
    );
    expect(shortExplanation.rejected[0].reason).toBe("format");
  });

  it("validates cloze exactly one blank and answer equality", () => {
    const good = validateGeneratedCards(
      [
        {
          ...qaCard,
          type: "cloze",
          question: "Transformer 需要 {{c1::位置编码}} 注入顺序信息。",
          answer: "位置编码",
        },
      ],
      { chunkText: CHUNK, types: ["cloze"] },
    );
    expect(good.accepted).toHaveLength(1);
    for (const bad of [
      { question: "Transformer 需要位置编码注入顺序信息。", answer: "位置编码" },
      {
        question: "Transformer 需要 {{c1::位置编码}} 和 {{c1::顺序信息}}。",
        answer: "位置编码",
      },
      { question: "Transformer 需要 {{c1::位置编码}} 注入顺序信息。", answer: "其他" },
    ]) {
      const result = validateGeneratedCards([{ ...qaCard, type: "cloze", ...bad }], {
        chunkText: CHUNK,
        types: ["cloze"],
      });
      expect(result.accepted).toHaveLength(0);
      expect(result.rejected[0].reason).toBe("format");
    }
  });

  it("validates MCQ options, answer index and banned options", () => {
    const good = validateGeneratedCards([mcqCard], { chunkText: CHUNK, types: ["mcq"] });
    expect(good.accepted[0]).toMatchObject({ type: "mcq", options, answerIndex: 2 });

    const cases = [
      { ...mcqCard, options: ["A", "B", "C"] },
      { ...mcqCard, options: ["A", "A", "C", "D"] },
      { ...mcqCard, options: ["A", "B", "C", ""] },
      { ...mcqCard, options: ["A", "B", "C", "以上都对"] },
      { ...mcqCard, options: ["A", "B", "C", "None of the above"] },
      { ...mcqCard, answerIndex: 4 },
      { ...mcqCard, answerIndex: 1.5 },
    ];
    for (const card of cases) {
      const result = validateGeneratedCards([card], { chunkText: CHUNK, types: ["mcq"] });
      expect(result.accepted).toHaveLength(0);
      expect(result.rejected[0].reason).toBe("format");
    }
  });

  it("rejects duplicate questions within a batch and against existing hashes", () => {
    const first = validateGeneratedCards([qaCard, { ...qaCard }], {
      chunkText: CHUNK,
      types: ["qa"],
    });
    expect(first.accepted).toHaveLength(1);
    expect(first.rejected).toHaveLength(1);
    expect(first.rejected[0].reason).toBe("duplicate");

    const existing = new Set([cardContentHash(qaCard.question)]);
    const second = validateGeneratedCards([qaCard], {
      chunkText: CHUNK,
      types: ["qa"],
      existingHashes: existing,
    });
    expect(second.accepted).toHaveLength(0);
    expect(second.rejected[0].reason).toBe("duplicate");
  });

  it("keeps valid cards when other cards are rejected", () => {
    const result = validateGeneratedCards(
      [qaCard, { ...qaCard, question: "上文说了什么？", answer: "x" }, mcqCard],
      { chunkText: CHUNK, types: ["qa", "mcq"] },
    );
    expect(result.accepted).toHaveLength(2);
    expect(result.rejected).toHaveLength(1);
  });

  it("normalises tags/difficulty and disables quote checking when asked", () => {
    const result = validateGeneratedCards(
      [{ ...qaCard, quote: "这是一段与资料无关但长度足够的引用文本。", tags: ["a", "b", "c", "d"], difficulty: 9 }],
      { chunkText: CHUNK, checkQuote: false },
    );
    expect(result.accepted).toHaveLength(1);
    expect(result.accepted[0].tags).toEqual(["a", "b", "c"]);
    expect(result.accepted[0].difficulty).toBe(2);
  });
});

describe("validateEditedCard", () => {
  it("accepts edited fields and rejects cloze / MCQ mistakes", () => {
    const good = validateEditedCard({
      type: "qa",
      question: "编辑后的自包含问题是什么？",
      answer: "一个答案",
      explanation: "这是一个足够长的解析内容。",
      quote: qaCard.quote,
    });
    expect(good.ok).toBe(true);

    const badCloze = validateEditedCard({
      type: "cloze",
      question: "缺少挖空的问题",
      answer: "x",
      explanation: "这是一个足够长的解析内容。",
      quote: qaCard.quote,
    });
    expect(badCloze.ok).toBe(false);

    const badMcq = validateEditedCard({
      type: "mcq",
      question: "编辑后的选择题？",
      answer: "A",
      explanation: "这是一个足够长的解析内容。",
      quote: qaCard.quote,
      options: ["A", "A", "C", "D"],
      answerIndex: 0,
    });
    expect(badMcq.ok).toBe(false);
  });
});
