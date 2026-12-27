import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs/promises";

const MOCK_BASE = "http://127.0.0.1:4180/mock-ai/v1";

async function nav(page: Page, label: "学" | "资料" | "统计" | "设置") {
  await page.locator(".bottom-nav").getByRole("button", { name: label, exact: true }).click();
}

async function importSample(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "导入示例卡组" }).click();
  await expect(page.locator('[data-testid="feed-card"].is-active')).toBeVisible();
}

function activeCard(page: Page) {
  return page.locator('[data-testid="feed-card"].is-active');
}

async function activeCardId(page: Page) {
  return (activeCard(page).getAttribute("data-card-id")) ?? "";
}

async function configureAi(page: Page) {
  await nav(page, "设置");
  await page.getByLabel("Base URL").fill(MOCK_BASE);
  await page.getByLabel("Model").fill("mock-model");
  await page.getByLabel("API Key", { exact: true }).fill("sk-test-secret");
}

async function createDocAndFinishEditing(page: Page, title: string, content: string) {
  await page.locator(".page-head-actions").getByRole("button", { name: "新建文档" }).click();
  await expect(page.locator(".sheet-title")).toHaveText("编辑资料");
  await page.getByLabel("文档标题").fill(title);
  await page.getByLabel("Markdown 正文").fill(content);
  await page.getByRole("button", { name: "完成编辑" }).click();
  await expect(page.locator(".source-view")).toBeVisible();
}

async function installMockAi(
  page: Page,
  options: { failFirstChat?: boolean; delayMs?: number } = {},
) {
  const requests: { url: string; body?: unknown }[] = [];
  let chatCalls = 0;
  await page.route("**/mock-ai/v1/**", async (route) => {
    const url = route.request().url();
    if (url.endsWith("/models")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: [{ id: "mock-model" }, { id: "other-model" }] }),
      });
      return;
    }
    if (url.endsWith("/chat/completions")) {
      const body = route.request().postDataJSON() as {
        messages: { role: string; content: string }[];
      };
      requests.push({ url, body });
      chatCalls += 1;
      if (options.failFirstChat && chatCalls === 1) {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "mock failure for retry test" } }),
        });
        return;
      }
      const user = body.messages.find((message) => message.role === "user")?.content ?? "";
      const title = /资料标题：([^\n]+)/.exec(user)?.[1] ?? "";
      const chapter = /章节：([^\n]+)/.exec(user)?.[1] ?? "";
      const chunk = /<<<\n([\s\S]*?)\n>>>/.exec(user)?.[1] ?? "";
      const quote = chunk.replace(/\s+/g, " ").trim().slice(0, 120);
      const snippet = quote.slice(0, 22);
      const cards: unknown[] = [
        {
          type: "qa",
          question: `“${snippet}”说明了什么？（${chapter}）`,
          answer: quote.slice(0, 100),
          explanation: "这是根据资料片段生成的解析，用来说明这个知识点的含义和作用。",
          quote,
          tags: ["测试"],
          difficulty: 2,
        },
      ];
      if (title.includes("坏引用")) {
        cards.push({
          type: "qa",
          question: `“${snippet}”还有其他什么解释？（${chapter}）`,
          answer: "这是一个不会被采用的答案。",
          explanation: "这是一个不会被采用的解析，用来验证引用校验会拒绝它。",
          quote: "这段引用根本不存在于资料片段里面。",
          tags: ["测试"],
          difficulty: 2,
        });
      }
      if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
      try {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ cards }) } }],
            usage: { prompt_tokens: 120, completion_tokens: 60 },
          }),
        });
      } catch {
        // The client may have cancelled the request while the mock was sleeping.
      }
      return;
    }
    await route.continue();
  });
  return requests;
}

test("sample deck: study a card, persist across reload, and record stats", async ({ page }) => {
  await importSample(page);
  const first = activeCard(page);
  await expect(first).toContainText("语言模型的核心训练目标是什么？");
  await first.getByRole("button", { name: /显示答案/ }).click();
  await expect(first.getByTestId("answer-area")).toContainText("根据上文预测下一个 token");
  await first.getByRole("button", { name: /^Good/ }).click();
  await expect.poll(() => activeCardId(page)).toBe("seed-card-ai-02");

  await page.reload();
  await expect(page.locator('[data-testid="feed-card"].is-active')).toBeVisible();
  await expect.poll(() => activeCardId(page)).toBe("seed-card-ai-02");

  await nav(page, "统计");
  await expect(page.locator(".stat-card", { hasText: "今日已复习" }).locator("strong")).toHaveText("1");
  await expect(page.locator(".stat-card", { hasText: "今日新卡" }).locator("strong")).toContainText("1");
});

