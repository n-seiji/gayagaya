import { appendGayaText, element } from "./dom";
import { pop } from "./motion";

export type ChipOption<T> = Readonly<{
  value: T;
  label: string;
  color?: string;
  icon?: () => Node;
}>;

export type ChipGroupInput<T> = Readonly<{
  label: string;
  options: readonly ChipOption<T>[];
  initial: T;
  /** 1 行に並べる数。 */
  columns: number;
  onChange?: (value: T) => void;
}>;

export type ChipGroup<T> = Readonly<{
  element: HTMLElement;
  get: () => T;
  set: (value: T) => void;
}>;

const createChip = <T>(option: ChipOption<T>): HTMLButtonElement => {
  const button = element("button", "chip");
  if (!option.icon) {
    // ボタンは flex なので、文字を 1 つの span に包む (濁点の span が別の項目になって gap が入るのを防ぐ)。
    const label = element("span", "chip-label");
    appendGayaText(label, option.label);
    button.appendChild(label);
  }
  button.type = "button";
  button.setAttribute("aria-label", option.label);
  if (option.icon) {
    button.classList.add("chip-icon");
    button.appendChild(option.icon());
  }
  if (option.color) {
    button.dataset.color = option.color;
    button.style.setProperty("--chip-color", option.color);
  }
  return button;
};

/** 選択肢をボタンで並べ、選んだ値だけを状態として持つ。 */
export const chipGroup = <T>(input: ChipGroupInput<T>): ChipGroup<T> => {
  const group = element("div", "field chip-field");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", input.label);
  const heading = element("span", "field-label");
  appendGayaText(heading, input.label);
  group.appendChild(heading);
  const row = element("div", "chip-row");
  row.style.setProperty("--columns", String(input.columns));
  group.appendChild(row);

  let selected = input.initial;
  const buttons = input.options.map(createChip);
  const paint = (): void => {
    for (const [index, button] of buttons.entries()) {
      const active = input.options[index]?.value === selected;
      button.classList.toggle("is-selected", active);
      button.setAttribute("aria-pressed", String(active));
    }
  };

  for (const [index, button] of buttons.entries()) {
    const option = input.options[index];
    if (!option) continue;
    button.addEventListener("click", () => {
      selected = option.value;
      paint();
      pop(button);
      input.onChange?.(option.value);
    });
    row.appendChild(button);
  }
  paint();

  return {
    element: group,
    get: () => selected,
    set: (value) => {
      selected = value;
      paint();
    },
  };
};
