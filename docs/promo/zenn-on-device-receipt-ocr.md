---
title: "Expo アプリのレシート読み取りを端末内で完結させた構成と、LLM の読み違いの直し方"
emoji: "" # 本人: 記事のアイコンにする絵文字を 1 つ選ぶ(例: レシートや虫めがね)
type: "tech"
topics: ["expo", "ios", "swift", "foundationmodels", "reactnative"]
published: false
---

<!--
出す先: Zenn(type: tech)。単発の技術記事。
読み手: Expo / React Native で iOS アプリを作っていて、ネイティブ機能や端末内 LLM を使ってみたい人。
持ち帰るもの:
  1. Expo のローカルモジュールから VisionKit・Vision・Foundation Models を呼び、非対応機は同じ入口のまま規則ベースに落とす組み立て方
  2. OCR の結果を LLM に渡すときは「見た目の行」に並べ直す。LLM の金額は本文と照らして裏を取る
  3. 話し言葉の入力では、日付・金額・店名を規則で取り、LLM には分類だけ任せるという分け方
-->

<!-- 本人: 自己紹介を 1〜2 文。例: 「個人で iOS の家計簿アプリを作っている◯◯です。」 -->

個人開発の iOS 家計簿アプリに、レシートを撮って支出を記録する機能を入れました。撮影から文字の読み取り、金額や店名の取り出しまで、すべて端末の中で済ませています。画像も文字もサーバーに送りません。

この記事では、その仕組みと、作る途中でつまずいた所を書きます。分かることは次の 3 つです。

- Expo(SDK 57)のローカルモジュールから、VisionKit の書類スキャナ、Vision の文字認識、iOS 26 の Foundation Models を呼ぶ組み立て方。Foundation Models を使えない端末では、同じ入口のまま規則ベースの解析に切り替えます。
- 端末内 LLM が「お預り ¥1,000」を合計と答えた失敗と、その直し方。
- 音声入力では、LLM に日付や店名を任せず、カテゴリの判断だけを任せた理由。

対象は、Expo や React Native で iOS アプリを作っていて、ネイティブの機能や端末内 LLM を使ってみたい人です。

<!-- 本人: この機能を作った動機を 2〜3 文。例: 「手で金額を打つのが面倒で記録が続かなかった」「レシートで記録するのを主な入口にしたかった」など、本人の言葉で。 -->

## 全体の流れ

処理は 3 段です。撮る、読む、取り出す。最後に人が確かめて保存します。

```text
撮影       VisionKit の書類スキャナ(縁の検出・台形補正・複数ページ)
             └ 使えない環境(シミュレータなど)はカメラで 1 枚、またはアルバムから
文字起こし  Vision の VNRecognizeTextRequest(ja-JP / en-US、.accurate)
取り出し    ① 規則ベースの解析(TypeScript、全端末)
           ② Foundation Models の構造化出力(iOS 26 以降で、使える端末だけ)
           → ①と②を突き合わせて 1 件の支出の素案にする
確認       フォームに流し込み、自信のない項目に「要確認」を付ける。自動では保存しない
```

ネイティブの部分は Swift で書いたローカルモジュールにまとめ、判断の部分は TypeScript に置きました。TypeScript 側は Vitest でテストできるので、取り違えの回帰テストもそこに書けます。

撮った画像は、文字を読み終えたらすぐ消します。レシートには店名や買った物が写るので、端末の中にも残さない方針です。

## クラウドにしなかった理由

最初は、クラウドの LLM で読み取る形も試しました。AWS Lambda から Amazon Bedrock の Claude Haiku 4.5 を呼ぶ構成で、通信が通るところまで作っています。それでも、公開するアプリには採りませんでした。理由は 3 つです。

1. **費用。**利用者全員の読み取りが、開発者の AWS アカウントに課金されます。上限がありません。端末内なら 0 円です。
2. **トークンの悪用。**公開アプリに埋め込んだ共有のトークンは、アプリを解析すれば抜き出せます。抜かれたら、他人に LLM をただで使われます。端末内なら、そもそも呼び出し先がありません。
3. **他人の財務データを預かる責任。**レシートの画像は、その人の買い物の記録です。サーバーに送れば、開発者がそれを預かることになります。端末内なら、画像は端末から出ません。

