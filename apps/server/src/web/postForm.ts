import {
  MAX_COMMENT_BODY_CHARS,
  SUPERCHATS,
  codePointLength,
  formatAmount,
  type SuperchatAmount,
} from "@gayagaya/shared";
import { postComment } from "./api";
import { chipGroup } from "./chips";
import { appendAll, element } from "./dom";
import { flyOff } from "./flyOff";
import { createNudge } from "./firstPost";
import { reveal, shake } from "./motion";
import { createFlowPreview } from "./preview";
import type { FlowSettings } from "./settings";
import {
  COMMENT_ARIA_LABEL,
  COMMENT_PLACEHOLDER,
  FORM_TITLE,
  NUDGE_LABEL,
  SENT_LABEL,
  SUBMIT_LABEL,
  SUPERCHAT_GROUP_LABEL,
  SUPERCHAT_NONE_LABEL,
  charsLeftText,
} from "./texts";

/** 残りがこの文字数以下になったら、数字の色を変えて知らせる。 */
const LOW_REMAINING_CHARS = 20;
const SENT_LABEL_MS = 1400;

export type PostForm = Readonly<{
  element: HTMLFormElement;
  setFlow: (flow: FlowSettings) => void;
  showError: (message: string) => void;
}>;

const superchatOf = (amount: SuperchatAmount | undefined) =>
  SUPERCHATS.find((superchat) => superchat.amount === amount);

const createSuperchatGroup = (onChange: (amount: SuperchatAmount | undefined) => void) =>
  chipGroup<SuperchatAmount | undefined>({
    label: SUPERCHAT_GROUP_LABEL,
    options: [
      { value: undefined, label: SUPERCHAT_NONE_LABEL },
      ...SUPERCHATS.map((superchat) => ({
        value: superchat.amount,
        label: formatAmount(superchat.amount),
        color: superchat.uiColor,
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
  input.placeholder = COMMENT_PLACEHOLDER;
  input.setAttribute("aria-label", COMMENT_ARIA_LABEL);
  const counter = element("span", "counter");
  appendAll(box, input, counter);

  const remaining = (): number => MAX_COMMENT_BODY_CHARS - codePointLength(input.value);
  const refresh = (): void => {
    const left = remaining();
    counter.textContent = charsLeftText(left);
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
  const setText = (text: string): void => {
    input.value = text;
    refresh();
  };
  return { element: box, input, remaining, setSuperchatColor, setText };
};

/** 本文が空白だけ、または上限を超えているときは送れない。 */
const isSendable = (body: string, remaining: number): boolean =>
  body.trim().length > 0 && remaining >= 0;

/** 送信ボタンと、送れたときに「Sent」へ一瞬変える動き。最初の 1 通だけ、押す先を示す輪とラベルを添える。 */
const createSubmitButton = () => {
  const row = element("div", "submit-row");
  const button = element("button", "submit-button", SUBMIT_LABEL);
  button.type = "submit";
  const nudgeLabel = element("span", "submit-nudge", NUDGE_LABEL);
  // ボタンの名前は「Send」で足りる。ラベルは見た目だけの案内。
  nudgeLabel.setAttribute("aria-hidden", "true");
  appendAll(row, button, nudgeLabel);
  const setNudge = (active: boolean): void => {
    button.classList.toggle("is-nudged", active);
    nudgeLabel.hidden = !active;
  };
  let sentTimer: number | undefined;
  const flashSent = (): void => {
    window.clearTimeout(sentTimer);
    button.classList.add("is-sent");
    button.textContent = SENT_LABEL;
    sentTimer = window.setTimeout(() => {
      button.classList.remove("is-sent");
      button.textContent = SUBMIT_LABEL;
    }, SENT_LABEL_MS);
  };
  return { element: row, button, flashSent, setNudge };
};

const createErrorLine = () => {
  const line = element("p", "error");
  line.setAttribute("role", "alert");
  const show = (message: string): void => {
    line.textContent = message;
    if (message) reveal(line);
  };
  return { element: line, show };
};

/** 投稿のカード (設計書 7)。見出し、本文、スパチャ、プレビュー、エラー、送信ボタンをまとめる。 */
export const createPostForm = (
  roomId: string,
  publicKey: Uint8Array<ArrayBuffer>,
  initialFlow: FlowSettings,
  firstLine: string,
): PostForm => {
  let flow = initialFlow;
  let busy = false;

  const form = element("form", "card post-card");
  const title = element("h2", "card-title", FORM_TITLE);
  title.id = "post-card-title";
  form.setAttribute("aria-labelledby", title.id);
  const preview = createFlowPreview(flow);
  const composer = createComposer(() => {
    preview.setText(composer.input.value);
    refreshSubmit();
  });
  // 枠と点は画面になじむ色 (uiColor)、プレビューと飛ぶ文字は発表者の画面に流れる色 (color) を使う。
  const superchat = createSuperchatGroup((amount) => {
    const tier = superchatOf(amount);
    composer.setSuperchatColor(tier?.uiColor);
    preview.setColor(tier?.color);
  });
  const error = createErrorLine();
  const submitButton = createSubmitButton();
  // 最初の 1 通だけ。入力欄を触る、フォーカスする、送ろうとすると消え、送れなくても戻さない。
  const nudge = createNudge(submitButton.setNudge);
  submitButton.setNudge(true);
  composer.setText(firstLine);
  preview.setText(firstLine);

  const canSend = (): boolean => !busy && isSendable(composer.input.value, composer.remaining());
  function refreshSubmit(): void {
    submitButton.button.disabled = !canSend();
  }
  refreshSubmit();

  const resetAfterSend = (): void => {
    composer.setText("");
    preview.setText("");
    superchat.set(undefined);
    composer.setSuperchatColor(undefined);
    preview.setColor(undefined);
  };

  const submit = async (): Promise<void> => {
    if (!canSend()) return;
    nudge.dismiss();
    const amount = superchat.get();
    const sent = {
      text: composer.input.value,
      direction: flow.direction,
      origin: composer.input.getBoundingClientRect(),
      color: superchatOf(amount)?.color,
    };
    busy = true;
    refreshSubmit();
    error.show("");
    const result = await postComment(roomId, publicKey, {
      body: sent.text,
      direction: flow.direction,
      flowSpeed: flow.flowSpeed,
      superchatAmount: amount,
    });
    busy = false;
    if (!result.ok) {
      refreshSubmit();
      error.show(result.error);
      shake(form);
      return;
    }
    flyOff(sent);
    resetAfterSend();
    refreshSubmit();
    submitButton.flashSent();
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void submit();
  });
  composer.input.addEventListener("input", nudge.dismiss);
  composer.input.addEventListener("focus", nudge.dismiss);
  composer.input.addEventListener("keydown", (event) => {
    if (event.isComposing || event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    form.requestSubmit();
  });

  appendAll(
    form,
    title,
    composer.element,
    preview.element,
    superchat.element,
    error.element,
    submitButton.element,
  );

  return {
    element: form,
    setFlow: (next) => {
      flow = next;
      preview.setFlow(next);
    },
    showError: error.show,
  };
};
