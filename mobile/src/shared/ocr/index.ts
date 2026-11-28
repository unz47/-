// レシートOCR の公開API（§11）。UI からはここだけ見る。
// 撮影（書類スキャナ / カメラ / アルバム）→ OCR(Vision) → 抽出（端末内 LLM or ヒューリスティック）
// → カテゴリ推定まで一気通貫。すべて端末内・外部送信なし（§10 / §11.9）。
import { format } from "date-fns";
import { File } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { Platform } from "react-native";

import type { Category, Expense } from "@/shared/db/types";
import { suggestCategory } from "@/shared/lib/category-suggest";
import { VisionOcr } from "../../../modules/vision-ocr";
import { merchantKey } from "./merchant";
import { mergeExtraction, type LlmExtraction } from "./merge";
import { parseReceipt } from "./parse";
import type { ExtractionTier, OcrLine, ParsedReceipt } from "./types";

export type {
  ExtractionTier,
  OcrLine,
  OcrResult,
  ParsedReceipt,
} from "./types";
export { parseReceipt } from "./parse";
export { merchantKey } from "./merchant";

/** 信頼度がこれ未満 or 値が無いフィールドは「要確認」にする。 */
const LOW_CONFIDENCE = 0.5;

/** レシート/音声から支出フォームに流し込む素案（＋「要確認」フラグ）。 */
export interface ReceiptPrefill {
  source: "receipt" | "voice";
  amount?: number;
  date?: string; // YYYY-MM-DD
  memo?: string;
  merchant?: string;
  merchantKey?: string;
  occurredAt?: string;
  categoryId?: string;
  /** 抽出に端末内 LLM を使ったか */
  tier?: ExtractionTier;
  /** 音声入力の書き起こし（確認表示用） */
  transcript?: string;
  uncertain: { amount: boolean; date: boolean; merchant: boolean };
}

/** カテゴリ推定に使う端末内データ。 */
export interface CaptureContext {
  categories: Category[];
  history: Expense[];
}

export type CaptureSource = "scanner" | "camera" | "library";

/** OCR が使えるか（iOS のネイティブビルドのみ true。Expo Go / Web では false）。 */
export function ocrAvailable(): boolean {
  return Platform.OS === "ios" && VisionOcr != null;
}

export type ScanOutcome =
  | { status: "ok"; receipt: ParsedReceipt; tier: ExtractionTier }
  | { status: "canceled" }
  | { status: "unavailable" }
  | { status: "error"; message: string };

/** 画像を取得（一時ファイルのパス列）。キャンセルは空配列。 */
async function capture(source: CaptureSource): Promise<string[]> {
  if (source === "scanner" && VisionOcr) {
    const caps = await VisionOcr.getCapabilities().catch(() => null);
    if (caps?.documentScanner) {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) throw new Error("カメラの利用が許可されていません");
      return (await VisionOcr.scanDocument()).paths;
    }
    source = "camera"; // スキャナ非対応（シミュレータ等）はカメラ1枚へ
  }
  if (source === "camera") {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error("カメラの利用が許可されていません");
    const shot = await ImagePicker.launchCameraAsync({
      quality: 0.9,
      allowsEditing: false,
      exif: false,
    });
    return shot.canceled ? [] : shot.assets.map((a) => a.uri);
  }
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    quality: 0.9,
    exif: false,
  });
  return picked.canceled ? [] : picked.assets.map((a) => a.uri);
}

/** 複数ページを1枚の縦長レシートとして並べる（2枚目以降は下へずらす）。 */
async function recognizePages(paths: string[]): Promise<OcrLine[]> {
  const lines: OcrLine[] = [];
  for (const [i, p] of paths.entries()) {
    const res = await VisionOcr!.recognizeText(p);
    for (const l of res.lines) lines.push({ ...l, y: l.y - i });
  }
  return lines;
}

/** 端末内 LLM による抽出（非対応・失敗は null＝ヒューリスティックのみ）。 */
export async function extractWithLlm(
  text: string,
  mode: "receipt" | "voice",
  categories: Category[],
): Promise<LlmExtraction | null> {
  if (!VisionOcr) return null;
  try {
    const caps = await VisionOcr.getCapabilities();
    if (!caps.onDeviceLLM) return null;
    return await VisionOcr.extractExpense(
      text,
      mode,
      categories.map((c) => c.name),
      format(new Date(), "yyyy-MM-dd"),
    );
  } catch {
    return null;
  }
}

/**
 * レシートを読み取る。scanner=書類スキャナ（既定・推奨）/ camera=写真1枚 / library=アルバムから。
 * 画像は OCR 後すぐ削除する（店名・金額・購入品が写るため端末内にも残さない）。
 */
export async function scanReceipt(
  source: CaptureSource = "scanner",
  categories: Category[] = [],
  /** 画像を受け取って解析を始めるとき（＝撮影/選択 UI が閉じた後）に呼ぶ。読み取り中表示用。 */
  onProcessing?: () => void,
): Promise<ScanOutcome> {
  if (!ocrAvailable() || !VisionOcr) return { status: "unavailable" };
  let paths: string[] = [];
  try {
    paths = await capture(source);
    if (paths.length === 0) return { status: "canceled" };
    onProcessing?.();
    const lines = await recognizePages(paths);
    if (lines.length === 0) {
      return {
        status: "error",
        message: "文字を読み取れませんでした。明るい場所で撮り直してください。",
      };
    }
    const heuristic = parseReceipt({ lines });
    const llm = await extractWithLlm(
      (heuristic.layoutRows ?? heuristic.rawLines).join("\n"),
      "receipt",
      categories,
    );
    return {
      status: "ok",
      receipt: mergeExtraction(heuristic, llm, new Date()),
      tier: llm ? "llm" : "heuristic",
    };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : String(e),
    };
  } finally {
    for (const p of paths) {
      try {
        new File(p).delete();
      } catch {
        // 削除失敗は結果に影響させない
      }
    }
  }
}

/** ParsedReceipt → フォーム用 ReceiptPrefill（カテゴリは店の履歴 → LLM → キーワードで推定）。 */
export function toPrefill(
  r: ParsedReceipt,
  ctx?: CaptureContext,
  tier?: ExtractionTier,
): ReceiptPrefill {
  const key = merchantKey(r.merchant);
  const suggestion = ctx
    ? suggestCategory(
        {
          merchantKey: key,
          text: [r.merchant, r.memo, ...r.rawLines.slice(0, 8)]
            .filter(Boolean)
            .join(" "),
          llmCategory: r.categoryName,
        },
        ctx.history,
        ctx.categories,
      )
    : undefined;
  return {
    source: "receipt",
    amount: r.amount,
    date: r.occurredAt?.slice(0, 10),
    memo: r.memo,
    merchant: r.merchant,
    merchantKey: key,
    occurredAt: r.occurredAt,
    categoryId: suggestion?.categoryId,
    tier,
    uncertain: {
      amount: r.amount == null || (r.amountConfidence ?? 0) < LOW_CONFIDENCE,
      date: r.occurredAt == null || (r.dateConfidence ?? 0) < LOW_CONFIDENCE,
      merchant:
        r.merchant == null || (r.merchantConfidence ?? 0) < LOW_CONFIDENCE,
    },
  };
}
