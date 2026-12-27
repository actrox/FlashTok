import { db, type FlashTokDB } from "../db";
import { cardContentHash, makeId, sha256Hex } from "../hash";
import { chunkMarkdown, countPlainChars, quoteSupported, quoteSupportedInSource } from "../markdown";
import { createNewCardTiming } from "../learning/fsrs";
import type { CardType, GeneratedCard, GenerationRecord, SourceChunk, SourceDoc, StudyCard } from "../schema";

const AI_BASICS_ID = "source-seed-ai-basics";
const LLM_APPS_ID = "source-seed-llm-apps";

const AI_BASICS_CONTENT = `# AI 基础：从 Token 到 Transformer

## 一、语言模型在做什么

语言模型的核心任务是根据上文预测下一个 token。训练过程就是不断调整参数，让模型对训练语料中下一个 token 的预测更准确。每一次预测都会产生一组 logits，再经过 softmax 变成概率分布。

生成时常用的采样参数包括 temperature、top-k 和 top-p。temperature 越低，分布越尖锐，输出越保守；top-p 按概率从高到低累加，取累计概率达到 p 的最小 token 集合，再在这个集合里采样。

## 二、文本如何变成数字

分词器（tokenizer）把文本切分成 token，每个 token 映射到词表中的一个整数 id。embedding 再把 id 转成高维向量。

自注意力本身对输入顺序不敏感：如果把 token 换序，输出也会随之换序，但模型无法区分原始顺序。因此 Transformer 需要位置编码注入顺序信息，常见的有绝对位置编码和相对位置编码。

## 三、自注意力

自注意力用查询 Q、键 K、值 V 计算：Q 与 K 做点积得到相关性分数，除以 √d_k 做缩放，再经过 softmax 得到权重，最后对 V 加权求和。

缩放点积注意力为什么要除以 √d_k？因为点积的方差会随维度 d_k 增大而增大，softmax 容易饱和、梯度变小；除以 √d_k 可以让 logits 的尺度保持稳定。解码器使用因果 mask，保证当前位置只能看到之前的 token。

## 四、Transformer block

一个 Transformer block 包含多头注意力、前馈网络、残差连接和 LayerNorm（或 RMSNorm）。残差连接让梯度更容易回传，多层堆叠后模型可以学习更抽象的表示。

## 五、训练与对齐

预训练使用 next-token loss 在大规模语料上做自监督学习。SFT 用指令-回答数据微调模型，让它学会遵循指令。偏好对齐（如 RLHF、DPO）进一步让输出更符合人类偏好；DPO 不需要单独训练奖励模型。

## 六、生成与评测

上下文窗口限制了单次推理能看到的 token 总数；流式输出让用户能边生成边看到结果。困惑度（perplexity）衡量模型预测下一个 token 的不确定性；benchmark 和人工评测各有局限，模型仍可能产生幻觉。`;

const LLM_APPS_CONTENT = `# LLM 应用开发：RAG、工具调用与评测

## 一、RAG 的流程

RAG 先从资料库中检索与问题相关的片段，再把这些片段放进上下文让模型回答。切块太大：检索不精准、上下文噪声多、成本高；太小：语义不完整，可能丢掉关键条件。因此要按文档结构切块，控制大小，必要时加少量重叠。

检索之后常常再用一个 rerank 对候选片段按与问题的相关性重新排序。向量检索负责召回，rerank 负责精排。当知识需要频繁更新，并且回答需要给出来源时，RAG 往往比微调更合适。

如果检索召回了不相关或相互矛盾的内容，模型仍可能忽略证据、错误拼接或过度概括，所以即使有 RAG 也可能产生幻觉。

## 二、工具调用与 Agent

工具调用需要给模型提供工具 schema，模型返回要调用的工具与参数，应用执行工具后再把结果放回上下文。Agent 循环必须有预算和停止条件，否则可能反复调用工具而无法结束。工具执行失败时要把错误信息返回给模型，并限制重试次数。

## 三、记忆与上下文

短期记忆就是当前对话的上下文窗口；长期存储需要向量库或数据库，通过检索把相关内容重新放进上下文。上下文并不等于记忆：放进上下文的 token 会占用预算，也会增加延迟。

## 四、评测与选型

离线评测集用来在发布前回归检查模型与 prompt 的变化。LLM-as-judge 可以降低人工评测成本，但评审模型本身也可能有偏差，所以重要场景仍需要人工抽检。

选型时要比较 prompt、RAG 和微调的成本、延迟与可维护性。prompt 适合改变输出格式和风格；RAG 适合频繁变化的专有知识；微调适合稳定的任务模式，但它不会自动保证事实更新。`;