試作したクラウドの構成は、デプロイもコードも消しました。

<!-- 本人: クラウド版を試したときの感想や、消すと決めた瞬間のことがあれば 1〜2 文。なければこのコメントごと削除。 -->

代わりに引き受けたのは、端末による差です。Foundation Models は iOS 26 以降で、しかも Apple Intelligence を使える端末でしか動きません。手元の開発機も対象外でした。そこで「LLM がなくても動き、あれば精度が上がる」形を最初から前提にしました。

## Expo のローカルモジュールに 4 つの関数を置く

Expo では、アプリのリポジトリの `modules/` の下に、そのアプリ専用のネイティブモジュールを置けます(ローカルモジュール)。npm に公開しなくても自動でリンクされます。今回は `modules/vision-ocr` に、次の 4 つの関数を置きました。

```ts:modules/vision-ocr/index.ts
import { requireOptionalNativeModule } from "expo-modules-core";

export interface VisionOcrNativeModule {
  /** 端末内LLM(Foundation Models, iOS 26+)と書類スキャナの対応可否。 */
  getCapabilities(): Promise<{ onDeviceLLM: boolean; documentScanner: boolean }>;
  /** VisionKit の書類スキャナを開く。撮影ページの一時 JPEG パス(キャンセルは空配列)。 */
  scanDocument(): Promise<{ paths: string[] }>;
  /** 画像(パス)を必要なら台形補正 → Apple Vision で OCR。 */
  recognizeText(path: string): Promise<{ lines: VisionOcrLine[] }>;
  /** 端末内 LLM で支出を構造化抽出(非対応機は reject)。 */
  extractExpense(
    text: string, mode: "receipt" | "voice", categories: string[], today: string,
  ): Promise<LlmExtraction>;
}

export const VisionOcr =
  requireOptionalNativeModule<VisionOcrNativeModule>("VisionOcr");
```

`requireOptionalNativeModule` は、モジュールが見つからないと例外ではなく `null` を返します。Expo Go や Web ではネイティブのモジュールが入っていないので、`null` なら読み取りのボタン自体を出しません。

### 書類スキャナは main キューで開く

`VNDocumentCameraViewController` は画面を出すので、メインスレッドで動かす必要があります。Expo Modules の `AsyncFunction` は、`.runOnQueue(.main)` を付けると main キューで実行されます。

スキャナの結果は、ページごとに一時ファイルの JPEG として書き出し、パスの配列を返します。書き出しには `.completeFileProtection` を付けて、端末のロック中は読めないようにしました。

### 文字認識は「言語の補正」を切る

`VNRecognizeTextRequest` には、認識した文字を言語のモデルで直す `usesLanguageCorrection` があります。既定は有効です。レシートには金額、店舗番号、電話番号、登録番号と、辞書にない数字の並びが多く、ここが勝手に直されると困ります。そこでこのアプリでは無効にしました。ほかの設定は、認識する言語を `["ja-JP", "en-US"]`、認識の水準を `.accurate` にしています。

ただし Apple の説明では、無効にすると「速くなるが精度は下がる」とされています。補正を切った前後の正答率は測っていません。ここは測ってから決め直す余地があります。

もう 1 つ、写真から読むときは、先に向きを直します。写真ライブラリの縦の画像は、向きの情報(EXIF)を反映しないと横倒しのまま認識されるためです。さらに `VNDetectDocumentSegmentationRequest` で紙の四隅を探し、`CIPerspectiveCorrection` で台形を補正してから読みます。スキャナ経由の画像はすでに補正済みなので、検出した範囲が画像のほぼ全体なら何もしません。

### Foundation Models は弱くリンクする

アプリが対応する最低の OS は iOS 16.4 です。Foundation Models は iOS 26 からの framework なので、それより前の OS には存在しません。モジュールの podspec では、Foundation Models だけを弱いリンク(見つからなくても起動を止めないリンク)にしました。

```ruby:modules/vision-ocr/ios/VisionOcr.podspec(一部)
s.platforms      = { :ios => '16.4' }
# Foundation Models は iOS 26+。古い OS で起動時に落ちないよう弱リンクする。
s.weak_frameworks = 'FoundationModels'
s.frameworks = 'Vision', 'VisionKit'
```

