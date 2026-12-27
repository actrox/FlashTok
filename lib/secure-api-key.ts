"use client";

import { Capacitor, registerPlugin } from "@capacitor/core";

/**
 * API key storage.
 *
 * - Android APK: AES-GCM ciphertext in app-private SharedPreferences; the AES
 *   key lives in Android Keystore and never leaves it (native SecureToken plugin).
 * - Web: ciphertext + a non-extractable AES-GCM CryptoKey stored in IndexedDB.
 *   Plaintext is never written to localStorage or sessionStorage.
 * - Without persistence ("remember" off): the key stays in JS memory only.
 */

interface SecureTokenPlugin {
  get(): Promise<{ value?: string | null }>;
  set(options: { value: string }): Promise<void>;
  remove(): Promise<void>;
}

const SecureToken = registerPlugin<SecureTokenPlugin>("SecureToken");

/* Plaintext keys written by FlashTok <= 0.1.0 before this change. They are read
   once for migration, then deleted. */
const LEGACY_SESSION_KEY = "flashtok.ai.key.session";
const LEGACY_LOCAL_KEY = "flashtok.ai.key.local";

const WEB_DB_NAME = "flashtok-secure";
const WEB_STORE_NAME = "items";
const WEB_KEY_ENTRY = "api-key-crypto-key";
const WEB_CIPHER_ENTRY = "api-key-cipher";

interface CipherRecord {
  iv: number[];
  data: number[];
}

function isNativePlatform(): boolean {
  return Capacitor.isNativePlatform();
}

function webCryptoAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof indexedDB !== "undefined" &&
    Boolean(window.crypto?.subtle)
  );
}

export function secureStorageAvailable(): boolean {
  return isNativePlatform() || webCryptoAvailable();
}

/* -------------------------------------------------------------------------- */
/* Web: IndexedDB + Web Crypto                                                */
/* -------------------------------------------------------------------------- */

let cachedWebKey: CryptoKey | null = null;

function openWebDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(WEB_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(WEB_STORE_NAME)) {
        database.createObjectStore(WEB_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("无法打开安全存储"));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openWebDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(WEB_STORE_NAME, mode);
      const request = action(transaction.objectStore(WEB_STORE_NAME));
      let result: T;
      request.onsuccess = () => {
        result = request.result;
        if (mode === "readonly") resolve(result);
      };
      request.onerror = () => reject(request.error ?? new Error("安全存储操作失败"));
      transaction.oncomplete = () => {
        if (mode === "readwrite") resolve(result);
      };
      transaction.onerror = () => reject(transaction.error ?? new Error("安全存储事务失败"));
      transaction.onabort = () => reject(transaction.error ?? new Error("安全存储事务中止"));
    });
  } finally {
    database.close();
  }
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  return withStore<T | undefined>("readonly", (store) => store.get(key));
}

async function idbPut(key: string, value: unknown): Promise<void> {
  await withStore<IDBValidKey>("readwrite", (store) => store.put(value, key));
}

async function idbDelete(key: string): Promise<void> {
  await withStore<undefined>("readwrite", (store) => store.delete(key));
}

async function getOrCreateWebKey(): Promise<CryptoKey> {
  if (cachedWebKey) return cachedWebKey;
  const existing = await idbGet<CryptoKey>(WEB_KEY_ENTRY);
  if (existing) {
    cachedWebKey = existing;
    return existing;
  }
  const created = await window.crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  await idbPut(WEB_KEY_ENTRY, created);
  cachedWebKey = created;
  return created;
}

async function encryptForWeb(apiKey: string): Promise<void> {
  const key = await getOrCreateWebKey();
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await window.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(apiKey),
  );
  await idbPut(WEB_CIPHER_ENTRY, {
    iv: Array.from(iv),
    data: Array.from(new Uint8Array(encrypted)),
  } satisfies CipherRecord);
}

async function decryptFromWeb(): Promise<string> {
  const record = await idbGet<CipherRecord>(WEB_CIPHER_ENTRY);
  if (
    !record ||
    !Array.isArray(record.iv) ||
    !Array.isArray(record.data) ||
    record.iv.length !== 12
  ) {
    return "";
  }
  const key = await idbGet<CryptoKey>(WEB_KEY_ENTRY);
  if (!key) return "";
  try {
    const plaintext = await window.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(record.iv) },
      key,
      new Uint8Array(record.data),
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    return "";
  }
}

/* -------------------------------------------------------------------------- */
/* Legacy plaintext migration                                                 */
/* -------------------------------------------------------------------------- */

export function readLegacyApiKey(remember: boolean): string {
  if (typeof window === "undefined") return "";
  try {
    return remember
      ? (window.localStorage.getItem(LEGACY_LOCAL_KEY) ?? "")
      : (window.sessionStorage.getItem(LEGACY_SESSION_KEY) ?? "");
  } catch {
    return "";
  }
}

export function clearLegacyApiKeys(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(LEGACY_SESSION_KEY);
    window.localStorage.removeItem(LEGACY_LOCAL_KEY);
  } catch {
    // Storage can be blocked in private mode.
  }
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                 */
/* -------------------------------------------------------------------------- */

export async function readStoredApiKey(): Promise<string> {
  if (isNativePlatform()) {
    try {
      const result = await SecureToken.get();
      return result.value ?? "";
    } catch {
      return "";
    }
  }
  if (!webCryptoAvailable()) return "";
  try {
    return await decryptFromWeb();
  } catch {
    return "";
  }
}

/**
 * Persist the key. Returns false when secure persistence is unavailable; the
 * caller still keeps the key in memory for this session.
 */
export async function storeApiKey(apiKey: string): Promise<boolean> {
  if (!apiKey) {
    await removeStoredApiKey();
    return true;
  }
  if (isNativePlatform()) {
    try {
      await SecureToken.set({ value: apiKey });
      return true;
    } catch {
      return false;
    }
  }
  if (!webCryptoAvailable()) return false;
  try {
    await encryptForWeb(apiKey);
    return true;
  } catch {
    return false;
  }
}

/** Remove persisted key material and every legacy plaintext copy. */
export async function removeStoredApiKey(): Promise<void> {
  clearLegacyApiKeys();
  if (isNativePlatform()) {
    try {
      await SecureToken.remove();
    } catch {
      // Removing an absent encryption key is not an error.
    }
    return;
  }
  if (!webCryptoAvailable()) return;
  try {
    cachedWebKey = null;
    await idbDelete(WEB_CIPHER_ENTRY);
    await idbDelete(WEB_KEY_ENTRY);
  } catch {
    // ignore
  }
}

/**
 * Called once on startup. Migrates a key from the old plaintext stores when
 * present, then deletes both old entries. Without "remember", the returned key
 * only lives in memory for this session.
 */
export async function loadApiKeyForSession(remember: boolean): Promise<string> {
  const legacy = readLegacyApiKey(remember);
  clearLegacyApiKeys();
  if (legacy) {
    if (remember) await storeApiKey(legacy);
    else await removeStoredApiKey();
    return legacy;
  }
  if (!remember) {
    await removeStoredApiKey();
    return "";
  }
  return readStoredApiKey();
}