interface SeedCardDefinition {
  seedId: string;
  sourceId: string;
  draft: GeneratedCard;
}

export const SEED_CARD_DEFINITIONS: SeedCardDefinition[] = [
  {
    seedId: "seed-card-ai-01",
    sourceId: AI_BASICS_ID,
    draft: {
      type: "qa",
      question: "语言模型的核心训练目标是什么？",
      answer: "根据上文预测下一个 token，并不断调整参数，让预测更准确。",
      explanation: "语言模型通过 next-token 预测这一自监督目标学习语料统计规律，梯度更新会让预测分布更接近真实的下一个 token。",
      quote: "语言模型的核心任务是根据上文预测下一个 token。训练过程就是不断调整参数，让模型对训练语料中下一个 token 的预测更准确。",
      tags: ["预训练", "next-token"],
      difficulty: 1,
    },
  },
  {
    seedId: "seed-card-ai-02",
    sourceId: AI_BASICS_ID,
    draft: {
      type: "qa",
      question: "temperature 越低，生成结果会怎样？",
      answer: "概率分布越尖锐，输出越保守。",
      explanation: "temperature 用来缩放 logits：温度越低，高概率 token 的优势越明显，采样分布越尖锐，生成越稳定保守。",
      quote: "temperature 越低，分布越尖锐，输出越保守",
      tags: ["采样", "temperature"],
      difficulty: 1,
    },
  },
  {
    seedId: "seed-card-ai-03",
    sourceId: AI_BASICS_ID,
    draft: {
      type: "qa",
      question: "没有位置编码的 Transformer 为什么分不清词序？",
      answer: "自注意力本身对输入顺序不敏感，换序后输出也随之换序，模型无法区分原始顺序，需要位置编码注入顺序信息。",
      explanation: "自注意力按 token 之间的内容相关性聚合信息，本身不包含位置；位置编码（绝对或相对）补上了顺序信息。",
      quote: "自注意力本身对输入顺序不敏感：如果把 token 换序，输出也会随之换序，但模型无法区分原始顺序。",
      tags: ["位置编码", "自注意力"],
      difficulty: 2,
    },
  },
  {
    seedId: "seed-card-ai-04",
    sourceId: AI_BASICS_ID,
    draft: {
      type: "qa",
      question: "缩放点积注意力为什么要除以 √d_k？",
      answer: "点积的方差会随维度 d_k 增大而增大，softmax 容易饱和、梯度变小；除以 √d_k 可以让 logits 的尺度保持稳定。",
      explanation: "缩放后 logits 的方差不再随维度增长，softmax 不会过度尖锐，梯度也能保持在可训练的范围内。",
      quote: "因为点积的方差会随维度 d_k 增大而增大，softmax 容易饱和、梯度变小；除以 √d_k 可以让 logits 的尺度保持稳定。",
      tags: ["自注意力", "缩放点积"],
      difficulty: 2,
    },
  },
  {
    seedId: "seed-card-ai-05",
    sourceId: AI_BASICS_ID,
    draft: {
      type: "cloze",
      question: "解码器使用 {{c1::因果 mask}}，保证当前位置只能看到之前的 token。",
      answer: "因果 mask",
      explanation: "因果 mask 把当前位置之后 token 的注意力权重屏蔽掉，使自回归生成时不会看到未来的信息。",
      quote: "解码器使用因果 mask，保证当前位置只能看到之前的 token。",
      tags: ["自注意力", "mask"],
      difficulty: 2,
    },
  },
  {
    seedId: "seed-card-ai-06",
    sourceId: AI_BASICS_ID,
    draft: {
      type: "qa",
      question: "Transformer block 中的残差连接有什么作用？",
      answer: "让梯度更容易回传，使多层堆叠的模型能学习更抽象的表示。",
      explanation: "残差连接为信息和梯度提供了一条更直接的路径，缓解深层网络的优化困难。",
      quote: "残差连接让梯度更容易回传，多层堆叠后模型可以学习更抽象的表示。",
      tags: ["Transformer", "残差连接"],
      difficulty: 2,
    },
  },
  {
    seedId: "seed-card-ai-07",
    sourceId: AI_BASICS_ID,
    draft: {
      type: "qa",
      question: "DPO 与 RLHF 的一个关键区别是什么？",
      answer: "DPO 不需要单独训练奖励模型。",
      explanation: "RLHF 通常先训练奖励模型再优化策略，DPO 直接用偏好数据优化策略，流程更简单。",
      quote: "偏好对齐（如 RLHF、DPO）进一步让输出更符合人类偏好；DPO 不需要单独训练奖励模型。",
      tags: ["对齐", "DPO"],
      difficulty: 2,
    },
  },
  {
    seedId: "seed-card-ai-08",
    sourceId: AI_BASICS_ID,
    draft: {
      type: "mcq",
      question: "以下哪种偏好对齐方法不需要单独训练奖励模型？",
      answer: "DPO",
      options: ["SFT", "RLHF", "DPO", "预训练"],
      answerIndex: 2,
      explanation: "SFT 是有监督微调，RLHF 通常需要奖励模型；DPO 直接使用偏好数据优化策略，不需要单独的奖励模型。",
      quote: "DPO 不需要单独训练奖励模型。",
      tags: ["对齐", "DPO"],
      difficulty: 2,
    },
  },
  {
    seedId: "seed-card-ai-09",
    sourceId: AI_BASICS_ID,
    draft: {
      type: "cloze",
      question: "embedding 会把 token 的 id 转成 {{c1::高维向量}}。",
      answer: "高维向量",
      explanation: "embedding 把离散的 token id 映射为连续向量，使语义相近的 token 在向量空间中更接近。",
      quote: "embedding 再把 id 转成高维向量。",
      tags: ["embedding", "分词"],
      difficulty: 1,
    },
  },
  {
    seedId: "seed-card-ai-10",
    sourceId: AI_BASICS_ID,
    draft: {
      type: "qa",
      question: "top-p 采样是如何选择候选 token 的？",
      answer: "按概率从高到低累加，取累计概率达到 p 的最小 token 集合，再在这个集合里采样。",
      explanation: "top-p（nucleus）采样只保留累计概率达到阈值 p 的最小集合，既能排除低概率 token，又保留一定的多样性。",
      quote: "top-p 按概率从高到低累加，取累计概率达到 p 的最小 token 集合，再在这个集合里采样。",
      tags: ["采样", "top-p"],
      difficulty: 2,
    },
  },
  {
    seedId: "seed-card-llm-01",
    sourceId: LLM_APPS_ID,
    draft: {
      type: "qa",
      question: "RAG 的基本流程是什么？",
      answer: "先从资料库检索相关片段，再把片段放进上下文让模型回答。",
      explanation: "RAG 把检索与生成结合起来，用外部资料补足模型参数中不存在或会过期的知识。",
      quote: "RAG 先从资料库中检索与问题相关的片段，再把这些片段放进上下文让模型回答。",
      tags: ["RAG", "检索"],
      difficulty: 1,
    },
  },
  {
    seedId: "seed-card-llm-02",
    sourceId: LLM_APPS_ID,
    draft: {
      type: "qa",
      question: "RAG 切块太大会带来哪些问题？",
      answer: "检索不精准、上下文噪声多、成本高。",
      explanation: "块太大时，一个块里混入多个主题，检索更难命中，上下文也会带入更多无关信息；块太小则可能丢掉关键条件。",
      quote: "切块太大：检索不精准、上下文噪声多、成本高；太小：语义不完整，可能丢掉关键条件。",
      tags: ["RAG", "切块"],
      difficulty: 2,
    },
  },
  {
    seedId: "seed-card-llm-03",
    sourceId: LLM_APPS_ID,
    draft: {
      type: "cloze",
      question: "RAG 检索之后常常用一个 {{c1::rerank}} 对候选片段重新排序。",
      answer: "rerank",
      explanation: "向量检索负责召回候选，rerank 则更细地判断问题与候选的相关性并重新排序。",
      quote: "检索之后常常再用一个 rerank 对候选片段按与问题的相关性重新排序。",
      tags: ["RAG", "rerank"],
      difficulty: 2,
    },
  },
  {
    seedId: "seed-card-llm-04",
    sourceId: LLM_APPS_ID,
    draft: {
      type: "mcq",
      question: "以下哪种需求更可能优先选择 RAG 而不是微调？",
      answer: "知识需要频繁更新，且回答要给出处。",
      options: [
        "知识需要频繁更新，且回答要给出处",
        "希望模型稳定输出固定 JSON 格式",
        "想改变模型的说话风格",
        "需要尽量降低每次请求的输入 token 数",
      ],
      answerIndex: 0,
      explanation: "RAG 把最新外部知识放进上下文，便于更新和引用；格式和风格通常用 prompt 或微调解决；RAG 反而会增加输入 token。",
      quote: "当知识需要频繁更新，并且回答需要给出来源时，RAG 往往比微调更合适。",
      tags: ["RAG", "选型"],
      difficulty: 2,
    },
  },
  {
    seedId: "seed-card-llm-05",
    sourceId: LLM_APPS_ID,
    draft: {
      type: "qa",
      question: "即使有检索，RAG 为什么仍可能产生幻觉？",
      answer: "检索可能召回不相关或矛盾的内容，模型也可能忽略证据或错误概括。",
      explanation: "RAG 只能降低而不能消除幻觉；需要相关性校验、引用约束、评测与人工抽检。",
      quote: "如果检索召回了不相关或相互矛盾的内容，模型仍可能忽略证据、错误拼接或过度概括，所以即使有 RAG 也可能产生幻觉。",
      tags: ["RAG", "幻觉"],
      difficulty: 2,
    },
  },
  {
    seedId: "seed-card-llm-06",
    sourceId: LLM_APPS_ID,
    draft: {
      type: "qa",
      question: "工具调用中，模型返回工具调用之后，应用需要做什么？",
      answer: "执行工具，并把结果放回上下文。",
      explanation: "模型负责决定调用哪个工具和参数，真正的执行由应用完成；执行结果再进入下一轮上下文供模型继续推理。",
      quote: "工具调用需要给模型提供工具 schema，模型返回要调用的工具与参数，应用执行工具后再把结果放回上下文。",
      tags: ["工具调用", "Agent"],
      difficulty: 2,
    },
  },
  {
    seedId: "seed-card-llm-07",
    sourceId: LLM_APPS_ID,
    draft: {
      type: "qa",
      question: "Agent 循环为什么需要预算和停止条件？",
      answer: "否则可能反复调用工具而无法结束。",
      explanation: "Agent 可能在工具结果不理想时不断重试；设置预算、最大步数和停止条件可以控制成本并保证循环终止。",
      quote: "Agent 循环必须有预算和停止条件，否则可能反复调用工具而无法结束。",
      tags: ["Agent", "工具调用"],
      difficulty: 2,
    },
  },
  {
    seedId: "seed-card-llm-08",
    sourceId: LLM_APPS_ID,
    draft: {
      type: "qa",
      question: "短期记忆和长期存储分别指什么？",
      answer: "短期记忆是当前对话的上下文窗口；长期存储需要向量库或数据库，通过检索把相关内容重新放进上下文。",
      explanation: "上下文窗口容量有限且会占用 token 预算；长期存储把信息放在外部，在需要时检索回来。",
      quote: "短期记忆就是当前对话的上下文窗口；长期存储需要向量库或数据库，通过检索把相关内容重新放进上下文。",
      tags: ["记忆", "上下文"],
      difficulty: 2,
    },
  },
  {
    seedId: "seed-card-llm-09",
    sourceId: LLM_APPS_ID,
    draft: {
      type: "mcq",
      question: "使用 LLM-as-judge 的主要风险是什么？",
      answer: "评审模型本身可能有偏差。",
      options: ["评审模型本身可能有偏差", "完全不需要人工抽检", "只适用于代码任务", "能自动修复所有 bug"],
      answerIndex: 0,
      explanation: "LLM 评审可以降低成本，但评审模型会有偏差和盲点，重要场景仍需要人工抽检。",
      quote: "LLM-as-judge 可以降低人工评测成本，但评审模型本身也可能有偏差，所以重要场景仍需要人工抽检。",
      tags: ["评测", "LLM-as-judge"],
      difficulty: 2,
    },
  },
  {
    seedId: "seed-card-llm-10",
    sourceId: LLM_APPS_ID,
    draft: {
      type: "qa",
      question: "知识频繁变化时，为什么通常优先考虑 RAG？",
      answer: "RAG 适合频繁变化的专有知识，能更新外部知识并给出来源。",
      explanation: "RAG 不需要重新训练模型即可更新资料；微调更适合稳定的任务模式，而且不会自动保证事实更新。",
      quote: "RAG 适合频繁变化的专有知识；微调适合稳定的任务模式，但它不会自动保证事实更新。",
      tags: ["RAG", "选型"],
      difficulty: 2,
    },
  },
];

