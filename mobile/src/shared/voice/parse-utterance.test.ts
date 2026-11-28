import { describe, expect, it } from "vitest";

import { kanjiToNumber, parseUtterance } from "./parse-utterance";

const TODAY = new Date(2026, 10, 28); // 2026-11-28

describe("kanjiToNumber", () => {
  it.each([
    ["580", 580],
    ["千二百", 1200],
    ["三千五百", 3500],
    ["1万2千", 12000],
    ["一万", 10000],
    ["二十", 20],
    ["三十五万", 350000],
  ])("%s → %d", (src, n) => {
    expect(kanjiToNumber(src)).toBe(n);
  });

  it("数字以外が混ざれば null", () => {
    expect(kanjiToNumber("ランチ")).toBeNull();
  });
});

describe("parseUtterance", () => {
  it("昨日コンビニで580円", () => {
    expect(parseUtterance("昨日コンビニで580円", TODAY)).toEqual({
      amount: 580,
      date: "2026-11-27",
      merchant: "コンビニ",
    });
  });

  it("円なしの数字とメモ", () => {
    expect(parseUtterance("ランチ 1200", TODAY)).toEqual({
      amount: 1200,
      memo: "ランチ",
    });
  });

  it("漢数字の金額・月日・店・品目", () => {
    expect(
      parseUtterance("11月3日 ドラッグストアで三千二百円 洗剤", TODAY),
    ).toEqual({
      amount: 3200,
      date: "2026-11-03",
      merchant: "ドラッグストア",
      memo: "洗剤",
    });
  });

  it("未来の月日は去年とみなす", () => {
    expect(parseUtterance("12月25日 ケーキ 3000円", TODAY).date).toBe(
      "2025-12-25",
    );
  });

  it("N日前・おととい", () => {
    expect(parseUtterance("3日前 本 1,980円", TODAY).date).toBe("2026-11-25");
    expect(parseUtterance("おととい タクシー 2400円", TODAY).date).toBe(
      "2026-11-26",
    );
  });

  it("支払い手段の「〜で」は店にしない", () => {
    const r = parseUtterance("PayPayで 850円 カフェ", TODAY);
    expect(r.merchant).toBeUndefined();
    expect(r.amount).toBe(850);
    expect(r.memo).toBe("カフェ");
  });

  it("言い直しは最後の金額を採る・つなぎ言葉は落とす", () => {
    const r = parseUtterance("今日はスーパーで2000円、いや2300円使った", TODAY);
    expect(r.amount).toBe(2300);
    expect(r.date).toBe("2026-11-28");
    expect(r.merchant).toBe("スーパー");
    expect(r.memo).toBeUndefined();
  });

  it("¥表記", () => {
    expect(parseUtterance("¥1,500 映画", TODAY).amount).toBe(1500);
  });
});
