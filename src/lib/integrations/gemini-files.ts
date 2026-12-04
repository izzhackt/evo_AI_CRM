// Клиент Files API официального SDK. Единственное место, где импортируется @google/genai.
import { GoogleGenAI, type File as GeminiFile } from "@google/genai";

export type { GeminiFile };
export type GeminiFilesClient = Pick<GoogleGenAI["files"], "upload" | "get" | "delete">;
export const GEMINI_FILES_HTTP_OPTIONS = Object.freeze({ timeout: 30_000, retryOptions: { attempts: 1 } });

/** Работы при создании нет. */
export function createGeminiFilesClient(apiKey: string): GeminiFilesClient {
  return new GoogleGenAI({ apiKey, httpOptions: GEMINI_FILES_HTTP_OPTIONS }).files;
}
