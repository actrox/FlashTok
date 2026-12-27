"use client";

import { useState } from "react";
import { deleteCard, setCardFlags, updateCardContent } from "@/lib/db-actions";
import {
  CARD_TYPE_LABELS,
  RATING_LABELS,
  type Review,
  type SourceDoc,
  type StudyCard,
} from "@/lib/schema";
import { formatDateTime } from "@/lib/time";
import { useConfirm, useToast } from "./AppProviders";
import { ClozeText } from "./ClozeText";
import { SafeMarkdown } from "./SafeMarkdown";
import { Sheet } from "./Sheet";
import {
  AlertIcon,
  FlagIcon,
  LinkIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  TrashIcon,
} from "./icons";

interface CardDetailSheetProps {
  card: StudyCard;
  sources: SourceDoc[];
  reviews: Review[];
  onClose: () => void;
  onOpenSource: (sourceId: string, quote: string, headingPath?: string[]) => void;
}

export function CardDetailSheet({
  card,
  sources,
  reviews,
  onClose,
  onOpenSource,
}: CardDetailSheetProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const source = sources.find((item) => item.id === card.sourceId);
  const [editing, setEditing] = useState(false);
  const [question, setQuestion] = useState(card.question);
  const [answer, setAnswer] = useState(card.answer);
  const [explanation, setExplanation] = useState(card.explanation);
  const [options, setOptions] = useState<string[]>(
    card.options ? [...card.options] : ["", "", "", ""],
  );
  const [answerIndex, setAnswerIndex] = useState<number>(card.answerIndex ?? 0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const history = reviews.filter((review) => review.cardId === card.id).sort((a, b) => b.at - a.at);

  const startEditing = () => {
    setQuestion(card.question);
    setAnswer(card.answer);
    setExplanation(card.explanation);
    setOptions(card.options ? [...card.options] : ["", "", "", ""]);
    setAnswerIndex(card.answerIndex ?? 0);
    setError("");
    setEditing(true);
  };

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await updateCardContent(card.id, {
        question,
        answer,
        explanation,
        options: card.type === "mcq" ? options : undefined,
        answerIndex: card.type === "mcq" ? answerIndex : undefined,
      });
      setEditing(false);
      toast("卡片已更新", "success");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const toggleFlag = async () => {
    try {
      await setCardFlags(card.id, { flagged: !card.flagged });
      toast(card.flagged ? "已取消“有问题”标记" : "已标记有问题；这张卡默认不再进入队列", "success");
    } catch (toggleError) {
      toast(toggleError instanceof Error ? toggleError.message : "操作失败", "error");
    }
  };

  const toggleSuspend = async () => {
    try {
      await setCardFlags(card.id, { suspended: !card.suspended });
      toast(card.suspended ? "已恢复卡片" : "已暂停卡片", "success");
    } catch (toggleError) {
      toast(toggleError instanceof Error ? toggleError.message : "操作失败", "error");
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: "删除这张卡片？",
      message: "卡片的复习历史也会一起删除，无法恢复。",
      confirmLabel: "删除卡片",
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteCard(card.id);
      toast("已删除卡片", "success");
      onClose();
    } catch (deleteError) {
      toast(deleteError instanceof Error ? deleteError.message : "删除失败", "error");
    }
  };

  const viewBody = (
    <>
      <div className="card-detail-meta">
        <span className={`type-badge type-${card.type}`}>{CARD_TYPE_LABELS[card.type]}</span>
        <span className="difficulty-dots" aria-label={`难度 ${card.difficulty}`}>
          {[1, 2, 3].map((dot) => (
            <i key={dot} className={dot <= card.difficulty ? "on" : ""} aria-hidden="true" />
          ))}
        </span>
        {card.suspended && <span className="badge">已暂停</span>}
        {card.flagged && <span className="badge badge-warn">已标记问题</span>}
        {card.stale && (
          <span className="badge badge-warn">
            <AlertIcon size={11} /> 引用失效
          </span>
        )}
      </div>

      {card.stale && (
        <div className="inline-warning">
          <AlertIcon size={15} /> 资料更新后找不到这条引用。可以回到资料重新生成，或删除这张卡片。
        </div>
      )}

      <div className="detail-section">
        <span className="answer-label">问题</span>
        {card.type === "cloze" ? (
          <div className="detail-question">
            <ClozeText question={card.question} reveal />
          </div>
        ) : (
          <div className="detail-markdown">
            <SafeMarkdown content={card.question} />
          </div>
        )}
      </div>

      {card.type === "mcq" && card.options && (
        <div className="detail-section">
          <span className="answer-label">选项</span>
          <ol className="detail-options">
            {card.options.map((option, index) => (
              <li key={index} className={index === card.answerIndex ? "is-correct" : ""}>
                <span>{String.fromCharCode(65 + index)}</span>
                {option}
                {index === card.answerIndex && <em>正确答案</em>}
              </li>
            ))}
          </ol>
        </div>
      )}

      <div className="detail-section">
        <span className="answer-label">答案</span>
        <div className="detail-markdown">
          <SafeMarkdown content={card.answer} />
        </div>
      </div>

      {card.explanation && (
        <div className="detail-section">
          <span className="answer-label">解析</span>
          <div className="detail-markdown">
            <SafeMarkdown content={card.explanation} />
          </div>
        </div>
      )}

      <blockquote className="quote-block quote-readonly">
        <span className="quote-label">原文引用（只读）</span>
        <p>{card.quote}</p>
      </blockquote>

      <div className="detail-info-grid">
        <span>来源资料</span>
        <span>{source?.title ?? "已删除的资料"}</span>
        {card.headingPath && card.headingPath.length > 0 && (
          <>
            <span>章节</span>
            <span>{card.headingPath.join(" › ")}</span>
          </>
        )}
        <span>生成方式</span>
        <span>
          {card.source === "ai" ? "AI 生成" : card.source === "seed" ? "内置示例" : "手动"}
          {card.model ? ` · ${card.model}` : ""}
        </span>
        <span>创建时间</span>
        <span>{formatDateTime(card.createdAt)}</span>
        {card.editedAt && (
          <>
            <span>最近编辑</span>
            <span>{formatDateTime(card.editedAt)}</span>
          </>
        )}
        {card.tags.length > 0 && (
          <>
            <span>标签</span>
            <span className="tag-cell">
              {card.tags.map((tag) => (
                <span key={tag} className="tag">
                  {tag}
                </span>
              ))}
            </span>
          </>
        )}
      </div>

      <div className="detail-section">
        <div className="detail-history-head">
          <span className="answer-label">复习记录</span>
          <span>{history.length} 次</span>
        </div>
        {history.length === 0 ? (
          <p className="muted">还没有复习记录。</p>
        ) : (
          <ul className="history-list">
            {history.slice(0, 12).map((review) => (
              <li key={review.id}>
                <span className={`history-rating rating-${review.rating}`}>
                  {RATING_LABELS[review.rating]}
                </span>
                <span className="history-time">{formatDateTime(review.at)}</span>
                {review.wasNew && <span className="badge">新卡</span>}
                {review.correct !== null && (
                  <span className={`history-correct ${review.correct ? "good" : "bad"}`}>
                    {review.correct ? "答对" : "答错"}
                  </span>
                )}
                <span className="history-elapsed">{Math.round(review.elapsedMs / 1000)}s</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="detail-actions">
        {source && (
          <button
            type="button"
            className="btn btn-soft btn-small"
            onClick={() => {
              onOpenSource(source.id, card.quote, card.headingPath);
              onClose();
            }}
          >
            <LinkIcon size={15} /> 查看来源
          </button>
        )}
        <button type="button" className="btn btn-soft btn-small" onClick={startEditing}>
          <PencilIcon size={15} /> 编辑
        </button>
        <button type="button" className="btn btn-ghost btn-small" onClick={() => void toggleFlag()}>
          <FlagIcon size={15} /> {card.flagged ? "取消标记" : "标记有问题"}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-small"
          onClick={() => void toggleSuspend()}
        >
          {card.suspended ? <PlayIcon size={15} /> : <PauseIcon size={15} />}
          {card.suspended ? "恢复卡片" : "暂停卡片"}
        </button>
        <button
          type="button"
          className="btn btn-danger-ghost btn-small"
          onClick={() => void remove()}
        >
          <TrashIcon size={15} /> 删除
        </button>
      </div>
    </>
  );

  const editBody = (
    <div className="card-edit-form">
      <label className="field field-stack">
        <span>问题</span>
        <textarea
          aria-label="编辑问题"
          value={question}
          rows={3}
          onChange={(event) => setQuestion(event.target.value)}
        />
      </label>
      <label className="field field-stack">
        <span>答案</span>
        <textarea
          aria-label="编辑答案"
          value={answer}
          rows={3}
          onChange={(event) => setAnswer(event.target.value)}
        />
      </label>
      {card.type === "mcq" && (
        <div className="field field-stack">
          <span>选项（选择正确答案）</span>
          {options.map((option, index) => (
            <label key={index} className="option-edit-row">
              <input
                type="radio"
                name={`card-correct-${card.id}`}
                aria-label={`正确答案 ${String.fromCharCode(65 + index)}`}
                checked={answerIndex === index}
                onChange={() => setAnswerIndex(index)}
              />
              <span className="option-letter">{String.fromCharCode(65 + index)}</span>
              <input
                type="text"
                aria-label={`选项 ${String.fromCharCode(65 + index)}`}
                value={option}
                onChange={(event) =>
                  setOptions((current) =>
                    current.map((value, optionIndex) =>
                      optionIndex === index ? event.target.value : value,
                    ),
                  )
                }
              />
            </label>
          ))}
        </div>
      )}
      <label className="field field-stack">
        <span>解析</span>
        <textarea
          aria-label="编辑解析"
          value={explanation}
          rows={4}
          onChange={(event) => setExplanation(event.target.value)}
        />
      </label>
      <blockquote className="quote-block quote-readonly">
        <span className="quote-label">原文引用（只读）</span>
        <p>{card.quote}</p>
      </blockquote>
      {card.type === "cloze" && (
        <p className="gen-note">挖空题保持恰好一个 {"{{c1::…}}"}，答案必须与挖空内容一致。</p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <p className="gen-note">编辑后会用新的问题重新计算去重用的哈希；引用不会改变。</p>
    </div>
  );

  return (
    <Sheet
      title={editing ? "编辑卡片" : "卡片详情"}
      subtitle={editing ? "引用只读，避免破坏出处" : "核对出处、复习历史和问题标记"}
      onClose={onClose}
      footer={
        editing ? (
          <div className="sheet-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving}
              onClick={() => void save()}
            >
              {saving ? "保存中…" : "保存修改"}
            </button>
          </div>
        ) : undefined
      }
    >
      {editing ? editBody : viewBody}
    </Sheet>
  );
}
