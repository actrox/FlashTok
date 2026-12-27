"use client";

import { useEffect, useMemo, useState } from "react";
import { isQueueActive } from "@/lib/learning/queue";
import { CARD_TYPE_LABELS, CARD_TYPES, type CardType, type Review, type SourceDoc, type StudyCard } from "@/lib/schema";
import { formatFuture } from "@/lib/time";
import { CardDetailSheet } from "./CardDetailSheet";
import { ClozeText } from "./ClozeText";
import { SearchIcon } from "./icons";

export type CardStatusFilter =
  | "all"
  | "due"
  | "new"
  | "learning"
  | "review"
  | "paused"
  | "stale"
  | "flagged";

export interface LibraryPreset {
  sourceId?: string;
  status?: CardStatusFilter;
  nonce: number;
}

interface CardLibraryProps {
  cards: StudyCard[];
  sources: SourceDoc[];
  reviews: Review[];
  preset?: LibraryPreset | null;
  onOpenSource: (sourceId: string, quote: string, headingPath?: string[]) => void;
}

const STATUS_OPTIONS: { value: CardStatusFilter; label: string }[] = [
  { value: "all", label: "全部状态" },
  { value: "due", label: "到期" },
  { value: "new", label: "新卡" },
  { value: "learning", label: "学习中" },
  { value: "review", label: "复习中" },
  { value: "paused", label: "已暂停" },
  { value: "stale", label: "已失效" },
  { value: "flagged", label: "已标记问题" },
];

function matchesStatus(card: StudyCard, status: CardStatusFilter, now: number): boolean {
  switch (status) {
    case "all":
      return true;
    case "due":
      return isQueueActive(card) && card.srs.state !== 0 && card.due <= now;
    case "new":
      return card.srs.state === 0;
    case "learning":
      return card.srs.state === 1 || card.srs.state === 3;
    case "review":
      return card.srs.state === 2;
    case "paused":
      return Boolean(card.suspended);
    case "stale":
      return Boolean(card.stale);
    case "flagged":
      return Boolean(card.flagged);
  }
}

function cardStatusText(card: StudyCard, now: number): string {
  if (card.suspended) return "已暂停";
  if (card.stale) return "引用失效";
  if (card.flagged) return "已标记问题";
  if (card.srs.state === 0) return "新卡";
  if (card.due <= now) return "现在到期";
  return formatFuture(card.due, now);
}

export function CardLibrary({ cards, sources, reviews, preset, onOpenSource }: CardLibraryProps) {
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState<"all" | CardType>("all");
  const [statusFilter, setStatusFilter] = useState<CardStatusFilter>("all");
  const [detailId, setDetailId] = useState<string | null>(null);

  useEffect(() => {
    if (!preset) return;
    setSourceFilter(preset.sourceId ?? "all");
    setStatusFilter(preset.status ?? "all");
    setTypeFilter("all");
    setSearch("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset?.nonce]);

  const now = Date.now();
  const sourceById = useMemo(() => new Map(sources.map((source) => [source.id, source])), [sources]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return cards
      .filter((card) => {
        if (sourceFilter !== "all" && card.sourceId !== sourceFilter) return false;
        if (typeFilter !== "all" && card.type !== typeFilter) return false;
        if (!matchesStatus(card, statusFilter, now)) return false;
        if (needle) {
          const haystack = `${card.question}\n${card.answer}\n${card.quote}\n${card.tags.join(" ")}`.toLowerCase();
          if (!haystack.includes(needle)) return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  }, [cards, sourceFilter, typeFilter, statusFilter, search, now]);

  const detailCard = detailId ? cards.find((card) => card.id === detailId) ?? null : null;

  useEffect(() => {
    if (detailId && !detailCard) setDetailId(null);
  }, [detailId, detailCard]);

  const hasFilters =
    search.trim() !== "" || sourceFilter !== "all" || typeFilter !== "all" || statusFilter !== "all";

  return (
    <div className="card-library">
      <div className="library-filters">
        <div className="search-input">
          <SearchIcon size={16} />
          <input
            type="search"
            aria-label="搜索卡片"
            placeholder="搜索问题、答案或引用…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <div className="filter-selects">
          <select
            aria-label="按资料筛选"
            value={sourceFilter}
            onChange={(event) => setSourceFilter(event.target.value)}
          >
            <option value="all">全部资料</option>
            {sources.map((source) => (
              <option key={source.id} value={source.id}>
                {source.title}
              </option>
            ))}
          </select>
          <select
            aria-label="按题型筛选"
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value as "all" | CardType)}
          >
            <option value="all">全部题型</option>
            {CARD_TYPES.map((type) => (
              <option key={type} value={type}>
                {CARD_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
          <select
            aria-label="按状态筛选"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as CardStatusFilter)}
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="library-summary">
        <span>
          显示 {filtered.length} / {cards.length} 张
        </span>
        {hasFilters && (
          <button
            type="button"
            className="text-btn"
            onClick={() => {
              setSearch("");
              setSourceFilter("all");
              setTypeFilter("all");
              setStatusFilter("all");
            }}
          >
            清除筛选
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="page-empty page-empty-small">
          <p>{cards.length === 0 ? "还没有卡片。去资料页选择文档，让 AI 生成第一组卡片。" : "没有符合条件的卡片。"}</p>
        </div>
      ) : (
        <div className="card-list" data-testid="card-list">
          {filtered.map((card) => (
            <button
              key={card.id}
              type="button"
              className="card-row"
              onClick={() => setDetailId(card.id)}
              data-testid="card-row"
            >
              <span className="card-row-top">
                <span className={`type-badge type-${card.type}`}>{CARD_TYPE_LABELS[card.type]}</span>
                <span className="card-row-source">
                  {sourceById.get(card.sourceId)?.title ?? "已删除的资料"}
                </span>
                <span
                  className={`card-row-status ${
                    card.stale || card.flagged || card.suspended ? "is-warn" : ""
                  }`}
                >
                  {cardStatusText(card, now)}
                </span>
              </span>
              <span className="card-row-question">
                {card.type === "cloze" ? (
                  <ClozeText question={card.question} reveal />
                ) : (
                  card.question
                )}
              </span>
              <span className="card-row-badges">
                {card.stale && <span className="badge badge-warn">引用失效</span>}
                {card.flagged && <span className="badge badge-warn">已标记</span>}
                {card.suspended && <span className="badge">已暂停</span>}
                {card.editedAt && <span className="badge">已编辑</span>}
                {card.source === "seed" && <span className="badge">示例</span>}
              </span>
            </button>
          ))}
        </div>
      )}

      {detailCard && (
        <CardDetailSheet
          key={detailCard.id}
          card={detailCard}
          sources={sources}
          reviews={reviews}
          onClose={() => setDetailId(null)}
          onOpenSource={onOpenSource}
        />
      )}
    </div>
  );
}
