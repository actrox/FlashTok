"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { db } from "@/lib/db";
import { markCardShown, rateCard, setCardFlags } from "@/lib/db-actions";
import { buildQueue, isQueueActive, remainingNewCards, type QueueFilter } from "@/lib/learning/queue";
import type { AppSettings } from "@/lib/settings";
import { addExtraNew, getExtraNewToday } from "@/lib/settings";
import type { Review, ReviewRating, SourceDoc, StudyCard } from "@/lib/schema";
import { computeStats, formatPercent } from "@/lib/stats";
import { formatFuture } from "@/lib/time";
import { isDialogOpen } from "@/lib/useDialog";
import { useToast } from "./AppProviders";
import { BrandMark } from "./BrandMark";
import { FeedCard } from "./FeedCard";
import { FilterSheet } from "./FilterSheet";
import {
  BookIcon,
  ChartIcon,
  CheckCircleIcon,
  FilterIcon,
  FlameIcon,
  LayersIcon,
  PlusIcon,
  RotateIcon,
  SparklesIcon,
} from "./icons";

interface StudyFeedProps {
  cards: StudyCard[] | undefined;
  reviews: Review[] | undefined;
  sources: SourceDoc[] | undefined;
  settings: AppSettings;
  filter: QueueFilter;
  reloadKey: number;
  onApplyFilter: (filter: QueueFilter) => void;
  onOpenSource: (card: StudyCard) => void;
  onOpenLibrary: () => void;
  onOpenStats: () => void;
  onGoSources: () => void;
  onCreateSource: () => void;
  onImportSeed: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"], button, a, [role="button"]'),
  );
}

