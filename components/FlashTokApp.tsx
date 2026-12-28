"use client";

import {bindKey,readBoundKey} from "@/lib/tokai/binding";
import { useCallback, useEffect, useRef, useState } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { createSource } from "@/lib/db-actions";
import { importSeedDeck } from "@/lib/data/seed";
import type { QueueFilter } from "@/lib/learning/queue";
import { CARD_TYPES, type CardType, type StudyCard } from "@/lib/schema";
import {
  loadApiKeyForSession,
  removeStoredApiKey,
  storeApiKey,
} from "@/lib/secure-api-key";
import {
  DEFAULT_SETTINGS,
  FEED_FILTER_KEY,
  SETTINGS_KEY,
  normalizeSettings,
  type AppSettings,
} from "@/lib/settings";
import { NEW_SOURCE_TEMPLATE, NEW_SOURCE_TITLE } from "@/lib/templates";
import { useStoredState } from "@/lib/useStoredState";
import { closeTopDialog } from "@/lib/useDialog";
import { useToast } from "./AppProviders";
import { BrandMark } from "./BrandMark";
import { GenerateSheet } from "./GenerateSheet";
import { Sheet } from "./Sheet";
import { SettingsPage } from "./SettingsPage";
import { SourcesPage } from "./SourcesPage";
import { SourceSheet } from "./SourceSheet";
import { StatsPage, type StatsSection } from "./StatsPage";
import { StudyFeed } from "./StudyFeed";
import {
  BookIcon,
  BrainIcon,
  ChartIcon,
  SettingsIcon,
} from "./icons";

type Tab = "study" | "sources" | "stats" | "settings";

const TABS: { value: Tab; label: string; icon: typeof BrainIcon }[] = [
  { value: "study", label: "学", icon: BrainIcon },
  { value: "sources", label: "资料", icon: BookIcon },
  { value: "stats", label: "统计", icon: ChartIcon },
  { value: "settings", label: "设置", icon: SettingsIcon },
];

function normalizeFeedFilter(value: unknown): QueueFilter {
  const input = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const sourceIds = Array.isArray(input.sourceIds)
    ? input.sourceIds.filter((id): id is string => typeof id === "string")
    : [];
  const types = Array.isArray(input.types)
    ? (input.types.filter(
        (type): type is CardType =>
          typeof type === "string" && (CARD_TYPES as readonly string[]).includes(type),
      ) as CardType[])
    : [];
  return { sourceIds: [...new Set(sourceIds)], types: [...new Set(types)] };
}

interface SourceSheetState {
  sourceId: string;
  mode: "view" | "edit";
  quote?: string;
  headingPath?: string[];
  nonce: number;
}

