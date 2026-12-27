import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH?.trim() || "";
const asset = (path: string) => `${basePath}${path}`;

export const metadata: Metadata = {
  title: "FlashTok · 把文档刷成记忆",
  description:
    "把你写的、导入的学习文档变成可以上下刷的主动回忆卡：AI 出卡、FSRS 排期，所有资料与记录留在本机。纯静态、无账号、无遥测。",
  applicationName: "FlashTok",
  manifest: asset("/manifest.webmanifest"),
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "FlashTok",
  },
  formatDetection: { telephone: false },
  icons: {
    icon: [
      { url: asset("/icons/icon.svg"), type: "image/svg+xml", sizes: "any" },
      { url: asset("/icons/icon-192.png"), sizes: "192x192", type: "image/png" },
      { url: asset("/icons/icon-512.png"), sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: asset("/icons/apple-icon.png"), sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#07090e",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