Swift のコードの側では、2 段で守ります。`#if canImport(FoundationModels)` は、古い Xcode でも組み立てられるようにするための、コンパイル時の分岐です。`if #available(iOS 26.0, *)` は実行時の分岐です。そのうえで `SystemLanguageModel.default.availability` が `.available` かどうかを見て、いま使えるかを確かめます。`getCapabilities` はこの結果を `onDeviceLLM` として JS に返します。

`availability` が `.available` にならない理由は、端末が対象外、Apple Intelligence が無効、モデルの準備がまだ、の 3 つが用意されています。iOS 26 の端末でも、設定しだいで使えないことがあるわけです。だから OS の版だけで判断せず、毎回この値を見ています。

### 取り出す項目を型で決める(Guided Generation)

Foundation Models では、Swift の構造体に `@Generable` を付けると、モデルの出力をその型で受け取れます。各項目の説明は `@Guide` で書きます。

```swift:VisionOcrModule.swift(一部)
@Generable(description: "支出1件の抽出結果。読み取れない項目は空文字か0にする。推測で埋めない。")
struct ExtractedExpense {
  @Guide(description: "支払った合計金額(税込・円・整数)。お預り・お釣り・小計・税額・ポイントは除く。不明なら0")
  var total: Int
  @Guide(description: "店名またはサービス名。レシート上部の店名をそのまま。不明なら空文字")
  var merchant: String
  @Guide(description: "支払日 YYYY-MM-DD。相対表現(今日・昨日など)は基準日から計算。不明なら空文字")
  var date: String
  // ... time / category / memo も同じ形
}

let response = try await session.respond(
  to: prompt, generating: ExtractedExpense.self,
  options: GenerationOptions(temperature: 0))
```

`temperature` は 0 にしました。同じレシートからは、なるべく同じ結果がほしいためです。カテゴリは、利用者が持っているカテゴリ名の一覧を指示文に入れ、その中から選ばせます。「昨日」のような言い方に備えて、今日の日付も渡します。

端末内のモデルが一度に扱える長さは、4,096 トークンです。長いレシートで溢れないように、OCR の文字が 2,500 字を超えたら、先頭 1,500 字と末尾 1,000 字だけを渡しています。店名と日時は上に、合計は下に集まるので、真ん中の明細を削っても困りません。

## 非対応機は同じ入口のまま規則ベースに落とす

TypeScript 側の入口は 1 つです。規則ベースの解析は全端末で必ず走らせ、LLM はその上に重ねます。LLM が使えない、または失敗したときは `null` を返し、規則ベースの結果をそのまま使います。

```ts:src/shared/ocr/index.ts(一部)
export async function extractWithLlm(text, mode, categories) {
  if (!VisionOcr) return null;
  try {
    const caps = await VisionOcr.getCapabilities();
    if (!caps.onDeviceLLM) return null;
    return await VisionOcr.extractExpense(
      text, mode, categories.map((c) => c.name), format(new Date(), "yyyy-MM-dd"));
  } catch {
    return null;
  }
}

// scanReceipt の中
const heuristic = parseReceipt({ lines });
const llm = await extractWithLlm(
  (heuristic.layoutRows ?? heuristic.rawLines).join("\n"), "receipt", categories);
const receipt = mergeExtraction(heuristic, llm, new Date());
```

規則ベースの解析(`parse.ts`)は、次の考え方で作っています。

- **日付と時刻の行を先に決め、金額の候補から外す。**「2026」や「12:34」を金額と取り違えないためです。
- **「合計」「お会計」「お支払」などの語がある行を探す。**ただし「小計」「税抜」の行は除きます。「計」だけを語にすると「小計」に当たってしまうので、入れていません。
- **語と金額が別々に認識されたら、高さ(y 座標)の近い金額を拾う。**Vision は「合計」と「¥646」を別々の塊として返すことがあるからです。
- **それでも見つからなければ、いちばん大きい金額を使い、信頼度を下げる。**

各項目には信頼度を持たせ、0.5 未満なら確認のフォームで「要確認」にします。Vision が返す認識の確からしさを、そのまま流用しています。

## LLM が「お預り ¥1,000」を合計と答えた

