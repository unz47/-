// 連続撮影で読み取った「保存前の支出」。画面に依存しない変換だけを置く。
import type { NewExpenseInput } from "@/entities/expense/model/expense-repo";
import type { ReceiptPrefill, ScannedReceipt } from "@/shared/ocr";

export interface ReceiptDraft {
  id: string;
  scan: ScannedReceipt;
  prefill: ReceiptPrefill;
}

/** 保存できる形にする。金額かカテゴリが決まらなければ null（一覧に残して入力を促す）。 */
export function draftToInput(
  { prefill }: ReceiptDraft,
  fallback: { date: string; categoryId?: string },
): NewExpenseInput | null {
  const categoryId = prefill.categoryId ?? fallback.categoryId;
  if (!prefill.amount || prefill.amount <= 0 || !categoryId) return null;
  return {
    date: prefill.date ?? fallback.date,
    amount: prefill.amount,
    categoryId,
    memo: prefill.memo,
    merchant: prefill.merchant,
    merchantKey: prefill.merchantKey,
    occurredAt: prefill.occurredAt,
  };
}

/** フォームで直した内容を反映する。本人が見て確定した値なので「要確認」は外す。 */
export function applyEdit(
  draft: ReceiptDraft,
  input: NewExpenseInput,
): ReceiptDraft {
  return {
    ...draft,
    prefill: {
      ...draft.prefill,
      date: input.date,
      amount: input.amount,
      categoryId: input.categoryId,
      memo: input.memo,
      merchant: input.merchant,
      merchantKey: input.merchantKey,
      occurredAt: input.occurredAt,
      uncertain: { amount: false, date: false, merchant: false },
    },
  };
}

/** 一覧の「要確認」に出す項目名。 */
export function uncertainLabels({ prefill }: ReceiptDraft): string[] {
  return [
    prefill.uncertain.amount && "金額",
    prefill.uncertain.date && "日付",
    prefill.uncertain.merchant && "店名",
    !prefill.categoryId && "カテゴリ",
  ].filter((v): v is string => !!v);
}
