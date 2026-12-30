import { describe, expect, it } from "vitest";

import { groupPages, stackPages } from "./group-pages";
import { parseReceipt } from "./parse";
import type { OcrLine } from "./types";

function page(...texts: string[]): OcrLine[] {
  return texts.map((text, i) => ({
    text,
    confidence: 0.9,
    x: 0.1,
    y: 0.9 - i * 0.1,
    width: 0.5,
    height: 0.03,
  }));
}

const A = page("カフェA", "2026/12/20 10:00", "合計 ¥500");
const B = page("スーパーB", "2026/12/21 18:00", "合計 ¥2,300");

describe("groupPages", () => {
  it("合計まで揃ったページは1枚ずつ別のレシートにする", () => {
    expect(groupPages([A, B])).toEqual([[A], [B]]);
  });

  it("上半分（日付あり・合計なし）と下半分（日付なし・合計あり）は1枚にまとめる", () => {
    const head = page("スーパーB", "2026/12/21 18:00", "牛乳 ¥250");
    const tail = page("食パン ¥180", "合計 ¥430");
    expect(groupPages([head, tail, A])).toEqual([[head, tail], [A]]);
  });

  it("合計が読めなくても、次のページに日付があれば別のレシートにする", () => {
    const faded = page("スーパーB", "2026/12/21 18:00", "牛乳 ¥250");
    expect(groupPages([faded, A])).toEqual([[faded], [A]]);
  });

  it("日付が読めなくても、前のページに合計があれば別のレシートにする", () => {
    const noDate = page("スーパーB", "合計 ¥430");
    expect(groupPages([A, noDate])).toEqual([[A], [noDate]]);
  });

  it("続きと判定したページは前のレシートにまとめる", () => {
    expect(groupPages([A, B, A], (_, next) => next.amount === 2300)).toEqual([
      [A, B],
      [A],
    ]);
  });

  it("文字の無いページは捨てず、前後ともつなげない", () => {
    expect(groupPages([A, [], B], () => true)).toEqual([[A], [[]], [B]]);
  });
});

describe("stackPages", () => {
  it("2ページ目を下に並べ、店名は1枚目・合計は2枚目から取れる", () => {
    const head = page("スーパーB", "2026/12/21 18:00", "牛乳 ¥250");
    const tail = page("食パン ¥180", "合計 ¥430");
    const r = parseReceipt({ lines: stackPages([head, tail]) });
    expect(r.merchant).toBe("スーパーB");
    expect(r.amount).toBe(430);
  });
});
