import { describe, expect, it } from "vitest";

import type { Category, Expense } from "@/shared/db/types";
import { suggestCategory } from "./category-suggest";

const CATS: Category[] = [
  { id: "food", name: "食費", color: "#000", isDefault: true, order: 0 },
  { id: "daily", name: "日用品", color: "#000", isDefault: true, order: 1 },
  { id: "transport", name: "交通", color: "#000", isDefault: true, order: 2 },
  { id: "hobby", name: "趣味", color: "#000", isDefault: false, order: 3 },
];

function exp(over: Partial<Expense>): Expense {
  return {
    id: Math.random().toString(),
    date: "2026-11-01",
    amount: 500,
    categoryId: "food",
    createdAt: "2026-11-01T00:00:00Z",
    ...over,
  };
}

describe("suggestCategory", () => {
  it("同じ店の過去の分類が最優先（最多・同数なら直近）", () => {
    const history = [
      exp({
        merchantKey: "セブンイレブン",
        categoryId: "daily",
        createdAt: "2026-10-01T00:00:00Z",
      }),
      exp({
        merchantKey: "セブンイレブン",
        categoryId: "daily",
        createdAt: "2026-10-02T00:00:00Z",
      }),
      exp({
        merchantKey: "セブンイレブン",
        categoryId: "food",
        createdAt: "2026-11-01T00:00:00Z",
      }),
    ];
    expect(
      suggestCategory(
        {
          merchantKey: "セブンイレブン",
          text: "セブンイレブン",
          llmCategory: "食費",
        },
        history,
        CATS,
      ),
    ).toEqual({ categoryId: "daily", source: "history" });
  });

  it("履歴がなければ LLM のカテゴリ（一覧にある名前だけ）", () => {
    expect(
      suggestCategory({ text: "なにか", llmCategory: "交通" }, [], CATS),
    ).toEqual({ categoryId: "transport", source: "llm" });
    expect(
      suggestCategory({ text: "なにか", llmCategory: "存在しない" }, [], CATS),
    ).toBeUndefined();
  });

  it("キーワード辞書（全角・大文字も吸収）", () => {
    expect(
      suggestCategory({ text: "ＪＲ東日本 新宿駅" }, [], CATS)?.categoryId,
    ).toBe("transport");
    expect(
      suggestCategory({ text: "マツモトキヨシ" }, [], CATS)?.categoryId,
    ).toBe("daily");
  });

  it("ユーザーが持たないカテゴリの辞書は使わず、自作カテゴリ名の一致は拾う", () => {
    expect(suggestCategory({ text: "映画館" }, [], CATS)).toBeUndefined();
    expect(suggestCategory({ text: "趣味の道具" }, [], CATS)?.categoryId).toBe(
      "hobby",
    );
  });

  it("削除済みカテゴリの履歴は無視", () => {
    const history = [exp({ merchantKey: "a店", categoryId: "deleted" })];
    expect(
      suggestCategory({ merchantKey: "a店", text: "" }, history, CATS),
    ).toBeUndefined();
  });

  it("キーワードが当たれば LLM の判断より優先（ドラッグストア→日用品）", () => {
    expect(
      suggestCategory(
        { text: "ドラッグストアで洗剤", llmCategory: "交通" },
        [],
        CATS,
      ),
    ).toEqual({ categoryId: "daily", source: "keyword" });
  });
});
