import { describe, expect, it } from "vitest";

import {
  applyEdit,
  draftToInput,
  uncertainLabels,
  type ReceiptDraft,
} from "./draft";

const FALLBACK = { date: "2026-12-26", categoryId: "food" };

function draft(over: Partial<ReceiptDraft["prefill"]>): ReceiptDraft {
  return {
    id: "d1",
    scan: { pages: [[]], receipt: { rawLines: [] }, tier: "heuristic" },
    prefill: {
      source: "receipt",
      uncertain: { amount: false, date: false, merchant: false },
      ...over,
    },
  };
}

describe("draftToInput", () => {
  it("読めなかった日付とカテゴリは既定値で補う", () => {
    expect(draftToInput(draft({ amount: 500 }), FALLBACK)).toMatchObject({
      amount: 500,
      date: "2026-12-26",
      categoryId: "food",
    });
  });

  it("金額が無い・0円・カテゴリが決まらないものは保存しない", () => {
    expect(draftToInput(draft({}), FALLBACK)).toBeNull();
    expect(draftToInput(draft({ amount: 0 }), FALLBACK)).toBeNull();
    expect(
      draftToInput(draft({ amount: 500 }), { date: "2026-12-26" }),
    ).toBeNull();
  });
});

describe("applyEdit", () => {
  it("直した値を保存に使い、要確認を外す", () => {
    const before = draft({
      uncertain: { amount: true, date: true, merchant: true },
    });
    expect(uncertainLabels(before)).toEqual([
      "金額",
      "日付",
      "店名",
      "カテゴリ",
    ]);
    const input = { date: "2026-12-24", amount: 1200, categoryId: "fun" };
    const after = applyEdit(before, input);
    expect(uncertainLabels(after)).toEqual([]);
    expect(draftToInput(after, FALLBACK)).toMatchObject(input);
  });
});