Foundation Models をつないで最初に試したとき、困った結果が出ました。テスト用に作ったコンビニのレシート(合計 ¥646、お預り ¥1,000、お釣り ¥354)を読ませると、LLM が合計を 1,000 と答えたのです。

`@Guide` には「お預り・お釣り・小計・税額・ポイントは除く」とはっきり書いています。それでも取り違えました。

<!-- 画像: テスト用のレシートの画像と、確認フォームに 1,000 が入ってしまった画面(あれば)。なければこのコメントごと削除。 -->

### 原因は、LLM に渡していたテキストの並び

当時は、Vision が返した塊を上から順に 1 行ずつ並べて渡していました。並べ方は、塊の下端の y 座標の大きい順です(Vision の座標は左下が原点です)。合計のあたりは、左側のように並びます。

```text
当時渡していた並び        見た目の行に並べ直した並び
-----------------        -------------------------
小計                      小計  ¥598
¥598                      （8%対象 ¥598）
（8%対象 ¥598）            合計  ¥646
¥646                      お預り  ¥1,000
合計                      お釣り  ¥354
お預り
¥1,000
お釣り
¥354
```

左側では「¥646」が「合計」より上に来ています。2 つは紙の上では同じ行ですが、「¥646」の塊の下端が「合計」よりわずかに上と認識されたためです(y 座標で 0.5362 と 0.5349)。この並びだと、「合計」の次に出てくる金額は ¥1,000 です。ここからは推測ですが、モデルは「合計」の後ろの数字を合計と読んだのだと考えています。

### 直し方 1: 見た目の行に並べ直してから渡す

人が紙を見るときと同じ「横 1 行」に戻してから渡すようにしました。中心の高さが近い塊を同じ行にまとめ、行の中は左から右に並べます。

```ts:src/shared/ocr/parse.ts
export function toLayoutRows(lines: OcrLine[]): string[] {
  const sorted = [...lines].sort((a, b) => b.y - a.y);
  const rows: OcrLine[][] = [];
  for (const l of sorted) {
    const cy = l.y + l.height / 2; // 下端ではなく中心の高さで比べる
    const row = rows.find((r) => {
      const ref = r[0];
      const rcy = ref.y + ref.height / 2;
      return Math.abs(rcy - cy) < Math.max(ref.height, l.height) * 0.6;
    });
    if (row) row.push(l);
    else rows.push([l]);
  }
  return rows.map((r) =>
    r.sort((a, b) => a.x - b.x).map((l) => l.text.trim()).join("  "));
}
```

下端ではなく中心で比べるのが要点です。しきい値を固定の距離にせず、文字の高さの 0.6 倍にしたので、文字の大きさが違っても同じ行にまとまります。並べ直した結果は、さきほどの図の右側です。

記事を書くにあたって、同じ指示文、同じ型、`temperature: 0` で、Mac 上の Foundation Models に両方を読ませ直しました。

| 渡したテキスト | 3 回の答え(合計) |
|---|---|
| 塊を上から順に並べたもの | 1000, 1000, 1000 |
| 見た目の行に並べ直したもの | 646, 646, 646 |

店名と日時は、どちらでも正しく取れていました。測ったのは Apple Silicon の Mac(macOS 26.6.2)で、iPhone ではありません。端末内のモデルは OS の版で変わりうるので、別の版では結果が変わる可能性があります。

### 直し方 2: LLM の金額を本文と照らして裏を取る

並べ直せば当たるようになりましたが、それだけに頼るのは不安です。LLM は、書かれていない数字を作ることもあります。そこで、LLM の答えをそのまま使わず、規則ベースの結果と突き合わせる関数(`merge.ts`)を挟みました。金額の扱いは次のとおりです。

```ts:src/shared/ocr/merge.ts(一部)
if (llm.total > 0) {
  const rows = base.layoutRows ?? base.rawLines;
  const inText = numbersInText(text).has(llm.total);
  // お預り・お釣り・小計などの行にしか無い数字は支払額ではない
  const nonTotal = nonTotalNumbers(rows).has(llm.total);
  if (base.amountFromTotalLine && base.amount != null) {
    // 「合計」行から取れた金額は LLM より優先。一致すれば信頼度を上げるだけ
    if (base.amount === llm.total) out.amountConfidence = Math.max(0.8, base.amountConfidence ?? 0);
  } else if (inText && !nonTotal) {
    out.amount = llm.total;            // 本文に実在し、お預り等の行の数字でもない
    out.amountConfidence = 0.8;
  } else if (base.amount == null) {
    out.amount = llm.total;            // ほかに手がかりがないときだけ入れて「要確認」
    out.amountConfidence = 0.3;
  }
}
```

