// レシートOCR → 支出素案（§11.7 スパイクで確立した型）。
// ・日付/時刻行を先に確定し、金額候補から除外（年や時刻の誤検出を防ぐ）
// ・「合計」等のキーワード行と **y 座標が近い** ¥候補を金額に採用（お預り/お釣り/税の罠回避）
// ・各フィールドに信頼度を添える（低いものだけ UI で「要確認」にする）
import type { OcrLine, OcrResult, ParsedReceipt } from "./types";

// 最終支払額（税込）を指すラベル。"計" 単体は "小計"(税抜) に誤マッチするので入れない。
const TOTAL_KEYWORDS = [
  "合計",
  "お会計",
  "お支払",
  "ご請求",
  "総額",
  "お買上",
  "ご利用金額",
  "領収金額",
];
// 税抜・小計は最終支払額ではないので合計候補から除外する（§11.9: 税抜を拾う誤りを防ぐ）。
const TAX_EXCLUDED_KEYWORDS = ["小計", "税抜", "税抜き", "本体価格"];
// 税込が明示されている合計行を優先するためのヒント。
const TAX_INCLUDED_HINT = ["税込", "税込み"];
const STORE_BLOCKLIST = [
  ...TOTAL_KEYWORDS,
  "領収",
  "レシート",
  "TEL",
  "電話",
  "ポイント",
  "お預",
  "お釣",
  "おつり",
  "現金",
  "クレジット",
  "ありがとう",
  "いらっしゃいませ",
  "毎度",
  "ご来店",
  "登録番号",
  "責No",
  "担当",
  "〒",
];

const DATE_RE = /(20\d{2})[年/.\-]\s*(\d{1,2})[月/.\-]\s*(\d{1,2})/;
// 令和表記（R8.11.27 / 令和8年11月27日）と 2 桁年（26/11/27）。
const REIWA_RE =
  /(?:令和|R)\s*(\d{1,2})[年/.\-]\s*(\d{1,2})[月/.\-]\s*(\d{1,2})/;
const SHORT_DATE_RE = /(?<!\d)(\d{2})[/.](\d{1,2})[/.](\d{1,2})(?!\d)/;
const TIME_RE = /(\d{1,2}):(\d{2})/;
/** 同じ視覚行とみなす y 距離のしきい値（正規化座標）。 */
const SAME_ROW_DY = 0.02;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** 行から金額（円・整数）を取り出す。日付/時刻行は除外。 */
function yenOf(line: string): number | null {
  if (DATE_RE.test(line) || TIME_RE.test(line)) return null;
  const m = line.match(/[0-9][0-9,]{2,8}/); // 3桁以上
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function isDateOrTimeLine(line: string): boolean {
  return DATE_RE.test(line) || TIME_RE.test(line) || !!dateOf(line);
}

/** 照合用に空白を除き全角英数を半角へ（OCR は「合 計」のように字間を空けがち）。 */
function compact(text: string): string {
  return text
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) =>
      String.fromCharCode(c.charCodeAt(0) - 0xfee0),
    )
    .replace(/[\s　]/g, "");
}

/** 行から [年, 月, 日] を取り出す（西暦4桁 / 令和 / 2桁年）。 */
function dateOf(line: string): [number, number, number] | null {
  const t = compact(line);
  const full = t.match(DATE_RE);
  if (full) return [Number(full[1]), Number(full[2]), Number(full[3])];
  const r = t.match(REIWA_RE);
  if (r) return [2018 + Number(r[1]), Number(r[2]), Number(r[3])];
  // 2桁年は空白を詰めると時刻とくっつく（"26/11/02 08:15"）ので、空白を残した行で見る。
  const short = line.match(SHORT_DATE_RE);
  if (short)
    return [2000 + Number(short[1]), Number(short[2]), Number(short[3])];
  return null;
}

