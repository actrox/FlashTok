import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

/** SHA-256 hex digest. Uses a tiny audited JS implementation so it also works on
 *  plain-HTTP LAN origins where crypto.subtle is unavailable. */
export function sha256Hex(input: string): string {
  return bytesToHex(sha256(utf8ToBytes(input)));
}

/** Question normalisation used for cross-document de-duplication. */
export function normalizeQuestion(question: string): string {
  return question.replace(/\s+/g, " ").trim().toLowerCase();
}

export function cardContentHash(question: string): string {
  return sha256Hex(normalizeQuestion(question));
}

export function makeId(prefix: string): string {
  const random =
    typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random()
          .toString(36)
          .slice(2, 10)}`;
  return `${prefix}-${random}`;
}
