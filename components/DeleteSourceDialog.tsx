"use client";

import { useState } from "react";
import { deleteSource } from "@/lib/db-actions";
import type { SourceDoc } from "@/lib/schema";
import { useToast } from "./AppProviders";
import { Modal } from "./Modal";

interface DeleteSourceDialogProps {
  source: SourceDoc;
  cardCount: number;
  onClose: () => void;
  onDeleted: () => void;
}

/** Shared second confirmation for deleting a document, with an explicit choice
 *  about keeping or deleting its cards / review history. */
export function DeleteSourceDialog({
  source,
  cardCount,
  onClose,
  onDeleted,
}: DeleteSourceDialogProps) {
  const toast = useToast();
  const [deleteCards, setDeleteCards] = useState(true);
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await deleteSource(source.id, { deleteCards });
      toast(deleteCards ? "已删除资料及其卡片" : "已删除资料（卡片保留）", "success");
      onDeleted();
    } catch (error) {
      toast(error instanceof Error ? error.message : "删除资料失败", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="删除这篇资料？"
      onClose={onClose}
      footer={
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="button" className="btn btn-danger" onClick={() => void remove()} disabled={busy}>
            {busy ? "删除中…" : "删除资料"}
          </button>
        </div>
      }
    >
      <p className="confirm-copy">
        《{source.title}》将从此设备永久删除。删除后无法恢复，除非你有备份。
      </p>
      <label className="check-row check-row-plain">
        <input
          type="checkbox"
          checked={deleteCards}
          disabled={busy}
          onChange={(event) => setDeleteCards(event.target.checked)}
        />
        <span className="check-box" aria-hidden="true" />
        <span className="check-title">
          同时删除这篇资料的 {cardCount} 张卡片和复习记录
        </span>
      </label>
      <p className="modal-note">
        取消勾选会保留卡片，但它们将失去来源文档，部分卡片可能无法再核对原文。
      </p>
    </Modal>
  );
}
