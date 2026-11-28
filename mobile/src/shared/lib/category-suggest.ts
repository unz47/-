// 支出カテゴリの自動選択（レシート/音声入力のプレフィル用）。端末内のデータだけで決める。
// 優先順: ①同じ店で過去に選んだカテゴリ（その人の分類が一番正しい）→ ②キーワード辞書（当たれば確実）
// → ③端末内 LLM の判断（辞書に無い店・品目の補完。実測で「ドラッグストア→その他」などの揺れがあるため最後）。
import type { Category, Expense } from "@/shared/db/types";

export type CategorySource = "history" | "llm" | "keyword";

export interface CategorySuggestion {
  categoryId: string;
  source: CategorySource;
}

/**
 * 既定カテゴリ名 → その店/品目らしいキーワード。ユーザーが同名カテゴリを持つときだけ効く
 * （名前を変えた・消したカテゴリには当てない）。店名・メモ・発話の本文に部分一致で当てる。
 */
const KEYWORDS: Record<string, string[]> = {
  食費: [
    "セブン",
    "ローソン",
    "ファミリーマート",
    "ファミマ",
    "ミニストップ",
    "デイリーヤマザキ",
    "コンビニ",
    "スーパー",
    "イオン",
    "西友",
    "ライフ",
    "マルエツ",
    "業務スーパー",
    "成城石井",
    "まいばすけっと",
    "オーケー",
    "マクドナルド",
    "マック",
    "モスバーガー",
    "ケンタッキー",
    "スターバックス",
    "スタバ",
    "ドトール",
    "タリーズ",
    "コメダ",
    "吉野家",
    "すき家",
    "松屋",
    "ガスト",
    "サイゼリヤ",
    "くら寿司",
    "スシロー",
    "ラーメン",
    "寿司",
    "弁当",
    "ランチ",
    "昼ご飯",
    "昼飯",
    "夕飯",
    "晩ご飯",
    "夜ご飯",
    "朝ご飯",
    "ご飯",
    "カフェ",
    "居酒屋",
    "飲み会",
    "ベーカリー",
    "パン",
    "レストラン",
    "食堂",
    "ウーバーイーツ",
    "uber eats",
    "出前館",
    "食料品",
    "食品",
  ],
  日用品: [
    "マツモトキヨシ",
    "マツキヨ",
    "ウエルシア",
    "スギ薬局",
    "ツルハ",
    "ココカラ",
    "サンドラッグ",
    "ドラッグ",
    "薬局",
    "ダイソー",
    "セリア",
    "キャンドゥ",
    "ニトリ",
    "無印良品",
    "無印",
    "ホームセンター",
    "カインズ",
    "コーナン",
    "ロフト",
    "東急ハンズ",
    "ハンズ",
    "日用品",
    "洗剤",
    "ティッシュ",
    "トイレットペーパー",
    "シャンプー",
  ],
  交通: [
    "jr",
    "駅",
    "鉄道",
    "電車",
    "地下鉄",
    "メトロ",
    "バス",
    "タクシー",
    "suica",
    "pasmo",
    "ガソリン",
    "eneos",
    "出光",
    "コスモ石油",
    "駐車場",
    "パーキング",
    "高速",
    "新幹線",
    "定期",
    "運賃",
    "乗車",
  ],
  娯楽: [
    "映画",
    "シネマ",
    "toho",
    "イオンシネマ",
    "カラオケ",
    "ゲーム",
    "書店",
    "本屋",
    "紀伊國屋",
    "tsutaya",
    "ブックオフ",
    "ライブ",
    "チケット",
    "遊園地",
    "ボウリング",
    "美術館",
    "博物館",
  ],
};

function norm(s: string): string {
  return s
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) =>
      String.fromCharCode(c.charCodeAt(0) - 0xfee0),
    )
    .toLowerCase();
}

/** 同じ店（merchantKey）で最も多く使われたカテゴリ。同数なら直近。 */
function fromHistory(
  key: string | undefined,
  history: Expense[],
  valid: Set<string>,
): string | undefined {
  if (!key) return undefined;
  const tally = new Map<string, { n: number; last: string }>();
  for (const e of history) {
    if (e.merchantKey !== key || !valid.has(e.categoryId)) continue;
    const t = tally.get(e.categoryId) ?? { n: 0, last: "" };
    t.n += 1;
    if (e.createdAt > t.last) t.last = e.createdAt;
    tally.set(e.categoryId, t);
  }
  let best: [string, { n: number; last: string }] | undefined;
  for (const entry of tally) {
    if (
      !best ||
      entry[1].n > best[1].n ||
      (entry[1].n === best[1].n && entry[1].last > best[1].last)
    ) {
      best = entry;
    }
  }
  return best?.[0];
}

export function suggestCategory(
  input: {
    merchantKey?: string;
    /** 店名・メモ・発話など、キーワードを探す本文 */
    text: string;
    /** 端末内 LLM が選んだカテゴリ名 */
    llmCategory?: string;
  },
  history: Expense[],
  categories: Category[],
): CategorySuggestion | undefined {
  const valid = new Set(categories.map((c) => c.id));

  const h = fromHistory(input.merchantKey, history, valid);
  if (h) return { categoryId: h, source: "history" };

  const text = norm(input.text);
  if (text) {
    for (const c of categories) {
      const words = KEYWORDS[c.name];
      if (words?.some((w) => text.includes(norm(w)))) {
        return { categoryId: c.id, source: "keyword" };
      }
    }
    // カテゴリ名そのものが本文にある（「交通費」「娯楽」など自作カテゴリも含む）
    const named = categories.find(
      (c) => c.name.length >= 2 && text.includes(norm(c.name)),
    );
    if (named) return { categoryId: named.id, source: "keyword" };
  }

  if (input.llmCategory) {
    const c = categories.find((x) => x.name === input.llmCategory?.trim());
    if (c) return { categoryId: c.id, source: "llm" };
  }
  return undefined;
}
