# CLAUDE.md — 開発ハーネス

> このファイルは毎セッション読み込まれる**規範**。実装の唯一の仕様源（SoT）は
> [`PROJECT_PLAN.md`](./PROJECT_PLAN.md)。本書は計画を複製せず、**計画を安全に実行させるための足場**だけを書く。
> 仕様が衝突したら PROJECT_PLAN.md が優先。本書は「どう進めるか」だけを定める。

## 0. 作業プロトコル（毎回これに従う）

1. **PROJECT_PLAN.md を開き、§7 のチェックボックスで現在地を確認**してから着手する。
2. フェーズは上から順に。**完了 = そのフェーズの「受け入れ条件」を満たす**こと。自己申告で完了にしない。
3. 1タスク = 「実装 → `pnpm verify` 緑 → 受け入れ条件を満たすことを確認 → チェックボックスを `[x]`」。
4. **迷ったら §10 設計判断ログに従う。勝手に拡張しない**（§3 のガードレール参照）。
5. 重要な設計判断・方針変更をしたら、PROJECT_PLAN.md の該当箇所と本書「現在地」を更新する。

## 1. コマンド（検証ゲート）

> scaffold（Phase 1）完了までは未整備。Phase 1 で package.json に下記スクリプトを定義する。

```bash
pnpm install          # 依存導入
pnpm dev              # 開発サーバ
pnpm verify           # ★完了判定ゲート: typecheck && lint （= tsc --noEmit && next lint）
pnpm build            # 本番ビルド（最終確認）
```

- **`pnpm verify` が緑であることがコード変更の完了の最低条件**。赤のまま次タスクに進まない。
- パッケージマネージャは **pnpm 固定**（npm/yarn を混ぜない）。

## 2. ディレクトリ規約

実体は §8 を SoT とする。要点のみ:
- `src/lib/` … DB(`db.ts`) / プリセット(`presets.ts`) / 月次合算(`aggregate.ts`)
- `src/store/` … Zustand ストア（Dexie ライブクエリと配線）
- `src/components/{charts,forms,ui}/` … `ui/` は shadcn 生成物
- 既存ファイルの構成・命名・コメント密度に合わせて書く。

## 3. ガードレール（越えてはならない壁）

### やらないこと（§9 スコープ外 / v0.1）
- レシートOCR・Claude Vision 連携 / 月予算・予算アラート / CSV取込 / クラウド同期 / PWA・通知 / 複数ユーザー・認証。
- これらを「足しやすい形」に設計するのは可。**実装はしない**。要望が来たら v0.2 案件として切り出す。

### 必ず守る設計判断（§10）
- **サブスクは Expense に実体を作らない**。月集計時に動的合算（§4）。二重計上を避ける。
- **プリセット価格は固定初期値**。最新価格を調べに行かない。ユーザー上書き前提。
- **永続化は IndexedDB のみ。出荷アプリは外部送信を一切しない**（プライバシー優先。唯一の例外は OTA の更新確認＝ユーザーデータなし、PROJECT_PLAN §10）。OCR も**端末内完結**
  （Apple Vision + 対応機は Foundation Models、PROJECT_PLAN §11.9）。クラウド OCR（`ocr-proxy/`）は
  試作後に**全撤去済み**（2026-06-28）。再導入しない。
- **赤(`--color-danger`)は値上げ/予算超過専用**。装飾に赤を使わない。改定: 増額=danger / 減額=success。
- **解約は論理削除**（`canceledAt` セット）。レコードは消さない。
- **金額は円・整数**。小数を持たない。

### コード規約 / デザイン規約（skill に分離）
- コード記述スタイル（TS strict・円整数・色は CSS 変数経由・date-fns・データ層、
  §10 がコードにどう効くかの例）→ **`coding-conventions` skill**。
- UI/UX（Midnight Ledger ダークテーマ・シグナル色の規律・カテゴリパレット・画面別レイアウト・
  shadcn/Recharts/lucide の使い方）→ **`design-conventions` skill**。
- 該当作業の前にそれぞれ参照する。汎用のモダン規約は `modern-web-guidance` /
  `vercel-react-best-practices` / `frontend-design` skill が自動で補う。