決めたことは 3 つです。

- **「合計」の行から取れた金額は、規則ベースを優先する。**ここは決まった形で取れるので、LLM に上書きさせません。
- **LLM の金額は、OCR の本文に実際にある数字のときだけ採る。**全角数字やカンマは正規化してから探します。
- **お預り・お釣り・小計・消費税・ポイント・残高の行にある数字は採らない。**

逆に、店名と日付は LLM の答えを使います。規則ベースの店名は「上から 6 行のうち、挨拶や電話番号でない最初の行」という作りで、「いらっしゃいませ」のような行を拾いがちだからです。日付は、`YYYY-MM-DD` の形で、実在する日で、今日の前後 1 年以内のときだけ採ります。2 月 30 日のような答えは捨てます。

### 失敗したレシートをそのままテストにする

このときの OCR の結果(塊ごとの文字・信頼度・座標)を JSON に保存し、回帰テストの入力にしました(`fixtures/familymart-receipt.json`)。テストでは、次の 3 点を確かめています。

```ts:src/shared/ocr/merge.test.ts(一部)
it("同じ視覚行を横に並べ直す", () => {
  const rows = toLayoutRows(familymart.lines);
  expect(rows).toContain("合計  ¥646");
  expect(rows).toContain("お預り  ¥1,000");
});

it("LLM がお預りを答えても合計行の金額を守る", () => {
  const r = mergeExtraction(base, llm({ total: 1000 }), TODAY);
  expect(r.amount).toBe(646);
});
```

LLM そのものは CI では動かせません。そこで「LLM が間違えた答えを返したら」を固定の値で表し、突き合わせの側が守れることをテストしています。LLM の出力を信じない前提にしておくと、モデルが変わっても壊れにくくなります。

## 音声入力では、LLM にカテゴリだけを任せた

レシートのない支出のために、話して記録する入口も作りました。「昨日コンビニで 580 円」のように話すと、フォームが埋まります。

### 音声も端末から出さない

音声認識は `SFSpeechRecognizer` を `ja-JP` で使い、リクエストに `requiresOnDeviceRecognition = true` を付けています。これを付けると、音声を Apple のサーバーにも送りません。`shouldReportPartialResults` も有効にして、話している途中の書き起こしも受け取ります。

Apple の説明では、端末内の認識はサーバーでの認識ほど正確ではないとされています。それでも外に出さないことを優先しました。端末内の認識に対応していない端末(`supportsOnDeviceRecognition` が false)では、音声の入口を出さず、文字の入力欄にします。キーボードのマイクで話すこともできます。

### LLM に全部任せると、日付と店名が崩れた

書き起こした文から支出を取り出す処理は、最初は LLM に任せるつもりでした。レシートと同じ `ExtractedExpense` の型を使い、「話した内容です」と前置きして渡す形です。ところが試すと、次のような答えが返りました。記事のために、Mac の Foundation Models でもう一度確かめた結果です(今日を 2026-11-28 として渡しています)。

| 話した内容 | LLM の答え | 問題 |
|---|---|---|
| おととい タクシー 2400円 | 日付 2026-11-27、店 タクシー | おとといは 11-26。タクシーは店ではない |
| ランチ 1200円 | 店 ランチ | 店名ではない |
| 11月3日 ドラッグストアで三千二百円 洗剤 | カテゴリ 食費 | 洗剤は日用品 |

金額は、漢数字や言い直し(「2000 円、いや 2300 円」)も含めて正しく取れていました。崩れたのは、日付の計算と、「何が店か」の判断です。時刻を話していないのに `00:00` と答えることもありました。

<!-- 本人: 実機で話して試したときに印象に残った誤りがあれば、1 例ほど足す(例: 言っていない店名「映画館」を補った、など)。 -->

### 決まった形のものは規則で取る

そこで役割を分けました。金額・日付・店名・メモは規則で取り(`parse-utterance.ts`)、LLM にはカテゴリの判断だけを任せます。規則で金額が取れなかったときだけ、LLM の金額を、発話の中にある数字なら使います。