test("keyboard study: cloze reveal/rate and MCQ answer/confirm", async ({ page }) => {
  await importSample(page);
  for (let step = 0; step < 4; step += 1) {
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(350);
  }
  await expect.poll(() => activeCardId(page)).toBe("seed-card-ai-05");
  const cloze = activeCard(page);
  await expect(cloze.locator(".type-badge")).toHaveText("挖空");
  await page.keyboard.press("Space");
  await expect(cloze.locator(".cloze-answer")).toHaveText("因果 mask");
  await page.keyboard.press("3");
  await expect.poll(() => activeCardId(page)).toBe("seed-card-ai-06");

  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(350);
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => activeCardId(page)).toBe("seed-card-ai-08");
  const mcq = activeCard(page);
  await expect(mcq.locator(".type-badge")).toHaveText("选择");
  await mcq.getByRole("radio", { name: /DPO/ }).click();
  await page.keyboard.press("Space");
  await expect(mcq.locator(".mcq-verdict")).toContainText("回答正确");
  await expect(mcq.locator(".rate-btn.is-suggested")).toContainText("Good");
  await page.keyboard.press("Space");
  await expect.poll(() => activeCardId(page)).toBe("seed-card-ai-09");
});

test("docs: create with autosave and import a Markdown file", async ({ page }) => {
  await page.goto("/");
  await nav(page, "资料");
  await expect(page.getByTestId("sources-empty")).toBeVisible();

  await createDocAndFinishEditing(
    page,
    "Markdown 学习笔记",
    "# Markdown 学习笔记\n\n## 一、主动回忆\n\n主动回忆要求先尝试从记忆中找回答案，再核对资料。\n\n## 二、间隔复习\n\n间隔复习把复习安排在对记忆最有挑战但又还能想起的时候。",
  );
  await expect(page.locator(".sheet-title")).toHaveText("Markdown 学习笔记");
  await page.locator(".sheet").getByRole("button", { name: "关闭", exact: true }).click();
  await expect(page.getByTestId("source-item")).toHaveCount(1);
  await expect(page.getByTestId("source-item")).toContainText("Markdown 学习笔记");

  await page.getByTestId("source-import-input").setInputFiles({
    name: "imported-notes.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(
      "# 导入的文档\n\n## 一、导入\n\n这份资料通过文件选择导入，标题来自一级标题。\n\n## 二、继续\n\n导入后应该出现在资料列表中，并且可以生成卡片。",
      "utf8",
    ),
  });
  await expect(page.getByTestId("source-item")).toHaveCount(2);
  await expect(page.getByTestId("source-list")).toContainText("导入的文档");

  const importedItem = page.getByTestId("source-item").filter({ hasText: "导入的文档" });
  await importedItem.getByRole("button", { name: "删除《导入的文档》" }).click();
  await expect(page.locator(".modal-card")).toContainText("删除这篇资料？");
  await page.locator(".modal-card").getByRole("button", { name: "删除资料" }).click();
  await expect(page.getByTestId("source-item")).toHaveCount(1);
  await expect(page.getByTestId("source-list")).not.toContainText("导入的文档");
});