export function StudyFeed({
  cards,
  reviews,
  sources,
  settings,
  filter,
  reloadKey,
  onApplyFilter,
  onOpenSource,
  onOpenLibrary,
  onOpenStats,
  onGoSources,
  onCreateSource,
  onImportSeed,
}: StudyFeedProps) {
  const toast = useToast();
  const filterRef = useRef<QueueFilter>(filter);
  filterRef.current = filter;

  const [queue, setQueue] = useState<StudyCard[] | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const activeRef = useRef(0);
  const [queueEpoch, setQueueEpoch] = useState(0);
  const [extraNew, setExtraNew] = useState(() =>
    typeof window === "undefined" ? 0 : getExtraNewToday(),
  );
  const [localReload, setLocalReload] = useState(0);
  const [filterOpen, setFilterOpen] = useState(false);
  const feedRef = useRef<HTMLDivElement>(null);
  const queueRef = useRef<StudyCard[] | null>(queue);
  queueRef.current = queue;
  const excludedRef = useRef<Set<string>>(new Set());
  const ratedRef = useRef<Set<string>>(new Set());
  const scrollFrame = useRef<number | null>(null);

  const dataReady = Boolean(cards && reviews && sources);
  const filterKey = `${(filter.sourceIds ?? []).join(",")}|${(filter.types ?? []).join(",")}`;
  const hasFilter = (filter.sourceIds?.length ?? 0) > 0 || (filter.types?.length ?? 0) > 0;
  const now = Date.now();

  /* Build a queue snapshot. It deliberately does NOT rebuild when cards/reviews
   * change after a rating, so the current session stays stable. */
  useEffect(() => {
    if (!dataReady) return;
    let cancelled = false;
    /* Read fresh from IndexedDB rather than the live-query snapshot: bumpReload can
       fire in the same tick as a seed import / source save, before props catch up. */
    void (async () => {
      const [currentCards, currentReviews] = await Promise.all([
        db.cards.toArray(),
        db.reviews.toArray(),
      ]);
      if (cancelled) return;
      const nextQueue = buildQueue({
        cards: currentCards,
        reviews: currentReviews,
        now: Date.now(),
        dailyNewLimit: settings.dailyNewLimit + extraNew,
        filters: filterRef.current,
        excludeIds: excludedRef.current,
      });
      activeRef.current = 0;
      setActiveIndex(0);
      setQueue(nextQueue);
      setQueueEpoch((value) => value + 1);
      if (feedRef.current) feedRef.current.scrollTop = 0;
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataReady, reloadKey, localReload, filterKey, settings.dailyNewLimit, extraNew]);

  const summary = useMemo(
    () =>
      computeStats({
        cards: cards ?? [],
        reviews: reviews ?? [],
        sources: sources ?? [],
        now,
      }),
    // now intentionally refreshes on each data render; stats are cheap and small.
    [cards, reviews, sources, now],
  );

  const sourceById = useMemo(
    () => new Map((sources ?? []).map((source) => [source.id, source])),
    [sources],
  );

  const nextDue = useMemo(() => {
    const dates = (cards ?? [])
      .filter((card) => isQueueActive(card) && card.srs.state !== 0 && card.due > now)
      .map((card) => card.due);
    return dates.length > 0 ? Math.min(...dates) : null;
  }, [cards, now]);

  const remainingNew = useMemo(() => {
    if (!dataReady) return 0;
    return remainingNewCards({
      cards: cards ?? [],
      reviews: reviews ?? [],
      now: Date.now(),
      dailyNewLimit: settings.dailyNewLimit + extraNew,
      filters: filter,
      excludeIds: excludedRef.current,
    });
  }, [cards, reviews, dataReady, settings.dailyNewLimit, extraNew, filter]);

  const scrollToIndex = useCallback(
    (target: number) => {
      const el = feedRef.current;
      const length = queueRef.current?.length ?? 0;
      if (!el || length === 0) return;
      const index = Math.max(0, Math.min(target, length));
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      el.scrollTo({
        top: index * el.clientHeight,
        behavior: reduce ? "auto" : "smooth",
      });
    },
    [],
  );

  const updateActiveFromScroll = useCallback(() => {
    const el = feedRef.current;
    const currentQueue = queueRef.current;
    if (!el || !currentQueue) return;
    const index = Math.min(
      currentQueue.length,
      Math.max(0, Math.round(el.scrollTop / Math.max(1, el.clientHeight))),
    );
    if (index === activeRef.current) return;
    const previous = activeRef.current;
    activeRef.current = index;
    setActiveIndex(index);
    const previousCard = currentQueue[previous];
    if (
      previousCard &&
      index > previous &&
      !ratedRef.current.has(previousCard.id) &&
      !previousCard.flagged
    ) {
      excludedRef.current.add(previousCard.id);
      void markCardShown(previousCard.id);
    }
  }, []);

  const handleScroll = useCallback(() => {
    if (scrollFrame.current !== null) return;
    scrollFrame.current = window.requestAnimationFrame(() => {
      scrollFrame.current = null;
      updateActiveFromScroll();
    });
  }, [updateActiveFromScroll]);

  useEffect(
    () => () => {
      if (scrollFrame.current !== null) window.cancelAnimationFrame(scrollFrame.current);
    },
    [],
  );

  /* Arrow keys / Page Up/Down change cards. */
  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (isDialogOpen() || isEditableTarget(event.target)) return;
      if (event.key === "ArrowDown" || event.key === "PageDown") {
        event.preventDefault();
        scrollToIndex(activeRef.current + 1);
      } else if (event.key === "ArrowUp" || event.key === "PageUp") {
        event.preventDefault();
        scrollToIndex(activeRef.current - 1);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [scrollToIndex]);

  const handleRate = useCallback(
    async (card: StudyCard, rating: ReviewRating, correct: boolean | null, elapsedMs: number) => {
      await rateCard(card.id, { rating, correct, elapsedMs });
      ratedRef.current.add(card.id);
      excludedRef.current.add(card.id);
      scrollToIndex(activeRef.current + 1);
    },
    [scrollToIndex],
  );

  const handleFlag = useCallback(
    async (card: StudyCard) => {
      try {
        await setCardFlags(card.id, { flagged: true });
        await markCardShown(card.id);
        ratedRef.current.add(card.id);
        excludedRef.current.add(card.id);
        toast("已标记有问题，这张卡之后不会再出现在学习队列", "success");
        scrollToIndex(activeRef.current + 1);
      } catch (error) {
        toast(error instanceof Error ? error.message : "标记失败", "error");
      }
    },
    [scrollToIndex, toast],
  );

  const handleShowMoreNew = useCallback(() => {
    const next = addExtraNew(10);
    setExtraNew(next);
    toast("今天额外增加了 10 张新卡额度", "success");
    setLocalReload((value) => value + 1);
  }, [toast]);

  const openSourceForCard = useCallback(
    (card: StudyCard) => {
      const source = sourceById.get(card.sourceId);
      if (!source) {
        toast("这张卡片的来源资料已被删除", "error");
        return;
      }
      onOpenSource(card);
    },
    [onOpenSource, sourceById, toast],
  );

  const topBar = (
    <header className="feed-topbar">
      <BrandMark />
      <div className="feed-top-actions">
        <button
          type="button"
          className={`icon-pill ${hasFilter ? "is-active" : ""}`}
          aria-label={hasFilter ? "筛选（已启用）" : "筛选"}
          title="筛选卡组"
          onClick={() => setFilterOpen(true)}
        >
          <FilterIcon size={17} />
          {hasFilter && <i className="indicator-dot" aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="icon-pill"
          aria-label="卡库"
          title="卡库"
          onClick={onOpenLibrary}
        >
          <LayersIcon size={17} />
        </button>
        <span className="streak-chip" title={`连续学习 ${summary.streak} 天`}>
          <FlameIcon size={14} />
          {summary.streak}
        </span>
      </div>
    </header>
  );

  /* ---------------------------------------------------------------- empty */

  const hasAnyCards = (cards?.length ?? 0) > 0;

  const renderEmpty = () => {
    if (!hasAnyCards) {
      return (
        <div className="feed-empty" data-testid="feed-empty">
          <div className="empty-orb">
            <SparklesIcon size={30} />
          </div>
          <p className="eyebrow">START HERE</p>
          <h1>把文档刷成记忆</h1>
          <p className="empty-lead">
            写下你的学习文档，让 AI 按章节出卡；每张卡都带原文引用，用 FSRS 安排复习，资料和进度只留在本机。
          </p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={onCreateSource}>
              <PlusIcon size={17} /> 新建文档
            </button>
            <button type="button" className="btn btn-soft" onClick={onImportSeed}>
              <SparklesIcon size={17} /> 导入示例卡组
            </button>
            <button type="button" className="btn btn-ghost" onClick={onGoSources}>
              <BookIcon size={17} /> 去资料页导入 Markdown
            </button>
          </div>
        </div>
      );
    }

    if (hasFilter) {
      return (
        <div className="feed-empty" data-testid="feed-empty">
          <div className="empty-orb">
            <FilterIcon size={28} />
          </div>
          <p className="eyebrow">FILTERED</p>
          <h1>当前筛选下没有可学的卡</h1>
          <p className="empty-lead">换一个资料或题型筛选，或者清除筛选继续今天的队列。</p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => setFilterOpen(true)}>
              <FilterIcon size={17} /> 调整筛选
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => onApplyFilter({ sourceIds: [], types: [] })}
            >
              清除筛选
            </button>
          </div>
        </div>
      );
    }

    if (remainingNew > 0) {
      return (
        <div className="feed-empty" data-testid="feed-empty">
          <div className="empty-orb">
            <FlameIcon size={28} />
          </div>
          <p className="eyebrow">DAILY LIMIT</p>
          <h1>今天的新卡额度已用完</h1>
          <p className="empty-lead">
            每日新卡上限是 {settings.dailyNewLimit} 张，还有 {remainingNew} 张新卡可以学。需要明确增加额度后才会继续。
          </p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={handleShowMoreNew}>
              再学 10 张新卡
            </button>
            <button type="button" className="btn btn-ghost" onClick={onOpenStats}>
              <ChartIcon size={17} /> 查看统计
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="feed-empty" data-testid="feed-empty">
        <div className="empty-orb">
          <CheckCircleIcon size={30} />
        </div>
        <p className="eyebrow">ALL CLEAR</p>
        <h1>今天没有要继续学的卡</h1>
        <p className="empty-lead">
          {nextDue
            ? `下一张卡片预计在 ${formatFuture(nextDue)} 到期。`
            : "当前没有到期的卡片，也没有新的卡片可学。"}
        </p>
        <div className="empty-actions">
          <button type="button" className="btn btn-primary" onClick={onOpenStats}>
            <ChartIcon size={17} /> 查看统计
          </button>
          <button type="button" className="btn btn-soft" onClick={onOpenLibrary}>
            <LayersIcon size={17} /> 去卡库检查
          </button>
        </div>
      </div>
    );
  };

  /* -------------------------------------------------------------- loading */

  if (!dataReady || queue === null) {
    return (
      <div className="feed-wrap">
        {topBar}
        <div className="feed-card feed-card-skeleton" aria-hidden="true">
          <div className="skeleton-line skeleton-badge" />
          <div className="skeleton-line skeleton-title" />
          <div className="skeleton-line skeleton-text" />
          <div className="skeleton-line skeleton-text short" />
          <div className="skeleton-line skeleton-button" />
        </div>
      </div>
    );
  }

  /* ---------------------------------------------------------------- queue */

  if (queue.length === 0) {
    return (
      <div className="feed-wrap">
        {topBar}
        {renderEmpty()}
        {filterOpen && (
          <FilterSheet
            filter={filter}
            sources={sources ?? []}
            onClose={() => setFilterOpen(false)}
            onApply={(next) => {
              onApplyFilter(next);
              setFilterOpen(false);
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="feed-wrap">
      {topBar}
      <div
        className="feed"
        ref={feedRef}
        onScroll={handleScroll}
        aria-label="学习卡片流"
        data-testid="study-feed"
      >
        {queue.map((card, index) => {
          const near = Math.abs(index - activeIndex) <= 1;
          const source = sourceById.get(card.sourceId);
          return (
            <section
              className="feed-slide"
              key={`${queueEpoch}-${card.id}`}
              aria-hidden={!near && index !== activeIndex}
            >
              {near ? (
                <FeedCard
                  card={card}
                  sourceTitle={source?.title ?? "已删除的资料"}
                  sourceExists={Boolean(source)}
                  active={index === activeIndex}
                  onRate={handleRate}
                  onOpenSource={openSourceForCard}
                  onFlag={handleFlag}
                />
              ) : (
                <div className="feed-card feed-card-placeholder" aria-hidden="true" />
              )}
            </section>
          );
        })}

        <section className="feed-slide" data-testid="feed-complete">
          <div className="feed-complete">
            <div className="complete-badge">
              <CheckCircleIcon size={34} />
            </div>
            <p className="eyebrow">SESSION COMPLETE</p>
            <h2>今天完成</h2>
            <p className="complete-lead">
              已复习 {summary.reviewedToday} 张 · 记得率 {formatPercent(summary.rememberRate)} · 连续学习{" "}
              {summary.streak} 天
            </p>
            <div className="complete-metrics">
              <div>
                <strong>{summary.dueNow}</strong>
                <span>仍待复习</span>
              </div>
              <div>
                <strong>
                  {summary.newToday}/{settings.dailyNewLimit + extraNew}
                </strong>
                <span>今日新卡</span>
              </div>
              <div>
                <strong>{formatPercent(summary.mcqFirstAccuracy)}</strong>
                <span>选择题首答正确率</span>
              </div>
            </div>
            {remainingNew > 0 ? (
              <button type="button" className="btn btn-primary complete-more" onClick={handleShowMoreNew}>
                再学 10 张新卡（还剩 {remainingNew} 张）
              </button>
            ) : (
              <p className="complete-note">今天的新卡已经学完了。明天再来，FSRS 会把该复习的卡排好。</p>
            )}
            <div className="complete-actions">
              <button type="button" className="btn btn-soft" onClick={onOpenStats}>
                <ChartIcon size={17} /> 查看统计
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setLocalReload((value) => value + 1)}
              >
                <RotateIcon size={17} /> 刷新队列
              </button>
            </div>
          </div>
        </section>
      </div>
      {filterOpen && (
        <FilterSheet
          filter={filter}
          sources={sources ?? []}
          onClose={() => setFilterOpen(false)}
          onApply={(next) => {
            onApplyFilter(next);
            setFilterOpen(false);
          }}
        />
      )}
    </div>
  );
}

