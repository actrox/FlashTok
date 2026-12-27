import { describe, expect, it } from "vitest";
import {
  AiError,
  baseUrlHost,
  chatCompletion,
  chatCompletionsUrl,
  modelsUrl,
  testAiConnection,
  type AiConfig,
} from "./client";

const config: AiConfig = {
  provider: "mock",
  baseUrl: "https://mock.test/v1",
  model: "mock-model",
  apiKey: "sk-test",
  jsonMode: true,
};

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("URL helpers", () => {
  it("accepts base URLs with or without a version segment", () => {
    expect(chatCompletionsUrl("https://api.openai.com/v1")).toBe(
      "https://api.openai.com/v1/chat/completions",
    );
    expect(chatCompletionsUrl("https://api.openai.com")).toBe(
      "https://api.openai.com/v1/chat/completions",
    );
    expect(chatCompletionsUrl("http://localhost:11434/v1/")).toBe(
      "http://localhost:11434/v1/chat/completions",
    );
    expect(chatCompletionsUrl("https://x.test/v1/chat/completions")).toBe(
      "https://x.test/v1/chat/completions",
    );
  });

  it("derives the models endpoint", () => {
    expect(modelsUrl("https://api.openai.com/v1")).toBe("https://api.openai.com/v1/models");
    expect(modelsUrl("https://api.openai.com")).toBe("https://api.openai.com/v1/models");
    expect(modelsUrl("https://x.test/v2/chat/completions")).toBe("https://x.test/v2/models");
  });

  it("extracts a host without leaking credentials", () => {
    expect(baseUrlHost("https://user:pass@example.com:8443/v1")).toBe("example.com:8443");
    expect(baseUrlHost("not a url")).toBe("not a url");
  });
});

describe("chatCompletion", () => {
  it("posts an OpenAI-compatible request and parses message content + usage", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedInit = init;
      return response({
        choices: [{ message: { content: '{"cards":[]}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 4 },
      });
    }) as typeof fetch;

    const result = await chatCompletion({
      config,
      messages: [{ role: "user", content: "hi" }],
      maxTokens: 100,
      fetchImpl: fakeFetch,
    });

    expect(capturedUrl).toBe("https://mock.test/v1/chat/completions");
    const body = JSON.parse(String(capturedInit?.body));
    expect(body.model).toBe("mock-model");
    expect(body.max_tokens).toBe(100);
    expect(body.response_format).toEqual({ type: "json_object" });
    expect((capturedInit?.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
    expect(result.content).toBe('{"cards":[]}');
    expect(result.usage).toEqual({ input: 10, output: 4 });
  });

  it("does not send response_format when JSON mode is off", async () => {
    let body: Record<string, unknown> = {};
    const fakeFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return response({ choices: [{ message: { content: "plain" } }] });
    }) as typeof fetch;
    await chatCompletion({
      config: { ...config, jsonMode: false },
      messages: [{ role: "user", content: "hi" }],
      fetchImpl: fakeFetch,
    });
    expect(body.response_format).toBeUndefined();
  });

  it("turns 401 into a clear auth error", async () => {
    const fakeFetch = (async () =>
      response({ error: { message: "Incorrect API key provided" } }, 401)) as typeof fetch;
    await expect(
      chatCompletion({ config, messages: [{ role: "user", content: "hi" }], fetchImpl: fakeFetch }),
    ).rejects.toMatchObject({
      name: "AiError",
      code: "auth",
      status: 401,
    });
  });

  it("rejects an invalid base URL or missing model as a config error", async () => {
    await expect(
      chatCompletion({
        config: { ...config, baseUrl: "" },
        messages: [{ role: "user", content: "hi" }],
      }),
    ).rejects.toMatchObject({ code: "config" });
    await expect(
      chatCompletion({
        config: { ...config, model: "" },
        messages: [{ role: "user", content: "hi" }],
      }),
    ).rejects.toMatchObject({ code: "config" });
  });

  it("throws a response error for empty content or an invalid JSON envelope", async () => {
    const emptyFetch = (async () =>
      response({ choices: [{ message: { content: "" } }] })) as typeof fetch;
    await expect(
      chatCompletion({ config, messages: [{ role: "user", content: "hi" }], fetchImpl: emptyFetch }),
    ).rejects.toBeInstanceOf(AiError);

    const textFetch = (async () => new Response("not json", { status: 200 })) as typeof fetch;
    await expect(
      chatCompletion({ config, messages: [{ role: "user", content: "hi" }], fetchImpl: textFetch }),
    ).rejects.toMatchObject({ code: "response" });
  });
});

describe("testAiConnection", () => {
  it("lists models and reports whether the current model is present", async () => {
    const fakeFetch = (async () =>
      response({ data: [{ id: "mock-model" }, { id: "other" }] })) as typeof fetch;
    const result = await testAiConnection(config, { fetchImpl: fakeFetch });
    expect(result.models).toEqual(["mock-model", "other"]);
    expect(result.modelFound).toBe(true);
  });

  it("reports a model as missing when it is not in the list", async () => {
    const fakeFetch = (async () => response({ data: [{ id: "other" }] })) as typeof fetch;
    const result = await testAiConnection(config, { fetchImpl: fakeFetch });
    expect(result.modelFound).toBe(false);
  });

  it("maps a 404 to a helpful message", async () => {
    const fakeFetch = (async () => response({ error: { message: "not found" } }, 404)) as typeof fetch;
    await expect(testAiConnection(config, { fetchImpl: fakeFetch })).rejects.toThrow(/models/);
  });
});
