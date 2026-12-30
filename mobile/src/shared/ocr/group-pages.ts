// 連続撮影したページ列を「レシート1枚ごと」に分ける（§12.13）。
// 1ページ=1レシートが基本。長いレシートを分けて撮ったときだけ、続きのページを前とまとめる。
import { parseReceipt } from "./parse";
import type { OcrLine, ParsedReceipt } from "./types";

/** 複数ページを1枚の縦長レシートとして並べる（2枚目以降は下へずらす）。 */
export function stackPages(pages: OcrLine[][]): OcrLine[] {
  return pages.flatMap((lines, i) => lines.map((l) => ({ ...l, y: l.y - i })));
}

/**
 * next が prev と同じレシートの続きか（どちらもページ単体のヒューリスティック解析結果）。
 * つなげすぎると支出が1件消えて気づきにくいので、2枚が補い合うときだけ true にする
 * （前=日付あり・合計なし、次=日付なし・合計あり）。外れは一覧の「上のレシートとつなげる」で直せる。
 */
export function isContinuation(
  prev: ParsedReceipt,
  next: ParsedReceipt,
): boolean {
  const prevIsHead = !!prev.occurredAt && !prev.amountFromTotalLine;
  const nextIsTail = !next.occurredAt && !!next.amountFromTotalLine;
  return prevIsHead && nextIsTail;
}

/** 撮影順のページをレシート単位にまとめる。文字の無いページは前後とつなげず単独で残す。 */
export function groupPages(
  pages: OcrLine[][],
  continues: typeof isContinuation = isContinuation,
): OcrLine[][][] {
  const groups: OcrLine[][][] = [];
  let prev: ParsedReceipt | null = null;
  for (const lines of pages) {
    const parsed: ParsedReceipt | null =
      lines.length > 0 ? parseReceipt({ lines }) : null;
    if (prev && parsed && continues(prev, parsed)) {
      groups[groups.length - 1].push(lines);
    } else {
      groups.push([lines]);
    }
    prev = parsed;
  }
  return groups;
}