```ts:src/shared/voice/index.ts(一部)
const h = parseUtterance(transcript, today);        // 規則: 金額・日付・店・メモ
const llm = await extractWithLlm(transcript, "voice", ctx.categories);

let amount = h.amount;
if (amount == null && llm && llm.total > 0 && numbersInText(transcript).has(llm.total)) {
  amount = llm.total;
}
const suggestion = suggestCategory(
  { merchantKey: merchantKey(h.merchant), text: transcript, llmCategory: llm?.category },
  ctx.history, ctx.categories);
```

規則の中身は、日本語の話し言葉の決まった形を拾うだけです。

- **日付:** 「今日」「昨日」「おととい」「N 日前」「M 月 D 日」。M 月 D 日が未来になるなら、去年とみなします。
- **金額:** 「円」か「¥」の付いた数字。漢数字(「三千二百」「1 万 2 千」)も数字に直します。金額が 2 つあれば、言い直しとみなして最後のほうを採ります。
- **店:** 「〜で」の前の語。ただし「PayPay で」「カードで」のような支払い方法は店にしません。
- **メモ:** 残った語から、「使った」「払った」などのつなぎの言葉を落としたもの。

日付の計算や「〜で」の切り出しは、規則で書けば必ず同じ答えになり、テストで固定できます。LLM の得意な「洗剤ならどのカテゴリか」のような判断だけを、LLM に残しました。

### カテゴリでも LLM は最後に聞く

カテゴリも、LLM の答えをすぐには使いません。決める順番は次のとおりです(`category-suggest.ts`)。

1. **同じ店で、その人が過去に選んだカテゴリ。**分け方は人によって違うので、本人の履歴がいちばん確かです。
2. **キーワードの辞書。**「ドラッグ」「洗剤」なら日用品、「タクシー」なら交通、など。
3. **LLM の判断。**辞書にない店や品物を補います。

LLM を最後にしたのは、上の表のように、ドラッグストアの洗剤を食費と答えるような揺れがあるためです。辞書はアプリの既定のカテゴリ名に結びつけているので、利用者がそのカテゴリを消したり名前を変えたりしたときは使いません。

## まとめと、まだ確かめていないこと

- Expo のローカルモジュールに、能力を問い合わせる関数(`getCapabilities`)を 1 つ用意すると、JS 側は「使えれば使う、なければ規則」と 1 か所で分岐できる。
- Foundation Models は podspec の `weak_frameworks` で弱くリンクし、`#if canImport` と `#available` と `availability` の 3 段で守る。
- OCR の結果を LLM に渡すときは、塊の並びのままにせず、中心の高さで「見た目の行」に並べ直す。
- LLM の数字は、本文に実在するかで裏を取る。決まった形で取れる値(合計の行)は LLM に上書きさせない。
- 話し言葉の日付や店名は、規則で取る。LLM には分類のような判断だけを任せ、それも本人の履歴や辞書の後に聞く。

一方で、次のことはまだ確かめていません。

- **iPhone での Foundation Models の結果。**この記事の LLM の数字は、すべて Mac で測ったものです。iPhone の実機では、記事のための測り直しをしていません。
- **言語の補正を切った効果。**`usesLanguageCorrection = false` にした前後で、読み取りの正答率を比べていません。
- **iOS 26 より前の OS での起動。**弱いリンクにしてありますが、古い OS の実機で起動を確かめた記録はありません。
- **処理時間。**Mac では、LLM の 1 回の呼び出しが 1〜3 秒ほどでした。iPhone での時間は測っていません。

<!-- 本人: 実機で試した範囲(端末名、OS の版、うまく読めた・読めなかったレシートの傾向)が言えるなら、ここに足す。言えなければこのコメントごと削除。 -->

## さいごに

<!-- 本人: 締めのひとことを 2〜3 文。例: 作ってみて分かったこと、次にやりたいこと、読者に聞きたいこと。投票やいいねを頼む文は入れない。 -->

この記事の仕組みは、iOS の家計簿アプリ「エンログ」で使っています(無料。記録は端末の中だけに保存します)。

https://apps.apple.com/jp/app/id6790129026

### 参考文献