## 4. フェーズ別 完了の定義（受け入れ条件は §7 が SoT）

| Phase | 完了の決め手 |
|---|---|
| 1 基盤 | DBにレコードを入れてリロード後も残る + `pnpm verify` 緑 |
| 2 都度支出 | 追加→一覧反映→編集→削除が一通り動く |
| 3 ダッシュボード | サブスク分が当月合計に正しく合算される（§4 合成ルール） |
| 4 サブスク | プリセットから3タップで契約登録、月額合計が正しい |
| 5 変更ログ | 金額変更でログ+1、増額=赤/減額=緑で表示 |
| 6 設定・バックアップ | エクスポート→DBクリア→インポートで復元できる |

## 5. コミット規約

- ユーザーが明示したときだけコミット/プッシュする。
- 1コミット = 1論理単位（理想は1タスク or 1受け入れ条件）。
- メッセージは日本語可。先頭に対象フェーズを添える例: `Phase1: Dexie スキーマと初期カテゴリ seed`。

## 6. 現在地（セッション間で引き継ぐ）

- **★★App Store 公開（2026-07-16 審査通過）**: iOS アプリ**「エンログ」v1.0.0 として公開**。
  Bundle ID `com.unz47.expensetracker` / ASC App ID `6790129026` / ストア https://apps.apple.com/jp/app/id6790129026 。
  アプリ名=エンログ / slug=enlog / アイコン=teal リング＋¥（`mobile/assets/images/icon.{png,svg}`）。
  サポート+ポリシーは公開リポジトリ `unz47/enlog`（GitHub Pages: unz47.github.io/enlog）。Connect 用文言は
  `docs/app-store-metadata.md`・スクショは `docs/store-assets/`（6.9インチ、シミュレータDBへのデモデータ直挿入で撮影）。
  **提出パイプライン=EAS**: モノレポのため **`.easignore`（リポジトリルート）でルート workspace/Web版を除外し
  mobile 単体としてアップロード**（これ無しだと mobile の node_modules が入らず Read app config で失敗）。
  以後の提出は `cd mobile && EAS_NO_VCS=1 npx eas-cli build -p ios --profile production --non-interactive`
  → `npx eas-cli submit -p ios --latest --non-interactive`（ASC API キーは EAS 保存済み・ビルド番号自動増分・
  輸出コンプライアンスは ITSAppUsesNonExemptEncryption=false 宣言済み）。
  **公開後 2026-07-12 までの追加実装**: プリセット64サービス化（カテゴリ2段選択）/ 通知タイミング個別設定
  （曜日+時刻分単位、@expo/ui の SwiftUI ピッカー）/ カテゴリ追加・編集・削除（削除は「その他」へ付け替え）/
  実機QA修正2件（Pressable 内の Card に `active:` を付けると NativeWind がタップを奪う→Pressable 側へ移動 /
  TextInput は lineHeight 付きサイズクラス禁止→fontSize 直指定）。
  **注意: Release ビルドで新クラスのスタイルが出ない時は NativeWind の CSS キャッシュが原因**
  → `node_modules/.cache` と `$TMPDIR/metro-cache` を消して再ビルド。
  次期候補: ストアレビュー誘導（expo-store-review）/ OCRネイティブ移植 / ウィジェット+App Intents。
- **★v1.1.0 サブスク管理の拡充（2026-11-22, PROJECT_PLAN §12.7, 2026-11-24 公開済み）**: 次回請求日・今後30日の請求・
  詳細シート（年間コスト/契約期間/累計概算）・更新リマインド通知・無料体験・メモ・並び替え・解約済み集約。
  migration 0004（`memo`/`trial_ends_at`）。`app.json` version=1.1.0。ストア文言は `docs/app-store-metadata.md` 末尾。
  **検証ゲート（mobile）= `pnpm exec tsc --noEmit && pnpm lint && pnpm test` + `npx expo export --platform ios`**
  （lint は mobile 単体の `eslint.config.js`。`pnpm install --ignore-workspace` 後に動く）。
  **EAS の pnpm は eas.json で 10.30.1 に固定**（新しい pnpm は esbuild の無視したビルドスクリプトを ERR_PNPM_IGNORED_BUILDS で失敗させる。`.npmrc` に strict-dep-builds=false も）。
