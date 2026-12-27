"use client";

import { ConfirmProvider, ToastProvider } from "./AppProviders";
import { BrandMark } from "./BrandMark";
import { FlashTokApp } from "./FlashTokApp";
import { ShieldIcon } from "./icons";

export function FlashTokStage() {
  return (
    <div className="stage">
      <div className="stage-ambient" aria-hidden="true">
        <i className="orb orb-a" />
        <i className="orb orb-b" />
        <i className="orb orb-c" />
        <span className="stage-grid" />
        <span className="stage-giant">FlashTok</span>
      </div>

      <aside className="stage-side stage-left">
        <BrandMark />
        <p className="eyebrow">ACTIVE RECALL · LOCAL FIRST</p>
        <h1 className="stage-title">
          把文档
          <br />
          <span>刷成记忆</span>
        </h1>
        <p className="stage-lead">
          写下或导入学习文档，AI 按章节出卡，每张卡都带原文引用；用 FSRS 排期，一屏一张卡，主动回忆，而不是被动重读。
        </p>
        <ul className="stage-points">
          <li>
            <strong>文档 → 卡片</strong>
            <span>按 H2 / H3 分块，代码块保持完整；AI 只使用你给的资料出题。</span>
          </li>
          <li>
            <strong>引用可核对</strong>
            <span>每张卡都带 quote，自动校验它确实出现在资料片段里。</span>
          </li>
          <li>
            <strong>本机优先</strong>
            <span>资料、卡片、复习记录都在 IndexedDB；没有账号、没有服务器、没有遥测。</span>
          </li>
        </ul>
        <p className="stage-foot">
          <span className="stage-foot-dot" /> 纯静态 PWA · 可安装 · 无后端
        </p>
      </aside>

      <div className="phone-shell" id="flashtok-root">
        <ToastProvider>
          <ConfirmProvider>
            <FlashTokApp />
          </ConfirmProvider>
        </ToastProvider>
      </div>

      <aside className="stage-side stage-right">
        <div className="loop-card">
          <p className="eyebrow">STUDY LOOP</p>
          <ol className="loop-steps">
            <li>
              <span>01</span>
              <div>
                <strong>看问题</strong>
                <p>一屏一张卡，先不给答案。</p>
              </div>
            </li>
            <li>
              <span>02</span>
              <div>
                <strong>主动回忆</strong>
                <p>在脑子里把答案找出来。</p>
              </div>
            </li>
            <li>
              <span>03</span>
              <div>
                <strong>翻面核对</strong>
                <p>答案、解析和原文引用一起看。</p>
              </div>
            </li>
            <li>
              <span>04</span>
              <div>
                <strong>自评排期</strong>
                <p>Again / Hard / Good / Easy 交给 FSRS。</p>
              </div>
            </li>
          </ol>
        </div>

        <div className="shortcut-card">
          <p className="eyebrow">KEYBOARD</p>
          <dl>
            <div>
              <dt>
                <kbd>Space</kbd>
              </dt>
              <dd>显示答案 / 确认选择题预选</dd>
            </div>
            <div>
              <dt>
                <kbd>1</kbd>
                <kbd>2</kbd>
                <kbd>3</kbd>
                <kbd>4</kbd>
              </dt>
              <dd>自评 Again / Hard / Good / Easy</dd>
            </div>
            <div>
              <dt>
                <kbd>↑</kbd>
                <kbd>↓</kbd>
              </dt>
              <dd>切换上 / 下一张卡</dd>
            </div>
          </dl>
        </div>

        <p className="stage-privacy">
          <ShieldIcon size={15} /> 只有生成卡片时，选中的资料块才会发送给你自己配置的 AI 供应商。API Key 不进入数据库，也不会写入导出备份。
        </p>
      </aside>
    </div>
  );
}
