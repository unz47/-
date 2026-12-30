import { File, Paths } from "expo-file-system";
import { useRef, useState } from "react";
import {
  Alert,
  PixelRatio,
  Share,
  Switch,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import type Svg from "react-native-svg";

import { useThemeColors } from "@/shared/config/theme";
import { buildShareCardContent } from "@/shared/lib/share-card";
import type { ReviewSummary } from "@/shared/lib/sub-review";
import { Button } from "@/shared/ui/button";
import { Sheet } from "@/shared/ui/sheet";
import { SHARE_CARD_HEIGHT, SHARE_CARD_WIDTH, ShareCard } from "./share-card";

/**
 * 共有シートの「画像を保存」。v1.2.0 のバイナリには NSPhotoLibraryAddUsageDescription が無く、
 * 選ぶとアプリが落ちるため外す（expo-sharing は除外を指定できないので RN の Share を使う）。
 * 文言を入れたバイナリを出したら、この除外は消してよい。
 */
const SAVE_TO_PHOTOS = "com.apple.UIKit.activity.SaveToCameraRoll";

interface Props {
  visible: boolean;
  onClose: () => void;
  summary: ReviewSummary;
}

/**
 * svg → PNG（base64）。toDataURL はコールバック式なので Promise にする。
 * 指定サイズに画面倍率が掛かるので、割っておくと出力がちょうど 1080×1350 になる。
 */
function svgToPngBase64(svg: Svg): Promise<string> {
  const scale = PixelRatio.get();
  return new Promise((resolve) => {
    svg.toDataURL(resolve, {
      width: SHARE_CARD_WIDTH / scale,
      height: SHARE_CARD_HEIGHT / scale,
    });
  });
}

/**
 * 見直し結果を画像にしてシェアする。プレビューを見て、サービス名を載せるか選んでから共有シートへ。
 * 画像はキャッシュに一時保存し、送り先は iOS の共有シートでユーザーが選ぶ。
 */
export function ShareResultSheet({ visible, onClose, summary }: Props) {
  const colors = useThemeColors();
  const { width } = useWindowDimensions();
  const svgRef = useRef<Svg>(null);
  const [showNames, setShowNames] = useState(false);
  const [busy, setBusy] = useState(false);
  const content = buildShareCardContent(summary, { showNames });
  const previewWidth = Math.min(width - 40, 360);

  async function share() {
    const svg = svgRef.current;
    if (!svg) return;
    setBusy(true);
    try {
      const base64 = await svgToPngBase64(svg);
      // 毎回同じ名前で上書き（キャッシュに溜めない）
      const file = new File(Paths.cache, "enlog-review.png");
      file.write(base64, { encoding: "base64" });
      await Share.share(
        { url: file.uri },
        { excludedActivityTypes: [SAVE_TO_PHOTOS] },
      );
    } catch {
      Alert.alert("画像を作れませんでした", "もう一度お試しください。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      scrollable
      accessibilityLabel="見直し結果をシェア"
    >
      <View className="gap-4 pb-2">
        <Text className="text-lg font-bold text-text-primary">
          結果をシェア
        </Text>
        <View className="items-center">
          <View className="overflow-hidden rounded-2xl">
            <ShareCard ref={svgRef} content={content} width={previewWidth} />
          </View>
        </View>
        {summary.cancel.subs.length > 0 && (
          <View className="flex-row items-center justify-between">
            <View className="flex-1 pr-3">
              <Text className="text-sm text-text-primary">
                サービス名を入れる
              </Text>
              <Text className="text-xs text-text-muted">
                オフにすると金額だけの画像になります
              </Text>
            </View>
            <Switch
              value={showNames}
              onValueChange={setShowNames}
              trackColor={{ true: colors.accent, false: colors.border }}
              thumbColor={colors.surfaceRaised}
              accessibilityLabel="サービス名を入れる"
            />
          </View>
        )}
        <Button
          label={busy ? "画像を作成中…" : "画像をシェア"}
          onPress={share}
          disabled={busy}
        />
      </View>
    </Sheet>
  );
}
