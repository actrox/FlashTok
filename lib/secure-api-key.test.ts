import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  loadApiKeyForSession,
  readStoredApiKey,
  removeStoredApiKey,
  storeApiKey,
} from "./secure-api-key";

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() {
    return this.values.size;
  }
  clear() {
    this.values.clear();
  }
  getItem(key: string) {
    return this.values.has(key) ? this.values.get(key)! : null;
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

const testGlobal = globalThis as unknown as {
  window?: unknown;
  localStorage?: Storage;
  sessionStorage?: Storage;
};

beforeEach(async () => {
  testGlobal.window = globalThis;
  testGlobal.localStorage = new MemoryStorage();
  testGlobal.sessionStorage = new MemoryStorage();
  // Start each test from a clean secure store.
  await removeStoredApiKey();
  testGlobal.localStorage.clear();
  testGlobal.sessionStorage.clear();
});

afterEach(async () => {
  await removeStoredApiKey();
  delete testGlobal.window;
  delete testGlobal.localStorage;
  delete testGlobal.sessionStorage;
});

describe("secure API key storage (web path)", () => {
  it("encrypts the key in IndexedDB and never writes plaintext to web storage", async () => {
    expect(await storeApiKey("sk-secure-test")).toBe(true);
    expect(await readStoredApiKey()).toBe("sk-secure-test");
    expect(testGlobal.localStorage!.length).toBe(0);
    expect(testGlobal.sessionStorage!.length).toBe(0);
  });

  it("removes ciphertext and key material", async () => {
    await storeApiKey("sk-remove-me");
    await removeStoredApiKey();
    expect(await readStoredApiKey()).toBe("");
  });

  it("migrates the old localStorage key when remember is on and deletes the plaintext", async () => {
    testGlobal.localStorage!.setItem("flashtok.ai.key.local", "sk-legacy-local");
    testGlobal.sessionStorage!.setItem("flashtok.ai.key.session", "sk-legacy-session");
    const loaded = await loadApiKeyForSession(true);
    expect(loaded).toBe("sk-legacy-local");
    expect(testGlobal.localStorage!.getItem("flashtok.ai.key.local")).toBeNull();
    expect(testGlobal.sessionStorage!.getItem("flashtok.ai.key.session")).toBeNull();
    expect(await readStoredApiKey()).toBe("sk-legacy-local");
  });

  it("moves an old session key into memory only when remember is off and clears both legacy copies", async () => {
    testGlobal.sessionStorage!.setItem("flashtok.ai.key.session", "sk-legacy-session");
    testGlobal.localStorage!.setItem("flashtok.ai.key.local", "sk-legacy-local");
    const loaded = await loadApiKeyForSession(false);
    expect(loaded).toBe("sk-legacy-session");
    expect(testGlobal.sessionStorage!.length).toBe(0);
    expect(testGlobal.localStorage!.length).toBe(0);
    expect(await readStoredApiKey()).toBe("");
  });
});
