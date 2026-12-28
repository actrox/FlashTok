"use client";

import {Progress} from "@/lib/tokai/ModelTools";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { saveGeneratedCards, updateGeneration, putGeneration } from "@/lib/db-actions";
import {
  aggregateRejections,
  generateChunkCards,
  resolveCardsPerChunk,
  summarizeRejections,
} from "@/lib/ai/generate";
import { type AiConfig, AiError, baseUrlHost } from "@/lib/ai/client";
import { PROMPT_VERSION } from "@/lib/ai/prompt";
import { REJECT_REASON_LABELS, REJECT_REASON_ORDER, type RejectedCard } from "@/lib/ai/validate";
import { makeId } from "@/lib/hash";
import type {
  CardType,
  GenerationRecord,
  GenerationStatus,
  SourceChunk,
  SourceDoc,
  StudyCard,
} from "@/lib/schema";
import { buildAiConfig, type AppSettings } from "@/lib/settings";
import { useConfirm, useToast } from "./AppProviders";
import { Sheet } from "./Sheet";
import {
  AlertIcon,
  CheckCircleIcon,
  CircleIcon,
  SparklesIcon,
  XCircleIcon,
} from "./icons";

interface GenerateSheetProps {
  sourceIds: string[];
  settings: AppSettings;
  apiKey: string;
  onClose: () => void;
  onOpenSettings: () => void;
}

type TypeChoice = "mixed" | "qa" | "cloze" | "mcq";
type ChunkStatus = "pending" | "processing" | "success" | "empty" | "failed" | "cancelled";

interface ChunkState {
  status: ChunkStatus;
  accepted: number;
  rejected: RejectedCard[];
  attempts: number;
  error?: string;
}

interface PlanItem {
  source: SourceDoc;
  chunk: SourceChunk;
  existingCount: number;
  validCount: number;
  staleCount: number;
}

const TYPE_CHOICES: { value: TypeChoice; label: string }[] = [
  { value: "mixed", label: "混合（问答为主）" },
  { value: "qa", label: "问答" },
  { value: "cloze", label: "挖空" },
  { value: "mcq", label: "选择" },
];

function typesForChoice(choice: TypeChoice): CardType[] {
  return choice === "mixed" ? ["qa", "cloze", "mcq"] : [choice];
}

