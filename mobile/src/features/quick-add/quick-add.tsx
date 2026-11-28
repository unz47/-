import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  Text,
  View,
} from "react-native";

import { useCategories } from "@/entities/category/model/use-categories";
import { useExpenses } from "@/entities/expense/model/use-expenses";
import { AddExpenseForm } from "@/features/add-expense/add-expense-form";
import { VoiceInputSheet } from "@/features/voice-input/voice-input-sheet";
import { useThemeColors } from "@/shared/config/theme";
import { cn } from "@/shared/lib/cn";
import { hapticLight } from "@/shared/lib/haptics";
import {
  ocrAvailable,
  scanReceipt,
  toPrefill,
  type CaptureSource,
  type ReceiptPrefill,
} from "@/shared/ocr";
import { ActionSheet } from "@/shared/ui/action-sheet";
import { Card } from "@/shared/ui/card";

// シートを閉じてから次のシートを開く（モーダル多段の競合回避）。
const AFTER_CLOSE_MS = 250;

/**
 * 支出の記録入口。レシート（書類スキャナ）を主役に、音声・写真・手入力を並べる。
 * layout="home": ホームのカード / layout="fab": 支出タブ右下のボタン群。
 * 新規追加のフォーム・音声シート・読み取り中表示までここで持つ（画面側は置くだけ）。
 */
export function QuickAdd({ layout }: { layout: "home" | "fab" }) {
  const colors = useThemeColors();
  const categories = useCategories();
  const history = useExpenses();
  const [scanning, setScanning] = useState(false);
  const [prefill, setPrefill] = useState<ReceiptPrefill | null>(null);
  const [seq, setSeq] = useState(0);
  const [manual, setManual] = useState(false);
  const [voice, setVoice] = useState(false);
  const [voiceKey, setVoiceKey] = useState(0);
  const [chooser, setChooser] = useState(false);
  const canScan = ocrAvailable();
  const context = { categories, history };

  // 撮影/選択の UI を閉じてから「読み取り中」を出す（先に Modal を出すとピッカーが表示できない）。
  const [busy, setBusy] = useState(false);
  async function scan(source: CaptureSource) {
    if (busy) return;
    hapticLight();
    setBusy(true);
    try {
      const out = await scanReceipt(source, categories, () =>
        setScanning(true),
      );
      if (out.status === "ok") {
        setPrefill(toPrefill(out.receipt, context, out.tier));
        setSeq((n) => n + 1);
      } else if (out.status === "error") {
        Alert.alert("読み取りできませんでした", out.message);
      }
      // canceled / unavailable は無言
    } finally {
      setScanning(false);
      setBusy(false);
    }
  }

  function openVoice() {
    setVoiceKey((k) => k + 1);
    setVoice(true);
  }

  function closeForm() {
    setManual(false);
    setPrefill(null);
  }

  // 確認フォームからの「撮り直し / 話し直す」
  function redo() {
    const wasVoice = prefill?.source === "voice";
    closeForm();
    setTimeout(
      () => (wasVoice ? openVoice() : scan("scanner")),
      AFTER_CLOSE_MS,
    );
  }

  const sheets = (
    <>
      <Modal visible={scanning} transparent animationType="fade">
        <View className="flex-1 items-center justify-center bg-black/40">
          <View className="items-center gap-3 rounded-2xl bg-surface px-8 py-6">
            <ActivityIndicator color={colors.accent} />
            <Text className="text-sm text-text-primary">
              レシートを読み取り中…
            </Text>
            <Text className="text-[11px] text-text-muted">
              端末内で処理しています
            </Text>
          </View>
        </View>
      </Modal>

      <VoiceInputSheet
        key={voiceKey}
        visible={voice}
        onClose={() => setVoice(false)}
        context={context}
        onDone={(p) => {
          setVoice(false);
          setTimeout(() => {
            setPrefill(p);
            setSeq((n) => n + 1);
          }, AFTER_CLOSE_MS);
        }}
      />

      <ActionSheet
        visible={chooser}
        onClose={() => setChooser(false)}
        title="レシートを読み取る"
        options={[
          {
            label: "スキャンする（おすすめ）",
            icon: "scan-outline",
            onPress: () => scan("scanner"),
          },
          {
            label: "写真から選ぶ",
            icon: "images-outline",
            onPress: () => scan("library"),
          },
        ]}
      />

      <AddExpenseForm
        key={prefill ? `prefill-${seq}` : "manual"}
        visible={manual || !!prefill}
        prefill={prefill ?? undefined}
        onRescan={prefill ? redo : undefined}
        onClose={closeForm}
      />
    </>
  );

  if (layout === "fab") {
    return (
      <>
        <View className="absolute bottom-8 right-6 flex-row items-center gap-3">
          <SmallRound
            icon="create-outline"
            label="手入力で追加"
            onPress={() => setManual(true)}
          />
          <SmallRound
            icon="mic-outline"
            label="話して記録"
            onPress={() => openVoice()}
          />
          {canScan ? (
            <Pressable
              onPress={() => scan("scanner")}
              onLongPress={() => setChooser(true)}
              accessibilityRole="button"
              accessibilityLabel="レシートを撮る"
              accessibilityHint="長押しで写真から選べます"
              className="h-16 w-16 items-center justify-center rounded-full bg-accent shadow-lg active:opacity-80"
            >
              <Ionicons name="camera" size={30} color={colors.onAccent} />
            </Pressable>
          ) : (
            <Pressable
              onPress={() => setManual(true)}
              accessibilityRole="button"
              accessibilityLabel="支出を追加"
              className="h-16 w-16 items-center justify-center rounded-full bg-accent shadow-lg active:opacity-80"
            >
              <Ionicons name="add" size={30} color={colors.onAccent} />
            </Pressable>
          )}
        </View>
        {sheets}
      </>
    );
  }

  return (
    <>
      <Card className="gap-3">
        {canScan && (
          <Pressable
            onPress={() => scan("scanner")}
            accessibilityRole="button"
            accessibilityLabel="レシートを撮って記録"
            className="flex-row items-center gap-3 rounded-2xl bg-accent px-4 py-4 active:opacity-80"
          >
            <Ionicons name="camera" size={26} color={colors.onAccent} />
            <View className="flex-1">
              <Text className="text-base font-bold text-on-accent">
                レシートを撮って記録
              </Text>
              <Text className="text-xs text-on-accent opacity-80">
                金額・店名・日時・カテゴリを自動で入力
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={colors.onAccent}
            />
          </Pressable>
        )}
        <View className="flex-row gap-2">
          <Secondary
            icon="mic-outline"
            label="話して記録"
            onPress={() => openVoice()}
          />
          {canScan && (
            <Secondary
              icon="images-outline"
              label="写真から"
              onPress={() => scan("library")}
            />
          )}
          <Secondary
            icon="create-outline"
            label="手入力"
            onPress={() => setManual(true)}
          />
        </View>
      </Card>
      {sheets}
    </>
  );
}

function SmallRound({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      onPress={() => {
        hapticLight();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      className="h-12 w-12 items-center justify-center rounded-full border border-border bg-surface-raised shadow-md active:opacity-80"
    >
      <Ionicons name={icon} size={22} color={colors.accent} />
    </Pressable>
  );
}

function Secondary({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      onPress={() => {
        hapticLight();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      className={cn(
        "flex-1 flex-row items-center justify-center gap-1.5 rounded-xl border border-border bg-surface-raised py-3 active:opacity-70",
      )}
    >
      <Ionicons name={icon} size={18} color={colors.accent} />
      <Text className="text-sm text-text-primary">{label}</Text>
    </Pressable>
  );
}
