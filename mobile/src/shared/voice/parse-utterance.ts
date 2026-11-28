// 支出の音声入力（話し言葉）→ 支出の素案。端末内 LLM が使えない端末向けのヒューリスティック。
// 例: 「昨日コンビニで580円」「ランチ 1200円」「11月3日 ドラッグストアで三千二百円 洗剤」
import { format, subDays } from "date-fns";

export interface ParsedUtterance {
  amount?: number;
  date?: string; // YYYY-MM-DD
  merchant?: string;
  memo?: string;
}

const KANJI_DIGIT: Record<string, number> = {
  〇: 0,
  零: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
const KANJI_UNIT: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

/** 漢数字（算用数字との混在も可: "1万2千", "三千五百"）→ 数値。解釈できなければ null。 */
export function kanjiToNumber(src: string): number | null {
  let total = 0; // 万で確定した分
  let section = 0; // 万未満の累計
  let digits = ""; // 直前の数字列（算用 or 漢数字1桁）
  const flushDigits = () => {
    const n = digits === "" ? null : Number(digits);
    digits = "";
    return n;
  };
  for (const ch of src) {
    if (/[0-9]/.test(ch)) digits += ch;
    else if (ch in KANJI_DIGIT) digits += String(KANJI_DIGIT[ch]);
    else if (ch in KANJI_UNIT) {
      const n = flushDigits();
      section += (n ?? 1) * KANJI_UNIT[ch];
    } else if (ch === "万") {
      const n = flushDigits();
      total += (section + (n ?? 0) || 1) * 10000;
      section = 0;
    } else return null;
  }
  const rest = flushDigits() ?? 0;
  const value = total + section + rest;
  return value > 0 ? value : null;
}

function toHalf(s: string): string {
  return s
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，、]/g, (c) => (c === "，" ? "," : "、"))
    .replace(/　/g, " ");
}

const NUM = "[0-9０-９,〇零一二三四五六七八九十百千万]+";
const AMOUNT_RE = new RegExp(
  `(?:¥|￥)\\s*(${NUM})|(${NUM})\\s*(?:円|えん)`,
  "g",
);

/** 支払い手段など、店名ではない「〜で」。 */
const NOT_MERCHANT = [
  "現金",
  "カード",
  "クレカ",
  "クレジット",
  "paypay",
  "ペイペイ",
  "スイカ",
  "suica",
  "電子マネー",
  "楽天ペイ",
  "ポイント",
  "アプリ",
  "ネット",
  "通販",
];

const DATE_WORDS: { re: RegExp; days: number }[] = [
  { re: /一昨日|おととい|おとつい/, days: 2 },
  { re: /昨日|きのう/, days: 1 },
  { re: /今日|きょう|本日/, days: 0 },
];

export function parseUtterance(raw: string, today: Date): ParsedUtterance {
  let text = toHalf(raw).trim();
  const out: ParsedUtterance = {};

  // --- 日付 ---
  const md = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  const ago = text.match(/(\d+|[一二三四五六七八九十]+)\s*日前/);
  if (md) {
    const m = Number(md[1]);
    const d = Number(md[2]);
    let date = new Date(today.getFullYear(), m - 1, d);
    if (date.getTime() > today.getTime() + 86400000) {
      date = new Date(today.getFullYear() - 1, m - 1, d); // 未来日付は去年とみなす
    }
    if (date.getMonth() === m - 1) out.date = format(date, "yyyy-MM-dd");
    text = text.replace(md[0], " ");
  } else if (ago) {
    const n = /\d/.test(ago[1]) ? Number(ago[1]) : kanjiToNumber(ago[1]);
    if (n != null && n <= 60)
      out.date = format(subDays(today, n), "yyyy-MM-dd");
    text = text.replace(ago[0], " ");
  } else {
    for (const w of DATE_WORDS) {
      const m = text.match(w.re);
      if (m) {
        out.date = format(subDays(today, w.days), "yyyy-MM-dd");
        text = text.replace(m[0], " ");
        break;
      }
    }
  }

  // --- 金額（「円」付き or ¥。複数あれば最後のもの＝合計の言い直しが多い）---
  let last: { value: number; match: string } | undefined;
  for (const m of text.matchAll(AMOUNT_RE)) {
    const numStr = (m[1] ?? m[2] ?? "").replace(/,/g, "");
    const v = /^[0-9]+$/.test(numStr) ? Number(numStr) : kanjiToNumber(numStr);
    if (v != null && v > 0) last = { value: v, match: m[0] };
  }
  if (last) {
    out.amount = last.value;
    // 言い直し前の金額もメモに残さない
    text = text
      .replace(AMOUNT_RE, " ")
      .replace(/(いや|じゃなくて|ではなく)/g, " ");
  } else {
    // 「円」なしの数字だけ（「ランチ 1200」）。3桁以上の最後の数字を金額とみなす。
    const nums = [...text.matchAll(/\d{3,7}/g)];
    const n = nums.at(-1);
    if (n) {
      out.amount = Number(n[0]);
      text = text.replace(n[0], " ");
    }
  }

  // --- 店（「〜で」）---
  const shop = text.match(/([^\s、。,]{2,20}?)\s*で(?![きすし])/);
  if (shop) {
    const name = shop[1].replace(/^(の|は|に)/, "");
    const lower = name.toLowerCase();
    if (!NOT_MERCHANT.some((w) => lower.includes(w))) {
      out.merchant = name;
    }
    text = text.replace(shop[0], " ");
  }

  // --- 残りはメモ（助詞・つなぎ言葉を落とす）---
  const memo = text
    .replace(
      /(使った|払った|買った|支払った|払いました|使いました|買いました|です|でした|かかった)/g,
      " ",
    )
    .replace(/(^|\s)(を|に|の|で|と|は|が|、|。)(?=\s|$)/g, " ")
    .replace(/[、。,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (memo.length > 0) out.memo = memo;

  return out;
}
