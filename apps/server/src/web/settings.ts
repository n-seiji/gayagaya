import {
  DEFAULT_DIRECTION,
  DEFAULT_FLOW_SPEED,
  DEFAULT_TEXT_SIZE,
  isDirection,
  isFlowSpeed,
  isTextSize,
  type Direction,
  type FlowSpeed,
  type TextSize,
} from "@gayagaya/shared";

export type FlowSettings = Readonly<{
  direction: Direction;
  flowSpeed: FlowSpeed;
  textSize: TextSize;
}>;

const DIRECTION_STORAGE_KEY = "gayagaya:direction";
const FLOW_SPEED_STORAGE_KEY = "gayagaya:flowSpeed";
const TEXT_SIZE_STORAGE_KEY = "gayagaya:textSize";

const readItem = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    // localStorage が使えない環境 (プライベートモードなど) は未保存として扱い、既定に落とす。
    return null;
  }
};

/** ブラウザに保存した向き・速度・大きさを読む。壊れた値や読めない環境では既定に落とす。 */
export const loadFlowSettings = (): FlowSettings => {
  const direction = readItem(DIRECTION_STORAGE_KEY) ?? "";
  const flowSpeed = readItem(FLOW_SPEED_STORAGE_KEY);
  const textSize = readItem(TEXT_SIZE_STORAGE_KEY);
  return {
    direction: isDirection(direction) ? direction : DEFAULT_DIRECTION,
    flowSpeed: isFlowSpeed(flowSpeed) ? flowSpeed : DEFAULT_FLOW_SPEED,
    textSize: isTextSize(textSize) ? textSize : DEFAULT_TEXT_SIZE,
  };
};

/** 選び直した設定を保存する。保存できなくてもその投稿には効かせる。 */
export const saveFlowSettings = (settings: FlowSettings): void => {
  try {
    localStorage.setItem(DIRECTION_STORAGE_KEY, settings.direction);
    localStorage.setItem(FLOW_SPEED_STORAGE_KEY, settings.flowSpeed);
    localStorage.setItem(TEXT_SIZE_STORAGE_KEY, settings.textSize);
  } catch {
    // 保存が失敗しても投稿は続けられる。
  }
};

const NICKNAME_STORAGE_KEY = "gayagaya:nickname";

/** 前に参加したときのニックネームを読む。無ければ空文字列。 */
export const loadNickname = (): string => readItem(NICKNAME_STORAGE_KEY) ?? "";

/** 参加できたニックネームを、次回の入力欄の初期値として保存する。 */
export const saveNickname = (nickname: string): void => {
  try {
    localStorage.setItem(NICKNAME_STORAGE_KEY, nickname);
  } catch {
    // 保存できなくても参加は続けられる。
  }
};