- **★v1.2.0（ブランチ `v1.2.0`, 2026-11-23〜, PROJECT_PLAN §12.9〜12.12, 2026-12-05 App Store 公開（ビルド9）。以後の JS 修正は OTA で配れる）**: Expo SDK 57（Hermes メモリ回帰の解消）＋
  ストアレビュー依頼（expo-store-review、保存直後・7日/10件/版ごと1回/120日間隔）＋
  **サブスクの見直し（取捨選択）**（スワイプで必要/迷う/解約候補、`sub_reviews`=migration 0005、§12.10）。
  タブは4つに（設定はホーム右上の歯車→スタック画面、ルート Stack＋`app/(tabs)/`、§12.11。ストアのスクショ要撮り直し）。
  **レシート記録を主役に＋音声入力**（書類スキャナ・Foundation Models 抽出・端末内音声認識・カテゴリ自動選択、§12.12。
  ネイティブ `modules/vision-ocr` / `modules/speech-input`。要実機確認: スキャナ・音声・FM）。expo-doctor は Xcode 26.4+ を要求するが
  手元 26.2 でも Release ビルド・起動確認済み。2026-12-03 に `rn-migration` へ fast-forward 取り込み済み。
- **★広報（2026-12-08〜）**: 無料アプリで広告費は回収できないため、無料の手を先に打つ方針。
  ASO（キーワード重複の解消・時期別プロモーション文）/ アプリ内イベント・掲載推薦の文面 / キャンペーンリンク（`ct=`、
  アプリ側に計測を入れずに媒体別のダウンロードを見る）は `docs/app-store-metadata.md`。
  見直し結果のシェア画像（react-native-svg の toDataURL → expo-file-system → expo-sharing、ネイティブ追加なし＝OTA 可）。
  広報動画 `docs/promo/enlog-promo-202612.mp4`（`scripts/promo/compose.swift` で合成、ffmpeg 不要）、X 下書き `docs/promo/x-posts.md`、
  Zenn 下書き `docs/promo/zenn-on-device-receipt-ocr.md`。**シミュレータで音声入力を始めると CoreAudio の RPC タイムアウトで落ちる**
  （ホスト Mac のマイク権限まわり。実機で再現しないか要確認）→ 録画時は `simctl privacy revoke microphone`。
- **★OTA アップデート（EAS Update, 2026-11-23, PROJECT_PLAN §12.8）**: v1.1.0 バイナリに同梱。
  配信 `cd mobile && EAS_NO_VCS=1 npx eas-cli update --channel production --environment production --platform ios --message "..." --non-interactive`。
  **作業ツリーがそのまま配信される**ので、未コミットの作りかけがあるときは `git archive` したコピーから出す。
  配信済み: 2026-12-27 レシートの連続撮影＋一覧でまとめて確認・保存（PROJECT_PLAN §12.13、v1.2.0 向け、
  group `d6d11930-130a-4eeb-aac2-b8a52f566a6c`）/ 2026-12-30 見直し結果の画像シェア＋長いレシートの自動つなげ
  （`04ea936`、group `9f0c882a-8059-408e-b28f-75afbddabbfd`）。シート遷移はシミュレータで確認済み、**実機スキャナでの連続撮影は未確認**。
  **次のストア版でやること**: `NSPhotoLibraryAddUsageDescription` を app.json に足し、共有シートの「画像を保存」除外を消す（§12.10）。
  **runtimeVersion=appVersion: ネイティブ依存/設定を変えたら必ず version を上げてストア提出（OTA で配らない）**。
  外部送信の唯一の例外（更新確認のみ・ユーザーデータは載せない）。App Privacy は申告しない（「データを収集しない」維持, 2026-11-23 決定）。
