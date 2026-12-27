"use client";

import { memo, useEffect, useRef } from "react";
import { SafeMarkdown } from "./SafeMarkdown";

const MarkdownContent = memo(function MarkdownContent({ content }: { content: string }) {
  return <SafeMarkdown content={content} />;
});

interface TextPosition {
  node: Text;
  offset: number;
}

function clearMarks(root: HTMLElement): void {
  root.querySelectorAll("mark.ft-hl").forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    if (parent instanceof HTMLElement) parent.normalize();
  });
}

/** Highlight a plain-text quote even when it spans multiple inline nodes. */
function highlightQuote(root: HTMLElement, quote: string): HTMLElement | null {
  const needle = quote.replace(/\s+/g, "");
  if (needle.length === 0) return null;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const positions: TextPosition[] = [];
  let haystack = "";
  let current = walker.nextNode();
  while (current) {
    const node = current as Text;
    const value = node.nodeValue ?? "";
    for (let index = 0; index < value.length; index += 1) {
      const char = value[index];
      if (/\s/.test(char) || char === "\u200b") continue;
      positions.push({ node, offset: index });
      haystack += char;
    }
    current = walker.nextNode();
  }
  const matchIndex = haystack.indexOf(needle);
  if (matchIndex === -1) return null;
  const matched = positions.slice(matchIndex, matchIndex + needle.length);
  if (matched.length === 0) return null;

  const byNode = new Map<Text, { start: number; end: number }>();
  for (const position of matched) {
    const range = byNode.get(position.node);
    if (!range) byNode.set(position.node, { start: position.offset, end: position.offset });
    else {
      range.start = Math.min(range.start, position.offset);
      range.end = Math.max(range.end, position.offset);
    }
  }

  let firstMark: HTMLElement | null = null;
  const entries = [...byNode.entries()].reverse();
  for (const [node, range] of entries) {
    try {
      const domRange = document.createRange();
      domRange.setStart(node, range.start);
      domRange.setEnd(node, range.end + 1);
      const mark = document.createElement("mark");
      mark.className = "ft-hl";
      domRange.surroundContents(mark);
      if (!firstMark) firstMark = mark;
    } catch {
      // If a text node is no longer wrappable, keep the other segments.
    }
  }
  return firstMark;
}

function scrollInsideContainer(container: HTMLElement | null, element: Element): void {
  if (!container) {
    element.scrollIntoView({ block: "center" });
    return;
  }
  const containerRect = container.getBoundingClientRect();
  const elementRect = element.getBoundingClientRect();
  const target = Math.max(
    0,
    elementRect.top - containerRect.top + container.scrollTop - Math.max(64, container.clientHeight * 0.22),
  );
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  container.scrollTo({ top: target, behavior: reduce ? "auto" : "smooth" });
}

function findHeading(root: HTMLElement, headingPath: string[]): Element | null {
  const headings = Array.from(root.querySelectorAll("h1, h2, h3, h4, h5, h6"));
  const headingsText = headings.map((heading) => ({
    element: heading,
    text: (heading.textContent ?? "").replace(/\s+/g, " ").trim(),
  }));
  for (let index = headingPath.length - 1; index >= 0; index -= 1) {
    const target = headingPath[index].replace(/\s+/g, " ").trim();
    if (!target) continue;
    const found = headingsText.find((item) => item.text === target) ??
      headingsText.find((item) => item.text.includes(target) || target.includes(item.text));
    if (found) return found.element;
  }
  return null;
}

interface HighlightedMarkdownProps {
  content: string;
  quote?: string;
  headingPath?: string[];
}

/**
 * Renders source Markdown, then highlights the quote in the DOM and scrolls the
 * containing sheet body to it. If the quote cannot be located, the nearest
 * chapter heading is used instead.
 */
export function HighlightedMarkdown({ content, quote, headingPath }: HighlightedMarkdownProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const headingKey = (headingPath ?? []).join("\u0000");

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const frame = window.requestAnimationFrame(() => {
      clearMarks(root);
      const container = root.closest(".sheet-body") as HTMLElement | null;
      if (quote) {
        const mark = highlightQuote(root, quote);
        if (mark) {
          scrollInsideContainer(container, mark);
          return;
        }
      }
      if (headingPath && headingPath.length > 0) {
        const heading = findHeading(root, headingPath);
        if (heading) scrollInsideContainer(container, heading);
      }
    });
    return () => window.cancelAnimationFrame(frame);
    // headingPath is represented by headingKey to avoid re-running for a new array instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, quote, headingKey]);

  return (
    <div className="md-body" ref={rootRef}>
      <MarkdownContent key={content} content={content} />
    </div>
  );
}
