import type { AiConfig } from "./ai/client";
import { localDayKey } from "./time";

export const SETTINGS_KEY = "flashtok.settings.v1";
export const FEED_FILTER_KEY = "flashtok.feed-filter.v1";
export const EXTRA_NEW_KEY = "flashtok.extra-new.v1";

export interface AppSettings {
  provider: string;
  baseUrl: string;
  model: string;
  jsonMode: boolean;
  rememberKey: boolean;
  dailyNewLimit: number;
  autoSkipExisting: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  provider: "OpenAI-compatible",
  baseUrl: "https://api.openai.com/v1",
  model: "",
  jsonMode: true,
  rememberKey: false,
  dailyNewLimit: 20,
  autoSkipExisting: true,
};

export interface AiPreset {
  id: string;
  label: string;
  provider: string;
  baseUrl: string;
  model: string;
}

export const AI_PRESETS: AiPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    provider: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    provider: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  {
    id: "ollama",
    label: "Ollama 本地",
    provider: "Ollama",
    baseUrl: "http://localhost:11434/v1",
    model: "llama3.1",
  },
];

function clampDailyLimit(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_SETTINGS.dailyNewLimit;
  return Math.min(200, Math.max(1, Math.round(number)));
}

export function normalizeSettings(value: Partial<AppSettings> | null | undefined): AppSettings {
  const input = value ?? {};
  return {
    provider:
      typeof input.provider === "string" && input.provider.trim()
        ? input.provider.trim().slice(0, 80)
        : DEFAULT_SETTINGS.provider,
    baseUrl:
      typeof input.baseUrl === "string" ? input.baseUrl.trim().slice(0, 500) : DEFAULT_SETTINGS.baseUrl,
    model: typeof input.model === "string" ? input.model.trim().slice(0, 200) : "",
    jsonMode: typeof input.jsonMode === "boolean" ? input.jsonMode : true,
    rememberKey: input.rememberKey === true,
    dailyNewLimit: clampDailyLimit(input.dailyNewLimit),
    autoSkipExisting: input.autoSkipExisting !== false,
  };
}

export function buildAiConfig(settings: AppSettings, apiKey: string): AiConfig {
  return {
    provider: settings.provider || "OpenAI-compatible",
    baseUrl: settings.baseUrl,
    model: settings.model,
    apiKey,
    jsonMode: settings.jsonMode,
  };
}

/* -------------------------------------------------------------------------- */
/* API key storage — session by default, optional local persistence            */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* Today's extra new-card allowance (explicit user action only)                */
/* -------------------------------------------------------------------------- */

interface ExtraNewState {
  date: string;
  count: number;
}

export function getExtraNewToday(now = Date.now()): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(EXTRA_NEW_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as ExtraNewState;
    return parsed.date === localDayKey(now) && Number.isFinite(parsed.count)
      ? Math.max(0, Math.round(parsed.count))
      : 0;
  } catch {
    return 0;
  }
}

export function addExtraNew(count: number, now = Date.now()): number {
  const next = Math.max(0, getExtraNewToday(now) + Math.max(0, Math.round(count)));
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(EXTRA_NEW_KEY, JSON.stringify({ date: localDayKey(now), count: next }));
    } catch {
      // ignore
    }
  }
  return next;
}
