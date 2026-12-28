# FlashTok

[在线使用](https://actrox.github.io/FlashTok/) · [下载 Android APK](https://github.com/actrox/FlashTok/releases/latest) · [设计与开发说明](./FlashTok-开发文档.md)

## 0.3.0 · TokAI

新增 GPT、DeepSeek、Kimi、小米 MiMo、Gemini 等预设，支持获取模型列表、手填模型、流式接收和切换地址时清空凭据。

1. 在设置中选择供应商。小米按量付费和 Token Plan 使用不同地址及凭据。
2. 填写该服务的开发者 API Key，点击「获取模型列表」并选择可用文本模型。若服务未开放列表，请按控制台手填模型 ID。切换地址后需要重新填写 Key。
3. 可选「流式接收」，生成时显示已接收字符数。完整输出通过应用校验后再保存。服务不支持流式时请关闭。
4. 网页和 APK 均直接连接服务，依赖网络和服务端跨域许可。测试生成可能计费。

官方 GPT-5、GPT-6 和部分推理模型通过 Responses 接口调用，其他预设使用 Chat Completions 兼容接口。参考 [OpenAI](https://developers.openai.com/api/docs/models/gpt-6.1-terra)、[DeepSeek](https://api-docs.deepseek.com/)、[Kimi](https://platform.kimi.com/docs/get-api-key)、[MiMo](https://mimo.xiaomi.com/mimocode/models-provider)、[Gemini](https://ai.google.dev/gemini-api/docs/openai)。

## 功能及下载

可在设备上按页提取文字 PDF（最大 32 MB、400 页、提取后 2 MB）。扫描件请先做 OCR。超过 20 块可确认后连续处理，逐块保存，上限 2000 块。长任务需保持页面打开。AI 出题会向用户选定的服务商发送选中内容。

[下载 FlashTok-0.3.0.apk](https://github.com/actrox/FlashTok/releases/download/v0.3.0/FlashTok-0.3.0.apk) · [历史版本](https://github.com/actrox/FlashTok/releases)

本次 APK 使用上一版的原生容器、当前网页构建产物和原发布证书。安装前可在 Release 核对 SHA-256。仓库不包含签名材料。自行构建时可用环境变量 `TOK_SIGNING_PROPERTIES` 指向源码目录之外的签名配置，密钥库路径相对于配置文件。



> 把你写的、导入的学习文档变成可以上下刷的主动回忆卡。AI 出卡、FSRS 排期，资料与进度都留在本机。  
> 纯静态 Web / PWA，无账号、无服务器、无遥测。

![FlashTok 学习卡片](shots/feature-study.png)

FlashTok 是 [FlashTok 开发文档](./FlashTok-开发文档.md) 的 v0.1 MVP 实现，与同工作区的 GitTok 并存，独立构建、独立数据库（IndexedDB `flashtok`）。

## 功能

- **文档**：新建 Markdown 文档、自动保存标题 / 正文、预览、标题大纲；从文件选择或拖拽导入 `.md` / `.txt`（单文件上限 2 MB）；资料列表每篇文档都有**直接删除**按钮，删除前二次确认，并可选择是否同时删除卡片和复习记录；也支持多选、编辑。
- **分块**：AST 分块，按 H2 / H3 开新块；保留标题路径、代码块与表格结构；长段落按段落 / 句子切分；过长的代码块截断并标记。
- **AI 出卡**：浏览器直连 OpenAI-compatible 接口，按块顺序生成；每张卡必须带来自该资料片段的 `quote`，自动校验题型、字段长度、自指问题、挖空、选择题与重复；被拒卡片按原因汇总；生成中可取消，失败块可单独重试，已成功卡片立即入库。
- **学习**：一屏一张卡，上下整屏滑动；先看问题 → 主动回忆 → 翻面 → Again / Hard / Good / Easy 自评；挖空与选择题支持；选择题自动判定并预选评分；快捷键 `Space`、`1–4`、`↑/↓`。
- **排队**：到期卡优先、新卡受每日上限约束；支持按资料 / 题型筛选；未作答滑走只记录 `lastShownAt`，更新排期；老卡 / 新卡 / 连续学习等统计。
- **失效卡片**：资料更新时重建分块并复检引用；找不到引用的卡片标为 `stale`，默认移出队列；可以按资料筛选查看、删除或重新生成。
- **卡库**：搜索、按资料 / 题型 / 状态筛选；编辑问题 / 答案 / 解析（引用只读）、暂停、恢复、标记有问题、删除；查看来源、原文引用和复习历史。
- **统计**：今日到期 / 已复习 / 新卡、连续天数、记得率、选择题首答正确率、近 7 天复习量与按资料分布、生成记录。
- **设置与数据**：AI 供应商预置与测试连接；每日新卡上限；JSON 备份导出（不含 API Key / 不导出分块）；导入支持**合并**与**替换**两种模式，按内容哈希去重、冲突资料创建副本并重映射卡片 / 复习记录；存储占用与持久化请求；清空数据。
- **API Key 安全存储**：默认只保存在运行内存中；勾选“记住”后，APK 使用 Android Keystore + AES-GCM 加密保存，网页使用 Web Crypto 非导出密钥 + IndexedDB 加密保存；不会把明文写入 `localStorage` / `sessionStorage`，旧版明文 Key 会在启动时自动迁移并删除。
- **示例**：内置「AI 基础从 Token 到 Transformer」与「LLM 应用开发：RAG、工具调用与评测」示例资料和 20 张卡，无需密钥即可体验完整流程。
- **PWA**：manifest、图标与构建期生成且预缓存的 service worker；首次加载后，断网也能打开 app shell 继续复习。AI 生成与导入文件仍需网络 / 本地文件。
- **Android APK**：Capacitor 9 包装同一份静态页面，使用与 GitTok 相同的发布签名（keystore 别名 `liar`）。AI Key 使用 Android Keystore 加密保存；系统返回键关闭最上层弹层，导出备份走 Android 分享面板，导入备份使用系统文件选择器。

### 界面

| 翻面与自评 | 资料列表 |
| --- | --- |
| ![答案与自评](shots/feature-answer.png) | ![资料](shots/feature-sources.png) |

| 统计 | 卡库 |
| --- | --- |
| ![统计](shots/feature-stats.png) | ![卡库](shots/feature-library.png) |

| 来源定位 | 设置 |
| --- | --- |
| ![来源](shots/feature-source.png) | ![设置](shots/feature-settings.png) |

<img src="shots/feature-mobile.png" alt="移动端" width="300" />

截图来自自动化演示数据；截图里的示例卡片使用内置资料生成。

## 快速开始

需要 Node.js 24+（与文档一致，Next.js 16）。

```bash
npm install
npm run dev          # http://localhost:3000
```

生产构建：

```bash
npm run build        # next build + 生成 out/sw.js
npm run preview      # http://127.0.0.1:4180
```

`npm run build` 会先静态导出到 `out/`，再运行 `scripts/build-sw.mjs`，把本次构建的全部静态文件写入 service worker 的预缓存清单。`out/` 可以直接托管到 GitHub Pages、Cloudflare Pages、Vercel 或任意静态文件服务器；GitHub Pages 已包含 `.nojekyll`。

如果部署在子路径（例如 GitHub Pages 的 `/flashtok/`）：

```bash
NEXT_PUBLIC_BASE_PATH=/flashtok npm run build
```

`manifest.webmanifest`、图标、资源前缀与 service worker 的 scope / 预缓存路径都会跟随这个前缀。


## Android APK

- 安装包：[FlashTok-0.3.0.apk](https://github.com/actrox/FlashTok/releases/download/v0.3.0/FlashTok-0.3.0.apk)
- 包名：`com.flashtok.app`，版本 0.3.0（versionCode 4；可用同一密钥覆盖安装 0.1.0）
- 最低系统：Android 8.0（API 26），需要系统 Android WebView
- 权限：仅网络访问
- 签名：keystore 别名 `liar`，APK Signature Scheme v2；签名证书与 GitTok 1.3.0 相同（SHA-256 `BD:D1:4D:60:FB:5B:6C:E6:20:FC:F1:0C:9C:09:BE:2D:FF:E6:2E:4F:97:CA:39:41:33:1B:0A:47:75:34:A2:1E`）。包名不同，所以可与 GitTok 并存；后续更新需要继续使用同一把密钥。
- SHA-256：`0e265147fed9f701187514a9177fc5f12f4748c4bb199824310878a42bf85eb0`
- 原生适配：硬件返回键（先关最上层弹层 / 返回学习页，再退出）、AI Key 的 Android Keystore 加密、导出备份走系统分享面板、导入备份走系统文件选择器、深色状态栏与启动页。
- 为支持本地 HTTP 模型（例如局域网 Ollama），APK 允许 cleartext / mixed content；使用 HTTP 供应商时资料与 Key 在传输中不加密，公网服务建议使用 HTTPS。

### 重新构建 APK

需要 JDK 21、Android SDK Platform 37、Build-Tools 37.0.0。

```bash
npm install
npm run android:sync   # 构建网页并执行 npx cap sync android
npm run android:apk    # 构建 release APK
```

输出：`android/app/build/outputs/apk/release/app-release.apk`。`scripts/build-android.mjs` 会优先使用本机已安装的 Gradle（本环境是 `/opt/gradle/gradle-9.8.2`），否则回退到项目 wrapper；ARM64 环境会自动传入 `/opt/android-arm-tools/aapt2`，也可以用 `AAPT2=/path/to/aapt2` 或 `GRADLE=/path/to/gradle` 覆盖。

- 签名配置读取 `android/keystore.properties`；密钥在 `android/keystore/flashtok-release.keystore`。二者已在 `.gitignore` 中，请像保管 GitTok 密钥一样离线备份；**丢失后无法覆盖安装更新**。
- 源码只提供 `android/keystore.properties.example` 模板；没有密钥时 Gradle 仍能构建 release 包，但产物未签名。
- `android/local.properties` 指向本机 Android SDK（已忽略），不要提交。
- 构建、签名、清单和 APK 结构已在本环境验证；真机安装与实际 WebView 交互尚未在本次自动化中实机验证。

## 配置 AI

打开「设置 → AI 供应商」：

| 字段 | 说明 |
| --- | --- |
| Provider | 仅用于展示 / 记录，不会决定接口协议。 |
| Base URL | OpenAI-compatible 根地址；可以带或不带 `/v1`。例：`https://api.openai.com/v1`、`http://localhost:11434/v1`。 |
| Model | 供应商的模型名，例如 `gpt-4o-mini`、`deepseek-chat`。 |
| API Key | 默认只保存在当前运行内存中；勾选“记住”后，APK 使用 Android Keystore + AES-GCM 加密保存，网页使用 Web Crypto（不可导出密钥）+ IndexedDB 加密保存。不会以明文写入 `localStorage` / `sessionStorage`，也不进入导出备份或日志。 |
| JSON 模式 | 请求 `response_format: {"type":"json_object"}`；部分不支持该参数的供应商可以关闭。 |

设置里提供 OpenAI / DeepSeek / Ollama 本地三个快捷预置，「测试连接」会调用 `GET {base}/models`。Base URL 和 Model 都填写后才能开始生成。

为什么 Key 默认不落盘？这是纯静态应用，没有后端做密钥托管；关闭应用或刷新后内存中的 Key 就消失，单次使用风险更低。需要时再显式勾选“记住”，持久化内容本身是密文。公共设备用完请点“清除 Key”。网页端无法防御同源 XSS 读取运行中的内存或调用解密；APK 的持久化密钥由 Android Keystore 保护，密钥材料不离开 Keystore。

如果供应商不允许浏览器跨域请求，会出现网络错误；这是供应商的 CORS 限制，FlashTok 不会偷偷增加代理。本地 Ollama 需要在 Ollama 端允许对应来源（例如 `OLLAMA_ORIGINS=*`）后使用 `http://localhost:11434/v1`。

## 核心流程

### 1. 资料与分块

- 正文规范化（BOM / CRLF / YAML front matter）后交给 `remark-parse` + `remark-gfm` 解析。
- 标题栈维护 H1–H3；H1 只作为文档标题上下文，H2 / H3 强制新块；`headingPath` 记录章节路径。
- 代码块不拆开；超过约 4000 字时保留前部并以“代码块过长，已截断”标记；普通节点超过约 2000 字按段落 / 句子切分；表格分行时重复表头，列表按行分组。
- 目标块大小约 1500 字；同一小节内不足 80 字的尾块会合并。
- 分块 ID 由 `SHA-256(sourceId + headingPath + text)` 派生，同一内容快照复用同一 ID；章节标题不会单独出题。
- 所有哈希都在浏览器内用 `@noble/hashes` 计算，因此纯 HTTP 的局域网地址也能工作（不依赖 `crypto.subtle` 的安全上下文限制）。

### 2. AI 出卡与校验

- 使用文档中的 Prompt v1（系统提示 + 用户提示 + 一次修复重试）；一次只发送选中的块，不发送整个数据库或其他资料。
- 每张卡通过硬性校验后才入库：题型在请求集合内、字段长度、问题自包含、挖空恰好一个空且答案一致、选择题 4 个不重复选项 / 合法答案索引 / 禁用“以上都对”类选项、`quote` 经 Markdown 纯文本提取后必须是对应块正文的连续子串。
- 引用核验使用 `mdast-util-to-string` 做纯文本提取，不用正则剥离 Markdown；因此模型可以去掉 `**`、列表标记等，但不能改写原文。
- 题目去重使用 `SHA-256(normalize(question))`（空白压缩、英文大小写统一），批内 + 全库比对；已存在卡片、被拒卡片都会记录。
- 解析 / 校验失败最多自动修正一次；仍失败的块标为失败，不阻塞其他块。被拒卡片按「题型不符 / 格式错误 / 引用对不上 / 重复」汇总。
- 每块最多 8 张（自动模式按 `clamp(round(textChars / 350), 2, 6)`），默认 20 块内，确认后最多 2000 块；请求超时 90 秒，支持 AbortController 取消。
- 每次生成都写入 `generations` 记录（模型、供应商 host、块数、入库数、失败块、拒绝原因、token 用量），在「统计 → 生成记录」可查。

### 3. 学习与 FSRS

- 使用 `ts-fsrs`（关闭 fuzz，预览与真实排期一致）；新卡 `state = 0`，评分映射 Again / Hard / Good / Easy → 1–4。
- 队列：到期卡优先（due 升序）→ 新卡（每日额度内）；排除 `stale`、`suspended`、`flagged` 和冷却中的卡。
- 新卡额度 = 每日上限 + 用户明确点击“再学 10 张新卡”产生的当日额外额度；不会自动无限加量。
- 复习记录包含 `rating`、`correct`（仅选择题自动判定）、`wasNew` 与耗时；`wasNew` 用于每日新卡计数。
- 问答 / 挖空由用户翻面后自评；选择题答对默认预选 Good、答错默认 Again，空格确认预选，也可直接点其他评分或按 1–4。
- 只滑动不评分不更新排期，只写 `lastShownAt`。
- 资料编辑后，`quote` 仍能在新正文找到 → 清除失效并更新 `sourceRevision`，在新分块里重新定位 `chunkId` / `headingPath`；找不到 → `stale = true`。

### 4. 数据与备份

IndexedDB `flashtok`：

| 表 | 内容 |
| --- | --- |
| `sources` | 资料正文、标题、内容哈希、修订号、字数 |
| `chunks` | 派生的语义块（可重建） |
| `cards` | 题干 / 答案 / 解析 / 引用 / 题型 / 来源 / FSRS 状态 |
| `reviews` | 每次自评的时间、评分、是否新卡、选择题正确性 |
| `generations` | 每次 AI 生成记录与失败 / 拒绝原因 |
| `kv` | 预留键值表 |

- 所有多表写入都在 Dexie 事务中完成。
- 导出 JSON：`{ app: "FlashTok", schemaVersion: 1, exportedAt, sources, cards, reviews, generations }`。**不含 API Key、不含 chunks**。
- 导入：Zod 顶层校验 + 逐条校验，损坏条目跳过并汇报；合并模式对同 id 同内容资料跳过、同 id 不同内容创建副本并重映射卡片 / 复习记录，卡片按内容哈希去重、复习记录按 id 去重；替换模式会二次确认后清空内容表再导入（保留 AI 设置与 Key）。
- 启动时尝试 `navigator.storage.persist()`；设置里显示 `storage.estimate()` 的占用与持久化状态。
- 没有自动同步；换设备请用 JSON 备份。

## 数据流与本机优先

- 资料、卡片、复习记录和设置都在本机；没有登录、后端、数据库服务器、分析或遥测。
- 只有点击“开始生成”时，**选中的资料块**会发送给你配置的 AI 供应商；测试连接只请求所选 Base URL 的 `/models`。
- 渲染资料 / 解析 / 题目时使用 `react-markdown` + `remark-gfm` + `rehype-sanitize`，禁用 raw HTML；远程 Markdown 图片不会自动加载（显示占位符）。
- API Key 默认不落盘；记住时按平台加密（Android Keystore / Web Crypto + IndexedDB）。旧版 `flashtok.ai.key.session` / `flashtok.ai.key.local` 明文有残留时会在启动时迁移到安全存储或删除，然后从浏览器存储中清除。
- 生成结果明确标注“AI 生成，请核对原文与引用”；卡片可随时编辑、暂停、标记问题或删除。
- 撤销 / 隐私提醒：导出的备份包含资料正文，分享前请确认；资料中含密钥或敏感信息时请先脱敏。

## 测试

```bash
npm run typecheck
npm test            # Vitest：分块、校验、FSRS、队列、统计、DB 事务、备份、生成重试
npm run test:e2e    # Playwright：真实静态构建 + mock AI
```

当前覆盖：**112 个 Vitest 测试** 与 **13 个 Playwright E2E 测试**。

E2E 使用同一个 `next build` 静态产物，通过同源 `/mock-ai/v1` 路由模拟 OpenAI-compatible 接口，验证了：

- 示例卡组学习、翻面、自评、选择题、挖空、键盘操作、刷新后持久化与统计；
- 新建 / 自动保存 Markdown 文档、文件选择导入、列表直接删除文档并确认；
- AI 配置与测试连接、单个资料的两个块生成、引用对不上被拒、来源按钮定位并高亮原文、无外部请求；
- 资料修改后失效卡片过滤、卡库搜索 / 筛选 / 编辑 / 标记 / 暂停 / 删除；
- API Key 默认只在内存、记住后加密保存、刷新后恢复、取消记住后清除；
- 每日新卡上限与“再学 10 张”；
- 生成失败重试、取消生成保留已完成卡片；
- 导出不含 Key、清空数据、合并导入恢复；
- service worker 安装后断网仍能打开 app shell。

Playwright 默认使用 Firefox（部分无头 Linux 环境里 Chromium headless shell 会启动失败）；可用 `E2E_BROWSER=chromium npm run test:e2e` 切换。首次运行前执行：

```bash
npx playwright install firefox
```

## 目录结构

```text
flashtok/
  app/                    Next.js App Router（静态导出）
  components/             页面与弹层（Feed、资料、生成、卡库、统计、设置）
  lib/
    ai/                   OpenAI-compatible 客户端、Prompt、校验、生成编排
    data/                 seed 示例卡组、备份导出 / 导入
    learning/             ts-fsrs 适配、队列
    markdown.ts           AST 分块、纯文本提取、挖空 / 引用校验
    db.ts / db-actions.ts Dexie schema 与事务操作
    stats.ts / settings.ts
  public/                 manifest、图标、.nojekyll
  scripts/build-sw.mjs    构建期生成 service worker 预缓存清单
  scripts/build-android.mjs / generate-android-assets.mjs
  android/                Capacitor Android 工程（APK / 签名配置）
  tests/e2e/              Playwright
  shots/                  截图
```

## 范围与已知限制

- 本实现完成了开发文档的 **MVP（P0–P2）** 以及 PWA / 备份 / E2E 等收尾；以下文档中标为 M1 或可选项的内容**未实现**：
  - 导出 Anki / TSV；
  - 账号、云同步、公共卡组市场、排行榜或分享链接。
- 出题语言固定中文（专有名词保留英文）；模型是否稳定返回合法 JSON 取决于供应商，必要时可关闭 JSON 模式后重试。
- 超过 20 块可确认后连续生成。生成前 UI 会显示块数、预计调用次数和“内容将发送给哪个供应商”。
- 失效卡片不会自动删除；它们默认不入队，可在资料页或卡库中查看、删除后重新生成。
- 网页端即使采用加密存储，也无法抵御同源 XSS 读取运行中的 Key；请只在可信环境使用，公共设备用完点“清除 Key”。APK 使用 Android Keystore 保护持久化密钥。
- PWA 离线依赖 service worker 预缓存；首次打开需要网络。离线时无法调用 AI 。
- 浏览器清理站点数据会丢失本地库；请使用导出备份。APK 中导出的备份通过系统分享面板保存，系统返回键的弹层关闭逻辑依赖 Capacitor `@capacitor/app`。

## 相关文档

- [FlashTok 开发文档](./FlashTok-开发文档.md)
- [CodeTok 开发文档](../CodeTok-开发文档.md)

