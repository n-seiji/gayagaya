import {
  DEFAULT_DIRECTION,
  DEFAULT_FLOW_SPEED,
  isDirection,
  isFlowSpeed,
  type Direction,
  type FlowSpeed,
} from "@nico-dou/shared";

export type FlowSettings = Readonly<{ direction: Direction; flowSpeed: FlowSpeed }>;

const DIRECTION_STORAGE_KEY = "nico-dou:direction";
const FLOW_SPEED_STORAGE_KEY = "nico-dou:flowSpeed";

const readItem = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    // localStorage が使えない環境 (プライベートモードなど) は未保存として扱い、既定に落とす。
    return null;
  }
};

/** ブラウザに保存した向きと速度を読む。壊れた値や読めない環境では既定に落とす。 */
export const loadFlowSettings = (): FlowSettings => {
  const direction = readItem(DIRECTION_STORAGE_KEY) ?? "";
  const flowSpeed = readItem(FLOW_SPEED_STORAGE_KEY);
  return {
    direction: isDirection(direction) ? direction : DEFAULT_DIRECTION,
    flowSpeed: isFlowSpeed(flowSpeed) ? flowSpeed : DEFAULT_FLOW_SPEED,
  };
};

/** 選び直した設定を保存する。保存できなくてもその投稿には効かせる。 */
export const saveFlowSettings = (settings: FlowSettings): void => {
  try {
    localStorage.setItem(DIRECTION_STORAGE_KEY, settings.direction);
    localStorage.setItem(FLOW_SPEED_STORAGE_KEY, settings.flowSpeed);
  } catch {
    // 保存が失敗しても投稿は続けられる。
  }
};