- **★UX/機能 大幅改修（2026-07-04, PROJECT_PLAN §12.6）**: 競合・トレンド調査に基づき mobile/ を一括改修。
  入力UX刷新（`shared/ui` に Sheet=reanimated ボトムシート/DateField=月グリッド日付選択/AmountInput=¥+3桁区切り/
  ActionSheet/Chip/Fab、expo-haptics、a11y付与）/ ダッシュボード Bento 化＋自前SVGチャート
  （react-native-svg ドーナツ・月推移6ヶ月・AnimatedYen カウントアップ）/ **月予算＋バーンダウン実装**
  （§9設計どおり。`app_settings` テーブル=migration 0003、`shared/lib/budget.ts`、超過=danger/接近=warning）/
  テーマ永続化（起動時復元）/ ブランドロゴ移植（simple-icons+`service-logo.tsx`）/ 値上げバッジ復元 /
  **今年の改定影響タイル**（`raise-impact.ts`、差別化機能の前面化）/ **よく行く店TOP5**（`merchants.ts`、
  支出フォームに店名欄追加）/ 週次通知の支出ラップ化（本文を直近7日集計から生成・起動時再スケジュール・金額載せない）/
  CSVエクスポート / ErrorBoundary+DB再試行 / FAB Liquid Glass（iOS26+ゲート）/ **vitest 導入（`pnpm test`、37件）**。
  検証: `pnpm exec tsc --noEmit`・`pnpm lint`・`pnpm test`・`npx expo export --platform ios` 全緑。
  **未了: 実機目視（Sheetジェスチャ/ハプティクス/通知発火）・ウィジェット+App Intents（要ネイティブターゲット、次フェーズ本命）・
  Foundation Models**。
