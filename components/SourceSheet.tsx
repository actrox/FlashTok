"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { deleteCard, updateSource } from "@/lib/db-actions";
import { isQueueActive } from "@/lib/learning/queue";
import {
  countChars,
  extractOutline,
  quoteSupportedInSource,
} from "@/lib/markdown";
import type { SourceDoc } from "@/lib/schema";
import { relativeTime } from "@/lib/time";
import { useConfirm, useToast } from "./AppProviders";
import { DeleteSourceDialog } from "./DeleteSourceDialog";
import { HighlightedMarkdown } from "./HighlightedMarkdown";
import { Sheet } from "./Sheet";
import {
  AlertIcon,
  CheckIcon,
  FileTextIcon,
  PencilIcon,
  RefreshIcon,
  SparklesIcon,
  TrashIcon,
} from "./icons";

interface SourceSheetProps {
  source: SourceDoc;
  initialMode?: "view" | "edit";
  highlightQuote?: string;
  highlightHeadingPath?: string[];
  onClose: () => void;
  onGenerate: (sourceId: string) => void;
  onDeleted: (sourceId: string) => void;
  onOpenLibrary?: (preset: { sourceId: string; status: "stale" }) => void;
}

type SaveState = "saved" | "dirty" | "saving" | "error";

export function SourceSheet({
  source,
  initialMode = "view",
  highlightQuote,
  highlightHeadingPath,
  onClose,
  onGenerate,
  onDeleted,
  onOpenLibrary,
}: SourceSheetProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const titleId = useId();
  const [mode, setMode] = useState<"view" | "edit">(initialMode);
  const [editorMode, setEditorMode] = useState<"edit" | "preview">("edit");
  const [title, setTitle] = useState(source.title);
  const [content, setContent] = useState(source.content);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const latestRef = useRef({ title, content });
  latestRef.current = { title, content };
  const savedRef = useRef({ title: source.title, content: source.content });
  const chainRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const sourceCards =
    useLiveQuery(() => db.cards.where("sourceId").equals(source.id).toArray(), [source.id]) ?? [];
  const chunksCount =
    useLiveQuery(() => db.chunks.where("sourceId").equals(source.id).count(), [source.id]) ?? 0;
  const staleCards = sourceCards.filter((card) => card.stale);
  const dueNow = sourceCards.filter(
    (card) => isQueueActive(card) && card.srs.state !== 0 && card.due <= Date.now(),
  ).length;
  const newCards = sourceCards.filter(
    (card) => isQueueActive(card) && card.srs.state === 0,
  ).length;
  const outline = useMemo(() => extractOutline(content), [content]);
  const charCount = useMemo(() => countChars(content), [content]);
  const quoteFound = Boolean(highlightQuote && quoteSupportedInSource(highlightQuote, content));

  /* --------------------------------------------------------------- autosave */

  const saveNow = useCallback(async (): Promise<boolean> => {
    const snapshot = latestRef.current;
    const titleToSave = snapshot.title.trim() || "未命名文档";
    const contentToSave = snapshot.content;
    if (titleToSave === savedRef.current.title && contentToSave === savedRef.current.content) {
      setSaveState("saved");
      return true;
    }
    setSaveState("saving");
    try {
      const result = await updateSource(source.id, { title: titleToSave, content: contentToSave });
      savedRef.current = { title: result.source.title, content: result.source.content };
      if (latestRef.current.content === contentToSave && latestRef.current.title !== result.source.title) {
        setTitle(result.source.title);
      }
      const stillDirty =
        latestRef.current.title !== savedRef.current.title ||
        latestRef.current.content !== savedRef.current.content;
      setSaveState(stillDirty ? "dirty" : "saved");
      return true;
    } catch (error) {
      setSaveState("error");
      toast(error instanceof Error ? error.message : "保存资料失败", "error");
      return false;
    }
  }, [source.id, toast]);

  const queueSave = useCallback((): Promise<boolean> => {
    chainRef.current = chainRef.current.then(
      () => saveNow(),
      () => saveNow(),
    );
    return chainRef.current;
  }, [saveNow]);

  useEffect(() => {
    if (mode !== "edit") return;
    const snapshot = latestRef.current;
    if (
      snapshot.title === savedRef.current.title &&
      snapshot.content === savedRef.current.content
    ) {
      return;
    }
    setSaveState("dirty");
    const timer = window.setTimeout(() => {
      void queueSave();
    }, 700);
    return () => window.clearTimeout(timer);
  }, [title, content, mode, queueSave]);

  const handleClose = useCallback(async () => {
    if (modeRef.current === "edit") {
      const ok = await queueSave();
      if (!ok) return;
    }
    onClose();
  }, [onClose, queueSave]);

  const finishEditing = useCallback(async () => {
    const ok = await queueSave();
    if (!ok) return;
    setMode("view");
    setEditorMode("edit");
  }, [queueSave]);

  /* ---------------------------------------------------------------- actions */

  const openDelete = () => {
    setDeleteOpen(true);
  };

  const removeStale = async () => {
    if (staleCards.length === 0) return;
    const ok = await confirm({
      title: "删除失效卡片？",
      message: `将删除这篇资料下 ${staleCards.length} 张失效卡片及其复习记录。资料正文不受影响，之后可以重新生成。`,
      confirmLabel: "删除失效卡",
      danger: true,
    });
    if (!ok) return;
    try {
      for (const card of staleCards) await deleteCard(card.id);
      toast(`已删除 ${staleCards.length} 张失效卡片`, "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "删除失效卡片失败", "error");
    }
  };

  const jumpToHeading = (heading: string) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const index = content.indexOf(heading);
    if (index < 0) return;
    textarea.focus();
    textarea.setSelectionRange(index, index + heading.length);
  };

  const saveLabels: Record<SaveState, string> = {
    saved: "已保存",
    dirty: "未保存",
    saving: "保存中…",
    error: "保存失败",
  };

  const actions =
    mode === "edit" ? (
      <button
        type="button"
        className="icon-btn icon-btn-accent"
        aria-label="完成编辑"
        title="完成编辑"
        onClick={() => void finishEditing()}
      >
        <CheckIcon size={19} />
      </button>
    ) : (
      <>
        <button
          type="button"
          className="icon-btn"
          aria-label="编辑资料"
          title="编辑资料"
          onClick={() => setMode("edit")}
        >
          <PencilIcon size={18} />
        </button>
        <button
          type="button"
          className="icon-btn icon-btn-accent"
          aria-label="生成卡片"
          title={chunksCount > 0 ? "用 AI 生成卡片" : "正文为空，无法生成"}
          disabled={chunksCount === 0}
          onClick={() => onGenerate(source.id)}
        >
          <SparklesIcon size={18} />
        </button>
      </>
    );

  return (
    <Sheet
      title={mode === "edit" ? "编辑资料" : source.title}
      subtitle={
        mode === "edit"
          ? "Markdown 正文会自动保存到本机"
          : `${charCount} 字 · ${sourceCards.length} 张卡片 · 更新于 ${relativeTime(source.updatedAt)}`
      }
      actions={actions}
      onClose={() => void handleClose()}
      full
    >
      {mode === "view" ? (
        <div className="source-view">
          <div className="source-meta-row">
            <span>
              <FileTextIcon size={14} /> {charCount} 字
            </span>
            <span>{chunksCount} 块</span>
            <span>{sourceCards.length} 张卡</span>
            <span>{dueNow} 张待复习</span>
            <span>{newCards} 张新卡</span>
          </div>

          {staleCards.length > 0 && (
            <div className="warn-banner" role="status">
              <AlertIcon size={18} />
              <div className="warn-copy">
                <strong>资料已更新，{staleCards.length} 张卡片可能失效</strong>
                <p>找不到原文引用的卡片已默认移出学习队列。</p>
                <div className="warn-actions">
                  {onOpenLibrary && (
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => onOpenLibrary({ sourceId: source.id, status: "stale" })}
                    >
                      查看失效卡
                    </button>
                  )}
                  <button type="button" className="text-btn" onClick={() => void removeStale()}>
                    删除失效卡
                  </button>
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => onGenerate(source.id)}
                  >
                    重新生成
                  </button>
                </div>
              </div>
            </div>
          )}

          {highlightQuote && (
            <div className="source-quote-callout">
              <span className="quote-label">卡片引用</span>
              <p>{highlightQuote}</p>
              {!quoteFound && (
                <p className="source-quote-missing">
                  未在正文中定位到这段引用，已尽量定位到原章节。
                </p>
              )}
            </div>
          )}

          {content.trim() ? (
            <HighlightedMarkdown
              content={content}
              quote={highlightQuote}
              headingPath={highlightHeadingPath}
            />
          ) : (
            <div className="source-empty">
              <p>这篇资料还没有正文。</p>
              <button type="button" className="btn btn-primary" onClick={() => setMode("edit")}>
                <PencilIcon size={16} /> 开始写作
              </button>
            </div>
          )}

          <div className="source-bottom-actions">
            <button
              type="button"
              className="btn btn-danger-ghost"
              onClick={openDelete}
            >
              <TrashIcon size={16} /> 删除资料
            </button>
          </div>
        </div>
      ) : (
        <div className="source-editor">
          <div className="editor-toolbar">
            <div className="segmented" role="group" aria-label="编辑器模式">
              <button
                type="button"
                className={editorMode === "edit" ? "is-active" : ""}
                aria-pressed={editorMode === "edit"}
                onClick={() => setEditorMode("edit")}
              >
                编辑
              </button>
              <button
                type="button"
                className={editorMode === "preview" ? "is-active" : ""}
                aria-pressed={editorMode === "preview"}
                onClick={() => setEditorMode("preview")}
              >
                预览
              </button>
            </div>
            <button
              type="button"
              className={`save-state save-${saveState}`}
              onClick={() => void queueSave()}
              title={saveState === "error" ? "点击重试保存" : undefined}
            >
              {saveState === "error" && <RefreshIcon size={13} />}
              {saveLabels[saveState]}
            </button>
          </div>

          <label className="sr-only" htmlFor={titleId}>
            文档标题
          </label>
          <input
            id={titleId}
            className="editor-title"
            aria-label="文档标题"
            value={title}
            maxLength={160}
            placeholder="文档标题"
            onChange={(event) => setTitle(event.target.value)}
          />
          <div className="editor-stats">
            <span>{charCount} 字</span>
            <span>{chunksCount} 块</span>
            <span>{outline.length} 个标题</span>
            <span>自动保存到本机</span>
          </div>

          {editorMode === "preview" ? (
            <div className="editor-preview">
              {content.trim() ? (
                <HighlightedMarkdown content={content} />
              ) : (
                <p className="muted">还没有内容。</p>
              )}
            </div>
          ) : (
            <>
              <textarea
                ref={textareaRef}
                className="editor-textarea"
                aria-label="Markdown 正文"
                value={content}
                spellCheck={false}
                placeholder="用 Markdown 写下你的学习资料…"
                onChange={(event) => setContent(event.target.value)}
              />
              {outline.length > 0 && (
                <details className="outline" open={outline.length <= 8}>
                  <summary>标题大纲（{outline.length}）</summary>
                  <ul>
                    {outline.map((item, index) => (
                      <li key={`${item.text}-${index}`} style={{ paddingLeft: (item.depth - 1) * 12 }}>
                        <button type="button" onClick={() => jumpToHeading(item.text)}>
                          {item.text}
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
          <p className="editor-hint">
            支持标题、列表、表格和代码块。章节标题会被放进 AI 上下文，但不会单独出题。
          </p>
        </div>
      )}

      {deleteOpen && (
        <DeleteSourceDialog
          source={source}
          cardCount={sourceCards.length}
          onClose={() => setDeleteOpen(false)}
          onDeleted={() => onDeleted(source.id)}
        />
      )}
    </Sheet>
  );
}
