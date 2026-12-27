"use client";

import { useEffect, useMemo, useRef } from "react";
import {
  CARD_TYPE_LABELS,
  type GenerationRecord,
  type Review,
  type SourceDoc,
  type StudyCard,
} from "@/lib/schema";
import { REJECT_REASON_LABELS } from "@/lib/ai/validate";
import type { AppSettings } from "@/lib/settings";
import { computeStats, formatPercent } from "@/lib/stats";
import { formatDateTime } from "@/lib/time";
import { CardLibrary, type LibraryPreset } from "./CardLibrary";
import { PageHeader } from "./PageHeader";
import {
  BrainIcon,
  ChartIcon,
  CheckCircleIcon,
  ClockIcon,
  FlameIcon,
  LayersIcon,
  SparklesIcon,
  TargetIcon,
} from "./icons";

export type StatsSection = "overview" | "library" | "generations";

interface StatsPageProps {
  cards: StudyCard[];
  reviews: Review[];
  sources: SourceDoc[];
  generations: GenerationRecord[];
  settings: AppSettings;
  section: StatsSection;
  onSectionChange: (section: StatsSection) => void;
  libraryPreset?: LibraryPreset | null;
  onOpenSource: (sourceId: string, quote: string, headingPath?: string[]) => void;
  onGoSources: () => void;
}

const SECTIONS: { value: StatsSection; label: string }[] = [
  { value: "overview", label: "概览" },
  { value: "library", label: "卡库" },
  { value: "generations", label: "生成记录" },
];

const GENERATION_STATUS: Record<string, { label: string; className: string }> = {
  running: { label: "生成中", className: "status-running" },
  ok: { label: "成功", className: "status-ok" },
  partial: { label: "部分成功", className: "status-partial" },
  failed: { label: "失败", className: "status-failed" },
};

function generationTypesLabel(record: GenerationRecord): string {
  const types = record.params.types;
  if (types.length === 3) return "混合";
  return types.map((type) => CARD_TYPE_LABELS[type]).join(" / ");
}

