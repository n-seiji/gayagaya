import { DIRECTIONS, FLOW_SPEEDS, type Direction, type FlowSpeed } from "@gayagaya/shared";
import { chipGroup } from "./chips";
import { arrowIcon, DIRECTION_ARIA } from "./directions";
import { appendAll, element } from "./dom";
import { saveFlowSettings, type FlowSettings } from "./settings";
import { DIRECTION_GROUP_LABEL, SETTINGS_NOTE, SETTINGS_TITLE, SPEED_GROUP_LABEL } from "./texts";

const DIRECTION_COLUMNS = 4;
// "Ultrafast" が 360px の画面で 4 列の 1 つに収まらないので、2 列で 2 段に並べる。
const SPEED_COLUMNS = 2;

const speedIds = (): readonly FlowSpeed[] => Object.keys(FLOW_SPEEDS) as FlowSpeed[];

/** 閉じていても今の向きと速度が分かるよう、見出しの右に出す。 */
const renderSummaryValues = (target: HTMLElement, flow: FlowSettings): void => {
  target.replaceChildren(
    arrowIcon(flow.direction),
    document.createTextNode(` · ${FLOW_SPEEDS[flow.flowSpeed].label}`),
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
  summary.appendChild(element("span", "settings-title", SETTINGS_TITLE));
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
    label: DIRECTION_GROUP_LABEL,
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
    label: SPEED_GROUP_LABEL,
    options: speedIds().map((id) => ({ value: id, label: FLOW_SPEEDS[id].label })),
    initial: initial.flowSpeed,
    columns: SPEED_COLUMNS,
    onChange: (flowSpeed) => update({ ...current, flowSpeed }),
  });

  const body = element("div", "settings-body");
  appendAll(
    body,
    element("p", "card-note", SETTINGS_NOTE),
    directionGroup.element,
    speedGroup.element,
  );
  appendAll(card, summary, body);
  return card;
};
