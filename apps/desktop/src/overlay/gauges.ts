import { COMBO_TRIGGER_COUNT, REACTIONS } from "@nico-dou/shared";
import type { ComboGauge } from "./combo";

export const createGaugeLayer = (
  stage: HTMLElement,
): { render(gauges: readonly ComboGauge[]): void } => {
  const gaugeBox = document.createElement("div");
  gaugeBox.className = "combo-gauges";
  gaugeBox.style.display = "none";
  stage.append(gaugeBox);
  let lastGaugeKey = "";

  const render = (gauges: readonly ComboGauge[]): void => {
    const key = gauges.map((gauge) => `${gauge.reaction}:${gauge.count}`).join(",");
    if (key === lastGaugeKey) return;
    lastGaugeKey = key;
    gaugeBox.replaceChildren();
    gaugeBox.style.display = gauges.length > 0 ? "flex" : "none";
    for (const gauge of gauges) {
      const emoji = REACTIONS.find((reaction) => reaction.id === gauge.reaction)?.emoji ?? "•";
      const row = document.createElement("div");
      row.className = "combo-gauge-row";
      const label = document.createElement("span");
      label.textContent = `${emoji} ×${gauge.count}`;
      const bar = document.createElement("div");
      bar.className = "combo-gauge-bar";
      const fill = document.createElement("div");
      fill.className = "combo-gauge-fill";
      fill.style.width = `${Math.min(100, (gauge.count / COMBO_TRIGGER_COUNT) * 100)}%`;
      bar.appendChild(fill);
      row.append(label, bar);
      gaugeBox.appendChild(row);
    }
  };

  return { render };
};
