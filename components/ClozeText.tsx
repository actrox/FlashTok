"use client";

const CLOZE_RE = /\{\{c1::(.+?)\}\}/;

interface ClozeTextProps {
  question: string;
  reveal?: boolean;
  className?: string;
}

/** Render the single {{c1::…}} placeholder as a blank (or reveal the hidden text). */
export function ClozeText({ question, reveal = false, className = "" }: ClozeTextProps) {
  const match = CLOZE_RE.exec(question);
  if (!match) return <span className={className}>{question}</span>;
  const index = match.index ?? 0;
  const before = question.slice(0, index);
  const after = question.slice(index + match[0].length);
  return (
    <span className={className}>
      {before}
      <span className={reveal ? "cloze-answer" : "cloze-blank"}>{reveal ? match[1] : "　　　　"}</span>
      {after}
    </span>
  );
}
