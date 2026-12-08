import { describe, expect, it } from "vitest";

import familymart from "./fixtures/familymart-receipt.json";
import { mergeExtraction, numbersInText, type LlmExtraction } from "./merge";
import { parseReceipt, toLayoutRows } from "./parse";
import type { ParsedReceipt } from "./types";

const TODAY = new Date(2026, 10, 28);

const BASE: ParsedReceipt = {
  amount: 1560, // ヒューリスティックが小計を拾ってしまった想定
  amountConfidence: 0.4,
  merchant: "いらっしゃいませ",
  merchantConfidence: 0.6,
  occurredAt: "2026-11-27T12:03:00",
  dateConfidence: 0.9,
  rawLines: [
    "いらっしゃいませ",
    "zaim マート 渋谷店",
    "2026年11月27日(金) 12:03",
    "小計 ¥1,560",
    "合計 ¥1,683",
    "お預り ¥2,000",
  ],
};

function llm(over: Partial<LlmExtraction>): LlmExtraction {
  return {
    total: 1683,
    merchant: "zaim マート 渋谷店",
    date: "2026-11-27",
    time: "12:03",
    category: "食費",
    memo: "",
    ...over,
  };
}

describe("numbersInText", () => {
  it("カンマ・全角を正規化して拾う", () => {
    const s = numbersInText("合計 ¥１,６８３ 2,000");
    expect(s.has(1683)).toBe(true);
    expect(s.has(2000)).toBe(true);
  });
});

describe("mergeExtraction", () => {
  it("LLM なしならそのまま", () => {
    expect(mergeExtraction(BASE, null, TODAY)).toBe(BASE);
  });

  it("本文に実在する LLM の合計・店名・日時・カテゴリを採る", () => {
    const r = mergeExtraction(BASE, llm({}), TODAY);
    expect(r.amount).toBe(1683);
    expect(r.amountConfidence).toBeGreaterThanOrEqual(0.8);
    expect(r.merchant).toBe("zaim マート 渋谷店");
    expect(r.occurredAt).toBe("2026-11-27T12:03:00");
    expect(r.categoryName).toBe("食費");
  });

  it("本文に無い数字（作り話）は採らない", () => {
    const r = mergeExtraction(BASE, llm({ total: 9999 }), TODAY);
    expect(r.amount).toBe(1560);
  });

  it("ヒューリスティックが空なら本文外の数字でも入れて要確認", () => {
    const r = mergeExtraction(
      { ...BASE, amount: undefined },
      llm({ total: 9999 }),
      TODAY,
    );
    expect(r.amount).toBe(9999);
    expect(r.amountConfidence).toBeLessThan(0.5);
  });

  it("おかしな日付は無視し、時刻なしなら同日のヒューリスティック時刻を残す", () => {
    expect(
      mergeExtraction(BASE, llm({ date: "2019-01-01" }), TODAY).occurredAt,
    ).toBe(BASE.occurredAt);
    expect(
      mergeExtraction(BASE, llm({ date: "2026-02-30" }), TODAY).occurredAt,
    ).toBe(BASE.occurredAt);
    expect(mergeExtraction(BASE, llm({ time: "" }), TODAY).occurredAt).toBe(
      "2026-11-27T12:03:00",
    );
    expect(
      mergeExtraction(BASE, llm({ date: "2026-11-20", time: "" }), TODAY)
        .occurredAt,
    ).toBe("2026-11-20");
  });
});

// Mac の Vision で実際に OCR した行（テスト用に描いたコンビニのレシート）。
// 素のテキストで渡すと Foundation Models が「お預り ¥1,000」を合計と答えた（2026-11-28 実測）。

describe("時刻の作り話", () => {
  it("本文に無い時刻（00:00 など）は採らず、同日のヒューリスティック時刻を残す", () => {
    expect(
      mergeExtraction(BASE, llm({ time: "00:00" }), TODAY).occurredAt,
    ).toBe("2026-11-27T12:03:00");
    const noTime = { ...BASE, occurredAt: undefined, rawLines: ["合計 ¥1,683"] };
    expect(
      mergeExtraction(noTime, llm({ time: "00:00" }), TODAY).occurredAt,
    ).toBe("2026-11-27");
  });

  it("全角や「時」区切りの印字も本文の時刻として扱う", () => {
    const zenkaku = { ...BASE, rawLines: ["合計 ¥1,683", "１２：０３"] };
    expect(mergeExtraction(zenkaku, llm({}), TODAY).occurredAt).toBe(
      "2026-11-27T12:03:00",
    );
    const ji = { ...BASE, rawLines: ["合計 ¥1,683", "9時05分"] };
    expect(
      mergeExtraction(ji, llm({ time: "09:05" }), TODAY).occurredAt,
    ).toBe("2026-11-27T09:05:00");
  });
});

describe("実 OCR の回帰（お預りを合計と取り違えない）", () => {
  const base = parseReceipt(familymart);

  it("同じ視覚行を横に並べ直す", () => {
    const rows = toLayoutRows(familymart.lines);
    expect(rows).toContain("合計  ¥646");
    expect(rows).toContain("お預り  ¥1,000");
  });

  it("ヒューリスティックは合計行から 646 を取る", () => {
    expect(base.amount).toBe(646);
    expect(base.amountFromTotalLine).toBe(true);
    expect(base.merchant).toBe("ファミリーマート新宿三丁目店");
    expect(base.occurredAt).toBe("2026-11-27T12:34:00");
  });

  it("LLM がお預りを答えても合計行の金額を守る", () => {
    const r = mergeExtraction(base, llm({ total: 1000 }), TODAY);
    expect(r.amount).toBe(646);
  });

  it("合計行が取れていないときも、お預り・お釣り・小計の数字は採らない", () => {
    const noTotal = {
      ...base,
      amount: 1000,
      amountFromTotalLine: false,
      amountConfidence: 0.4,
    };
    expect(mergeExtraction(noTotal, llm({ total: 1000 }), TODAY).amount).toBe(
      1000,
    );
    expect(
      mergeExtraction(noTotal, llm({ total: 1000 }), TODAY).amountConfidence,
    ).toBe(0.4);
    expect(mergeExtraction(noTotal, llm({ total: 646 }), TODAY).amount).toBe(
      646,
    );
  });
});
