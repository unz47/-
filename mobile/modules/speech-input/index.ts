// JS から見たローカルネイティブモジュール SpeechInput（端末内音声認識のみ・外部送信なし）。
// dev build / ストア版でのみ存在。Expo Go / Web では null。
import {
  requireOptionalNativeModule,
  type EventSubscription,
} from "expo-modules-core";

export interface SpeechResultEvent {
  text: string;
  isFinal: boolean;
}

type SpeechEvents = {
  onResult: (e: SpeechResultEvent) => void;
  onEnd: () => void;
  onError: (e: { message: string }) => void;
};

export interface SpeechInputNativeModule {
  /** 端末内認識（ja-JP）に対応しているか。 */
  isAvailable(): boolean;
  /** 音声認識＋マイクの権限。両方許可で true。 */
  requestPermissions(): Promise<boolean>;
  start(): Promise<void>;
  /** 録音を止めて確定（onResult(isFinal) → onEnd）。 */
  stop(): void;
  cancel(): void;
  addListener<K extends keyof SpeechEvents>(
    event: K,
    listener: SpeechEvents[K],
  ): EventSubscription;
}

export const SpeechInput =
  requireOptionalNativeModule<SpeechInputNativeModule>("SpeechInput");
