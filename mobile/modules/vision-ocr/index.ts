// JS から見たローカルネイティブモジュール VisionOcr。
// dev build（expo run:ios）でのみ存在。Expo Go / Web では null（呼び出し側で握り潰す）。
import { requireOptionalNativeModule } from "expo-modules-core";

import type { LlmExtraction } from "../../src/shared/ocr/merge";

export interface VisionOcrLine {
  text: string;
  confidence: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VisionOcrNativeModule {
  /** 端末内LLM（Foundation Models, iOS 26+）と書類スキャナの対応可否。 */
  getCapabilities(): Promise<{ onDeviceLLM: boolean; documentScanner: boolean }>;
  /** VisionKit の書類スキャナを開く。撮影ページの一時 JPEG パス（キャンセルは空配列）。 */
  scanDocument(): Promise<{ paths: string[] }>;
  /** 画像（パス）を必要なら台形補正 → Apple Vision で OCR。 */
  recognizeText(path: string): Promise<{ lines: VisionOcrLine[] }>;
  /** 端末内 LLM で支出を構造化抽出（非対応機は reject）。 */
  extractExpense(
    text: string,
    mode: "receipt" | "voice",
    categories: string[],
    today: string,
  ): Promise<LlmExtraction>;
}

export const VisionOcr =
  requireOptionalNativeModule<VisionOcrNativeModule>("VisionOcr");
