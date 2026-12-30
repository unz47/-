import { Ionicons } from "@expo/vector-icons";
import { format, parseISO } from "date-fns";
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Alert, Pressable, Text, View } from "react-native";

import { addExpenses } from "@/entities/expense/model/expense-repo";
import { AddExpenseForm } from "@/features/add-expense/add-expense-form";
import { maybeRequestReviewAfterSave } from "@/features/store-review/maybe-request-review";
import { useThemeColors } from "@/shared/config/theme";
import { cn } from "@/shared/lib/cn";
import { hapticLight, hapticSuccess } from "@/shared/lib/haptics";
import { formatYen } from "@/shared/lib/money";
import { joinReceipts, toPrefill, type CaptureContext } from "@/shared/ocr";
import { ActionSheet } from "@/shared/ui/action-sheet";
import { Button } from "@/shared/ui/button";
import { Sheet } from "@/shared/ui/sheet";

import {
  applyEdit,
  draftToInput,
  uncertainLabels,
  type ReceiptDraft,
} from "./draft";

// シートを閉じてから次のシートを開く（モーダル多段の競合回避）。
const AFTER_CLOSE_MS = 250;

// 金額・日付の桁を縦に揃える。
const TABULAR = { fontVariant: ["tabular-nums" as const] };

/** 今出しているシート。null は切り替え中（または確認ダイアログ中）で何も出さない。 */
type Panel = "list" | "menu" | "edit" | null;

interface Props {
  visible: boolean;
  drafts: ReceiptDraft[];
  setDrafts: Dispatch<SetStateAction<ReceiptDraft[]>>;
  context: CaptureContext;
  onScanMore: () => void;
  /** 全件を保存した / 破棄したとき。 */
  onFinish: () => void;
}

/** 連続撮影したレシートの確認一覧。怪しい行だけ開いて直し、まとめて保存する。 */
export function BatchReview({
  visible,
  drafts,
  setDrafts,
  context,
  onScanMore,
  onFinish,
}: Props) {
  const colors = useThemeColors();
  const [panel, setPanel] = useState<Panel>("list");
  const [targetId, setTargetId] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [working, setWorking] = useState(false);

  const { categories } = context;
  const fallback = {
    date: format(new Date(), "yyyy-MM-dd"),
    categoryId: categories[0]?.id,
  };
  const inputs = drafts.map((d) => draftToInput(d, fallback));
  const ready = inputs.filter((v) => v !== null);
  const total = ready.reduce((sum, v) => sum + v.amount, 0);
  const targetIndex = drafts.findIndex((d) => d.id === targetId);
  const target = targetIndex >= 0 ? drafts[targetIndex] : undefined;

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  /** 今のシートを閉じきってから次へ。続けて呼ばれたら最後の行き先だけを使う。 */
  function switchTo(next: () => void) {
    if (timer.current) clearTimeout(timer.current);
    setPanel(null);
    timer.current = setTimeout(next, AFTER_CLOSE_MS);
  }
  const backToList = () => switchTo(() => setPanel("list"));

  function open(next: "menu" | "edit", id: string) {
    hapticLight();
    setTargetId(id);
    switchTo(() => setPanel(next));
  }

  function remove(id: string) {
    hapticLight();
    if (drafts.length === 1) onFinish();
    else setDrafts((prev) => prev.filter((d) => d.id !== id));
  }

  // 下スワイプの誤操作で全件消えないよう、閉じる前に確かめる。
  function confirmDiscard() {
    if (working) return;
    switchTo(() => {
      Alert.alert(
        `${drafts.length}件はまだ保存していません`,
        "閉じると読み取った内容は消えます。",
        [
          {
            text: "確認に戻る",
            style: "cancel",
            onPress: () => setPanel("list"),
          },
          {
            text: "保存せず閉じる",
            onPress: () => {
              onFinish();
              setPanel("list");
            },
          },
        ],
      );
    });
  }

  /** 長いレシートを分けて撮ったとき用に、1つ上の行と合わせて読み直す。 */
  async function joinWithPrevious(index: number) {
    const prev = drafts[index - 1];
    const next = drafts[index];
    setWorking(true);
    try {
      const scan = await joinReceipts(prev.scan, next.scan, categories);
      const joined: ReceiptDraft = {
        id: prev.id,
        scan,
        prefill: toPrefill(scan.receipt, context, scan.tier),
      };
      setDrafts((list) =>
        list
          .filter((d) => d.id !== next.id)
          .map((d) => (d.id === prev.id ? joined : d)),
      );
      hapticLight();
    } catch (e) {
      Alert.alert(
        "つなげられませんでした",
        e instanceof Error ? e.message : String(e),
      );
    } finally {
      setWorking(false);
    }
  }

  async function saveAll() {
    setWorking(true);
    try {
      await addExpenses(ready);
      hapticSuccess();
      // 金額が無いものは捨てずに残し、入力してもらう。
      const rest = drafts.filter((_, i) => inputs[i] === null);
      if (rest.length > 0) {
        setDrafts(rest);
      } else {
        onFinish();
        maybeRequestReviewAfterSave();
      }
    } catch (e) {
      Alert.alert(
        "保存できませんでした",
        e instanceof Error ? e.message : String(e),
      );
    } finally {
      setWorking(false);
    }
  }

  return (
    <>
      <Sheet
        visible={visible && panel === "list" && drafts.length > 0}
        onClose={confirmDiscard}
        scrollable
        accessibilityLabel="読み取ったレシートの確認"
        footer={
          <>
            <View className="flex-row items-center">
              <Text className="flex-1 text-sm text-text-secondary">
                合計（{ready.length}件）
              </Text>
              <Text
                className="text-xl font-bold text-text-primary"
                style={TABULAR}
              >
                {formatYen(total)}
              </Text>
              {/* 行の「⋯」と同じ幅を空け、金額の右端を一覧と揃える */}
              <View className="w-11" />
            </View>
            {ready.length < drafts.length && (
              <Text className="text-xs text-text-secondary">
                金額の無い{drafts.length - ready.length}
                件は保存されず、この一覧に残ります。
              </Text>
            )}
            <Button
              label={working ? "処理中…" : `${ready.length}件をまとめて保存`}
              onPress={saveAll}
              disabled={working || ready.length === 0}
            />
          </>
        }
      >
        <View className="flex-row items-center justify-between">
          <Text className="text-lg font-bold text-text-primary">
            レシートの確認
          </Text>
          <Pressable
            onPress={onScanMore}
            disabled={working}
            accessibilityRole="button"
            accessibilityLabel="続けて撮る"
            className="flex-row items-center gap-1 rounded-full border border-border bg-surface-raised px-3 py-2 active:opacity-70"
          >
            <Ionicons name="camera-outline" size={16} color={colors.accent} />
            <Text className="text-xs text-accent">続けて撮る</Text>
          </Pressable>
        </View>

        <View>
          {drafts.map((d, i) => (
            <DraftRow
              key={d.id}
              draft={d}
              amount={inputs[i]?.amount}
              date={d.prefill.date ?? fallback.date}
              categoryName={
                categories.find(
                  (c) => c.id === (d.prefill.categoryId ?? fallback.categoryId),
                )?.name ?? "カテゴリなし"
              }
              disabled={working}
              onEdit={() => open("edit", d.id)}
              onMenu={() => open("menu", d.id)}
            />
          ))}
        </View>
      </Sheet>

      <ActionSheet
        visible={visible && panel === "menu" && !!target}
        onClose={backToList}
        title={target?.prefill.merchant ?? "店名なし"}
        options={[
          {
            label: "内容を直す",
            icon: "create-outline",
            onPress: () => target && open("edit", target.id),
          },
          ...(targetIndex > 0
            ? [
                {
                  label: "上のレシートとつなげる",
                  icon: "git-merge-outline" as const,
                  onPress: () => joinWithPrevious(targetIndex),
                },
              ]
            : []),
          {
            label: "一覧から外す",
            icon: "remove-circle-outline",
            onPress: () => target && remove(target.id),
          },
        ]}
      />

      {panel === "edit" && target && (
        <AddExpenseForm
          key={target.id}
          visible
          prefill={target.prefill}
          onApply={(input) =>
            setDrafts((prev) =>
              prev.map((d) => (d.id === target.id ? applyEdit(d, input) : d)),
            )
          }
          onClose={backToList}
        />
      )}
    </>
  );
}