export function FlashTokApp() {
  const toast = useToast();
  const sources = useLiveQuery(
    () => db.sources.orderBy("updatedAt").reverse().toArray(),
    [],
    undefined,
  );
  const cards = useLiveQuery(() => db.cards.toArray(), [], undefined);
  const reviews = useLiveQuery(() => db.reviews.toArray(), [], undefined);
  const generations = useLiveQuery(
    () => db.generations.orderBy("at").reverse().toArray(),
    [],
    undefined,
  );

  const [settings, setSettings, settingsHydrated] = useStoredState<AppSettings>(
    SETTINGS_KEY,
    DEFAULT_SETTINGS,
    (value) => normalizeSettings(value as Partial<AppSettings>),
  );
  const [filter, setFilter, filterHydrated] = useStoredState<QueueFilter>(
    FEED_FILTER_KEY,
    { sourceIds: [], types: [] },
    normalizeFeedFilter,
  );
  const [apiKey, setApiKey] = useState("");
  const [apiKeyReady, setApiKeyReady] = useState(false);

  const [tab, setTab] = useState<Tab>("study");
  const [reloadKey, setReloadKey] = useState(0);
  const [statsSection, setStatsSection] = useState<StatsSection>("overview");
  const [libraryPreset, setLibraryPreset] = useState<{
    sourceId?: string;
    status?: "stale";
    nonce: number;
  } | null>(null);
  const [sourceSheet, setSourceSheet] = useState<SourceSheetState | null>(null);
  const [generateRequest, setGenerateRequest] = useState<{
    sourceIds: string[];
    nonce: number;
  } | null>(null);

  const bumpReload = useCallback(() => setReloadKey((value) => value + 1), []);

  useEffect(() => {
    if (!settingsHydrated || apiKeyReady) return;
    let cancelled = false;
    void (async () => {
      const loaded = await loadApiKeyForSession(settings.rememberKey);
      if (cancelled) return;
      setApiKey(readBoundKey(settings.baseUrl,loaded));
      setApiKeyReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [settingsHydrated, settings.rememberKey, apiKeyReady]);

  /* "Remember" writes encrypted at rest (Keystore on Android / Web Crypto in
     the browser). Otherwise the key stays in memory only and old copies are
     removed after a short typing debounce. */
  useEffect(() => {
    if (!apiKeyReady) return;
    const timer = window.setTimeout(() => {
      if (settings.rememberKey && apiKey) {
        void storeApiKey(bindKey(settings.baseUrl,apiKey));
      } else {
        void removeStoredApiKey();
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [apiKey, settings.baseUrl, settings.rememberKey, apiKeyReady]);

  useEffect(() => {
    if (!settingsHydrated) return;
    persistStorage();
  }, [settingsHydrated]);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (Capacitor.isNativePlatform()) return;
    if (!("serviceWorker" in navigator)) return;
    const register = () => {
      navigator.serviceWorker
        .register(new URL("sw.js", document.baseURI))
        .catch(() => {
          // Offline shell is an enhancement; the app works without it.
        });
    };
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
    return () => window.removeEventListener("load", register);
  }, []);

  /* Drop stale source ids from the persisted queue filter after delete/replace. */
  useEffect(() => {
    if (!sources || !filterHydrated) return;
    const current = filter.sourceIds ?? [];
    if (current.length === 0) return;
    const valid = new Set(sources.map((source) => source.id));
    const nextIds = current.filter((id) => valid.has(id));
    if (nextIds.length !== current.length) {
      setFilter((previous) => ({ ...previous, sourceIds: nextIds }));
    }
  }, [sources, filterHydrated, filter.sourceIds, setFilter]);

  /* Android hardware back: close the topmost sheet/modal first, then go back to
     the study tab, and only exit from the study tab. */
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let cancelled = false;
    let remove: (() => void) | undefined;
    void CapacitorApp.addListener("backButton", () => {
      if (closeTopDialog()) return;
      if (tab !== "study") {
        setTab("study");
        return;
      }
      void CapacitorApp.exitApp();
    }).then((listener) => {
      if (cancelled) {
        void listener.remove();
        return;
      }
      remove = () => {
        void listener.remove();
      };
    });
    return () => {
      cancelled = true;
      remove?.();
    };
  }, [tab]);

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      if (patch.rememberKey === false) void removeStoredApiKey();
      setSettings((previous) => normalizeSettings({ ...normalizeSettings(previous), ...patch }));
    },
    [setSettings],
  );

  const createAndOpenSource = useCallback(async () => {
    try {
      const source = await createSource({
        title: NEW_SOURCE_TITLE,
        content: NEW_SOURCE_TEMPLATE,
      });
      setSourceSheet({ sourceId: source.id, mode: "edit", nonce: Date.now() });
    } catch (error) {
      toast(error instanceof Error ? error.message : "新建文档失败", "error");
    }
  }, [toast]);

  const importSample = useCallback(async () => {
    try {
      const result = await importSeedDeck(db);
      const parts = [
        `新增 ${result.cardsAdded} 张卡片`,
        result.sourcesAdded > 0 ? `新增 ${result.sourcesAdded} 篇资料` : "",
        result.cardsSkipped > 0 ? `跳过已存在 ${result.cardsSkipped} 张` : "",
      ].filter(Boolean);
      toast(`AI 知识示例：${parts.join("，")}`, "success");
      bumpReload();
    } catch (error) {
      toast(error instanceof Error ? error.message : "导入示例失败", "error");
    }
  }, [bumpReload, toast]);

  const openSourceFromCard = useCallback(
    (sourceId: string, quote: string, headingPath?: string[]) => {
      setSourceSheet({
        sourceId,
        mode: "view",
        quote,
        headingPath,
        nonce: Date.now(),
      });
    },
    [],
  );

  const openSourceFromCardObject = useCallback(
    (card: StudyCard) => {
      openSourceFromCard(card.sourceId, card.quote, card.headingPath);
    },
    [openSourceFromCard],
  );

  const closeSourceSheet = useCallback(() => {
    setSourceSheet(null);
    bumpReload();
  }, [bumpReload]);

  const openGenerate = useCallback((sourceIds: string[]) => {
    setGenerateRequest({ sourceIds, nonce: Date.now() });
  }, []);

  const openLibraryFromFeed = useCallback(() => {
    setStatsSection("library");
    setLibraryPreset(null);
    setTab("stats");
  }, []);

  const openStats = useCallback(() => {
    setStatsSection("overview");
    setTab("stats");
  }, []);

  const changeStatsSection = useCallback((section: StatsSection) => {
    setStatsSection(section);
    if (section !== "library") setLibraryPreset(null);
  }, []);

  const openStaleLibrary = useCallback(
    (preset: { sourceId: string; status: "stale" }) => {
      setSourceSheet(null);
      setStatsSection("library");
      setLibraryPreset({ ...preset, nonce: Date.now() });
      setTab("stats");
      bumpReload();
    },
    [bumpReload],
  );

  const handleGenerateClose = useCallback(() => {
    setGenerateRequest(null);
    bumpReload();
  }, [bumpReload]);

  const handleGenerateOpenSettings = useCallback(() => {
    setGenerateRequest(null);
    setTab("settings");
  }, []);

  const initialLoading =
    !settingsHydrated ||
    !filterHydrated ||
    !apiKeyReady ||
    sources === undefined ||
    cards === undefined ||
    reviews === undefined ||
    generations === undefined;

  const sourceForSheet = sourceSheet
    ? (sources ?? []).find((source) => source.id === sourceSheet.sourceId)
    : undefined;

  return (
    <div className="app">
      {initialLoading ? (
        <div className="app-loading" data-testid="app-loading">
          <BrandMark />
          <span className="spinner" aria-hidden="true" />
          <p>正在读取本机数据…</p>
        </div>
      ) : (
        <>
          <main className="app-main">
            {tab === "study" && (
              <StudyFeed
                cards={cards}
                reviews={reviews}
                sources={sources}
                settings={settings}
                filter={filter}
                reloadKey={reloadKey}
                onApplyFilter={setFilter}
                onOpenSource={openSourceFromCardObject}
                onOpenLibrary={openLibraryFromFeed}
                onOpenStats={openStats}
                onGoSources={() => setTab("sources")}
                onCreateSource={() => void createAndOpenSource()}
                onImportSeed={() => void importSample()}
              />
            )}
            {tab === "sources" && (
              <SourcesPage
                sources={sources}
                cards={cards}
                onOpenSource={(sourceId) =>
                  setSourceSheet({ sourceId, mode: "view", nonce: Date.now() })
                }
                onCreateSource={() => void createAndOpenSource()}
                onGenerate={openGenerate}
                onImportSeed={() => void importSample()}
                onSourcesChanged={bumpReload}
              />
            )}
            {tab === "stats" && (
              <StatsPage
                cards={cards}
                reviews={reviews}
                sources={sources}
                generations={generations as NonNullable<typeof generations>}
                settings={settings}
                section={statsSection}
                onSectionChange={changeStatsSection}
                libraryPreset={libraryPreset}
                onOpenSource={openSourceFromCard}
                onGoSources={() => setTab("sources")}
              />
            )}
            {tab === "settings" && (
              <SettingsPage
                settings={settings}
                onSettingsChange={updateSettings}
                apiKey={apiKey}
                onApiKeyChange={setApiKey}
                cards={cards}
                sources={sources}
                onDataChanged={bumpReload}
              />
            )}
          </main>

          <nav className="bottom-nav" aria-label="主导航">
            {TABS.map((item) => {
              const Icon = item.icon;
              const active = tab === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  className={`nav-tab ${active ? "is-active" : ""}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setTab(item.value)}
                >
                  <span className="nav-icon">
                    <Icon size={21} />
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </>
      )}

      {sourceSheet &&
        (sourceForSheet ? (
          <SourceSheet
            key={`${sourceForSheet.id}-${sourceSheet.nonce}`}
            source={sourceForSheet}
            initialMode={sourceSheet.mode}
            highlightQuote={sourceSheet.quote}
            highlightHeadingPath={sourceSheet.headingPath}
            onClose={closeSourceSheet}
            onGenerate={(sourceId) => {
              setSourceSheet(null);
              openGenerate([sourceId]);
            }}
            onDeleted={closeSourceSheet}
            onOpenLibrary={openStaleLibrary}
          />
        ) : (
          <Sheet
            title={sourceSheet.mode === "edit" ? "正在打开编辑器" : "正在打开资料"}
            onClose={() => setSourceSheet(null)}
          >
            <div className="gen-loading">
              <span className="spinner" aria-hidden="true" /> 正在载入…
            </div>
          </Sheet>
        ))}

      {generateRequest && (
        <GenerateSheet
          key={generateRequest.nonce}
          sourceIds={generateRequest.sourceIds}
          settings={settings}
          apiKey={apiKey}
          onClose={handleGenerateClose}
          onOpenSettings={handleGenerateOpenSettings}
        />
      )}
    </div>
  );
}

async function persistStorage(): Promise<void> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // Not fatal: data stays usable even without persistent storage.
  }
}
