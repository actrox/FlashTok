"use client";

import dynamic from "next/dynamic";
import { BrandMark } from "@/components/BrandMark";

const FlashTokStage = dynamic(
  () => import("@/components/FlashTokStage").then((module) => module.FlashTokStage),
  {
    ssr: false,
    loading: () => (
      <div className="stage boot-stage">
        <div className="stage-ambient" aria-hidden="true">
          <i className="orb orb-a" />
          <i className="orb orb-b" />
        </div>
        <div className="phone-shell boot-screen" id="flashtok-root">
          <BrandMark />
          <p>正在打开你的卡组…</p>
        </div>
      </div>
    ),
  },
);

export default function Page() {
  return <FlashTokStage />;
}