test("AI generation with mock: quote rejection, source jump, and no external requests", async ({ page }) => {
  const requests = await installMockAi(page);
  const allRequests: string[] = [];
  page.on("request", (request) => allRequests.push(request.url()));

  await page.goto("/");
  await configureAi(page);
  await page.getByRole("button", { name: "测试连接" }).click();
  await expect(page.locator(".test-result.ok")).toContainText("连接成功");

  await nav(page, "资料");
  await createDocAndFinishEditing(
    page,
    "坏引用测试",
    "# 坏引用测试\n\n## 一、自注意力\n\n自注意力对输入顺序不敏感。如果把 token 换序，输出也会随之换序，但模型无法区分原始顺序。因此 Transformer 需要位置编码注入顺序信息。\n\n## 二、采样\n\ntemperature 越低，分布越尖锐，输出越保守。top-p 按概率从高到低累加，取累计概率达到 p 的最小 token 集合，再在这个集合里采样。",
  );
  await page.locator(".sheet").getByRole("button", { name: "生成卡片", exact: true }).click();
  await expect(page.locator(".sheet-title")).toHaveText("生成卡片");
  await page.getByLabel("题型").selectOption("qa");
  await page.getByRole("button", { name: "开始生成" }).click();
  const summary = page.getByTestId("generation-summary");
  await expect(summary).toContainText("2 张卡片入库", { timeout: 20_000 });
  await expect(summary).toContainText("未通过校验 2 张");
  await expect(summary).toContainText("引用对不上 2");
  await expect(page.locator(".gen-progress-row")).toHaveCount(2);
  await page.locator(".sheet-foot").getByRole("button", { name: "完成" }).click();

  await nav(page, "学");
  const card = activeCard(page);
  await expect(card.locator(".type-badge")).toHaveText("问答");
  await expect(card).toContainText("坏引用测试");
  const question = await card.locator(".question-area").innerText();
  await card.getByRole("button", { name: /显示答案/ }).click();
  await expect(card.getByTestId("answer-area")).toBeVisible();

  await card.getByRole("button", { name: "查看来源" }).click();
  await expect(page.locator(".sheet-title")).toHaveText("坏引用测试");
  await expect(page.locator(".source-quote-callout")).toContainText(question.slice(1, 15));
  await expect(page.locator(".sheet mark.ft-hl").first()).toBeVisible();
  await page.locator(".sheet").getByRole("button", { name: "关闭", exact: true }).click();

  const cardAgain = activeCard(page);
  await cardAgain.getByRole("button", { name: /显示答案/ }).click();
  await cardAgain.getByRole("button", { name: /^Good/ }).click();
  await expect.poll(() => activeCardId(page)).not.toBe("");

  const external = allRequests
    .filter((url) => /^https?:\/\//.test(url))
    .filter((url) => new URL(url).host !== "127.0.0.1:4180");
  expect(external).toEqual([]);
  expect(requests.length).toBeGreaterThanOrEqual(2);
});

test("editing a source marks quote-less cards stale and excludes them from study", async ({ page }) => {
  await importSample(page);
  await nav(page, "资料");
  const aiSource = page
    .getByTestId("source-item")
    .filter({ hasText: "AI 基础：从 Token 到 Transformer" });
  await aiSource.getByRole("button", { name: /打开资料/ }).click();
  await expect(page.locator(".sheet-title")).toHaveText("AI 基础：从 Token 到 Transformer");
  await page.getByRole("button", { name: "编辑资料" }).click();
  await page
    .getByLabel("Markdown 正文")
    .fill("# AI 基础\n\n## 只剩新内容\n\n这是一段完全改写后的内容，没有任何旧句子。");
  await page.getByRole("button", { name: "完成编辑" }).click();
  await expect(page.locator(".source-view")).toBeVisible();
  await expect(page.locator(".warn-banner")).toContainText("10 张卡片可能失效");
  await page.locator(".sheet").getByRole("button", { name: "关闭", exact: true }).click();

  await nav(page, "统计");
  await page.getByRole("tab", { name: "卡库" }).click();
  await page.getByLabel("按状态筛选").selectOption("stale");
  await expect(page.getByTestId("card-row")).toHaveCount(10);
  await expect(page.getByTestId("card-list")).toContainText("引用失效");

  await nav(page, "学");
  await expect(page.locator('[data-testid="feed-card"].is-active')).toBeVisible();
  await expect.poll(() => activeCardId(page)).toBe("seed-card-llm-01");
  await expect(activeCard(page)).toContainText("LLM 应用开发");
});

test("card library: edit, flag and pause a card", async ({ page }) => {
  await importSample(page);
  await nav(page, "统计");
  await page.getByRole("tab", { name: "卡库" }).click();
  await expect(page.getByTestId("card-row")).toHaveCount(20);
  await page.getByTestId("card-row").first().click();
  await expect(page.locator(".sheet-title")).toHaveText("卡片详情");
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(page.locator(".sheet-title")).toHaveText("编辑卡片");
  await page.getByLabel("编辑问题").fill("修改后的卡片问题是什么？");
  await page.getByLabel("编辑答案").fill("修改后的答案。");
  await page.locator(".sheet-foot").getByRole("button", { name: "保存修改" }).click();
  await expect(page.locator(".sheet-title")).toHaveText("卡片详情");
  await expect(page.locator(".sheet-body")).toContainText("修改后的卡片问题是什么？");

  await page.getByRole("button", { name: "标记有问题", exact: true }).click();
  await expect(page.locator(".card-detail-meta")).toContainText("已标记问题");
  await page.getByRole("button", { name: "暂停卡片", exact: true }).click();
  await expect(page.locator(".card-detail-meta")).toContainText("已暂停");
  await page.locator(".sheet").getByRole("button", { name: "关闭", exact: true }).click();

  await page.getByLabel("按状态筛选").selectOption("flagged");
  await expect(page.getByTestId("card-row")).toHaveCount(1);
  await page.getByLabel("按状态筛选").selectOption("paused");
  await expect(page.getByTestId("card-row")).toHaveCount(1);

  await page.getByTestId("card-row").first().click();
  await expect(page.locator(".sheet-title")).toHaveText("卡片详情");
  await page.getByRole("button", { name: "删除", exact: true }).click();
  await page.locator(".modal-card").getByRole("button", { name: "删除卡片" }).click();
  await expect(page.locator(".sheet")).toHaveCount(0);
  await expect(page.getByTestId("card-row")).toHaveCount(0);
});

test("backup: export without API key, clear data, and restore by merge import", async ({ page }) => {
  await importSample(page);
  await nav(page, "设置");
  await page.getByLabel("API Key", { exact: true }).fill("sk-secret-test-key");

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出备份" }).click();
  const download = await downloadPromise;
  const backupPath = await download.path();
  expect(backupPath).not.toBeNull();
  const raw = await fs.readFile(backupPath as string, "utf8");
  const backup = JSON.parse(raw) as {
    app: string;
    schemaVersion: number;
    sources: unknown[];
    cards: unknown[];
    reviews: unknown[];
    generations: unknown[];
  };
  expect(backup.app).toBe("FlashTok");
  expect(backup.schemaVersion).toBe(1);
  expect(backup.sources.length).toBe(2);
  expect(backup.cards.length).toBe(20);
  expect(raw).not.toContain("sk-secret-test-key");
  expect(raw).not.toContain('"apiKey"');
  expect(raw).not.toContain('"chunks"');

  await page.getByRole("button", { name: "清空数据" }).click();
  await page.locator(".modal-card").getByRole("button", { name: "清空数据" }).click();
  await expect(page.locator(".modal-card")).toHaveCount(0);
  await nav(page, "资料");
  await expect(page.getByTestId("sources-empty")).toBeVisible();

  await nav(page, "设置");
  await page.getByTestId("backup-import-input").setInputFiles(backupPath as string);
  await expect(page.locator(".toast").last()).toContainText("新增资料 2", { timeout: 10_000 });
  await nav(page, "资料");
  await expect(page.getByTestId("source-item")).toHaveCount(2);
  await nav(page, "学");
  await expect(page.locator('[data-testid="feed-card"].is-active')).toBeVisible();
});

test("filters: restrict the queue by source and card type", async ({ page }) => {
  await importSample(page);
  await page.getByRole("button", { name: "筛选", exact: true }).click();
  await expect(page.locator(".sheet-title")).toHaveText("筛选卡组");
  await page
    .locator(".sheet .check-row")
    .filter({ hasText: "AI 基础：从 Token 到 Transformer" })
    .click();
  await page.getByRole("button", { name: "应用筛选" }).click();
  await expect.poll(() => activeCardId(page)).toBe("seed-card-llm-01");

  await page.getByRole("button", { name: /筛选/ }).click();
  await page.getByRole("button", { name: "问答", exact: true }).click();
  await page.getByRole("button", { name: "选择", exact: true }).click();
  await page.getByRole("button", { name: "应用筛选" }).click();
  await expect.poll(() => activeCardId(page)).toBe("seed-card-llm-03");
  await expect(activeCard(page).locator(".type-badge")).toHaveText("挖空");
});

test("daily new-card limit: explicit extra allowance unlocks more new cards", async ({ page }) => {
  await page.goto("/");
  await nav(page, "设置");
  await page.getByLabel("每日新卡上限").fill("1");
  await nav(page, "学");
  await page.getByRole("button", { name: "导入示例卡组" }).click();
  await expect(page.locator('[data-testid="feed-card"].is-active')).toBeVisible();
  await expect.poll(() => activeCardId(page)).toBe("seed-card-ai-01");

  const card = activeCard(page);
  await card.getByRole("button", { name: /显示答案/ }).click();
  await card.getByRole("button", { name: /^Good/ }).click();
  await expect
    .poll(() =>
      page.locator(".feed").evaluate((element) => {
        const node = element as HTMLElement;
        return Math.round(node.scrollTop / Math.max(1, node.clientHeight));
      }),
    )
    .toBe(1);
  const more = page.getByRole("button", { name: /再学 10 张新卡/ });
  await expect(more).toBeVisible();
  await more.click();
  await expect.poll(() => activeCardId(page)).toBe("seed-card-ai-02");
});

test("generation failure: retry failed chunk and keep successful cards", async ({ page }) => {
  await installMockAi(page, { failFirstChat: true });
  await page.goto("/");
  await configureAi(page);
  await nav(page, "资料");
  await createDocAndFinishEditing(
    page,
    "重试测试",
    "# 重试测试\n\n## 一、第一段\n\n第一段资料讲的是主动回忆：先不看答案，尝试从记忆里找回内容，再翻面核对。\n\n## 二、第二段\n\n第二段资料讲的是间隔复习：把复习分散到不同日期，而不是一次连续看很多遍。",
  );
  await page.locator(".sheet").getByRole("button", { name: "生成卡片", exact: true }).click();
  await page.getByLabel("题型").selectOption("qa");
  await page.getByRole("button", { name: "开始生成" }).click();
  const summary = page.getByTestId("generation-summary");
  await expect(summary).toContainText("1 张卡片入库", { timeout: 20_000 });
  await expect(summary).toContainText("1 块失败或取消");
  await expect(page.getByTestId("generation-summary")).toBeVisible();
  await page.locator(".sheet-foot").getByRole("button", { name: "重试失败块" }).click();
  await expect(summary).toContainText("2 张卡片入库", { timeout: 20_000 });
  await expect(summary).not.toContainText("块失败或取消");
});

test("generation can be cancelled without losing completed chunks", async ({ page }) => {
  await installMockAi(page, { delayMs: 2500 });
  await page.goto("/");
  await configureAi(page);
  await nav(page, "资料");
  await createDocAndFinishEditing(
    page,
    "取消测试",
    "# 取消测试\n\n## 一、等待\n\n这是一个等待生成的测试章节，内容足够长以便通过分块的最小长度要求，并且生成请求会被故意延迟。",
  );
  await page.locator(".sheet").getByRole("button", { name: "生成卡片", exact: true }).click();
  await page.getByLabel("题型").selectOption("qa");
  await page.getByRole("button", { name: "开始生成" }).click();
  await expect(page.locator(".gen-progress-row").first()).toContainText("处理中", { timeout: 5000 });
  await page.locator(".sheet-foot").getByRole("button", { name: "取消生成" }).click();
  const summary = page.getByTestId("generation-summary");
  await expect(summary).toContainText("0 张卡片入库", { timeout: 10_000 });
  await expect(summary).toContainText("1 块失败或取消");
});

test("PWA: service worker keeps the app shell available offline", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await expect(page.getByRole("button", { name: "导入示例卡组" })).toBeVisible();
  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: "导入示例卡组" })).toBeVisible({ timeout: 15_000 });
  await context.setOffline(false);
});

