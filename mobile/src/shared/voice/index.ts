// 音声入力の公開API。書き起こし（端末内認識）→ 支出の素案。端末内 LLM があれば併用する。
import { format } from "date-fns";

import { suggestCategory } from "@/shared/lib/category-suggest";
import {
  extractWithLlm,
  merchantKey,
  type CaptureContext,
  type ReceiptPrefill,
} from "@/shared/ocr";
import { numbersInText } from "@/shared/ocr/merge";
import { SpeechInput } from "../../../modules/speech-input";
import { parseUtterance } from "./parse-utterance";

export { parseUtterance } from "./parse-utterance";

/** 端末内の音声認識が使えるか（非対応ならテキスト入力＝キーボードの音声入力で代替）。 */
export function speechAvailable(): boolean {
  try {
    return SpeechInput?.isAvailable() ?? false;
  } catch {
    return false;
  }
}

/**
 * 話した内容 → フォームの素案。金額・日付・店・メモはルール（決定的）で取り、端末内 LLM はカテゴリ判断にだけ使う。
 * 実測で LLM は話し言葉の「おととい」を取り違えたり、「ランチ」「タクシー」を店名にしたり、
 * 言っていない店名（「映画館」）を補ったりしたため（2026-11-28, Mac の Foundation Models で検証）。
 */
export async function interpretUtterance(
  transcript: string,
  ctx: CaptureContext,
): Promise<ReceiptPrefill> {
  const today = new Date();
  const h = parseUtterance(transcript, today);
  const llm = await extractWithLlm(transcript, "voice", ctx.categories);

  let amount = h.amount;
  if (
    amount == null &&
    llm &&
    llm.total > 0 &&
    numbersInText(transcript).has(llm.total)
  ) {
    amount = llm.total;
  }
  const merchant = h.merchant;
  const date = h.date ?? format(today, "yyyy-MM-dd");
  const memo = h.memo;
  const key = merchantKey(merchant);
  const suggestion = suggestCategory(
    { merchantKey: key, text: transcript, llmCategory: llm?.category },
    ctx.history,
    ctx.categories,
  );

  return {
    source: "voice",
    amount,
    date,
    memo,
    merchant,
    merchantKey: key,
    categoryId: suggestion?.categoryId,
    tier: llm ? "llm" : "heuristic",
    transcript,
    uncertain: { amount: amount == null, date: false, merchant: false },
  };
}
