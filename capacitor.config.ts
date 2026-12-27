import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.flashtok.app",
  appName: "FlashTok",
  webDir: "out",
  backgroundColor: "#080b11",
  android: {
    backgroundColor: "#080b11",
    // User-configured providers may be plain-HTTP local models (e.g. Ollama).
    allowMixedContent: true,
  },
  server: {
    androidScheme: "https",
  },
  plugins: {
    SystemBars: {
      style: "DARK",
    },
  },
};

export default config;
