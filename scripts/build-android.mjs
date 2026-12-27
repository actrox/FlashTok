import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const androidDir = path.resolve("android");
const args = ["assembleRelease"];

const override =
  process.env.AAPT2 ||
  (process.arch === "arm64" && fs.existsSync("/opt/android-arm-tools/aapt2")
    ? "/opt/android-arm-tools/aapt2"
    : "");
if (override) args.push(`-Pandroid.aapt2FromMavenOverride=${override}`);

/*
 * Prefer an explicitly configured / installed Gradle when present; otherwise use
 * the project wrapper. This keeps offline/ARM64 CI builds working without a
 * multi-minute wrapper download.
 */
const systemGradle =
  process.env.GRADLE ||
  (fs.existsSync("/opt/gradle/gradle-9.8.2/bin/gradle")
    ? "/opt/gradle/gradle-9.8.2/bin/gradle"
    : "");
const command = systemGradle || (process.platform === "win32" ? "gradlew.bat" : "./gradlew");
const result = spawnSync(command, args, {
  cwd: androidDir,
  stdio: "inherit",
  shell: !systemGradle && process.platform === "win32",
});
process.exit(result.status ?? 1);