- Apple Developer Documentation: [Generable](https://developer.apple.com/documentation/foundationmodels/generable)
- Apple Developer Documentation: [SystemLanguageModel](https://developer.apple.com/documentation/foundationmodels/systemlanguagemodel)
- Apple Developer Documentation: [GenerationOptions.temperature](https://developer.apple.com/documentation/foundationmodels/generationoptions/temperature)
- Apple Developer Documentation: [TN3193: Managing the on-device foundation model's context window](https://developer.apple.com/documentation/technotes/tn3193-managing-the-on-device-foundation-model-s-context-window)
- Apple Developer Documentation: [VNDocumentCameraViewController](https://developer.apple.com/documentation/visionkit/vndocumentcameraviewcontroller)
- Apple Developer Documentation: [usesLanguageCorrection](https://developer.apple.com/documentation/vision/vnrecognizetextrequest/useslanguagecorrection)
- Apple Developer Documentation: [requiresOnDeviceRecognition](https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/requiresondevicerecognition)
- Expo Documentation: [Get started with Expo Modules](https://docs.expo.dev/modules/get-started/)

<!--
事実の表(主張 | 根拠)。コードは origin/rn-migration(a9c86a0、App Store の v1.2.0 と同じ版)で確認。origin/main は旧 Web 版で mobile/ を含まない。

| 主張 | 根拠 |
|---|---|
| Expo SDK 57 | mobile/package.json:12 "expo": "~57.0.34" |
| ローカルモジュール modules/vision-ocr、Apple のみ | mobile/modules/vision-ocr/expo-module.config.json |
| 4 つの関数(getCapabilities / scanDocument / recognizeText / extractExpense) | mobile/modules/vision-ocr/index.ts:16-30、VisionOcrModule.swift:21,29,49,99 |
| requireOptionalNativeModule で null、Expo Go/Web では null | mobile/modules/vision-ocr/index.ts:2,32-33、src/shared/ocr/index.ts:55-57 |
| scanDocument は runOnQueue(.main) | VisionOcrModule.swift:47 |
| ページを一時 JPEG(0.9)に .completeFileProtection で書く | VisionOcrModule.swift:213-219 |
| 画像は OCR 後すぐ削除 | src/shared/ocr/index.ts:127,164-171 |
| ja-JP/en-US、.accurate、usesLanguageCorrection=false、revision 3 | VisionOcrModule.swift:78-84 |
| Apple: 補正を無効にすると速いが精度は下がる | https://developer.apple.com/documentation/vision/vnrecognizetextrequest/useslanguagecorrection |
| 写真は EXIF の向きを正規化、VNDetectDocumentSegmentationRequest + CIPerspectiveCorrection、0.95 超は補正しない | VisionOcrModule.swift:251-298 |
| 最低 OS 16.4、weak_frameworks FoundationModels | mobile/modules/vision-ocr/ios/VisionOcr.podspec:8,14 / App Store の minimumOsVersion 16.4(iTunes lookup API) |
| #if canImport / #available / availability の 3 段 | VisionOcrModule.swift:101-103,126-133 |
| availability の理由は deviceNotEligible / appleIntelligenceNotEnabled / modelNotReady | https://developer.apple.com/documentation/foundationmodels/systemlanguagemodel/availability-swift.enum/unavailablereason |
| @Generable ExtractedExpense と @Guide の文言、temperature 0 | VisionOcrModule.swift:137-151,172-174 |
| temperature は 0〜1、低いほど安定 | https://developer.apple.com/documentation/foundationmodels/generationoptions/temperature |
| 指示文にカテゴリ一覧と今日の日付 | VisionOcrModule.swift:157-162 |
| 2,500 字超で先頭 1,500 + 末尾 1,000 | VisionOcrModule.swift:169 |
| 端末内モデルの文脈は 4,096 トークン | TN3193 https://developer.apple.com/documentation/technotes/tn3193-managing-the-on-device-foundation-model-s-context-window |
| extractWithLlm は非対応・失敗で null、規則は常に走る | src/shared/ocr/index.ts:105-123,148-157 |
| 規則: 日付/時刻行を金額候補から除外、合計語、小計/税抜除外、「計」を入れない理由、y が近い金額、最大値フォールバック | src/shared/ocr/parse.ts:7-21,57-64,115-166 |
| 店名は上 6 行の最初の意味ある行 | src/shared/ocr/parse.ts:168-184 |
| 信頼度 0.5 未満で要確認、LLM 由来は 0.8 | src/shared/ocr/index.ts:27,205-210、merge.ts:43 / UI: features/add-expense/add-expense-form.tsx:192,206 |
| LLM がお預り ¥1,000 を合計と答えた(2026-11-28、Mac の Vision+FM) | merge.test.ts:92-93 のコメント、PROJECT_PLAN.md §12.12 |
| フィクスチャはテスト用に描いたレシートを Mac の Vision で OCR したもの | merge.test.ts:92 |
| 素の並びで ¥646(y=0.5362)が 合計(y=0.5349)より上 | fixtures/familymart-receipt.json(y 降順で並べて確認) |
| toLayoutRows の実装(中心の高さ、高さ×0.6、x 昇順、2 スペース結合) | src/shared/ocr/parse.ts:221-240 |
| 並べ直し後「合計  ¥646」「お預り  ¥1,000」 | merge.test.ts:98-102(vitest 42 件 緑、2026-12-08 実行)、同じ処理を Python で再現して全行を確認 |
| 再現: 素の並び → 1000×3、並べ直し → 646×3 | 2026-12-08 に scratchpad の Swift スクリプトで実測。Mac16,8 / macOS 26.6.2 / 同じ instructions・@Generable・temperature 0。店名・日時は両方正しい |
| merge の金額の規則(合計行優先、本文に実在、nonTotal 棄却、手がかりなしは 0.3) | src/shared/ocr/merge.ts:60-80 |
| nonTotal の語(お預/お釣/おつり/釣銭/小計/税抜/対象/消費税/内税/ポイント/残高) | src/shared/ocr/parse.ts:203-215,243-254 |
| 店名・日付は LLM を採用、日付は形式・実在・前後 1 年 | src/shared/ocr/merge.ts:29-40,82-97 |
| 回帰テストの内容 | src/shared/ocr/merge.test.ts:95-133 |
| SFSpeechRecognizer ja-JP、requiresOnDeviceRecognition=true、taskHint dictation | mobile/modules/speech-input/ios/SpeechInputModule.swift:8,82-85 |
| Apple: 端末内の認識はサーバーほど正確ではない | https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/requiresondevicerecognition |
| supportsOnDeviceRecognition が false なら使えない扱い、テキスト欄に代替 | SpeechInputModule.swift:19-22、src/shared/voice/index.ts:17-24、PROJECT_PLAN.md §12.12 |
| 音声で LLM がおととい・店名を崩した(当初の記録) | src/shared/voice/index.ts:27-29、PROJECT_PLAN.md §12.12 |
| 表の 3 例(おととい→11-27・店 タクシー / ランチを店 / 洗剤→食費)と 00:00 | 2026-12-08 に Mac で実測(上と同じ環境、voice の prompt を再現)。金額は試した 8 例すべて正しかった |
| 金額・日付・店・メモは規則、LLM はカテゴリ(と規則で金額が取れないときの補完) | src/shared/voice/index.ts:31-69 |
| 規則の内容(日付語、未来日は去年、円/¥、漢数字、最後の金額、「〜で」、支払い手段除外、メモ) | src/shared/voice/parse-utterance.ts:61-170、parse-utterance.test.ts |
| カテゴリの順番 履歴 → 辞書 → LLM、辞書は既定名がある時だけ | src/shared/lib/category-suggest.ts:1-3,13-16,183-219、category-suggest.test.ts:88-91 |
| クラウド試作は Lambda + Bedrock Claude Haiku 4.5、撤去済み、3 つの理由 | PROJECT_PLAN.md §11.2, §11.9 |
| LLM 呼び出しは Mac で 1〜3 秒 | 2026-12-08 実測(レシート 0.9〜3.1 秒、初回が最も遅い) |
| App Store のエンログは 1.2.0、無料 | https://itunes.apple.com/lookup?id=6790129026&country=jp(version 1.2.0、price 0、2026-12-05 公開) |
| 確かめていない: iPhone での FM の結果と時間、補正オフの効果、iOS 26 未満での起動 | 記事中に明記 |
-->