test("API key: memory-only by default, encrypted at rest when remembered", async ({ page }) => {
  await page.goto("/");
  await nav(page, "设置");
  const keyInput = page.getByLabel("API Key", { exact: true });
  const rememberRow = page.locator(".check-row").filter({ hasText: "记住 API Key" });
  const rememberCheckbox = page.getByRole("checkbox", { name: /记住 API Key/ });

  // Default: memory only. Nothing is written to localStorage / sessionStorage.
  await keyInput.fill("sk-memory-only");
  await page.waitForTimeout(600);
  const firstLeak = await page.evaluate(() =>
    JSON.stringify({
      local: Object.entries(window.localStorage),
      session: Object.entries(window.sessionStorage),
    }),
  );
  expect(firstLeak).not.toContain("sk-memory-only");

  await page.reload();
  await nav(page, "设置");
  await expect(page.getByLabel("API Key", { exact: true })).toHaveValue("");

  // Remember: persisted through Web Crypto + IndexedDB, still no plaintext in web storage.
  await page.getByLabel("API Key", { exact: true }).fill("sk-remembered-key");
  await rememberRow.click();
  await expect(rememberCheckbox).toBeChecked();
  await page.waitForTimeout(700);
  const secondLeak = await page.evaluate(() =>
    JSON.stringify({
      local: Object.entries(window.localStorage),
      session: Object.entries(window.sessionStorage),
    }),
  );
  expect(secondLeak).not.toContain("sk-remembered-key");

  await page.reload();
  await nav(page, "设置");
  await expect(page.getByLabel("API Key", { exact: true })).toHaveValue("sk-remembered-key");

  // Turning "remember" off removes the encrypted record; a reload starts empty.
  await page.locator(".check-row").filter({ hasText: "记住 API Key" }).click();
  await expect(page.getByRole("checkbox", { name: /记住 API Key/ })).not.toBeChecked();
  await page.waitForTimeout(600);
  await page.reload();
  await nav(page, "设置");
  await expect(page.getByLabel("API Key", { exact: true })).toHaveValue("");
});
