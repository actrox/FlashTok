import type { ReactNode } from "react";
import { BrandMark } from "./BrandMark";

interface PageHeaderProps {
  kicker: string;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}

export function PageHeader({ kicker, title, subtitle, actions }: PageHeaderProps) {
  return (
    <header className="page-head">
      <div className="page-head-brand">
        <BrandMark />
        <span className="page-kicker">{kicker}</span>
      </div>
      <div className="page-head-row">
        <div>
          <h1>{title}</h1>
          {subtitle && <p className="page-sub">{subtitle}</p>}
        </div>
        {actions && <div className="page-head-actions">{actions}</div>}
      </div>
    </header>
  );
}
