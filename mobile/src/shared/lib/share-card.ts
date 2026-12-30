// 見直し結果のシェア画像に「何を載せるか」を決める純ロジック。
// 画像はユーザーが共有ボタンを押したときだけ作られ、送り先もユーザーが選ぶ（アプリから外部送信はしない）。
// 金額は円・整数のまま渡し、整形は描画側（formatYen）で行う。
import { monthlyEquivalent } from "./aggregate";
import { formatYen } from "./money";
import type { ReviewSummary } from "./sub-review";

export interface ShareCardService {
  name: string;
  monthly: number;
}

export interface ShareCardContent {
  /** 小見出し（例: 「サブスクを見直したら」） */
  lead: string;
  /** 主役の金額（年額）。0 なら金額は出さず headline だけ大きく出す */
  yearly: number;
  /** 主役の下の1行（例: 「5年で ¥106,300 浮きそう」） */
  headline: string;
  /** 解約候補として載せるサービス。空なら一覧を描かない */
  services: ShareCardService[];
}

export interface ShareCardOptions {
  /** サービス名を載せるか（シート上のスイッチ） */
  showNames: boolean;
}

/** 画像に載るサービスの最大数（縦 1350px に収まる行数）。 */
export const SHARE_CARD_MAX_SERVICES = 4;

/** 金額の高い順。載せきれない分は最後の1行「ほかN件」に合算する（金額の合計を合わせるため）。 */
function toServices(summary: ReviewSummary): ShareCardService[] {
  const all = summary.cancel.subs
    .map((s) => ({ name: s.serviceName, monthly: monthlyEquivalent(s) }))
    .sort((a, b) => b.monthly - a.monthly);
  if (all.length <= SHARE_CARD_MAX_SERVICES) return all;
  const shown = all.slice(0, SHARE_CARD_MAX_SERVICES - 1);
  const rest = all.slice(shown.length);
  return [
    ...shown,
    {
      name: `ほか${rest.length}件`,
      monthly: rest.reduce((sum, s) => sum + s.monthly, 0),
    },
  ];
}

export function buildShareCardContent(
  summary: ReviewSummary,
  opts: ShareCardOptions,
): ShareCardContent {
  const { cancel, maybe, unreviewed } = summary;
  const lead = "サブスクを見直したら";
  if (cancel.subs.length === 0) {
    // 「全部必要」と言い切るのは、迷い・未見直しが残っていないときだけ。
    const allKept = maybe.subs.length === 0 && unreviewed.length === 0;
    return {
      lead,
      yearly: 0,
      headline: allKept ? "全部ちゃんと必要だった" : "いまやめるものはなし",
      services: [],
    };
  }
  return {
    lead,
    yearly: cancel.yearly,
    headline:
      cancel.yearly > 0
        ? `5年で ${formatYen(cancel.yearly * 5)} 浮きそう`
        : `${cancel.subs.length}件が解約候補に`,
    services: opts.showNames ? toServices(summary) : [],
  };
}
