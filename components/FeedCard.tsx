"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isDialogOpen } from "@/lib/useDialog";
import { previewIntervals } from "@/lib/learning/fsrs";
import {
  CARD_TYPE_LABELS,
  RATING_LABELS,
  type ReviewRating,
  type StudyCard,
} from "@/lib/schema";
import { useToast } from "./AppProviders";
import { ClozeText } from "./ClozeText";
import { SafeMarkdown } from "./SafeMarkdown";
import { FlagIcon, LinkIcon, SparklesIcon } from "./icons";

interface FeedCardProps {
  card: StudyCard;
  sourceTitle: string;
  sourceExists: boolean;
  active: boolean;
  onRate: (
    card: StudyCard,
    rating: ReviewRating,
    correct: boolean | null,
    elapsedMs: number,
  ) => Promise<void> | void;
  onOpenSource: (card: StudyCard) => void;
  onFlag: (card: StudyCard) => void;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      'button, a, input, textarea, select, [contenteditable="true"], [role="button"], [role="radio"]',
    ),
  );
}

export function FeedCard({
  card,
  sourceTitle,
  sourceExists,
  active,
  onRate,
  onOpenSource,
  onFlag,
}: FeedCardProps) {
  const toast = useToast();
  const [revealed, setRevealed] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [rated, setRated] = useState(false);
  const [busy, setBusy] = useState(false);
  const shownAt = useRef<number>(Date.now());
  const intervals = useMemo(
    () => previewIntervals(card, Date.now()),
    [card],
  );

  useEffect(() => {
    if (active) shownAt.current = Date.now();
  }, [active]);

  const mcqCorrect = card.type === "mcq" && selected !== null && selected === card.answerIndex;
  const suggestedRating: ReviewRating | null =
    card.type === "mcq" && revealed && selected !== null ? (mcqCorrect ? 3 : 1) : null;
  const selectedOptionMissing = card.type === "mcq" && selected === null;

  const reveal = useCallback(() => {
    if (rated || busy) return;
    if (selectedOptionMissing) {
      toast("先选择一个答案，再查看结果", "info");
      return;
    }
    setRevealed(true);
  }, [busy, rated, selectedOptionMissing, toast]);

  const submit = useCallback(
    async (rating: ReviewRating) => {
      if (rated || busy) return;
      setBusy(true);
      try {
        const correct = card.type === "mcq" && selected !== null ? selected === card.answerIndex : null;
        await onRate(card, rating, correct, Date.now() - shownAt.current);
        setRated(true);
      } catch (error) {
        toast(error instanceof Error ? error.message : "保存复习记录失败", "error");
      } finally {
        setBusy(false);
      }
    },
    [busy, card, onRate, rated, selected, toast],
  );

  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (isDialogOpen() || isInteractiveTarget(event.target)) return;

      if (event.key === " " || event.key === "Enter") {
        if (!revealed) {
          event.preventDefault();
          reveal();
          return;
        }
        if (card.type === "mcq" && !rated && suggestedRating !== null) {
          event.preventDefault();
          void submit(suggestedRating);
        }
        return;
      }

      if (!revealed && card.type === "mcq" && /^[a-dA-D]$/.test(event.key)) {
        const index = event.key.toLowerCase().charCodeAt(0) - 97;
        if (index >= 0 && index < 4) {
          event.preventDefault();
          setSelected(index);
        }
        return;
      }

      if (revealed && !rated && /^[1-4]$/.test(event.key)) {
        event.preventDefault();
        void submit(Number(event.key) as ReviewRating);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [active, card.type, rated, reveal, revealed, suggestedRating, submit]);

  const heading = card.headingPath?.filter(Boolean).join(" › ");
  const questionLong = card.question.length > 90;
  const excerptSource = sourceTitle.length > 42 ? `${sourceTitle.slice(0, 42)}…` : sourceTitle;

  return (
    <article
      className={`feed-card card-type-${card.type} ${revealed ? "is-revealed" : ""} ${
        active ? "is-active" : ""
      }`}
      data-testid="feed-card"
      data-card-id={card.id}
      aria-label={`${CARD_TYPE_LABELS[card.type]}卡片：${card.question}`}
    >
      <div className="feed-card-inner">
        <div className="card-scroll">
          <header className="card-meta">
            <span className={`type-badge type-${card.type}`}>{CARD_TYPE_LABELS[card.type]}</span>
            <span className="difficulty-dots" aria-label={`难度 ${card.difficulty}`}>
              {[1, 2, 3].map((dot) => (
                <i key={dot} className={dot <= card.difficulty ? "on" : ""} aria-hidden="true" />
              ))}
            </span>
            <span className="card-source" title={`${sourceTitle}${heading ? ` · ${heading}` : ""}`}>
              {excerptSource}
              {heading ? <span className="card-source-heading"> · {heading}</span> : null}
            </span>
          </header>

          <div className="prompt-stack">
            <div className={`question-area ${questionLong ? "is-long" : ""}`}>
              {card.type === "cloze" ? (
                <p className="cloze-question">
                  <ClozeText question={card.question} reveal={revealed} />
                </p>
              ) : (
                <div className="question-markdown">
                  <SafeMarkdown content={card.question} />
                </div>
              )}
            </div>

            {card.type === "mcq" && card.options && (
              <div className="mcq-options" role="radiogroup" aria-label="选择一个答案">
              {card.options.map((option, index) => {
                const isChosen = selected === index;
                const isCorrect = revealed && index === card.answerIndex;
                const isWrong = revealed && isChosen && index !== card.answerIndex;
                return (
                  <button
                    key={index}
                    type="button"
                    role="radio"
                    aria-checked={isChosen}
                    className={`mcq-option ${isChosen ? "is-chosen" : ""} ${isCorrect ? "is-correct" : ""} ${
                      isWrong ? "is-wrong" : ""
                    }`}
                    disabled={revealed || rated || busy}
                    onClick={(event) => {
                      setSelected(index);
                      event.currentTarget.blur();
                    }}
                  >
                    <span className="option-letter">{String.fromCharCode(65 + index)}</span>
                    <span className="option-text">{option}</span>
                    {isCorrect && <span className="option-mark correct">✓</span>}
                    {isWrong && <span className="option-mark wrong">✕</span>}
                  </button>
                );
                })}
              </div>
            )}
          </div>

          {revealed && (
            <div className="answer-area" aria-live="polite" data-testid="answer-area">
              {card.type === "mcq" && (
                <div className={`mcq-verdict ${mcqCorrect ? "correct" : "wrong"}`}>
                  {mcqCorrect ? "回答正确" : "回答错误"}
                  <span>
                    · 正确答案 {String.fromCharCode(65 + (card.answerIndex ?? 0))}
                  </span>
                </div>
              )}
              <div className="answer-block">
                <span className="answer-label">答案</span>
                <div className="answer-text">
                  <SafeMarkdown content={card.answer} />
                </div>
              </div>
              {card.explanation && (
                <div className="explanation-block">
                  <span className="answer-label">解析</span>
                  <div className="explanation-text">
                    <SafeMarkdown content={card.explanation} />
                  </div>
                </div>
              )}
              <blockquote className="quote-block">
                <span className="quote-label">原文引用</span>
                <p>{card.quote}</p>
              </blockquote>
              {card.tags.length > 0 && (
                <div className="card-tags">
                  {card.tags.map((tag) => (
                    <span key={tag} className="tag">
                      {tag}
                    </span>
                  ))}
                </div>
              )}
              {card.source === "ai" && (
                <p className="ai-note">
                  <SparklesIcon size={13} /> AI 生成，请核对原文与引用
                </p>
              )}
              {card.editedAt && <p className="ai-note">已由你编辑过</p>}
              <div className="answer-actions">
                {sourceExists && (
                  <button type="button" className="text-btn" onClick={() => onOpenSource(card)}>
                    <LinkIcon size={15} /> 查看来源
                  </button>
                )}
                <button
                  type="button"
                  className={`text-btn ${card.flagged ? "is-active" : ""}`}
                  aria-pressed={Boolean(card.flagged)}
                  onClick={() => onFlag(card)}
                >
                  <FlagIcon size={15} /> {card.flagged ? "已标记有问题" : "标记有问题"}
                </button>
              </div>
            </div>
          )}
        </div>

        <footer className="card-footer">
          {!revealed ? (
            <div className="reveal-row">
              {card.type === "mcq" && selectedOptionMissing && (
                <p className="footer-hint">先选择一个答案，再翻开卡片</p>
              )}
              <button
                type="button"
                className="reveal-btn"
                onClick={(event) => {
                  reveal();
                  event.currentTarget.blur();
                }}
              >
                <span>{card.type === "mcq" ? "查看答案" : "显示答案"}</span>
                <kbd>Space</kbd>
              </button>
            </div>
          ) : (
            <div className="rating-area">
              <div className="rating-hint">
                <span>这次回忆得怎么样？</span>
                <span className="kbd-hint">
                  {card.type === "mcq" && suggestedRating
                    ? `已预选 ${RATING_LABELS[suggestedRating]} · 空格确认`
                    : "数字键 1–4"}
                </span>
              </div>
              <div className="rating-row" role="group" aria-label="自评复习难度">
                {([1, 2, 3, 4] as ReviewRating[]).map((rating) => (
                  <button
                    key={rating}
                    type="button"
                    className={`rate-btn rate-${rating} ${
                      suggestedRating === rating ? "is-suggested" : ""
                    }`}
                    disabled={busy || rated}
                    aria-label={`${RATING_LABELS[rating]}，下次复习 ${intervals[rating].label}`}
                    onClick={() => void submit(rating)}
                  >
                    <span className="rate-label">{RATING_LABELS[rating]}</span>
                    <span className="rate-interval">{intervals[rating].label}</span>
                  </button>
                ))}
              </div>
              {rated && <p className="rated-hint">已记录，正在前往下一张…</p>}
            </div>
          )}
        </footer>
      </div>
    </article>
  );
}