function isAbortLike(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function statusLabel(status: ChunkStatus): string {
  switch (status) {
    case "pending":
      return "等待";
    case "processing":
      return "处理中";
    case "success":
      return "成功";
    case "empty":
      return "信息量不足";
    case "failed":
      return "失败";
    case "cancelled":
      return "已取消";
  }
}

export function GenerateSheet({
  sourceIds,
  settings,
  apiKey,
  onClose,
  onOpenSettings,
}: GenerateSheetProps) {
  const toast = useToast();
  const confirm = useConfirm();

  const allSources = useLiveQuery(() => db.sources.toArray(), []);
  const allCards = useLiveQuery(() => db.cards.toArray(), []);
  const allChunks = useLiveQuery(() => db.chunks.toArray(), []);

  const [typeChoice, setTypeChoice] = useState<TypeChoice>("mixed");
  const [cardsPerChunk, setCardsPerChunk] = useState<number | "auto">("auto");
  const [skipExisting, setSkipExisting] = useState(settings.autoSkipExisting);
  const [selectedIds, setSelectedIds] = useState<Set<string> | null>(null);
  const [phase, setPhase] = useState<"plan" | "running" | "done">("plan");
  const [chunkStates, setChunkStates] = useState<Record<string, ChunkState>>({});
  const chunkStatesRef = useRef<Record<string, ChunkState>>({});
  const [runChunkIds, setRunChunkIds] = useState<string[]>([]);
  const runChunkIdsRef = useRef<string[]>([]);
  const [cancelling, setCancelling] = useState(false);

  const controllerRef = useRef<AbortController | null>(null);
  const cancelRef = useRef(false);
  const runPromiseRef = useRef<Promise<void> | null>(null);
  const recordRef = useRef<GenerationRecord | null>(null);
  const acceptedIdsRef = useRef<string[]>([]);
  const rejectedRef = useRef<RejectedCard[]>([]);
  const usageRef = useRef<{ input: number; output: number }>({ input: 0, output: 0 });
  const runConfigRef = useRef<AiConfig | null>(null);
  const runOptionsRef = useRef<{ types: CardType[]; cardsPerChunk: number | "auto" } | null>(null);

  const dataReady = Boolean(allSources && allCards && allChunks);
  const sourceOrder = useMemo(() => new Map(sourceIds.map((id, index) => [id, index])), [sourceIds]);

  const planItems: PlanItem[] = useMemo(() => {
    if (!dataReady) return [];
    const sourceById = new Map(allSources!.map((source) => [source.id, source]));
    const cardsByChunk = new Map<string, StudyCard[]>();
    for (const card of allCards!) {
      if (!card.chunkId) continue;
      const list = cardsByChunk.get(card.chunkId) ?? [];
      list.push(card);
      cardsByChunk.set(card.chunkId, list);
    }
    return allChunks!
      .filter((chunk) => sourceById.has(chunk.sourceId) && sourceOrder.has(chunk.sourceId))
      .sort((a, b) => {
        const order =
          (sourceOrder.get(a.sourceId) ?? 0) - (sourceOrder.get(b.sourceId) ?? 0);
        return order !== 0 ? order : a.order - b.order;
      })
      .map((chunk) => {
        const own = cardsByChunk.get(chunk.id) ?? [];
        const valid = own.filter((card) => !card.stale);
        return {
          source: sourceById.get(chunk.sourceId)!,
          chunk,
          existingCount: own.length,
          validCount: valid.length,
          staleCount: own.length - valid.length,
        };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataReady, allSources, allCards, allChunks, sourceOrder]);

  const planSignature = useMemo(
    () => planItems.map((item) => item.chunk.id).join("|"),
    [planItems],
  );

  useEffect(() => {
    if (!dataReady || selectedIds !== null) return;
    setSelectedIds(new Set(planItems.map((item) => item.chunk.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataReady, planSignature]);

  const effectiveSelected = useMemo(() => {
    if (!selectedIds) return [];
    return planItems.filter(
      (item) => selectedIds.has(item.chunk.id) && !(skipExisting && item.validCount > 0),
    );
  }, [planItems, selectedIds, skipExisting]);

  const planTypes = useMemo(() => typesForChoice(typeChoice), [typeChoice]);
  const configReady = Boolean(settings.baseUrl.trim() && settings.model.trim());
  const estimatedMaxCards = effectiveSelected.reduce(
    (sum, item) => sum + resolveCardsPerChunk(cardsPerChunk, item.chunk.charCount),
    0,
  );
  const tooMany = effectiveSelected.length > 20;
  const [longRun, setLongRun] = useState(false);
  const canStart =
    phase === "plan" &&
    configReady &&
    effectiveSelected.length > 0 &&
    effectiveSelected.length <= 2000 &&
    (!tooMany || longRun) &&
    !cancelling;

  const setStates = (next: Record<string, ChunkState>) => {
    chunkStatesRef.current = next;
    setChunkStates(next);
  };

  const applyChunkState = (chunkId: string, state: ChunkState) => {
    setStates({ ...chunkStatesRef.current, [chunkId]: state });
  };

  const cancelGeneration = () => {
    cancelRef.current = true;
    setCancelling(true);
    controllerRef.current?.abort();
  };

  const runGeneration = async (targetItems: PlanItem[], isRetry: boolean) => {
    const record = recordRef.current;
    const config = runConfigRef.current;
    const options = runOptionsRef.current;
    if (!record || !config || !options) return;

    const controller = new AbortController();
    controllerRef.current = controller;
    cancelRef.current = false;
    setCancelling(false);
    setPhase("running");
    if (isRetry) {
      await updateGeneration(record.id, { status: "running", error: undefined }, db);
    }

    /* Fresh dedupe snapshot at the start of every run (retries include cards added
       by earlier chunks). */
    const dbCards = await db.cards.toArray();
    const existingHashes = new Set(dbCards.map((card) => card.contentHash));
    const existingQuestions = dbCards.map((card) => card.question);

    if (!isRetry) {
      const initial: Record<string, ChunkState> = {};
      for (const item of targetItems) {
        initial[item.chunk.id] = { status: "pending", accepted: 0, rejected: [], attempts: 0 };
      }
      setStates(initial);
    } else {
      const next = { ...chunkStatesRef.current };
      for (const item of targetItems) {
        next[item.chunk.id] = { status: "pending", accepted: 0, rejected: [], attempts: 0 };
      }
      setStates(next);
    }

    let fatalError: string | null = null;
    for (let index = 0; index < targetItems.length; index += 1) {
      const item = targetItems[index];
      if (cancelRef.current) {
        for (const remaining of targetItems.slice(index)) {
          applyChunkState(remaining.chunk.id, {
            status: "cancelled",
            accepted: 0,
            rejected: [],
            attempts: 0,
          });
        }
        break;
      }

      applyChunkState(item.chunk.id, {
        status: "processing",
        accepted: 0,
        rejected: [],
        attempts: 0,
      });

      try {
        const result = await generateChunkCards({
          config,
          chunk: item.chunk,
          sourceTitle: item.source.title,
          types: options.types,
          cardsPerChunk: options.cardsPerChunk,
          existingQuestions,
          existingHashes: new Set(existingHashes),
          signal: controller.signal,
        });

        rejectedRef.current.push(...result.rejected);
        usageRef.current.input += result.usage.input ?? 0;
        usageRef.current.output += result.usage.output ?? 0;

        let insertedCards: StudyCard[] = [];
        let savedRejected: RejectedCard[] = [];
        if (result.accepted.length > 0) {
          const saved = await saveGeneratedCards(
            result.accepted,
            {
              sourceId: item.source.id,
              chunkId: item.chunk.id,
              sourceRevision: item.source.revision,
              headingPath: item.chunk.headingPath,
              model: settings.model,
              generationId: record.id,
              source: "ai",
            },
            db,
          );
          insertedCards = saved.cards;
          savedRejected = saved.rejected;
          rejectedRef.current.push(...savedRejected);
          for (const card of insertedCards) {
            acceptedIdsRef.current.push(card.id);
            existingHashes.add(card.contentHash);
            existingQuestions.push(card.question);
          }
        }

        const rejected = [...result.rejected, ...savedRejected];
        let status: ChunkStatus;
        let error = result.error;
        if (insertedCards.length > 0) {
          status = "success";
        } else if (result.empty) {
          status = "empty";
        } else if (rejected.length > 0) {
          status = "failed";
          error = error ?? `全部卡片未通过校验（${summarizeRejections(rejected)}）`;
        } else if (result.accepted.length > 0 && savedRejected.length > 0) {
          status = "failed";
          error = "生成的卡片都已经存在（重复）";
        } else {
          status = "failed";
          error = error ?? "没有生成任何卡片";
        }

        applyChunkState(item.chunk.id, {
          status,
          accepted: insertedCards.length,
          rejected,
          attempts: result.attempts,
          ...(error ? { error } : {}),
        });
      } catch (error) {
        if (isAbortLike(error) || controller.signal.aborted) {
          applyChunkState(item.chunk.id, {
            status: "cancelled",
            accepted: 0,
            rejected: [],
            attempts: 0,
          });
          cancelRef.current = true;
          for (const remaining of targetItems.slice(index + 1)) {
            applyChunkState(remaining.chunk.id, {
              status: "cancelled",
              accepted: 0,
              rejected: [],
              attempts: 0,
            });
          }
          break;
        }
        const message = error instanceof Error ? error.message : "生成失败";
        applyChunkState(item.chunk.id, {
          status: "failed",
          accepted: 0,
          rejected: [],
          attempts: 1,
          error: message,
        });
        if (error instanceof AiError && (error.code === "auth" || error.code === "config")) {
          fatalError = message;
          for (const remaining of targetItems.slice(index + 1)) {
            applyChunkState(remaining.chunk.id, {
              status: "failed",
              accepted: 0,
              rejected: [],
              attempts: 0,
              error: `未执行：${message}`,
            });
          }
          break;
        }
      }
    }

    const relevant = runChunkIdsRef.current
      .map((id) => chunkStatesRef.current[id])
      .filter((state): state is ChunkState => Boolean(state));
    const failedCount = relevant.filter(
      (state) => state.status === "failed" || state.status === "cancelled",
    ).length;
    const acceptedTotal = acceptedIdsRef.current.length;
    let status: GenerationStatus;
    if (cancelRef.current) {
      status = "partial";
    } else if (failedCount === 0) {
      status = "ok";
    } else if (failedCount === relevant.length && acceptedTotal === 0) {
      status = "failed";
    } else {
      status = "partial";
    }

    const failedChunkIds = runChunkIdsRef.current.filter((id) => {
      const state = chunkStatesRef.current[id];
      return state?.status === "failed" || state?.status === "cancelled";
    });
    const error =
      fatalError ??
      (cancelRef.current
        ? "已取消：已经生成的卡片都已保留"
        : status === "failed"
          ? relevant.find((state) => state.error)?.error ?? "全部块生成失败"
          : status === "partial"
            ? "部分块生成失败，可以只重试失败或取消的块"
            : undefined);

    await updateGeneration(
      record.id,
      {
        status,
        cardIds: [...acceptedIdsRef.current],
        failedChunkIds,
        rejected: aggregateRejections(rejectedRef.current),
        tokens: { input: usageRef.current.input, output: usageRef.current.output },
        ...(error ? { error } : { error: undefined }),
      },
      db,
    );
    setPhase("done");
    setCancelling(false);
  };

  const startGeneration = async () => {
    if (!canStart) return;
    if (tooMany && !window.confirm("将依次发送 " + effectiveSelected.length + " 块到 " +
      baseUrlHost(settings.baseUrl) + "。请保持页面开启，中断后可跳过已有卡片的块。继续吗？")) return;
    setLongRun(false);
    const items = effectiveSelected;
    const record: GenerationRecord = {
      id: makeId("generation"),
      at: Date.now(),
      provider: settings.provider || "OpenAI-compatible",
      baseUrlHost: baseUrlHost(settings.baseUrl),
      model: settings.model,
      params: {
        sourceIds: [...new Set(items.map((item) => item.source.id))],
        chunkIds: items.map((item) => item.chunk.id),
        types: planTypes,
        cardsPerChunk,
        promptVersion: PROMPT_VERSION,
      },
      status: "running",
      cardIds: [],
    };
    recordRef.current = record;
    acceptedIdsRef.current = [];
    rejectedRef.current = [];
    usageRef.current = { input: 0, output: 0 };
    runConfigRef.current = buildAiConfig(settings, apiKey);
    runOptionsRef.current = { types: planTypes, cardsPerChunk };
    runChunkIdsRef.current = items.map((item) => item.chunk.id);
    setRunChunkIds(runChunkIdsRef.current);
    try {
      await putGeneration(record, db);
    } catch (error) {
      toast(error instanceof Error ? error.message : "无法写入生成记录", "error");
      return;
    }
    const promise = runGeneration(items, false);
    runPromiseRef.current = promise;
    await promise;
  };

  const failedChunkIds = useMemo(
    () =>
      runChunkIds.filter((id) => {
        const state = chunkStates[id];
        return state?.status === "failed" || state?.status === "cancelled";
      }),
    [runChunkIds, chunkStates],
  );

  const retryChunks = async (ids?: string[]) => {
    if (phase === "running" || !recordRef.current) return;
    const targetIds = ids ?? failedChunkIds;
    if (targetIds.length === 0) return;
    const byId = new Map(planItems.map((item) => [item.chunk.id, item]));
    const targetItems = targetIds
      .map((id) => byId.get(id))
      .filter((item): item is PlanItem => Boolean(item));
    if (targetItems.length === 0) {
      toast("资料已发生变化，请关闭后重新开始生成", "error");
      return;
    }
    const promise = runGeneration(targetItems, true);
    runPromiseRef.current = promise;
    await promise;
  };

  const handleClose = async () => {
    if (phase === "running") {
      const ok = await confirm({
        title: "停止生成并关闭？",
        message: "已经成功入库的卡片会保留。未完成的块可以在下次生成时补上，已完成的块可以跳过。",
        confirmLabel: "停止并关闭",
        danger: true,
      });
      if (!ok) return;
      cancelRef.current = true;
      controllerRef.current?.abort();
      setCancelling(true);
      try {
        await runPromiseRef.current;
      } catch {
        // The generation loop records failures itself.
      }
      onClose();
      return;
    }
    onClose();
  };

  const acceptedTotal = runChunkIds.reduce(
    (sum, id) => sum + (chunkStates[id]?.accepted ?? 0),
    0,
  );
  const rejectedCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const id of runChunkIds) {
      for (const rejected of chunkStates[id]?.rejected ?? []) {
        counts.set(rejected.reason, (counts.get(rejected.reason) ?? 0) + 1);
      }
    }
    return counts;
  }, [runChunkIds, chunkStates]);
  const rejectedTotal = [...rejectedCounts.values()].reduce((sum, value) => sum + value, 0);
  const emptyCount = runChunkIds.filter((id) => chunkStates[id]?.status === "empty").length;
  const completedCount = runChunkIds.filter((id) => {
    const status = chunkStates[id]?.status;
    return status === "success" || status === "empty" || status === "failed" || status === "cancelled";
  }).length;
  const progressPercent = runChunkIds.length
    ? Math.round((completedCount / runChunkIds.length) * 100)
    : 0;

  /* ------------------------------------------------------------------ UI */

  if (!dataReady) {
    return (
      <Sheet title="生成卡片" onClose={() => void handleClose()} full>
        <div className="gen-loading">
          <span className="spinner" aria-hidden="true" />
          正在准备分块与卡片…
        </div>
      </Sheet>
    );
  }

  const groups = sourceIds
    .map((id) => {
      const source = allSources!.find((item) => item.id === id);
      if (!source) return null;
      const items = planItems.filter((item) => item.source.id === id);
      return { source, items };
    })
    .filter((group): group is { source: SourceDoc; items: PlanItem[] } => Boolean(group));

  const selectFirst20 = () => {
    setSelectedIds(new Set(effectiveSelected.slice(0, 20).map((item) => item.chunk.id)));
  };

  const planBody = (
    <>
      {!configReady && (
        <div className="warn-banner" role="status">
          <AlertIcon size={18} />
          <div className="warn-copy">
            <strong>还没有配置 AI 供应商</strong>
            <p>请先填写 Base URL 和 Model。也可以使用本地 Ollama。</p>
            <div className="warn-actions">
              <button type="button" className="text-btn" onClick={onOpenSettings}>
                去设置
              </button>
            </div>
          </div>
        </div>
      )}

      <section className="gen-section">
        <h3>生成设置</h3>
        <div className="gen-form-grid">
          <label className="field">
            <span>每块卡片数</span>
            <select
              value={String(cardsPerChunk)}
              aria-label="每块卡片数"
              onChange={(event) =>
                setCardsPerChunk(
                  event.target.value === "auto" ? "auto" : Number(event.target.value),
                )
              }
            >
              <option value="auto">自动（按长度 2–6）</option>
              {[1, 2, 3, 4, 5, 6, 7, 8].map((count) => (
                <option key={count} value={count}>
                  {count} 张
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>题型</span>
            <select
              value={typeChoice}
              aria-label="题型"
              onChange={(event) => setTypeChoice(event.target.value as TypeChoice)}
            >
              {TYPE_CHOICES.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="check-row check-row-plain">
          <input
            type="checkbox"
            checked={skipExisting}
            onChange={(event) => setSkipExisting(event.target.checked)}
          />
          <span className="check-box" aria-hidden="true" />
          <span className="check-title">跳过已有卡片的块（省调用）</span>
        </label>
        <p className="gen-note">
          每张卡都会要求 quote 出自对应资料片段并自动校验；被拒的卡片会记录原因，不会入库。
        </p>
      </section>

      <section className="gen-section">
        <div className="gen-section-head">
          <h3>选择要处理的块</h3>
          <span>
            {effectiveSelected.length} 块 · 最多约 {estimatedMaxCards} 张卡 · {effectiveSelected.length} 次调用
          </span>
        </div>
        {tooMany && (
          <div className="inline-warning" role="status">
            <AlertIcon size={15} />
            <label>
              <input type="checkbox" checked={longRun} onChange={e => setLongRun(e.target.checked)} />
              同意连续处理全部 {effectiveSelected.length} 块（最多 2000 块，逐块保存，可能产生较多费用）
            </label>
            <button type="button" className="text-btn" onClick={selectFirst20}>
              只选前 20 块
            </button>
          </div>
        )}
        {planItems.length === 0 ? (
          <p className="filter-empty">所选资料没有可生成卡片的正文。</p>
        ) : (
          <div className="chunk-group-list">
            {groups.map((group) => (
              <div key={group.source.id} className="chunk-group">
                <div className="chunk-group-title">{group.source.title}</div>
                {group.items.map((item) => {
                  const skipped = skipExisting && item.validCount > 0;
                  const checked = Boolean(selectedIds?.has(item.chunk.id));
                  return (
                    <label
                      key={item.chunk.id}
                      className={`chunk-row ${checked ? "is-checked" : ""} ${
                        skipped ? "is-skipped" : ""
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={skipped}
                        onChange={() => {
                          setSelectedIds((current) => {
                            const next = new Set(current ?? []);
                            if (next.has(item.chunk.id)) next.delete(item.chunk.id);
                            else next.add(item.chunk.id);
                            return next;
                          });
                        }}
                      />
                      <span className="check-box" aria-hidden="true" />
                      <span className="chunk-copy">
                        <span className="chunk-heading">
                          {item.chunk.headingPath.length > 0
                            ? item.chunk.headingPath.join(" › ")
                            : "（无标题正文）"}
                        </span>
                        <span className="chunk-meta">
                          {item.chunk.charCount} 字
                          {item.existingCount > 0 &&
                            ` · 已有 ${item.validCount} 张${
                              item.staleCount > 0 ? `（失效 ${item.staleCount} 张）` : ""
                            }`}
                          {item.chunk.truncated && " · 代码块已截断"}
                        </span>
                      </span>
                      {skipped && <span className="badge">跳过</span>}
                    </label>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="gen-section gen-send-note">
        <h3>
          <SparklesIcon size={15} /> 将发送给 AI 供应商
        </h3>
        <p>
          {settings.provider || "OpenAI-compatible"} · {settings.model || "未设置模型"}
          {settings.baseUrl ? ` · ${baseUrlHost(settings.baseUrl)}` : ""}
        </p>
        <p className="muted">
          只发送上面选中的 {effectiveSelected.length} 个资料块，不发送整个数据库、其他文档或 API Key。资料含有隐私或密钥时请先脱敏。
        </p>
      </section>
    </>
  );

  const progressBody = (
    <>
      <div className="gen-progress-head">
        <div>
          <strong>
            {phase === "running"
              ? `正在生成 · ${completedCount}/${runChunkIds.length} 块`
              : "生成结果"}
          </strong>
          <span>{phase === "running" ? "逐块顺序请求，成功一块就立即入库" : "已成功入库的卡片不会因后续失败丢失"}</span>
        </div>
        {phase === "running" && <Progress/>}
        {phase === "running" && (
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => (cancelling ? undefined : cancelGeneration())}
            disabled={cancelling}
          >
            {cancelling ? "正在取消…" : "取消生成"}
          </button>
        )}
      </div>
      <div className="progress-track" aria-hidden="true">
        <span style={{ width: `${progressPercent}%` }} />
      </div>

      <div className="gen-progress-list">
        {runChunkIds.map((id) => {
          const item = planItems.find((entry) => entry.chunk.id === id);
          const state = chunkStates[id];
          return (
            <div key={id} className={`gen-progress-row status-${state?.status ?? "pending"}`}>
              <span className="progress-icon" aria-hidden="true">
                {state?.status === "processing" ? (
                  <span className="spinner spinner-small" />
                ) : state?.status === "success" ? (
                  <CheckCircleIcon size={18} />
                ) : state?.status === "failed" ? (
                  <XCircleIcon size={18} />
                ) : state?.status === "cancelled" ? (
                  <XCircleIcon size={18} />
                ) : state?.status === "empty" ? (
                  <CircleIcon size={18} />
                ) : (
                  <CircleIcon size={18} />
                )}
              </span>
              <span className="progress-copy">
                <strong>
                  {item?.chunk.headingPath.length
                    ? item.chunk.headingPath.join(" › ")
                    : item?.source.title ?? "资料块"}
                </strong>
                <span>
                  {statusLabel(state?.status ?? "pending")}
                  {state?.status === "success" && ` · 入库 ${state.accepted} 张`}
                  {state?.rejected && state.rejected.length > 0 && ` · 未通过 ${state.rejected.length} 张`}
                </span>
                {state?.error && <span className="progress-error">{state.error}</span>}
              </span>
              {phase === "done" &&
                (state?.status === "failed" || state?.status === "cancelled") && (
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => void retryChunks([id])}
                  >
                    重试
                  </button>
                )}
            </div>
          );
        })}
      </div>

      {phase === "done" && (
        <div className="gen-summary" data-testid="generation-summary">
          <div className="gen-summary-hero">
            <span className="eyebrow">RESULT</span>
            <strong>{acceptedTotal} 张卡片入库</strong>
            <p>
              {rejectedTotal > 0 ? `未通过校验 ${rejectedTotal} 张` : "没有被拒的卡片"}
              {emptyCount > 0 ? ` · ${emptyCount} 块信息量不足` : ""}
              {failedChunkIds.length > 0 ? ` · ${failedChunkIds.length} 块失败或取消` : ""}
            </p>
          </div>
          {rejectedTotal > 0 && (
            <div className="reject-row">
              {REJECT_REASON_ORDER.filter((reason) => rejectedCounts.get(reason)).map((reason) => (
                <span key={reason} className="badge badge-warn">
                  {REJECT_REASON_LABELS[reason]} {rejectedCounts.get(reason)}
                </span>
              ))}
            </div>
          )}
          {failedChunkIds.length > 0 && (
            <div className="gen-summary-actions">
              <button
                type="button"
                className="btn btn-soft btn-small"
                onClick={() => void retryChunks()}
              >
                重试失败 / 取消的块
              </button>
            </div>
          )}
          <p className="gen-note">
            AI 生成的内容可能有误，请在学习时核对原文引用；也可以随时在卡库中编辑、暂停或标记问题。
          </p>
        </div>
      )}
    </>
  );

  const footer =
    phase === "plan" ? (
      <div className="sheet-actions">
        <button type="button" className="btn btn-ghost" onClick={() => void handleClose()}>
          取消
        </button>
        <button type="button" className="btn btn-primary" disabled={!canStart} onClick={() => void startGeneration()}>
          <SparklesIcon size={17} /> 开始生成
        </button>
      </div>
    ) : phase === "running" ? (
      <div className="sheet-actions">
        <span className="sheet-foot-note">当前请求完成后停止，已完成块会保留。</span>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => (cancelling ? undefined : cancelGeneration())}
          disabled={cancelling}
        >
          {cancelling ? "正在取消…" : "取消生成"}
        </button>
      </div>
    ) : (
      <div className="sheet-actions">
        {failedChunkIds.length > 0 && (
          <button
            type="button"
            className="btn btn-soft"
            onClick={() => void retryChunks()}
          >
            重试失败块
          </button>
        )}
        <button type="button" className="btn btn-primary" onClick={() => void handleClose()}>
          完成
        </button>
      </div>
    );

  return (
    <Sheet
      title="生成卡片"
      subtitle={
        phase === "plan"
          ? "先确认块数和调用提示，再开始"
          : phase === "running"
            ? "已成功的卡片会立即写入本机数据库"
            : "生成完成，记录已保存在生成记录中"
      }
      onClose={() => void handleClose()}
      footer={footer}
      full
    >
      {phase === "plan" ? planBody : progressBody}
    </Sheet>
  );
}
