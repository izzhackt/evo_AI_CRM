// Refresh token в базе лежит только зашифрованным серверным ключом (AES-256-GCM); браузеру и агентам не отдаётся.
// `context` связывает шифртекст с организацией и ящиком: переставить его в другую строку нельзя.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { B2B_GMAIL_ADDRESS } from "./config.ts";

export const gmailTokenContext = (organizationId: string): string =>
  `evo-b2b-gmail:${organizationId}:${B2B_GMAIL_ADDRESS}`;

export function sealGmailToken(key: Buffer, token: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return `v1.${[iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url")).join(".")}`;
}

/** Ошибка `gmail_token_unreadable` — ключ на сервере сменили или запись испорчена: подключить ящик заново. */
export function openGmailToken(key: Buffer, sealed: string, context: string): string {
  const [version, iv, tag, data] = sealed.split(".");
  try {
    if (version !== "v1" || !iv || !tag || !data) throw new Error("format");
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("gmail_token_unreadable");
  }
}