- **★React Native (Expo) 移行進行中（2026-06-29〜, ブランチ `rn-migration` / `mobile/`, PROJECT_PLAN §12）**。
  ストア公開・速度重視で Capacitor(WebView)→RN へ。Web版(ルート)と並走中。構成=Bulletproof React
  （`mobile/src/{screens,features,entities,shared}`）/ Expo SDK56 / expo-router / **NativeWind v4**(Midnight Ledger移植) /
  **expo-sqlite+Drizzle**(useLiveQuery)。移植済み: 純ロジック(aggregate/date/presets/colors/ocr parse・merchant) /
  データ層 / 支出CRUD / 5タブナビ / ダッシュボード実データ / サブスクCRUD / カレンダー / 設定（#1〜#7 コミット）。
  **時間帯インサイト＋週次通知（2026-07-01, PROJECT_PLAN §11.5 D）**: 位置(座標)の接近ナッジは「店名→座標」の自動確定が
  技術的に不可（CLGeocoder=住所ジオコーダでPOI検索でない／MKLocalSearchは現在地依存で家撮り問題に抵触）と判明→**軸を座標から時間帯へ転換**。
  `occurredAt` を時間帯ビンに集計しダッシュボードで可視化(`shared/insights/time-of-day.ts` + `features/insights/time-of-day-section.tsx`)、
  毎週日曜20:00に端末内ローカル通知(`expo-notifications`, `shared/notifications/weekly-insight.ts`, 設定にON/OFFトグル)。外部送信ゼロ維持。
  座標データ層(#16)はコミット済みで温存、位置設定UIは破棄。**要実機**: prebuild→dev build（Expo Go不可）/ `weekday=1=日曜`の発火曜日確認。
  **未了（要実機）**: OCRネイティブモジュール / バックアップ(ファイル) / 編集フロー・改定ログ / 全画面の実機目視 / 通知の実機発火確認 /
  カットオーバー(mobile→ルート昇格・Web版削除)。検証は `cd mobile && pnpm exec tsc --noEmit` + `npx expo export --platform ios`。
  **pnpm注意**: mobile は `--ignore-workspace` 必須（`mobile/.npmrc`）。以下はWeb版(v0.1, 出荷停止予定)の記録。
- **Phase 1〜6 すべて完了（v0.1 スコープ達成）**。全フェーズの受け入れ条件を実ブラウザ E2E で検証済み。
  - 全 E2E: `pnpm e2e:{expenses,dashboard,subscriptions,changelog,settings}` + データ層 `pnpm check:db`（Playwright/Chromium）。
  - 完了ゲート: `pnpm verify`（tsc + eslint）/ `pnpm build` 緑。
  - 今後（v0.2 以降の要望が来たら）: §9 スコープ外（OCR/予算/CSV/クラウド同期/PWA/認証）を別フェーズで切り出す。
  - **v0.2 設計メモ（2026-06-15, 未実装）= レシートOCR→店名ベースの散財インサイト**（PROJECT_PLAN §11）。
    経緯: 当初「写真→金額(OCR)＋場所(EXIF)→接近ナッジ」を構想したが、**写真も家で撮ることが多い**→EXIFの座標=自宅・時刻=家で撮った時刻、
    で座標ベースは崩れると判明。家撮り＋端末内だけで確実に取れるのは**OCRの中身（店名・購入日時）**。「店名→座標」自動化は外部ジオAPI=不変条件違反で不採用。
    → 軸を**座標から店名へ**。本命: 写真→OCR→〈金額・店名・購入日時〉を自動入力（確認保存）＋ `merchantKey` で名寄せ集計し店/カテゴリ別散財を可視化。
    接近ナッジは前提が弱く任意レイヤーに格下げ（手動ジオタグ前提、v0.2/v0.3判断）。段階 A=OCRパイプ / B=店名インサイト(主役) / C=任意ナッジ。
  - **★OCRエンジン = 端末内に確定・iOS専用配布（2026-06-28, PROJECT_PLAN §11.9）**。ストア公開前提で、コスト/トークン悪用/
    他人の財務データ預かりの3点からクラウドは不適 → 試作 `ocr-proxy/` は**全撤去済み**（AWS/コードとも削除）。外部送信ゼロを維持。再導入しない。
    構成（全て端末内）: 撮影=**VisionKit ドキュメントスキャナ**（台形補正・コントラスト強調）→ 文字起こし=**Apple Vision** →
    抽出を**端末能力で分岐**: 対応機(A17 Pro〜/iOS26+)=**Foundation Models（端末内LLM, Guided Generation）** / 非対応機=**ヒューリスティックパース(parse.ts)**。
    分岐の継ぎ目は実装済み（`extractionTier`/`extractReceipt` in `src/lib/ocr/index.ts`、`OcrProvider.capabilities`）。今は全機 heuristic。
    **まず非対応機経路(Vision+パース)から実装**（開発機 iPhone 11 Pro Max=A13 が LLM 非対応＝自分の確認経路）。LLM検証は Apple Silicon Mac でも可。
    「精度クソ」の主因＝生写真OCR＋`usesLanguageCorrection=true`。対策＝ドキュメントスキャナ化＋補正オフ（Swift は補正オフ済み・要 Xcode 再ビルド）。
  - **OCR スパイク（2026-06-15, §11.7・履歴）**: `scripts/spikes/vision-ocr.swift` で実レシート検証 → 店名「zaim マート」/合計「¥1,683」/時刻を正取得、
    お預り/お釣り/税の罠を回避。確立した型（parse.ts に継承）: ①日付/時刻行を金額候補から除外 ②`合計`キーワード行と y座標が近い ¥候補を採用 ③信頼度を「要確認」シグナルに使う。
  - **OCR 実装（2026-06-15, 段階A/B 着手・PROJECT_PLAN §11.8）**: TSコアは検証済み、ネイティブは要・実機検証。
    データ層: `Expense` に `merchant?/merchantKey?/occurredAt?`（db **v3**、`merchantKey` インデックス。任意・移行不要）。
    `src/lib/ocr/`（types/parse/merchant/visionProvider/capture/index、`scanReceipt()`）。`merchant.ts` の名寄せは
    書式・店舗番号のみ正規化し**支店統合はしない**（辞書なしには誤マージ）。UI: `ReceiptScanButton`（支出FAB左・OCR非対応環境は非表示）
    → 撮影→OCR→`ExpenseForm` プレフィル（店名フィールド＋低信頼度に「要確認」、**自動保存せず確認保存**）。
    ネイティブ: `ios/App/App/VisionOcrPlugin.swift`（CAPPlugin+CAPBridgedPlugin）＝**出荷経路**（§11.9 で端末内確定）。
    実装済み: ①ドキュメントスキャナ `scanDocument`（VisionKit、`capture.ts` が iOS=スキャナ/フォールバック=Camera。登録は `src/lib/ocr/plugin.ts` 集約）
    ②TS 能力分岐シーム（`extractionTier`/`extractReceipt`/`capabilities`）＋Visionチューニング(`usesLanguageCorrection=false`)。**要 Xcode 再ビルド**。
    残: ③対応機向け Foundation Models 抽出 ④実機(iPhone 11 Pro Max)で撮影→プレフィル精度確認 ⑤複数店 `merchantKey` 検証 / 店別インサイト(段階B本体)。
  - 不変条件の再掲: 円整数 / 色は CSS 変数経由 / 赤=値上げ・超過専用 / サブスクは集計時動的合算（実体作らない）/
    解約=論理削除 / 永続化は IndexedDB のみ・**出荷アプリは外部送信なし（OCR も端末内＝§11.9。クラウド試作 ocr-proxy は全撤去済み）** / React key は一意 ID。
  - **v0.1.x 改修（2026-06-14）**: サブスクに請求周期を追加（`billingCycle` 'monthly'|'yearly' + `billingMonth?`、db v2 マイグレーション）。
    集計は「月額換算(monthlyEquivalent)」と「当月実請求(actualChargeInMonth)」の2系統（aggregate.ts）。
    ダッシュボード当月総支出・月推移・カテゴリ別は当月実請求基準（年額は請求月にスパイク）、UI に月額換算を併記。PROJECT_PLAN §4/§10 更新済み。
  - **サブスクのサムネ／ロゴ実装済み（2026-06-14）**: `simple-icons` をバンドルし**単色グリフ**で表示
    （`text-secondary`、currentColor。色は付けない＝赤シグナル規律を守る）。ブランド未知は頭文字アバターに
    フォールバック。`src/lib/brands.ts`（presetId/正規化サービス名で解決）＋`components/subscriptions/service-logo.tsx`。
    サブスクカードと登録ピッカー（`subscription-new-flow.tsx`）で共用。外部CDN送信なし。
    `brands.ts` の `BRANDS` は **simple-icons 実在ブランドを網羅**（26サービス: Netflix/AppleTV+/DAZN/
    YouTube(Premium/Music)/Spotify/AppleMusic/LINE/Claude/Gemini/Perplexity/GitHub Copilot/Cursor/
    Notion/Google One/iCloud/Dropbox/1Password/Evernote/楽天マガジン/Audible/PS Plus/Apple Arcade/
    EA Play/Google Play）。presetId と正規化サービス名（英日・表記ゆれ別名）の両方で解決、手入力でも当たる。
    **Amazon系 / Adobe / Nintendo / Xbox / Microsoft / Disney / Hulu / ABEMA / Canva / ChatGPT(OpenAI) /
    国内動画・新聞等は simple-icons が商標方針で未収録**＝頭文字フォールバック（再配布リスク回避、研究doc準拠）。
    プリセット拡張時は `BRANDS` に presetId/別名を足すだけ。検証: `pnpm verify`/`pnpm build`/`pnpm e2e:subscriptions` 緑。
  - 進行中: サブスクのプリセット拡張（約66サービス、`docs/subscription-research.md`）。**未着手**。
    プリセットを cycle-aware で投入。拡張時は `brands.ts` の presetId→simple-icons マップも併せて増やす。
  - **手入力導線改善（2026-06-14）**: 登録フローのサービス選択画面の先頭に「＋ 手入力で追加」を独立配置。
    プリセット一覧からは custom を除外し手入力ボタンに集約（`subscription-new-flow.tsx`）。実ブラウザ検証済み。
  - **カレンダー実装済み（2026-06-14, v0.1.x）**: `/calendar` を**読み取り専用ビュー**として実装。
    当月実請求（§4）を `lib/calendar.ts`（`buildCalendarMonth`）で日グリッドへ並べ替えるだけ
    （`billingDay`/`billingMonth` と `Expense.date` を使用、スキーマ変更・新エンティティなし）。
    `components/calendar/{calendar-grid,day-detail}.tsx` + `app/calendar/page.tsx`、
    タブバーに「カレンダー」追加（全5タブ）。Figma（node 26:15）準拠。月合計は `monthSummary.total` と一致。
    検証: `pnpm e2e:calendar` + `pnpm verify`/`pnpm build` 緑。
    予算は **v0.2**。「日別予算割当」は採らず、月予算＋カレンダー上の消化ペース（バーンダウン、超過=danger）で設計。
  - **サブスク導線改善（2026-06-14）**: 編集・解約が埋もれていた問題を解消。カードは全体が単一タップ標的になり、
    右の「⋯」から **アクションシート（改定ログ / 編集 / 解約）** を開く（`components/subscriptions/subscription-actions.tsx`、
    Dialog ボトムシート流用）。解約は確認 1 段の論理削除で、**赤は値上げ専用のため destructive でも赤を使わない**。
    `SubscriptionCard` は `onEdit`/`onShowLogs` を `onOpenActions` に集約。e2e:subscriptions / e2e:changelog を新フローに更新。物理削除は未提供（方針未確定）。
  - **再契約（2026-06-14）**: 解約済みカードの ⋯ に「再契約する」を追加（`reactivateSubscription`）。
    集計は動的（§4）のため、canceledAt クリアは空白期間を遡って計上・startedAt 変更は過去契約を消す＝どちらも履歴破壊。
    よって**再契約＝新しい契約レコードを作る**（再契約日を startedAt、元の金額/プラン/周期/課金日/presetId を引き継ぐ、
    解約レコードは履歴として残す）。価格が変わっていれば新カードの ⋯→編集 で上書き。PROJECT_PLAN §10 に追記。
    検証: `pnpm e2e:subscriptions`（再契約で 3件・¥3,362・解約履歴保持）緑。
    **解約済みの積み上がり防止**: 一覧の「解約済み」は現在アクティブなサービスを除外し、同名を1枚に集約
    （代表＝最新の解約、`計N契約` 併記。`app/subscriptions/page.tsx`）。再契約すると解約済みから外れアクティブへ。
    データ層は履歴レコードを残す（集計の正しさ維持）＝表示だけ束ねる。e2e に積み上がり防止ケース追加。
  - **iOS ネイティブ化の足場（2026-06-14）**: スマホ配布のため Capacitor で iOS ラップ予定。
    `next.config.ts` に `output: "export"`（全ルート静的書き出し → `out/`）。静的化の都合で
    動的ルート `/subscriptions/[id]/logs` を **クエリ式の静的ルート `/subscriptions/logs?id=...`** に変更
    （`useSearchParams` + Suspense）。`router.push` 側も更新。`pnpm build` で `out/` 生成を確認。
    Capacitor 導入済み（`@capacitor/{core,ios,cli}` v8、`capacitor.config.ts` webDir:"out"、
    scripts `ios:sync`/`ios:open`）。**iOS プロジェクト生成済み**（`cap add ios --packagemanager SPM`）＝
    **SPM モードで CocoaPods/Homebrew 不要**（brew 無し・ruby 2.6 でも OK）。開くのは
    `ios/App/App.xcodeproj`（`.xcworkspace` ではない）。`cap sync ios` 動作確認済み。
    **残り**は Xcode 上の署名 → 実機 Run（無料 Apple ID 可）/ TestFlight（有料 $99）。手順 `docs/ios-build.md`。
    セーフエリア対応済み（`viewport-fit=cover` + `pt-safe`/`pb-safe`、Web は env()=0 で従来どおり）。
- 確定した環境/規約:
  - Next.js **16**（Turbopack 既定）/ React 19 / Tailwind v4。`next lint` は廃止のため
    **`pnpm verify` = `tsc --noEmit && eslint`**（CLAUDE.md §1 の表記より実体はこちら）。
  - globals.css は `src/styles/globals.css`（`@theme` に Midnight Ledger パレット）。
  - shadcn は init を使わず、`src/components/ui/` に Midnight Ledger 準拠で手配線
    （Radix プリミティブ + `cn`）。テーマ衝突回避のため。
  - データ層検証は **`pnpm check:db`**（fake-indexeddb / `scripts/check-db.mts`）。
  - PostToolUse 型チェック hook 設置済み（`.claude/hooks/typecheck.sh`、ts/tsx 編集時 tsc）。
- 既存実体: `src/lib/{db,presets,aggregate,colors,seed,utils}.ts`、
  `src/store/{useExpenseStore,useSubscriptionStore}.ts`、`src/components/ui/{tab-bar,card}.tsx`、
  各ルートの暫定ページ（`/` はカテゴリ表示の暫定ダッシュボード）。
