"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { extractPdf } from "@/lib/pdf";
import { createSource } from "@/lib/db-actions";
import { isQueueActive } from "@/lib/learning/queue";
import { extractOutline } from "@/lib/markdown";
import type { SourceDoc, StudyCard } from "@/lib/schema";
import { relativeTime } from "@/lib/time";
import { useToast } from "./AppProviders";
import { DeleteSourceDialog } from "./DeleteSourceDialog";
import { PageHeader } from "./PageHeader";
import {
  AlertIcon,
  FileTextIcon,
  PlusIcon,
  SparklesIcon,
  TrashIcon,
  UploadIcon,
} from "./icons";

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

interface SourcesPageProps {
  sources: SourceDoc[] | undefined;
  cards: StudyCard[] | undefined;
  onOpenSource: (sourceId: string) => void;
  onCreateSource: () => void;
  onGenerate: (sourceIds: string[]) => void;
  onImportSeed: () => void;
  onSourcesChanged?: () => void;
}

function importTitle(text: string, filename: string): string {
  const h1 = extractOutline(text).find((item) => item.depth === 1);
  return (h1?.text || filename.replace(/\.[^.]+$/, "") || "导入的文档").slice(0, 120);
}

export function SourcesPage({
  sources,
  cards,
  onOpenSource,
  onCreateSource,
  onGenerate,
  onImportSeed,
  onSourcesChanged,
}: SourcesPageProps) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SourceDoc | null>(null);
  const list = sources ?? [];
  const allCards = cards ?? [];

  useEffect(() => {
    setSelected((current) => {
      const valid = new Set(list.map((source) => source.id));
      const next = new Set([...current].filter((id) => valid.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [list]);

  const statsBySource = useMemo(() => {
    const map = new Map<string, { cards: number; due: number; newCards: number; stale: number }>();
    for (const source of list) map.set(source.id, { cards: 0, due: 0, newCards: 0, stale: 0 });
    const now = Date.now();
    for (const card of allCards) {
      const entry = map.get(card.sourceId);
      if (!entry) continue;
      entry.cards += 1;
      if (isQueueActive(card) && card.srs.state !== 0 && card.due <= now) entry.due += 1;
      if (isQueueActive(card) && card.srs.state === 0) entry.newCards += 1;
      if (card.stale) entry.stale += 1;
    }
    return map;
  }, [list, allCards]);

  const allSelected = list.length > 0 && selected.size === list.length;

  const toggle = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(list.map((source) => source.id)));
  };

  const importFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setImporting(true);
    let imported = 0;
    const failures: string[] = [];
    for (const file of files) {
      const lower = file.name.toLowerCase();
      const pdf = lower.endsWith(".pdf");
      if (!pdf && !lower.endsWith(".md") && !lower.endsWith(".txt")) {
        failures.push(`《${file.name}》不是 .md / .txt / .pdf`);
        continue;
      }
      if (file.size > (pdf ? 32 * 1024 * 1024 : MAX_IMPORT_BYTES)) {
        failures.push(`《${file.name}》超过 ${pdf ? 32 : 2} MB`);
        continue;
      }
      try {
        const text = pdf ? await extractPdf(file) : await file.text();
        if (!text.trim()) {
          failures.push(`《${file.name}》是空文件`);
          continue;
        }
        await createSource({ title: importTitle(text, file.name), content: text });
        imported += 1;
      } catch (error) {
        failures.push(`《${file.name}》：${error instanceof Error ? error.message : "读取失败"}`);
      }
    }
    setImporting(false);
    if (imported > 0) {
      toast(`已导入 ${imported} 篇资料`, "success");
      onSourcesChanged?.();
    }
    if (failures.length > 0) {
      toast(`${failures.length} 个文件未导入：${failures[0]}`, "error");
    }
  };

  const onPickFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    void importFiles(files);
  };

  const handleDragEnter = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  };

  const handleDragLeave = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    void importFiles(Array.from(event.dataTransfer.files ?? []));
  };

  const startGenerate = () => {
    const ids = list.filter((source) => selected.has(source.id)).map((source) => source.id);
    if (ids.length === 0) return;
    setSelected(new Set());
    onGenerate(ids);
  };

  return (
    <div
      className={`page ${selected.size > 0 ? "has-selection" : ""}`}
      onDragEnter={handleDragEnter}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={inputRef}
        type="file"
        accept=".md,.txt,.pdf,application/pdf,text/markdown,text/plain"
        multiple
        hidden
        data-testid="source-import-input"
        onChange={onPickFiles}
      />
      <div className="page-scroll">
        <PageHeader
          kicker="LIBRARY"
          title="资料"
          subtitle="你的 Markdown 文档。AI 会按章节把它们变成带原文引用的卡片。"
          actions={
            <>
              <button
                type="button"
                className="btn btn-soft btn-small"
                onClick={() => inputRef.current?.click()}
                disabled={importing}
              >
                <UploadIcon size={16} /> 导入 PDF / 文本
              </button>
              <button type="button" className="btn btn-primary btn-small" onClick={onCreateSource}>
                <PlusIcon size={16} /> 新建文档
              </button>
            </>
          }
        />

        {list.length === 0 ? (
          <div className="page-empty" data-testid="sources-empty">
            <div className="empty-orb">
              <FileTextIcon size={30} />
            </div>
            <h2>还没有资料</h2>
            <p>
              新建一篇 Markdown 文档开始写，或者把已有的 .md / .txt / .pdf 拖进来。PDF 只提取文字并跳过无文字页，扫描件请先做 OCR。
            </p>
            <div className="empty-actions">
              <button type="button" className="btn btn-primary" onClick={onCreateSource}>
                <PlusIcon size={17} /> 新建文档
              </button>
              <button
                type="button"
                className="btn btn-soft"
                onClick={() => inputRef.current?.click()}
                disabled={importing}
              >
                <UploadIcon size={17} /> 导入 PDF / 文本
              </button>
              <button type="button" className="btn btn-ghost" onClick={onImportSeed}>
                <SparklesIcon size={17} /> 导入示例卡组
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="list-toolbar">
              <span>
                共 {list.length} 篇 · {allCards.length} 张卡片
              </span>
              <button type="button" className="text-btn" onClick={toggleAll}>
                {allSelected ? "取消全选" : "全选"}
              </button>
            </div>
            <div className="source-list" data-testid="source-list">
              {list.map((source) => {
                const stats = statsBySource.get(source.id) ?? { cards: 0, due: 0, newCards: 0, stale: 0 };
                const isSelected = selected.has(source.id);
                return (
                  <article
                    key={source.id}
                    className={`source-item ${isSelected ? "is-selected" : ""}`}
                    data-testid="source-item"
                    data-source-id={source.id}
                  >
                    <label className="source-checkbox">
                      <input
                        type="checkbox"
                        className="sr-only"
                        aria-label={`选择《${source.title}》`}
                        checked={isSelected}
                        onChange={() => toggle(source.id)}
                      />
                      <span className="check-box" aria-hidden="true" />
                      
                    </label>
                    <button
                      type="button"
                      className="source-main"
                      onClick={() => onOpenSource(source.id)}
                      aria-label={`打开资料《${source.title}》`}
                    >
                      <span className="source-title-row">
                        <span className="source-title">{source.title}</span>
                        {stats.stale > 0 && (
                          <span className="badge badge-warn">
                            <AlertIcon size={11} /> {stats.stale} 失效
                          </span>
                        )}
                      </span>
                      <span className="source-meta-row">
                        <span>{source.charCount} 字</span>
                        <span>{stats.cards} 张卡</span>
                        <span>{stats.due} 到期</span>
                        <span>{stats.newCards} 新卡</span>
                        <span>更新于 {relativeTime(source.updatedAt)}</span>
                      </span>
                      {stats.stale > 0 && (
                        <span className="source-stale-note">资料已更新，{stats.stale} 张卡片找不到原文引用</span>
                      )}
                    </button>
                    <button
                      type="button"
                      className="icon-btn source-generate"
                      aria-label={`用 AI 为《${source.title}》生成卡片`}
                      title="生成卡片"
                      onClick={() => onGenerate([source.id])}
                    >
                      <SparklesIcon size={18} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn source-delete"
                      aria-label={`删除《${source.title}》`}
                      title="删除资料"
                      onClick={() => setDeleteTarget(source)}
                    >
                      <TrashIcon size={18} />
                    </button>
                  </article>
                );
              })}
            </div>
            <p className="list-hint">
              <UploadIcon size={14} /> 也可以把 .md / .txt / .pdf 文件直接拖进这个页面导入。
            </p>
          </>
        )}
      </div>

      {selected.size > 0 && (
        <div className="selection-bar" role="region" aria-label="批量操作">
          <span className="selection-count">已选 {selected.size} 篇</span>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setSelected(new Set())}>
            取消
          </button>
          <button type="button" className="btn btn-primary btn-small" onClick={startGenerate}>
            <SparklesIcon size={16} /> 生成卡片
          </button>
        </div>
      )}

      {deleteTarget && (
        <DeleteSourceDialog
          source={deleteTarget}
          cardCount={statsBySource.get(deleteTarget.id)?.cards ?? 0}
          onClose={() => setDeleteTarget(null)}
          onDeleted={() => {
            setSelected((current) => {
              const next = new Set(current);
              next.delete(deleteTarget.id);
              return next;
            });
            setDeleteTarget(null);
            onSourcesChanged?.();
          }}
        />
      )}

      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <div>
            <UploadIcon size={34} />
            <strong>松开鼠标导入 .md / .txt / .pdf</strong>
            <span>UTF-8 文本 ≤ 2 MB · PDF ≤ 32 MB（最多 400 页）</span>
          </div>
        </div>
      )}
    </div>
  );
}
