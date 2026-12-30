import { forwardRef } from "react";
import Svg, { Circle, G, Line, Rect, Text as SvgText } from "react-native-svg";

import { THEME } from "@/shared/config/theme";
import { formatYen } from "@/shared/lib/money";
import type { ShareCardContent } from "@/shared/lib/share-card";

/** 出力サイズ（Instagram/X で切れにくい 4:5）。 */
export const SHARE_CARD_WIDTH = 1080;
export const SHARE_CARD_HEIGHT = 1350;

// シェア画像はアプリのテーマ設定に関係なく常にダーク（ブランドの見た目を揃える）。
const C = THEME.dark;
// 緑=減額のシグナル（§3）。浮く金額にだけ使う。
const SUCCESS = C.success;
const FONT = "Hiragino Sans";

interface Props {
  content: ShareCardContent;
  /** 画面上の表示幅。書き出しは常に 1080×1350。 */
  width: number;
}

/**
 * 見直し結果のシェア画像（react-native-svg）。ref の toDataURL で PNG にする。
 * ネイティブ追加なし（既存の react-native-svg のみ）＝ OTA で配れる。
 */
export const ShareCard = forwardRef<Svg, Props>(function ShareCard(
  { content, width },
  ref,
) {
  const height = (width * SHARE_CARD_HEIGHT) / SHARE_CARD_WIDTH;
  const hasAmount = content.yearly > 0;
  const listTop = 760;

  return (
    <Svg
      ref={ref}
      width={width}
      height={height}
      viewBox={`0 0 ${SHARE_CARD_WIDTH} ${SHARE_CARD_HEIGHT}`}
    >
      <Rect width={SHARE_CARD_WIDTH} height={SHARE_CARD_HEIGHT} fill={C.base} />
      <Rect
        x={60}
        y={60}
        width={960}
        height={1230}
        rx={48}
        fill={C.surface}
        stroke={C.border}
        strokeWidth={2}
      />

      <SvgText
        x={120}
        y={230}
        fill={C.textSecondary}
        fontSize={48}
        fontFamily={FONT}
      >
        {content.lead}
      </SvgText>

      {hasAmount && (
        <SvgText
          x={120}
          y={400}
          fill={SUCCESS}
          fontSize={content.yearly >= 1_000_000 ? 100 : 128}
          fontWeight="bold"
          fontFamily={FONT}
        >
          {`年 ${formatYen(content.yearly)}`}
        </SvgText>
      )}

      <SvgText
        x={120}
        y={hasAmount ? 500 : 400}
        fill={hasAmount ? C.textPrimary : SUCCESS}
        fontSize={hasAmount ? 52 : 72}
        fontWeight="bold"
        fontFamily={FONT}
      >
        {content.headline}
      </SvgText>

      {content.services.length > 0 && (
        <G>
          <Line
            x1={120}
            y1={listTop - 80}
            x2={960}
            y2={listTop - 80}
            stroke={C.border}
            strokeWidth={2}
          />
          {content.services.map((s, i) => (
            <G key={`${s.name}-${i}`}>
              <SvgText
                x={120}
                y={listTop + i * 96}
                fill={C.textPrimary}
                fontSize={44}
                fontFamily={FONT}
              >
                {s.name.length > 12 ? `${s.name.slice(0, 11)}…` : s.name}
              </SvgText>
              <SvgText
                x={960}
                y={listTop + i * 96}
                fill={C.textSecondary}
                fontSize={44}
                fontFamily={FONT}
                textAnchor="end"
              >
                {`${formatYen(s.monthly)}/月`}
              </SvgText>
            </G>
          ))}
        </G>
      )}

      {/* フッター: アプリ名だけ（URL は載せない。検索で辿れる名前を覚えてもらう） */}
      <Circle
        cx={150}
        cy={1180}
        r={30}
        fill="none"
        stroke={C.accent}
        strokeWidth={8}
      />
      <SvgText
        x={150}
        y={1193}
        fill={C.accent}
        fontSize={34}
        fontWeight="bold"
        fontFamily={FONT}
        textAnchor="middle"
      >
        ¥
      </SvgText>
      <SvgText
        x={204}
        y={1196}
        fill={C.textPrimary}
        fontSize={44}
        fontWeight="bold"
        fontFamily={FONT}
      >
        エンログ
      </SvgText>
      <SvgText
        x={960}
        y={1194}
        fill={C.textMuted}
        fontSize={30}
        fontFamily={FONT}
        textAnchor="end"
      >
        データは端末の中だけ
      </SvgText>
    </Svg>
  );
});