export interface SeedSourceDefinition {
  id: string;
  title: string;
  content: string;
  tags: string[];
}

export const SEED_SOURCE_DEFINITIONS: SeedSourceDefinition[] = [
  {
    id: AI_BASICS_ID,
    title: "AI 基础：从 Token 到 Transformer",
    content: AI_BASICS_CONTENT,
    tags: ["AI", "示例"],
  },
  {
    id: LLM_APPS_ID,
    title: "LLM 应用开发：RAG、工具调用与评测",
    content: LLM_APPS_CONTENT,
    tags: ["AI", "示例"],
  },
];

export interface SeedBundle {
  sources: SourceDoc[];
  chunks: SourceChunk[];
  cards: StudyCard[];
  generation: GenerationRecord;
}

/** Build the in-memory sample deck (fresh due dates so it is immediately studiable). */
export function buildSeedBundle(now = Date.now()): SeedBundle {
  const sources: SourceDoc[] = SEED_SOURCE_DEFINITIONS.map((definition) => ({
    id: definition.id,
    title: definition.title,
    content: definition.content,
    contentHash: sha256Hex(definition.content),
    revision: 1,
    createdAt: now,
    updatedAt: now,
    charCount: countPlainChars(definition.content),
    tags: definition.tags,
  }));
  const sourceById = new Map(sources.map((source) => [source.id, source]));
  const chunks: SourceChunk[] = sources.flatMap((source) =>
    chunkMarkdown(source.id, source.content).map((chunk) => ({
      ...chunk,
      sourceRevision: source.revision,
    })),
  );
  const chunksBySource = new Map<string, SourceChunk[]>();
  for (const chunk of chunks) {
    const list = chunksBySource.get(chunk.sourceId) ?? [];
    list.push(chunk);
    chunksBySource.set(chunk.sourceId, list);
  }

  const insertedCards: StudyCard[] = [];
  for (const definition of SEED_CARD_DEFINITIONS) {
    const source = sourceById.get(definition.sourceId);
    if (!source) continue;
    const timing = createNewCardTiming(now);
    const draft = definition.draft;
    const matchingChunk = (chunksBySource.get(source.id) ?? []).find((chunk) =>
      quoteSupported(draft.quote, chunk.text),
    );
    insertedCards.push({
      id: definition.seedId,
      sourceId: source.id,
      ...(matchingChunk ? { chunkId: matchingChunk.id, headingPath: matchingChunk.headingPath } : {}),
      type: draft.type,
      question: draft.question,
      answer: draft.answer,
      ...(draft.options
        ? { options: draft.options as [string, string, string, string] }
        : {}),
      ...(draft.answerIndex !== undefined
        ? { answerIndex: draft.answerIndex as 0 | 1 | 2 | 3 }
        : {}),
      explanation: draft.explanation,
      quote: draft.quote,
      tags: draft.tags,
      difficulty: draft.difficulty,
      source: "seed",
      model: "内置示例",
      sourceRevision: source.revision,
      contentHash: cardContentHash(draft.question),
      createdAt: now,
      due: timing.due,
      srs: timing.srs,
    });
  }

  const generation: GenerationRecord = {
    id: "seed-generation",
    at: now,
    provider: "内置示例",
    baseUrlHost: "local",
    model: "seed-deck",
    params: {
      sourceIds: sources.map((source) => source.id),
      chunkIds: chunks.map((chunk) => chunk.id),
      types: ["qa", "cloze", "mcq"] as CardType[],
      cardsPerChunk: "auto",
      promptVersion: "seed-1",
    },
    status: "ok",
    cardIds: insertedCards.map((card) => card.id),
  };

  return { sources, chunks, cards: insertedCards, generation };
}

