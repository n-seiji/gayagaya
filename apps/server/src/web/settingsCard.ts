import {
  DIRECTIONS,
  FLOW_SPEEDS,
  TEXT_SIZES,
  type Direction,
  type FlowSpeed,
  type TextSize,
} from "@gayagaya/shared";
import { chipGroup } from "./chips";
import { arrowIcon } from "./directions";
import { appendAll, element } from "./dom";
import { saveFlowSettings, type FlowSettings } from "./settings";
import { t } from "./texts";

const DIRECTION_COLUMNS = 4;
// 英語の "Ultrafast" が 360px の画面で 4 列の 1 つに収まらないので、2 列で 2 段に並べる。
const SPEED_COLUMNS = 2;
const SIZE_COLUMNS = 3;

const speedIds = (): readonly FlowSpeed[] => Object.keys(FLOW_SPEEDS) as FlowSpeed[];

/** 閉じていても今の向き・速度・大きさが分かるよう、見出しの右に出す。 */
const renderSummaryValues = (target: HTMLElement, flow: FlowSettings): void => {
  target.replaceChildren(
    arrowIcon(flow.direction),
    document.createTextNode(` · ${t.speedLabels[flow.flowSpeed]} · ${t.sizeLabels[flow.textSize]}`),
  );
};

/** 向き・速度・大きさを選ぶ折り畳みのカード (設計書 4.4、4.9、7)。選んだ値は保存して次回も引き継ぐ。 */
export const createSettingsCard = (
  initial: FlowSettings,
  onChange: (flow: FlowSettings) => void,
): HTMLElement => {
  let current = initial;
  const card = element("details", "card settings-card");
  const summary = element("summary", "settings-summary");
  summary.appendChild(element("span", "settings-title", t.settingsTitle));
  const values = element("span", "settings-values");
  summary.appendChild(values);
  renderSummaryValues(values, current);

  const update = (next: FlowSettings): void => {
    current = next;
    saveFlowSettings(next);
    renderSummaryValues(values, next);
    onChange(next);
  };

  const directionGroup = chipGroup<Direction>({
    label: t.directionGroupLabel,
    options: DIRECTIONS.map((direction) => ({
      value: direction,
      label: t.directionAria[direction],
      icon: () => arrowIcon(direction),
    })),
    initial: initial.direction,
    columns: DIRECTION_COLUMNS,
    onChange: (direction) => update({ ...current, direction }),
  });
  const speedGroup = chipGroup<FlowSpeed>({
    label: t.speedGroupLabel,
    options: speedIds().map((id) => ({ value: id, label: t.speedLabels[id] })),
    initial: initial.flowSpeed,
    columns: SPEED_COLUMNS,
    onChange: (flowSpeed) => update({ ...current, flowSpeed }),
  });
  const sizeGroup = chipGroup<TextSize>({
    label: t.sizeGroupLabel,
    options: TEXT_SIZES.map((id) => ({ value: id, label: t.sizeLabels[id] })),
    initial: initial.textSize,
    columns: SIZE_COLUMNS,
    onChange: (textSize) => update({ ...current, textSize }),
  });

  const body = element("div", "settings-body");
  appendAll(
    body,
    element("p", "card-note", t.settingsNote),
    directionGroup.element,
    speedGroup.element,
    sizeGroup.element,
  );
  appendAll(card, summary, body);
  return card;
};
