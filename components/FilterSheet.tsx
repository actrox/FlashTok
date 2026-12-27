"use client";

import { useMemo, useState } from "react";
import { CARD_TYPE_LABELS, CARD_TYPES, type CardType, type SourceDoc } from "@/lib/schema";
import type { QueueFilter } from "@/lib/learning/queue";
import { Sheet } from "./Sheet";

interface FilterSheetProps {
  filter: QueueFilter;
  sources: SourceDoc[];
  onClose: () => void;
  onApply: (filter: QueueFilter) => void;
}

export function FilterSheet({ filter, sources, onClose, onApply }: FilterSheetProps) {
  const allSourceIds = useMemo(() => sources.map((source) => source.id), [sources]);
  const [selectedSources, setSelectedSources] = useState<string[]>(() =>
    filter.sourceIds && filter.sourceIds.length > 0 ? filter.sourceIds : allSourceIds,
  );
  const [selectedTypes, setSelectedTypes] = useState<CardType[]>(() =>
    filter.types && filter.types.length > 0 ? filter.types : [...CARD_TYPES],
  );
  const noSourceSelected = selectedSources.length === 0;
  const allSourcesSelected = allSourceIds.length > 0 && selectedSources.length === allSourceIds.length;

  const toggleSource = (id: string) => {
    setSelectedSources((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  };

  const toggleType = (type: CardType) => {
    setSelectedTypes((current) => {
      if (current.includes(type)) {
        if (current.length === 1) return current;
        return current.filter((item) => item !== type);
      }
      return [...current, type];
    });
  };

  const apply = () => {
    if (noSourceSelected) return;
    onApply({
      sourceIds: allSourcesSelected ? [] : selectedSources,
      types: selectedTypes.length === CARD_TYPES.length ? [] : selectedTypes,
    });
  };

  return (
    <Sheet
      title="筛选卡组"
      subtitle="只影响学习队列，不会删除任何卡片"
      onClose={onClose}
      footer={
        <div className="sheet-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setSelectedSources(allSourceIds);
              setSelectedTypes([...CARD_TYPES]);
            }}
          >
            重置
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={apply}
            disabled={noSourceSelected}
          >
            应用筛选
          </button>
        </div>
      }
    >
      <div className="filter-group">
        <div className="filter-group-head">
          <h3>资料</h3>
          <span>{allSourcesSelected ? "全部资料" : `${selectedSources.length}/${allSourceIds.length} 篇`}</span>
        </div>
        {sources.length === 0 ? (
          <p className="filter-empty">还没有资料。</p>
        ) : (
          <div className="check-list">
            {sources.map((source) => {
              const checked = selectedSources.includes(source.id);
              return (
                <label key={source.id} className={`check-row ${checked ? "is-checked" : ""}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleSource(source.id)}
                  />
                  <span className="check-box" aria-hidden="true" />
                  <span className="check-title">{source.title}</span>
                </label>
              );
            })}
          </div>
        )}
        {noSourceSelected && <p className="filter-warning">至少选择一篇资料（当前选择为空）。</p>}
      </div>

      <div className="filter-group">
        <div className="filter-group-head">
          <h3>题型</h3>
          <span>至少一种</span>
        </div>
        <div className="chip-row">
          {CARD_TYPES.map((type) => {
            const active = selectedTypes.includes(type);
            return (
              <button
                key={type}
                type="button"
                className={`choice-chip ${active ? "is-active" : ""}`}
                aria-pressed={active}
                onClick={() => toggleType(type)}
              >
                {CARD_TYPE_LABELS[type]}
              </button>
            );
          })}
        </div>
        <p className="filter-note">到期卡始终优先；新卡仍受每日上限约束。</p>
      </div>
    </Sheet>
  );
}
