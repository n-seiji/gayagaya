import {
  MAX_COMMENT_BODY_CHARS,
  SUPERCHATS,
  codePointLength,
  type SuperchatAmount,
} from "@nico-dou/shared";
import { postComment, type Me } from "./api";
import { chipGroup } from "./chips";
import { appendAll, element } from "./dom";
import { flyOff } from "./flyOff";
import { reveal, shake } from "./motion";
import { createFlowPreview } from "./preview";
import type { FlowSettings } from "./settings";

/** 残りがこの文字数以下になったら、数字の色を変えて知らせる。 */
const LOW_REMAINING_CHARS = 20;
const SENT_LABEL_MS = 1400;
const SUBMIT_LABEL = "送信";
const SENT_LABEL = "送信しました";

export type PostForm = Readonly<{
  element: HTMLFormElement;
  setFlow: (flow: FlowSettings) => void;
  showError: (message: string) => void;
}>;

const superchatColor = (amount: SuperchatAmount | undefined): string | undefined =>
  SUPERCHATS.find((superchat) => superchat.amount === amount)?.color;

const totalText = (total: number): string => `あなたのスパチャ合計金額: ${total} 円`;

const createSuperchatGroup = (onChange: (amount: SuperchatAmount | undefined) => void) =>
  chipGroup<SuperchatAmount | undefined>({
    label: "スパチャ",
    options: [
      { value: undefined, label: "なし" },
      ...SUPERCHATS.map((superchat) => ({
        value: superchat.amount,
        label: `${superchat.amount}円`,
        color: superchat.color,
      })),
    ],
    initial: undefined,
    columns: 3,
    onChange,
  });

/** 本文の入力欄と残り文字数。スパチャの色は枠に出して、流れたときの色を先に見せる。 */
const createComposer = (onInput: () => void) => {
  const box = element("div", "composer");
  const input = element("textarea", "comment-body");
  input.id = "comment-body";
  input.maxLength = MAX_COMMENT_BODY_CHARS;
  input.placeholder = "コメントを入力";
  input.setAttribute("aria-label", "コメント本文");
  const counter = element("span", "counter");
  appendAll(box, input, counter);

  const remaining = (): number => MAX_COMMENT_BODY_CHARS - codePointLength(input.value);
  const refresh = (): void => {
    const left = remaining();
    counter.textContent = `あと ${left} 文字`;
    counter.classList.toggle("is-low", left <= LOW_REMAINING_CHARS);
  };
  input.addEventListener("input", () => {
    refresh();
    onInput();
  });
  refresh();

  const setSuperchatColor = (color: string | undefined): void => {
    box.classList.toggle("has-superchat", color !== undefined);
    if (color) box.style.setProperty("--superchat-color", color);
    else box.style.removeProperty("--superchat-color");
  };
  const clear = (): void => {
    input.value = "";
    refresh();
  };
  return { element: box, input, remaining, setSuperchatColor, clear };
};

/** 本文が空白だけ、または上限を超えているときは送れない。 */
const isSendable = (body: string, remaining: number): boolean =>
  body.trim().length > 0 && remaining >= 0;

/** 投稿のカード (設計書 7)。本文、スパチャ、プレビュー、エラー、送信ボタンをまとめる。 */
export const createPostForm = (me: Me, initialFlow: FlowSettings): PostForm => {
  let flow = initialFlow;
  let busy = false;
  let sentTimer: number | undefined;

  const form = element("form", "card post-card");
  form.setAttribute("aria-label", "コメントを送る");
  const preview = createFlowPreview(flow);
  const composer = createComposer(() => {
    preview.setText(composer.input.value);
    refreshSubmit();
  });
  const superchat = createSuperchatGroup((amount) => {
    const color = superchatColor(amount);
    composer.setSuperchatColor(color);
    preview.setColor(color);
  });
  const total = element("p", "total", totalText(me.superchatTotal));
  const errorEl = element("p", "error");
  errorEl.setAttribute("role", "alert");
  const submitButton = element("button", "submit-button", SUBMIT_LABEL);
  submitButton.type = "submit";

  const canSend = (): boolean => !busy && isSendable(composer.input.value, composer.remaining());
  function refreshSubmit(): void {
    submitButton.disabled = !canSend();
  }
  refreshSubmit();

  const showError = (message: string): void => {
    errorEl.textContent = message;
    if (message) reveal(errorEl);
  };

  const flashSent = (): void => {
    window.clearTimeout(sentTimer);
    submitButton.classList.add("is-sent");
    submitButton.textContent = SENT_LABEL;
    sentTimer = window.setTimeout(() => {
      submitButton.classList.remove("is-sent");
      submitButton.textContent = SUBMIT_LABEL;
    }, SENT_LABEL_MS);
  };

  const submit = async (): Promise<void> => {
    if (!canSend()) return;
    const amount = superchat.get();
    const sent = {
      text: composer.input.value,
      direction: flow.direction,
      origin: composer.input.getBoundingClientRect(),
      color: superchatColor(amount),
    };
    busy = true;
    refreshSubmit();
    showError("");
    const result = await postComment({
      body: sent.text,
      direction: flow.direction,
      flowSpeed: flow.flowSpeed,
      superchatAmount: amount,
    });
    busy = false;
    if (!result.ok) {
      refreshSubmit();
      showError(result.error);
      shake(form);
      return;
    }
    flyOff(sent);
    composer.clear();
    preview.setText("");
    superchat.set(undefined);
    composer.setSuperchatColor(undefined);
    preview.setColor(undefined);
    total.textContent = totalText(result.data);
    refreshSubmit();
    flashSent();
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void submit();
  });
  composer.input.addEventListener("keydown", (event) => {
    if (event.isComposing || event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    form.requestSubmit();
  });

  appendAll(
    form,
    composer.element,
    preview.element,
    superchat.element,
    total,
    errorEl,
    submitButton,
  );

  return {
    element: form,
    setFlow: (next) => {
      flow = next;
      preview.setFlow(next);
    },
    showError,
  };
};
