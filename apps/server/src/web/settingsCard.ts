import { DIRECTIONS, FLOW_SPEEDS, type Direction, type FlowSpeed } from "@nico-dou/shared";
import { chipGroup } from "./chips";
import { arrowIcon, DIRECTION_ARIA } from "./directions";
import { appendAll, element } from "./dom";
import { saveFlowSettings, type FlowSettings } from "./settings";

const DIRECTION_COLUMNS = 4;
const SPEED_COLUMNS = 3;

const speedIds = (): readonly FlowSpeed[] => Object.keys(FLOW_SPEEDS) as FlowSpeed[];

/** 閉じていても今の向きと速度が分かるよう、見出しの右に出す。 */
const renderSummaryValues = (target: HTMLElement, flow: FlowSettings): void => {
  target.replaceChildren(
    arrowIcon(flow.direction),
    document.createTextNode(`・${FLOW_SPEEDS[flow.flowSpeed].label}`),
  );
};

/** 向きと速度を選ぶ折り畳みのカード (設計書 4.4、7)。選んだ値は保存して次回も引き継ぐ。 */
export const createSettingsCard = (
  initial: FlowSettings,
  onChange: (flow: FlowSettings) => void,
): HTMLElement => {
  let current = initial;
  const card = element("details", "card settings-card");
  const summary = element("summary", "settings-summary");
  summary.appendChild(element("span", "settings-title", "流れの設定"));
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
    label: "向き",
    options: DIRECTIONS.map((direction) => ({
      value: direction,
      label: DIRECTION_ARIA[direction],
      icon: () => arrowIcon(direction),
    })),
    initial: initial.direction,
    columns: DIRECTION_COLUMNS,
    onChange: (direction) => update({ ...current, direction }),
  });
  const speedGroup = chipGroup<FlowSpeed>({
    label: "速度",
    options: speedIds().map((id) => ({ value: id, label: FLOW_SPEEDS[id].label })),
    initial: initial.flowSpeed,
    columns: SPEED_COLUMNS,
    onChange: (flowSpeed) => update({ ...current, flowSpeed }),
  });

  const body = element("div", "settings-body");
  appendAll(
    body,
    element("p", "card-note", "向きと速度は次回も引き継がれます"),
    directionGroup.element,
    speedGroup.element,
  );
  appendAll(card, summary, body);
  return card;
};
