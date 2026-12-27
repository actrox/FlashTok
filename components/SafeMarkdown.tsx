"use client";

import { memo, type ComponentPropsWithoutRef } from "react";
import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";

type AnchorProps = ComponentPropsWithoutRef<"a"> & { node?: unknown };
type ImageProps = ComponentPropsWithoutRef<"img"> & { node?: unknown };
type TableProps = ComponentPropsWithoutRef<"table"> & { node?: unknown };

function MarkdownLink({ node: _node, href, children, ...rest }: AnchorProps) {
  const external = typeof href === "string" && /^https?:/i.test(href);
  return (
    <a href={href} target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined} {...rest}>
      {children}
    </a>
  );
}

/** Never fetch remote images: Markdown sources stay local. */
function MarkdownImage({ node: _node, alt }: ImageProps) {
  return <span className="md-image-placeholder">〔图片{alt ? `：${alt}` : ""}〕</span>;
}

function MarkdownTable({ node: _node, ...rest }: TableProps) {
  return (
    <div className="md-table-wrap">
      <table {...rest} />
    </div>
  );
}

const components = {
  a: MarkdownLink,
  img: MarkdownImage,
  table: MarkdownTable,
};

/** Markdown rendering with GFM, sanitised HTML and no remote image requests. */
export const SafeMarkdown = memo(function SafeMarkdown({ content }: { content: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeSanitize]}
      components={components}
      skipHtml
    >
      {content}
    </ReactMarkdown>
  );
});