export function StatsPage({
  cards,
  reviews,
  sources,
  generations,
  settings,
  section,
  onSectionChange,
  libraryPreset,
  onOpenSource,
  onGoSources,
}: StatsPageProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const now = Date.now();
  const summary = useMemo(
    () => computeStats({ cards, reviews, sources, now }),
    // stats are cheap; refresh on data changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cards, reviews, sources],
  );

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [section]);

  const maxDayCount = Math.max(1, ...summary.last7Days.map((day) => day.count));

  return (
    <div className="page">
      <div className="page-scroll" ref={scrollRef}>
        <PageHeader
          kicker="INSIGHTS"
          title="统计"
          subtitle="看记得率、到期分布和每天的学习量；数字只来自这台设备。"
        />

        <div className="segmented stats-tabs" role="tablist" aria-label="统计视图">
          {SECTIONS.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={section === item.value}
              className={section === item.value ? "is-active" : ""}
              onClick={() => onSectionChange(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>

        {section === "overview" && (
          <div className="stats-overview" data-testid="stats-overview">
            <div className="stat-grid">
              <div className="stat-card">
                <span className="stat-icon">
                  <ClockIcon size={18} />
                </span>
                <span className="stat-label">今日到期</span>
                <strong>{summary.todayDue}</strong>
                <span className="stat-sub">现在待复习 {summary.dueNow} 张</span>
              </div>
              <div className="stat-card">
                <span className="stat-icon">
                  <CheckCircleIcon size={18} />
                </span>
                <span className="stat-label">今日已复习</span>
                <strong>{summary.reviewedToday}</strong>
                <span className="stat-sub">共 {summary.totalReviews} 次复习</span>
              </div>
              <div className="stat-card">
                <span className="stat-icon">
                  <SparklesIcon size={18} />
                </span>
                <span className="stat-label">今日新卡</span>
                <strong>
                  {summary.newToday}
                  <small> / {settings.dailyNewLimit}</small>
                </strong>
                <span className="stat-sub">
                  {summary.pendingNew > 0
                    ? `还有 ${summary.pendingNew} 张待学新卡`
                    : "每日新卡上限可在设置中调整"}
                </span>
              </div>
              <div className="stat-card">
                <span className="stat-icon">
                  <FlameIcon size={18} />
                </span>
                <span className="stat-label">连续学习</span>
                <strong>
                  {summary.streak}
                  <small> 天</small>
                </strong>
                <span className="stat-sub">每天复习任意一张即可保持</span>
              </div>
              <div className="stat-card">
                <span className="stat-icon">
                  <TargetIcon size={18} />
                </span>
                <span className="stat-label">记得率</span>
                <strong>{formatPercent(summary.rememberRate)}</strong>
                <span className="stat-sub">Good + Easy / 全部复习</span>
              </div>
              <div className="stat-card">
                <span className="stat-icon">
                  <BrainIcon size={18} />
                </span>
                <span className="stat-label">选择题首答正确率</span>
                <strong>{formatPercent(summary.mcqFirstAccuracy)}</strong>
                <span className="stat-sub">
                  {summary.mcqAttempted > 0
                    ? `${summary.mcqCorrect} / ${summary.mcqAttempted} 张首答正确`
                    : "还没有选择题作答"}
                </span>
              </div>
            </div>

            <section className="panel">
              <div className="panel-head">
                <h2>
                  <ChartIcon size={17} /> 最近 7 天复习量
                </h2>
                <span>
                  {summary.last7Days.reduce((sum, day) => sum + day.count, 0)} 次
                </span>
              </div>
              <div className="week-chart" aria-label="最近 7 天复习量柱状图">
                {summary.last7Days.map((day) => (
                  <div key={day.key} className={`day-column ${day.isToday ? "is-today" : ""}`}>
                    <span className="day-count">{day.count > 0 ? day.count : ""}</span>
                    <div className="day-track">
                      <span
                        className="day-bar"
                        style={{
                          height: `${day.count > 0 ? Math.max(8, (day.count / maxDayCount) * 100) : 2}%`,
                        }}
                        title={`${day.key}：${day.count} 次`}
                      />
                    </div>
                    <span className="day-label">{day.isToday ? "今天" : `周${day.label}`}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="panel">
              <div className="panel-head">
                <h2>
                  <LayersIcon size={17} /> 按资料
                </h2>
                <span>{sources.length} 篇</span>
              </div>
              <div className="legend-row">
                <span>
                  <i className="legend-dot seg-new" /> 新卡
                </span>
                <span>
                  <i className="legend-dot seg-learning" /> 学习中
                </span>
                <span>
                  <i className="legend-dot seg-review" /> 复习中
                </span>
              </div>
              {sources.length === 0 ? (
                <p className="muted">还没有资料。</p>
              ) : (
                <div className="source-stat-list">
                  {summary.perSource.map((source) => {
                    const total = Math.max(1, source.cardCount);
                    return (
                      <div key={source.sourceId} className="source-stat">
                        <div className="source-stat-head">
                          <strong>{source.title}</strong>
                          <span>
                            {source.cardCount} 张 · 今日到期 {source.dueToday}
                          </span>
                        </div>
                        {source.cardCount > 0 ? (
                          <div className="stacked-bar" aria-hidden="true">
                            {source.distribution.new > 0 && (
                              <span
                                className="seg-new"
                                style={{ width: `${(source.distribution.new / total) * 100}%` }}
                              />
                            )}
                            {source.distribution.learning > 0 && (
                              <span
                                className="seg-learning"
                                style={{ width: `${(source.distribution.learning / total) * 100}%` }}
                              />
                            )}
                            {source.distribution.review > 0 && (
                              <span
                                className="seg-review"
                                style={{ width: `${(source.distribution.review / total) * 100}%` }}
                              />
                            )}
                          </div>
                        ) : (
                          <p className="muted source-stat-empty">还没有卡片</p>
                        )}
                        <div className="source-stat-foot">
                          <span>新 {source.distribution.new}</span>
                          <span>学习中 {source.distribution.learning}</span>
                          <span>复习中 {source.distribution.review}</span>
                          {source.staleCount > 0 && <span className="warn-text">失效 {source.staleCount}</span>}
                          {source.suspendedCount > 0 && <span>暂停 {source.suspendedCount}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {summary.totalCards === 0 && (
              <div className="page-empty page-empty-small">
                <p>还没有学习数据。从资料页新建文档或导入示例卡组，开始第一组卡片。</p>
                <button type="button" className="btn btn-primary btn-small" onClick={onGoSources}>
                  去资料页
                </button>
              </div>
            )}

            <p className="stats-note">
              记得率 = 自评 Good / Easy 的次数 ÷ 全部复习次数。选择题首答正确率按每张选择题第一次作答统计；不同资料、题型的进度可以到卡库中查看。
            </p>
          </div>
        )}

        {section === "library" && (
          <CardLibrary
            cards={cards}
            sources={sources}
            reviews={reviews}
            preset={libraryPreset}
            onOpenSource={onOpenSource}
          />
        )}

        {section === "generations" && (
          <div className="generations" data-testid="generations">
            {generations.length === 0 ? (
              <div className="page-empty page-empty-small">
                <p>还没有生成记录。选择资料并生成卡片后，每次使用的模型、块数和失败原因都会显示在这里。</p>
              </div>
            ) : (
              generations.map((record) => {
                const status = GENERATION_STATUS[record.status] ?? GENERATION_STATUS.failed;
                const interrupted =
                  record.status === "running" && now - record.at > 10 * 60 * 1000;
                const rejectedTotal =
                  record.rejected?.reduce((sum, item) => sum + item.count, 0) ?? 0;
                return (
                  <article key={record.id} className="generation-item">
                    <header>
                      <span className={`status-badge ${status.className}`}>
                        {interrupted ? "可能已中断" : status.label}
                      </span>
                      <time>{formatDateTime(record.at)}</time>
                    </header>
                    <h3>
                      {record.params.sourceIds.length} 篇资料 · {record.params.chunkIds.length} 块 ·{" "}
                      {generationTypesLabel(record)}
                    </h3>
                    <p className="generation-model">
                      {record.provider} · {record.model} · {record.baseUrlHost || "unknown"}
                    </p>
                    <div className="generation-metrics">
                      <span>入库 {record.cardIds.length} 张</span>
                      <span>失败块 {record.failedChunkIds?.length ?? 0}</span>
                      <span>未通过 {rejectedTotal} 张</span>
                      {record.tokens && (
                        <span>
                          tokens {record.tokens.input ?? 0} / {record.tokens.output ?? 0}
                        </span>
                      )}
                    </div>
                    {record.rejected && record.rejected.length > 0 && (
                      <div className="reject-row">
                        {record.rejected.map((item) => (
                          <span key={item.reason} className="badge badge-warn">
                            {REJECT_REASON_LABELS[
                              item.reason as keyof typeof REJECT_REASON_LABELS
                            ] ?? item.reason}{" "}
                            {item.count}
                          </span>
                        ))}
                      </div>
                    )}
                    {record.error && <p className="generation-error">{record.error}</p>}
                  </article>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
}
