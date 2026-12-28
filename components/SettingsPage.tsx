"use client";

import { ModelTools } from "@/lib/tokai/ModelTools";
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Capacitor } from "@capacitor/core";
import { db } from "@/lib/db";
import { clearAllData } from "@/lib/db-actions";
import { createBackup, exportBackupFile, formatImportReport, importBackup, parseBackup } from "@/lib/data/backup";
import { importSeedDeck } from "@/lib/data/seed";
import { APP_VERSION } from "@/lib/version";
import { removeStoredApiKey, secureStorageAvailable } from "@/lib/secure-api-key";
import { testAiConnection } from "@/lib/ai/client";
import type { AppSettings } from "@/lib/settings";
import { AI_PRESETS, buildAiConfig } from "@/lib/settings";
import type { SourceDoc, StudyCard } from "@/lib/schema";
import { useConfirm, useToast } from "./AppProviders";
import { PageHeader } from "./PageHeader";
import {
  AlertIcon,
  DatabaseIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  InfoIcon,
  KeyIcon,
  ShieldIcon,
  SparklesIcon,
  TrashIcon,
  UploadIcon,
} from "./icons";

interface SettingsPageProps {
  settings: AppSettings;
  onSettingsChange: (patch: Partial<AppSettings>) => void;
  apiKey: string;
  onApiKeyChange: (key: string) => void;
  cards: StudyCard[];
  sources: SourceDoc[];
  onDataChanged: () => void;
}

type TestState =
  | { status: "idle" }
  | { status: "testing" }
  | { status: "ok"; message: string }
  | { status: "error"; message: string };

