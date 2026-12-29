// 連続撮影したページ列を「レシート1枚ごと」に分ける（§12.13）。
// 1ページ=1レシートが基本。長いレシートを分けて撮ったときだけ、続きのページを前とまとめる。
import { parseReceipt } from "./parse";
import type { OcrLine, ParsedReceipt } from "./types";

/** 複数ページを1枚の縦長レシートとして並べる（2枚目以降は下へずらす）。 */
export function stackPages(pages: OcrLine[][]): OcrLine[] {
  return pages.flatMap((lines, i) => lines.map((l) => ({ ...l, y: l.y - i })));
}

/** next が prev と同じレシートの続きか（どちらもページ単体のヒューリスティック解析結果）。 */
export function isContinuation(
  prev: ParsedReceipt,
  next: ParsedReceipt,
): boolean {
  // TODO(human): 長いレシートの続きと判断する条件を書く（今は常に別レシート扱い）
  return false;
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