export interface SeedImportResult {
  sourcesAdded: number;
  sourcesSkipped: number;
  cardsAdded: number;
  cardsSkipped: number;
}

/** Import the built-in sample deck, merging by source id and question hash. */
export async function importSeedDeck(
  database: FlashTokDB = db,
  now = Date.now(),
): Promise<SeedImportResult> {
  const bundle = buildSeedBundle(now);
  return database.transaction(
    "rw",
    database.sources,
    database.chunks,
    database.cards,
    database.generations,
    async () => {
      let sourcesAdded = 0;
      let sourcesSkipped = 0;
      let cardsAdded = 0;
      let cardsSkipped = 0;
      const currentSourceById = new Map<string, SourceDoc>();

      for (const source of bundle.sources) {
        const existing = await database.sources.get(source.id);
        if (existing) {
          sourcesSkipped += 1;
          currentSourceById.set(source.id, existing);
          continue;
        }
        await database.sources.put(source);
        const chunks = bundle.chunks.filter((chunk) => chunk.sourceId === source.id);
        if (chunks.length > 0) await database.chunks.bulkPut(chunks);
        currentSourceById.set(source.id, source);
        sourcesAdded += 1;
      }

      const insertedCardIds: string[] = [];
      for (const card of bundle.cards) {
        const existingHash = await database.cards.where("contentHash").equals(card.contentHash).first();
        if (existingHash) {
          cardsSkipped += 1;
          continue;
        }
        const source = currentSourceById.get(card.sourceId);
        if (!source) {
          cardsSkipped += 1;
          continue;
        }
        const existingId = await database.cards.get(card.id);
        const id = existingId ? makeId("seedcard") : card.id;
        const stillSupported = quoteSupportedInSource(card.quote, source.content);
        const latestChunks =
          source.id === card.sourceId && source.revision === 1
            ? bundle.chunks.filter((chunk) => chunk.sourceId === source.id)
            : await database.chunks.where("sourceId").equals(source.id).toArray();
        const chunk = stillSupported
          ? latestChunks.find((item) => quoteSupported(card.quote, item.text))
          : undefined;
        const next: StudyCard = {
          ...card,
          id,
          sourceRevision: source.revision,
          stale: stillSupported ? false : true,
          ...(chunk ? { chunkId: chunk.id, headingPath: chunk.headingPath } : {}),
        };
        if (!chunk) {
          delete next.chunkId;
        }
        await database.cards.put(next);
        insertedCardIds.push(id);
        cardsAdded += 1;
      }

      const existingGeneration = await database.generations.get(bundle.generation.id);
      if (!existingGeneration) {
        await database.generations.put({
          ...bundle.generation,
          cardIds: insertedCardIds,
          at: now,
        });
      }

      return { sourcesAdded, sourcesSkipped, cardsAdded, cardsSkipped };
    },
  );
}

export { AI_BASICS_ID, LLM_APPS_ID };