type StorageState = {
  usage: number;
  quota: number;
  persisted: boolean | null;
  supported: boolean;
};

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function SettingsPage({
  settings,
  onSettingsChange,
  apiKey,
  onApiKeyChange,
  cards,
  sources,
  onDataChanged,
}: SettingsPageProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const [showKey, setShowKey] = useState(false);
  const [testState, setTestState] = useState<TestState>({ status: "idle" });
  const [storage, setStorage] = useState<StorageState>({
    usage: 0,
    quota: 0,
    persisted: null,
    supported: true,
  });
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [importing, setImporting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const nativeSecureStore = Capacitor.isNativePlatform();
  const secureStoreReady = secureStorageAvailable();

  const refreshStorage = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
      setStorage({ usage: 0, quota: 0, persisted: null, supported: false });
      return;
    }
    try {
      const [estimate, persisted] = await Promise.all([
        navigator.storage.estimate(),
        navigator.storage.persisted ? navigator.storage.persisted() : Promise.resolve(null),
      ]);
      setStorage({
        usage: estimate.usage ?? 0,
        quota: estimate.quota ?? 0,
        persisted,
        supported: true,
      });
    } catch {
      setStorage({ usage: 0, quota: 0, persisted: null, supported: false });
    }
  }, []);

  useEffect(() => {
    void refreshStorage();
  }, [refreshStorage, cards.length, sources.length]);

  const runTest = async () => {
    if (!settings.baseUrl.trim() || !settings.model.trim()) {
      setTestState({ status: "error", message: "请先填写 Base URL 和 Model" });
      return;
    }
    setTestState({ status: "testing" });
    try {
      const result = await testAiConnection(buildAiConfig(settings, apiKey));
      setTestState({
        status: "ok",
        message: result.modelFound
          ? `连接成功，已找到 ${result.models.length} 个模型，包含当前模型。`
          : `连接成功，找到 ${result.models.length} 个模型；当前模型名不在列表中，请确认名称（或供应商不支持列出模型）。`,
      });
    } catch (error) {
      setTestState({
        status: "error",
        message: error instanceof Error ? error.message : "连接失败",
      });
    }
  };

  const exportBackup = async () => {
    try {
      const backup = await createBackup(db);
      const result = await exportBackupFile(backup);
      if (result === "shared") {
        toast("已打开分享面板，可保存备份（不含 API Key）", "success");
      } else if (result === "downloaded") {
        toast("已导出备份（不含 API Key）", "success");
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : "导出失败", "error");
    }
  };

  const onPickImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImporting(true);
    try {
      const text = await file.text();
      const parsed = parseBackup(text);
      if (importMode === "replace") {
        const ok = await confirm({
          title: "替换本地全部数据？",
          message:
            "先清空这台设备上的资料、卡片、复习记录和生成记录，再导入备份。这个操作无法撤销，AI 设置和 API Key 不会受影响。",
          confirmLabel: "清空并导入",
          danger: true,
        });
        if (!ok) {
          setImporting(false);
          return;
        }
      }
      const report = await importBackup(parsed, importMode, db);
      toast(formatImportReport(report), "success");
      if (report.problems.length > 0) {
        toast(`跳过损坏条目 ${report.problems.length} 条：${report.problems[0]}`, "error");
      }
      onDataChanged();
      void refreshStorage();
    } catch (error) {
      toast(error instanceof Error ? error.message : "导入失败", "error");
    } finally {
      setImporting(false);
    }
  };

  const clearData = async () => {
    const ok = await confirm({
      title: "清空全部学习数据？",
      message:
        "将永久删除这台设备上的资料、卡片、复习记录和生成记录。AI 设置与 API Key 会保留。建议先导出备份。",
      confirmLabel: "清空数据",
      danger: true,
    });
    if (!ok) return;
    setClearing(true);
    try {
      await clearAllData(db);
      toast("已清空学习数据", "success");
      onDataChanged();
      void refreshStorage();
    } catch (error) {
      toast(error instanceof Error ? error.message : "清空失败", "error");
    } finally {
      setClearing(false);
    }
  };

  const importSample = async () => {
    setSeeding(true);
    try {
      const result = await importSeedDeck(db);
      const parts = [
        `新增 ${result.cardsAdded} 张卡片`,
        result.sourcesAdded > 0 ? `新增 ${result.sourcesAdded} 篇资料` : "",
        result.cardsSkipped > 0 ? `跳过已存在 ${result.cardsSkipped} 张` : "",
      ].filter(Boolean);
      toast(`AI 知识示例：${parts.join("，")}`, "success");
      onDataChanged();
      void refreshStorage();
    } catch (error) {
      toast(error instanceof Error ? error.message : "导入示例失败", "error");
    } finally {
      setSeeding(false);
    }
  };

  const requestPersist = async () => {
    if (!navigator.storage?.persist) {
      toast("当前浏览器不支持持久化存储请求", "error");
      return;
    }
    try {
      const granted = await navigator.storage.persist();
      toast(granted ? "已请求持久化存储，浏览器会尽量避免自动清理" : "浏览器未授予持久化存储", granted ? "success" : "info");
      void refreshStorage();
    } catch (error) {
      toast(error instanceof Error ? error.message : "请求持久化失败", "error");
    }
  };

  const usagePercent =
    storage.quota > 0 ? Math.min(100, (storage.usage / storage.quota) * 100) : 0;
  const hasSample = cards.some((card) => card.source === "seed");

  return (
    <div className="page">
      <div className="page-scroll">
        <PageHeader
          kicker="SETTINGS"
          title="设置"
          subtitle="AI 供应商、每日新卡和本地数据。所有设置只保存在这台设备上。"
        />

        {/* AI provider ---------------------------------------------------- */}
        <section className="settings-section">
          <div className="settings-head">
            <h2>AI 供应商</h2>
            <span className="settings-badge">
              <KeyIcon size={13} /> 浏览器直连
            </span>
          </div>
          <p className="settings-lead">
            使用你自己的 OpenAI-compatible 接口。API Key 默认只保存在当前运行内存中（关闭或刷新后清除）；勾选“记住”后，{nativeSecureStore
              ? "APK 使用 Android Keystore + AES-GCM 加密保存"
              : "网页使用 Web Crypto 加密后保存在 IndexedDB"}。明文不会写入 localStorage / sessionStorage。
          </p>
          {!secureStoreReady && (
            <p className="settings-note settings-warning">
              当前环境不支持加密持久化，API Key 只会保存在本次运行的内存中。
            </p>
          )}

          <div className="preset-row">
            {AI_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="choice-chip"
                onClick={() => {
                  if(settings.baseUrl!==preset.baseUrl)onApiKeyChange("");
                  onSettingsChange({
                    provider: preset.provider,
                    baseUrl: preset.baseUrl,
                    model: preset.model,
                  });}
                }
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="field-grid">
            <label className="field field-stack">
              <span>Base URL</span>
              <input
                type="url"
                aria-label="Base URL"
                placeholder="https://api.openai.com/v1"
                value={settings.baseUrl}
                onChange={(event) => {onApiKeyChange("");onSettingsChange({ baseUrl: event.target.value })}}
              />
            </label>
            <label className="field field-stack">
              <span>Model</span>
              <input
                type="text"
                aria-label="Model"
                placeholder="例如 gpt-4o-mini / deepseek-chat"
                value={settings.model}
                onChange={(event) => onSettingsChange({ model: event.target.value })}
              />
            </label>
          </div>

          <ModelTools key={settings.baseUrl} base={settings.baseUrl} token={apiKey} choose={model=>onSettingsChange({model})}/>
          <label className="field field-stack">
            <span>API Key（可选，本地 Ollama 通常不需要）</span>
            <div className="key-input">
              <input
                type={showKey ? "text" : "password"}
                aria-label="API Key"
                autoComplete="off"
                spellCheck={false}
                placeholder="sk-… / 你的供应商 Key"
                value={apiKey}
                onChange={(event) => onApiKeyChange(event.target.value)}
              />
              <button
                type="button"
                className="icon-btn"
                aria-label={showKey ? "隐藏 API Key" : "显示 API Key"}
                onClick={() => setShowKey((value) => !value)}
              >
                {showKey ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
              </button>
            </div>
          </label>

          <div className="settings-toggles">
            <label className="check-row check-row-plain">
              <input
                type="checkbox"
                checked={settings.rememberKey}
                onChange={(event) => onSettingsChange({ rememberKey: event.target.checked })}
              />
              <span className="check-box" aria-hidden="true" />
              <span className="check-title">
                记住 API Key（{nativeSecureStore ? "Android Keystore 加密" : "浏览器加密保存"}）
              </span>
            </label>
            <label className="check-row check-row-plain">
              <input
                type="checkbox"
                checked={settings.jsonMode}
                onChange={(event) => onSettingsChange({ jsonMode: event.target.checked })}
              />
              <span className="check-box" aria-hidden="true" />
              <span className="check-title">请求 JSON 模式（response_format）</span>
            </label>
          </div>

          <div className="settings-actions">
            <button
              type="button"
              className="btn btn-soft btn-small"
              onClick={() => void runTest()}
              disabled={testState.status === "testing"}
            >
              {testState.status === "testing" ? (
                <>
                  <span className="spinner spinner-small" aria-hidden="true" /> 测试中…
                </>
              ) : (
                "测试连接"
              )}
            </button>
            {apiKey && (
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => {
                  void removeStoredApiKey();
                  onApiKeyChange("");
                }}
              >
                清除 Key
              </button>
            )}
          </div>
          {testState.status === "ok" && (
            <p className="test-result ok" role="status">
              {testState.message}
            </p>
          )}
          {testState.status === "error" && (
            <p className="test-result error" role="alert">
              {testState.message}
            </p>
          )}
          <p className="settings-note">
            资料内容会在生成时发送给你配置的供应商；应用本身没有服务器，也不会向其他地方发送遥测。部分供应商需要允许浏览器跨域（CORS）。Ollama 可尝试 Base URL <code>http://localhost:11434/v1</code>。网页端无法防御同源 XSS 读取运行中的内存，请避免在不可信页面环境下使用；APK 的持久化密钥由 Android Keystore 保护。
          </p>
        </section>

        {/* Learning ------------------------------------------------------- */}
        <section className="settings-section">
          <div className="settings-head">
            <h2>学习</h2>
          </div>
          <label className="field field-stack">
            <span>每日新卡上限</span>
            <div className="limit-input">
              <input
                type="number"
                aria-label="每日新卡上限"
                min={1}
                max={200}
                value={settings.dailyNewLimit}
                onChange={(event) =>
                  onSettingsChange({ dailyNewLimit: Number(event.target.value) || 1 })
                }
              />
              <span>张 / 天</span>
            </div>
          </label>
          <label className="check-row check-row-plain">
            <input
              type="checkbox"
              checked={settings.autoSkipExisting}
              onChange={(event) => onSettingsChange({ autoSkipExisting: event.target.checked })}
            />
            <span className="check-box" aria-hidden="true" />
            <span className="check-title">默认跳过已有卡片的块</span>
          </label>
          <p className="settings-note">
            出题语言：中文（MVP 固定，专有名词保留英文）。到期卡优先；新卡超过每日上限时需要在学习完成页明确点击“再学 10 张新卡”。
          </p>
        </section>

        {/* Data ----------------------------------------------------------- */}
        <section className="settings-section">
          <div className="settings-head">
            <h2>数据</h2>
            <span className="settings-badge">
              <DatabaseIcon size={13} /> {sources.length} 篇 · {cards.length} 张卡
            </span>
          </div>
          <p className="settings-lead">
            资料、卡片和复习记录保存在浏览器的 IndexedDB。清除浏览器数据或换设备前请导出 JSON 备份。备份包含资料正文，请谨慎分享。
          </p>

          <div className="storage-card">
            <div className="storage-row">
              <span>本地存储占用</span>
              <strong>
                {formatBytes(storage.usage)}
                {storage.quota > 0 ? ` / ${formatBytes(storage.quota)}` : ""}
              </strong>
            </div>
            <div className="storage-track" aria-hidden="true">
              <span style={{ width: `${Math.max(usagePercent, storage.usage > 0 ? 1 : 0)}%` }} />
            </div>
            <div className="storage-foot">
              <span>
                <ShieldIcon size={13} />{" "}
                {storage.persisted === null
                  ? "持久化状态未知"
                  : storage.persisted
                    ? "已持久化存储"
                    : "尚未持久化（浏览器可能在空间不足时清理）"}
              </span>
              <button
                type="button"
                className="text-btn"
                onClick={() => void requestPersist()}
                disabled={storage.persisted === true}
              >
                请求持久化
              </button>
            </div>
          </div>

          <div className="data-actions">
            <button type="button" className="btn btn-soft btn-small" onClick={() => void exportBackup()}>
              <DownloadIcon size={16} /> 导出备份
            </button>
            <button
              type="button"
              className="btn btn-soft btn-small"
              onClick={() => importInputRef.current?.click()}
              disabled={importing}
            >
              <UploadIcon size={16} /> {importing ? "导入中…" : "导入备份"}
            </button>
            <button
              type="button"
              className="btn btn-danger-ghost btn-small"
              onClick={() => void clearData()}
              disabled={clearing}
            >
              <TrashIcon size={16} /> {clearing ? "清空中…" : "清空数据"}
            </button>
          </div>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            hidden
            data-testid="backup-import-input"
            onChange={(event) => void onPickImport(event)}
          />

          <div className="import-mode">
            <span>导入模式</span>
            <div className="segmented" role="group" aria-label="导入模式">
              <button
                type="button"
                aria-pressed={importMode === "merge"}
                className={importMode === "merge" ? "is-active" : ""}
                onClick={() => setImportMode("merge")}
              >
                合并
              </button>
              <button
                type="button"
                aria-pressed={importMode === "replace"}
                className={importMode === "replace" ? "is-active" : ""}
                onClick={() => setImportMode("replace")}
              >
                替换
              </button>
            </div>
          </div>
          <p className="settings-note">
            <strong>合并</strong>：相同 id 且内容一致的资料跳过；内容不同会创建副本并重映射卡片 / 复习记录；卡片按问题去重，复习记录按 id 去重。
            <strong>替换</strong>：二次确认后清空本地内容再导入，适合换设备。
          </p>
        </section>

        {/* Sample --------------------------------------------------------- */}
        <section className="settings-section">
          <div className="settings-head">
            <h2>示例</h2>
          </div>
          <p className="settings-lead">
            内置一组「AI 基础 + LLM 应用开发」示例卡组（附带两篇示例资料），不需要 API Key 也能预览完整的学习流程。重复导入只会补全缺失的卡片。
          </p>
          <button
            type="button"
            className="btn btn-soft btn-small"
            onClick={() => void importSample()}
            disabled={seeding}
          >
            <SparklesIcon size={16} /> {seeding ? "导入中…" : hasSample ? "补全 AI 知识示例卡组" : "导入 AI 知识示例卡组"}
          </button>
        </section>

        {/* About ---------------------------------------------------------- */}
        <section className="settings-section">
          <div className="settings-head">
            <h2>关于 FlashTok</h2>
            <span className="settings-badge">v{APP_VERSION}</span>
          </div>
          <div className="about-list">
            <p>
              <InfoIcon size={15} /> <strong>本地优先：</strong>没有账号、没有服务器、没有遥测。资料、卡片、复习记录与设置都在本机；只有生成卡片时会把选中的资料块发送给你配置的 AI 供应商。
            </p>
            <p>
              <AlertIcon size={15} /> <strong>AI 生成的内容可能有误：</strong>每张卡都带原文引用，学习时请核对；你可以编辑、暂停、标记或删除任何卡片。
            </p>
            <p>
              <ShieldIcon size={15} /> <strong>隐私：</strong>API Key 不进入数据库，也不会写入导出备份；导出文件可能包含资料正文，分享前请确认。
            </p>
          </div>
          <p className="settings-note">
            “FlashTok”目前是工作名。MVP 不提供公共卡组市场、云同步、排行榜或分享链接。需要迁移数据时请使用 JSON 备份。
          </p>
        </section>
      </div>
    </div>
  );
}
