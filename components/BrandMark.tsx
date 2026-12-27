import { ZapIcon } from "./icons";

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className={`brand ${compact ? "brand-compact" : ""}`}>
      <span className="brand-glyph" aria-hidden="true">
        <ZapIcon size={16} />
      </span>
      {!compact && (
        <span className="brand-name">
          FlashTok<span className="brand-dot">.</span>
        </span>
      )}
    </span>
  );
}
