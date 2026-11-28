import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { useThemeColors } from "@/shared/config/theme";
import { cn } from "@/shared/lib/cn";
import { hapticLight } from "@/shared/lib/haptics";
import type { CaptureContext, ReceiptPrefill } from "@/shared/ocr";
import { Button } from "@/shared/ui/button";
import { Sheet } from "@/shared/ui/sheet";
import { TextField } from "@/shared/ui/text-field";
import { interpretUtterance, speechAvailable } from "@/shared/voice";
import { SpeechInput } from "../../../modules/speech-input";

interface Props {
  visible: boolean;
  onClose: () => void;
  context: CaptureContext;
  onDone: (prefill: ReceiptPrefill) => void;
}

type Phase = "idle" | "listening" | "thinking";

const EXAMPLES = [
  "昨日コンビニで580円",
  "ランチ 1200円",
  "ドラッグストアで洗剤 398円",
];

/**
 * 話して記録。端末内の音声認識（外部送信なし）で書き起こし → 支出の素案 → 確認フォームへ。
 * 端末内認識に対応しない端末では、テキスト欄（キーボードのマイクも使える）だけを出す。
 */
export function VoiceInputSheet({ visible, onClose, context, onDone }: Props) {
  const colors = useThemeColors();
  const available = speechAvailable();
  const [phase, setPhase] = useState<Phase>("idle");
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState<string | null>(null);
  const pulse = useSharedValue(1);
  const startedOnOpen = useRef(false);

  useEffect(() => {
    if (!SpeechInput) return;
    const subs = [
      SpeechInput.addListener("onResult", (e) => setTranscript(e.text)),
      SpeechInput.addListener("onEnd", () =>
        setPhase((p) => (p === "listening" ? "idle" : p)),
      ),
      SpeechInput.addListener("onError", (e) => {
        setPhase("idle");
        setError(e.message);
      }),
    ];
    return () => subs.forEach((s) => s.remove());
  }, []);

  useEffect(() => {
    if (phase === "listening") {
      pulse.set(withRepeat(withTiming(1.18, { duration: 700 }), -1, true));
    } else {
      cancelAnimation(pulse);
      pulse.set(withTiming(1, { duration: 150 }));
    }
  }, [phase, pulse]);

  async function start() {
    if (!SpeechInput || !available) return;
    setError(null);
    const ok = await SpeechInput.requestPermissions();
    if (!ok) {
      setError("マイクと音声認識の利用を、設定アプリから許可してください。");
      return;
    }
    hapticLight();
    setTranscript("");
    try {
      await SpeechInput.start();
      setPhase("listening");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function stop() {
    SpeechInput?.stop();
    setPhase("idle");
  }

  // 開いたらすぐ聞き始める（話すだけで済むように）。
  useEffect(() => {
    if (visible && available && !startedOnOpen.current) {
      startedOnOpen.current = true;
      start();
    }
    if (!visible) {
      // 状態の初期化は呼び出し側が開くたびに key を変えて作り直す（ここでは録音だけ止める）。
      startedOnOpen.current = false;
      SpeechInput?.cancel();
    }
    // start は毎レンダー新しくなるが、開いた瞬間の1回だけ呼べばよい
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, available]);

  async function submit() {
    const text = transcript.trim();
    if (!text) return;
    SpeechInput?.cancel();
    setPhase("thinking");
    try {
      const prefill = await interpretUtterance(text, context);
      onDone(prefill);
    } finally {
      setPhase("idle");
    }
  }

  const micStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.get() }],
  }));

  return (
    <Sheet visible={visible} onClose={onClose} accessibilityLabel="話して記録">
      <View className="gap-1">
        <Text className="text-lg font-bold text-text-primary">話して記録</Text>
        <Text className="text-xs text-text-muted">
          {available
            ? "端末内で音声を文字にします（音声は外部に送りません）。"
            : "この端末は端末内の音声認識に対応していません。キーボードのマイクで入力できます。"}
        </Text>
      </View>

      {available && (
        <View className="items-center gap-2 py-2">
          <Animated.View style={micStyle}>
            <Pressable
              onPress={phase === "listening" ? stop : start}
              disabled={phase === "thinking"}
              accessibilityRole="button"
              accessibilityLabel={
                phase === "listening" ? "聞き取りを止める" : "話し始める"
              }
              className={cn(
                "h-20 w-20 items-center justify-center rounded-full border-2 active:opacity-70",
                phase === "listening"
                  ? "border-accent bg-accent/20"
                  : "border-border bg-surface-raised",
              )}
            >
              <Ionicons
                name={phase === "listening" ? "stop" : "mic"}
                size={32}
                color={colors.accent}
              />
            </Pressable>
          </Animated.View>
          <Text className="text-xs text-text-secondary">
            {phase === "listening"
              ? "聞いています… 話し終えたらタップ"
              : "タップして話す"}
          </Text>
        </View>
      )}

      <TextField
        label="内容"
        value={transcript}
        onChangeText={setTranscript}
        placeholder={`例: ${EXAMPLES[0]}`}
        multiline
      />
      <View className="flex-row flex-wrap gap-2">
        {EXAMPLES.map((ex) => (
          <Pressable
            key={ex}
            onPress={() => setTranscript(ex)}
            accessibilityRole="button"
            accessibilityLabel={`例文 ${ex}`}
            className="rounded-full border border-border bg-surface-raised px-3 py-1.5 active:opacity-70"
          >
            <Text className="text-xs text-text-secondary">{ex}</Text>
          </Pressable>
        ))}
      </View>
      {error && <Text className="text-xs text-warning">{error}</Text>}

      <View className="flex-row gap-3 pt-1">
        <Button
          label="キャンセル"
          variant="ghost"
          onPress={onClose}
          className="flex-1"
        />
        {phase === "thinking" ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator color={colors.accent} />
          </View>
        ) : (
          <Button
            label="この内容で入力"
            onPress={submit}
            disabled={!transcript.trim()}
            className="flex-1"
          />
        )}
      </View>
    </Sheet>
  );
}
