export interface AiConfig {
  provider: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  jsonMode: boolean;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatUsage {
  input?: number;
  output?: number;
}

export interface ChatResult {
  content: string;
  usage?: ChatUsage;
}

export type AiErrorCode = "config" | "network" | "timeout" | "auth" | "http" | "response";

export class AiError extends Error {
  code: AiErrorCode;
  status?: number;

  constructor(message: string, code: AiErrorCode = "http", status?: number) {
    super(message);
    this.name = "AiError";
    this.code = code;
    this.status = status;
  }
}

const DEFAULT_TIMEOUT = 90_000;

function trimBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

/** Accept base URLs both with and without the API version segment. */
export function chatCompletionsUrl(baseUrl: string): string {
  const base = trimBase(baseUrl);
  if (!base) throw new AiError("请先填写 AI Base URL", "config");
  if (/\/chat\/completions$/.test(base)) return base;
  if (base.endsWith("/openai") || /\/v\d+(?:\.\d+)?$/.test(base)) return `${base}/chat/completions`;
  return `${base}/v1/chat/completions`;
}

export function modelsUrl(baseUrl: string): string {
  const base = trimBase(baseUrl).replace(/\/chat\/completions$/, "");
  if (!base) throw new AiError("请先填写 AI Base URL", "config");
  if (base.endsWith("/openai") || /\/v\d+(?:\.\d+)?$/.test(base)) return `${base}/models`;
  return `${base}/v1/models`;
}

export function baseUrlHost(baseUrl: string): string {
  try {
    return new URL(baseUrl.trim()).host || baseUrl.trim();
  } catch {
    return baseUrl.trim().slice(0, 120);
  }
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function abortError(): DOMException {
  return new DOMException("生成已取消", "AbortError");
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  let didTimeout = false;
  const timer = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, timeoutMs);
  const forwardAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw abortError();
    }
    signal.addEventListener("abort", forwardAbort, { once: true });
  }
  try {
    return await requestAI(fetchImpl,url, { ...init, signal: controller.signal });
  } catch (error) {
    if (isAbortError(error)) {
      if (signal?.aborted) throw abortError();
      if (didTimeout) throw new AiError("请求超时（90 秒），可在设置中检查网络或稍后重试", "timeout");
      throw error;
    }
    throw new AiError(
      "无法连接 AI 供应商：请检查 Base URL、网络，以及是否允许浏览器跨域请求（CORS）",
      "network",
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forwardAbort);
  }
}

function errorMessageForStatus(status: number): string {
  if (status === 401 || status === 403) return `API Key 无效，或没有调用该模型的权限（HTTP ${status}）`;
  if (status === 404) return "接口不存在（HTTP 404）：请检查 Base URL（通常需要以 /v1 结尾）和 Model";
  if (status === 429) return "请求过于频繁或额度不足（HTTP 429），请稍后再试";
  if (status >= 500) return `AI 供应商服务暂时不可用（HTTP ${status}）`;
  return `AI 请求失败（HTTP ${status}）`;
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return "";
    try {
      const data = JSON.parse(text) as {
        error?: { message?: string } | string;
        message?: string;
      };
      const providerMessage =
        typeof data.error === "string" ? data.error : data.error?.message || data.message;
      return typeof providerMessage === "string" ? providerMessage.slice(0, 300) : "";
    } catch {
      return text.replace(/\s+/g, " ").slice(0, 200);
    }
  } catch {
    return "";
  }
}

export interface ChatOptions {
  config: AiConfig;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export async function chatCompletion({
  config,
  messages,
  maxTokens,
  temperature = 0.2,
  timeoutMs = DEFAULT_TIMEOUT,
  signal,
  fetchImpl = fetch,
}: ChatOptions): Promise<ChatResult> {
  if (!config.baseUrl.trim() || !config.model.trim()) {
    throw new AiError("请先在设置中填写 AI Base URL 和 Model", "config");
  }
  const url = chatCompletionsUrl(config.baseUrl);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.apiKey.trim()) headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  const body: Record<string, unknown> = {
    model: config.model.trim(),
    messages,
    temperature,
    stream: false,
  };
  if (typeof maxTokens === "number" && maxTokens > 0) body.max_tokens = maxTokens;
  if (config.jsonMode) body.response_format = { type: "json_object" };

  const response = await fetchWithTimeout(
    fetchImpl,
    url,
    { method: "POST", headers, body: JSON.stringify(body) },
    timeoutMs,
    signal,
  );

  if (!response.ok) {
    const detail = await readErrorMessage(response);
    const base = errorMessageForStatus(response.status);
    throw new AiError(detail ? `${base}：${detail}` : base, response.status === 401 || response.status === 403 ? "auth" : "http", response.status);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new AiError("AI 供应商返回的内容不是合法 JSON，请检查 Base URL 与模型是否兼容 OpenAI 接口", "response");
  }
  const data = payload as {
    choices?: { message?: { content?: unknown } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const rawContent = data.choices?.[0]?.message?.content;
  let content = "";
  if (typeof rawContent === "string") {
    content = rawContent;
  } else if (Array.isArray(rawContent)) {
    content = rawContent
      .map((part) => (typeof part === "string" ? part : typeof part?.text === "string" ? part.text : ""))
      .join("");
  }
  if (!content.trim()) {
    throw new AiError("AI 供应商返回了空内容，请检查 Model 是否支持聊天补全", "response");
  }
  return {
    content,
    usage: data.usage
      ? { input: data.usage.prompt_tokens, output: data.usage.completion_tokens }
      : undefined,
  };
}

export interface ConnectionTestResult {
  ok: true;
  models: string[];
  modelFound: boolean;
}

export async function testAiConnection(
  config: AiConfig,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<ConnectionTestResult> {
  if (!config.baseUrl.trim()) throw new AiError("请先填写 AI Base URL", "config");
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers: Record<string, string> = {};
  if (config.apiKey.trim()) headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  const response = await fetchWithTimeout(
    fetchImpl,
    modelsUrl(config.baseUrl),
    { method: "GET", headers },
    options.timeoutMs ?? 20_000,
  );
  if (!response.ok) {
    const detail = await readErrorMessage(response);
    const base = errorMessageForStatus(response.status);
    throw new AiError(
      response.status === 404
        ? "该供应商不支持 /models 接口（HTTP 404）；可以直接去生成卡片验证连接"
        : detail
          ? `${base}：${detail}`
          : base,
      "http",
      response.status,
    );
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new AiError("模型列表返回的不是合法 JSON", "response");
  }
  const data = payload as { data?: { id?: unknown }[] };
  const models = (data.data ?? [])
    .map((item) => (typeof item?.id === "string" ? item.id : ""))
    .filter(Boolean);
  const modelFound = config.model.trim() ? models.includes(config.model.trim()) : false;
  return { ok: true, models, modelFound };
}import { requestAI } from "@/lib/tokai/client";