export function parseReceipt(result: OcrResult): ParsedReceipt {
  // Vision は原点左下＝y 降順で上→下。
  const lines = [...result.lines].sort((a, b) => b.y - a.y);
  const texts = lines.map((l) => l.text);

  // --- 日付・時刻（先に確定）---
  let occurredAt: string | undefined;
  let dateConfidence: number | undefined;
  const dateLine = lines.find((l) => dateOf(l.text));
  if (dateLine) {
    const [y, mo, da] = dateOf(dateLine.text)!;
    // 時刻は日付行か、その近くの別行から拾う。
    const timeLine =
      (TIME_RE.test(dateLine.text) ? dateLine : undefined) ??
      lines.find((l) => TIME_RE.test(l.text));
    const t = timeLine?.text.match(TIME_RE);
    occurredAt = t
      ? `${y}-${pad2(mo)}-${pad2(da)}T${pad2(Number(t[1]))}:${t[2]}:00`
      : `${y}-${pad2(mo)}-${pad2(da)}`;
    dateConfidence = dateLine.confidence;
  }

  // --- 金額（税込の合計を優先。税抜/小計は除外。同一行の¥候補をy座標で拾う）---
  let amount: number | undefined;
  let amountConfidence: number | undefined;
  let amountFromTotalLine = false;

  // 合計系の行から、税抜/小計を除外。税込が明示された行があればそれを優先する。
  const totalLines = lines.filter(
    (l) =>
      TOTAL_KEYWORDS.some((k) => compact(l.text).includes(k)) &&
      !TAX_EXCLUDED_KEYWORDS.some((s) => compact(l.text).includes(s)),
  );
  const taxIncluded = totalLines.filter((l) =>
    TAX_INCLUDED_HINT.some((h) => compact(l.text).includes(h)),
  );
  const candidates = taxIncluded.length ? taxIncluded : totalLines;

  // 下（レシート末尾）にある合計ほど最終支払額に近いので、末尾から探す。
  for (let i = candidates.length - 1; i >= 0; i--) {
    const kw = candidates[i];
    // ラベルと金額が同じ行に入っているケース（"合計 ¥1,683"）。
    const inline = yenOf(kw.text);
    if (inline !== null) {
      amount = inline;
      amountConfidence = kw.confidence;
      amountFromTotalLine = true;
      break;
    }
    // ラベルと金額が別行（左右）なケース。y 座標が近い ¥候補を採用。
    const sameRow = lines
      .map((l) => ({ line: l, v: yenOf(l.text), dy: Math.abs(l.y - kw.y) }))
      .filter((c) => c.v !== null && c.dy < SAME_ROW_DY)
      .sort((a, b) => a.dy - b.dy)[0];
    if (sameRow) {
      amount = sameRow.v!;
      amountConfidence = sameRow.line.confidence;
      amountFromTotalLine = true;
      break;
    }
  }

  // フォールバック: 合計行から取れなければ最大値。
  if (amount === undefined) {
    let best: { v: number; conf: number } | undefined;
    for (const l of lines) {
      const v = yenOf(l.text);
      if (v !== null && (!best || v > best.v)) best = { v, conf: l.confidence };
    }
    if (best) {
      amount = best.v;
      amountConfidence = best.conf;
    }
  }

  // --- 店名（上部の、金額/日付/ブロック語でない最初の意味ある行）---
  let merchant: string | undefined;
  let merchantConfidence: number | undefined;
  const head: OcrLine[] = lines.slice(0, 6);
  const store = head.find((l) => {
    const t = l.text.trim();
    return (
      t.length >= 2 &&
      yenOf(t) === null &&
      !isDateOrTimeLine(t) &&
      !STORE_BLOCKLIST.some((b) => compact(t).includes(b))
    );
  });
  if (store) {
    merchant = store.text.trim();
    merchantConfidence = store.confidence;
  }

  // 住所はレシート上で従業員名・電話・販促文言と混ざり誤爆が多いため OCR では取らない。
  // 位置情報が要るときは「店名 → CLGeocoder（OS経由）」で引く方針（将来 §11.5 C）。

  return {
    amount,
    amountConfidence,
    amountFromTotalLine,
    merchant,
    merchantConfidence,
    occurredAt,
    dateConfidence,
    rawLines: texts,
    layoutRows: toLayoutRows(lines),
  };
}

/** 支払額ではない数字が載る行（お預り・お釣り・小計・税など）。 */
const NON_TOTAL_ROW = [
  "お預",
  "お釣",
  "おつり",
  "釣銭",
  "小計",
  "税抜",
  "対象",
  "消費税",
  "内税",
  "ポイント",
  "残高",
];

/**
 * 同じ視覚行（y が近い）を左→右に並べて 1 行にしたテキスト（上→下）。
 * Vision は「合計」と「¥646」を別の観測として返すので、LLM にはレイアウトを戻して渡す。
 */
export function toLayoutRows(lines: OcrLine[]): string[] {
  const sorted = [...lines].sort((a, b) => b.y - a.y);
  const rows: OcrLine[][] = [];
  for (const l of sorted) {
    const cy = l.y + l.height / 2;
    const row = rows.find((r) => {
      const ref = r[0];
      const rcy = ref.y + ref.height / 2;
      return Math.abs(rcy - cy) < Math.max(ref.height, l.height) * 0.6;
    });
    if (row) row.push(l);
    else rows.push([l]);
  }
  return rows.map((r) =>
    r
      .sort((a, b) => a.x - b.x)
      .map((l) => l.text.trim())
      .join("  "),
  );
}

/** お預り・お釣り・小計など、支払額でない行にだけ現れる数字。 */
export function nonTotalNumbers(rows: string[]): Set<number> {
  const out = new Set<number>();
  for (const row of rows) {
    const c = compact(row);
    if (!NON_TOTAL_ROW.some((k) => c.includes(k))) continue;
    if (TOTAL_KEYWORDS.some((k) => c.includes(k))) continue;
    for (const m of row.matchAll(/\d{1,3}(?:,\d{3})+|\d+/g)) {
      out.add(Number(m[0].replace(/,/g, "")));
    }
  }
  return out;
}