/**
 * 一覧の1行。どの行も「店名 | 金額」「日付 カテゴリ | 要確認」の2段・同じ高さに揃え、
 * 不確かな項目は別の行に書き出さず、その値自体を warning 色にする。
 */
function DraftRow({
  draft,
  amount,
  date,
  categoryName,
  disabled,
  onEdit,
  onMenu,
}: {
  draft: ReceiptDraft;
  amount?: number;
  date: string;
  categoryName: string;
  disabled: boolean;
  onEdit: () => void;
  onMenu: () => void;
}) {
  const colors = useThemeColors();
  const { merchant, uncertain, categoryId } = draft.prefill;
  const name = merchant ?? "店名なし";
  const amountText = amount != null ? formatYen(amount) : "金額なし";
  const dateText = format(parseISO(date), "yyyy/MM/dd");
  const labels = uncertainLabels(draft);
  return (
    <View className="flex-row items-center border-t border-border">
      <Pressable
        onPress={onEdit}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={[
          name,
          amountText,
          dateText,
          categoryName,
          labels.length > 0 && `要確認: ${labels.join("、")}`,
        ]
          .filter(Boolean)
          .join("、")}
        accessibilityHint="タップで内容を直せます"
        className="flex-1 gap-1 py-3 active:opacity-70"
      >
        <View className="flex-row items-center gap-3">
          <Text
            className={cn(
              "flex-1 text-base",
              uncertain.merchant ? "text-warning" : "text-text-primary",
            )}
            numberOfLines={1}
          >
            {name}
          </Text>
          <Text
            className={cn(
              "text-base font-bold",
              uncertain.amount ? "text-warning" : "text-text-primary",
            )}
            style={TABULAR}
          >
            {amountText}
          </Text>
        </View>
        <View className="flex-row items-center gap-3">
          <Text
            className={cn(
              "text-xs",
              uncertain.date ? "text-warning" : "text-text-secondary",
            )}
            style={TABULAR}
          >
            {dateText}
          </Text>
          <Text
            className={cn(
              "flex-1 text-xs",
              categoryId ? "text-text-secondary" : "text-warning",
            )}
            numberOfLines={1}
          >
            {categoryName}
            {draft.scan.pages.length > 1
              ? `・${draft.scan.pages.length}枚で1件`
              : ""}
          </Text>
          {labels.length > 0 && (
            <Text className="text-xs text-warning">⚠ 要確認</Text>
          )}
        </View>
      </Pressable>
      <Pressable
        onPress={onMenu}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={`${name}の操作`}
        className="h-11 w-11 items-end justify-center active:opacity-70"
      >
        <Ionicons
          name="ellipsis-horizontal"
          size={18}
          color={colors.textSecondary}
        />
      </Pressable>
    </View>
  );
}
