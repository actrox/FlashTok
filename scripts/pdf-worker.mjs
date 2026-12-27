// 与 pdfjs-dist 保持同版本，离线和 APK 均不依赖外部 CDN。
import { copyFileSync } from "node:fs";
copyFileSync("node_modules/pdfjs-dist/build/pdf.worker.min.mjs", "public/pdf.worker.min.mjs");
