// 端末内 LLM（Foundation Models）の抽出結果と、ヒューリスティック（parse.ts）の結果を合わせる。
// LLM は文脈に強いが数字を作り話することがあるため、金額は「OCR 本文に実在する数字か」で裏取りする。
import { nonTotalNumbers } from "./parse";
import type { ParsedReceipt } from "./types";

/** ネイティブ extractExpense の戻り値（読めない項目は空文字 / 0）。 */
export interface LlmExtraction {
  total: number;
  merchant: string;
  date: string;
  time: string;
  category: string;
  memo: string;
}

/** 本文に現れる金額らしい数字（カンマ・全角を正規化）。 */
export function numbersInText(text: string): Set<number> {
  const half = text.replace(/[０-９]/g, (c) =>
    String.fromCharCode(c.charCodeAt(0) - 0xfee0),
  );
  const out = new Set<number>();
  for (const m of half.matchAll(/\d{1,3}(?:,\d{3})+|\d+/g)) {
    const n = Number(m[0].replace(/,/g, ""));
    if (Number.isFinite(n)) out.add(n);
  }
  return out;
}

const DATE_OK = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_OK = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** その時刻が本文に印字されているか（LLM は時刻が無いと 00:00 などを補うことがある）。 */
function timeInText(text: string, hour: string, minute: string): boolean {
  const h = Number(hour);
  const half = text.replace(/[０-９：]/g, (c) =>
    c === "：" ? ":" : String.fromCharCode(c.charCodeAt(0) - 0xfee0),
  );
  return new RegExp(`(^|\\D)0?${h}\\s*[:時]\\s*${minute}(\\D|$)`).test(half);
}

/** LLM の日付が妥当か（形式と、今日の前後1年以内）。 */
function plausibleDate(date: string, today: Date): boolean {
  const m = date.match(DATE_OK);
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (d.getMonth() !== Number(m[2]) - 1) return false; // 2/30 など
  const diff = Math.abs(d.getTime() - today.getTime()) / 86400000;
  return diff <= 366;
}

/** LLM 由来の値に付ける信頼度（「要確認」しきい値 0.5 より上＝確認不要扱い）。 */
const LLM_CONFIDENCE = 0.8;

/**
 * ヒューリスティック結果をベースに、LLM の結果で上書き・補完する。
 * - 金額: LLM の合計が OCR 本文に実在すれば採用。実在しなければヒューリスティックを優先し、要確認にする。
 * - 店名・日時: LLM が読めていれば採用（日付は妥当性チェック、時刻は本文に印字があるときだけ）。
 * - カテゴリ名・メモ: LLM のみ。
 */
export function mergeExtraction(
  base: ParsedReceipt,
  llm: LlmExtraction | null,
  today: Date,
): ParsedReceipt {
  if (!llm) return base;
  const out: ParsedReceipt = { ...base };
  const text = base.rawLines.join("\n");

  if (llm.total > 0) {
    const rows = base.layoutRows ?? base.rawLines;
    const inText = numbersInText(text).has(llm.total);
    // お預り・お釣り・小計などの行にしか無い数字は支払額ではない（LLM がよく取り違える）。
    const nonTotal = nonTotalNumbers(rows).has(llm.total);
    if (base.amountFromTotalLine && base.amount != null) {
      // 「合計」行から取れた金額は決定的に正しいので優先。LLM と一致すれば信頼度を上げるだけ。
      if (base.amount === llm.total) {
        out.amountConfidence = Math.max(
          LLM_CONFIDENCE,
          base.amountConfidence ?? 0,
        );
      }
    } else if (inText && !nonTotal) {
      out.amount = llm.total;
      out.amountConfidence = LLM_CONFIDENCE;
    } else if (base.amount == null) {
      out.amount = llm.total;
      out.amountConfidence = 0.3; // 本文に無い／支払額でない行の数字＝要確認
    }
  }

  const merchant = llm.merchant.trim();
  if (merchant.length >= 2) {
    out.merchant = merchant;
    out.merchantConfidence = LLM_CONFIDENCE;
  }

  if (plausibleDate(llm.date, today)) {
    const m = llm.time.match(TIME_OK);
    const t = m && timeInText(text, m[1], m[2]) ? m : null;
    out.occurredAt = t
      ? `${llm.date}T${t[1].padStart(2, "0")}:${t[2]}:00`
      : // 日付だけ読めたら、ヒューリスティックの時刻（同じ日なら）を残す
        base.occurredAt?.startsWith(llm.date)
        ? base.occurredAt
        : llm.date;
    out.dateConfidence = LLM_CONFIDENCE;
  }

  if (llm.category.trim()) out.categoryName = llm.category.trim();
  if (llm.memo.trim()) out.memo = llm.memo.trim();
  return out;
}
