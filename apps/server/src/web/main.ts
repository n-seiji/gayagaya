import {
  DEFAULT_DIRECTION,
  DEFAULT_FLOW_SPEED,
  DIRECTIONS,
  FLOW_SPEEDS,
  MAX_COMMENT_BODY_CHARS,
  MAX_REACTIONS_PER_REQUEST,
  REACTIONS,
  SUPERCHATS,
  codePointLength,
  isDirection,
  isFlowSpeed,
  type Direction,
  type FlowSpeed,
  type ReactionId,
  type SuperchatAmount,
} from "@nico-dou/shared";
import "./style.css";

/**
 * 向きの矢印アイコン。24x24 の線画を自作する (方角や八卦の名前は出さない)。
 * まっすぐ・ジグザグ・カーブを混ぜ、オーバーレイの動きも同じ形を使う。
 */
const DIRECTION_ARROWS: Readonly<Record<Direction, readonly string[]>> = {
  rtl: ["M22 12H6", "M12 6l-6 6 6 6"],
  ltr: ["M2 12h16", "M12 6l6 6-6 6"],
  ttb: ["M12 2v4l-4 4 4 4-4 4 4 4", "M7 17l5 5 5-5"],
  btt: ["M5 21C14 21 18 16 18 4", "M13 9l5-5 5 5"],
  "tl-br": ["M3 3C5 13 8 15 17 17", "M12 17h5v-5"],
  "tr-bl": ["M21 3l-6 2 4 4-6 2 4 4-6 2", "M16 17h-5v-5"],
  "bl-tr": ["M3 21C11 21 19 14 21 3", "M16 8h5v-5"],
  "br-tl": ["M21 21L8 8", "M13 8H8v5"],
};

/** 読み上げ用の向きの名前。画面には出さない。 */
const DIRECTION_ARIA: Readonly<Record<Direction, string>> = {
  rtl: "右から左へ流れる",
  ltr: "左から右へ流れる",
  ttb: "上から下へ流れる",
  btt: "下から上へ流れる",
  "tl-br": "左上から右下へ流れる",
  "tr-bl": "右上から左下へ流れる",
  "bl-tr": "左下から右上へ流れる",
  "br-tl": "右下から左上へ流れる",
};

const SVG_NS = "http://www.w3.org/2000/svg";

/** 向きの矢印アイコンを作る。 */
const arrowIcon = (direction: Direction): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "arrow-icon");
  svg.setAttribute("aria-hidden", "true");
  for (const d of DIRECTION_ARROWS[direction]) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
};

type Me = Readonly<{ name: string; email: string; superchatTotal: number }>;

const GENERIC_ERROR = "送信に失敗しました。もう一度お試しください";

const DIRECTION_STORAGE_KEY = "nico-dou:direction";
const FLOW_SPEED_STORAGE_KEY = "nico-dou:flowSpeed";

/** ブラウザに保存した向きを読む。壊れた値や読めない環境では既定に落とす。 */
const loadDirection = (): Direction => {
  try {
    const saved = localStorage.getItem(DIRECTION_STORAGE_KEY) ?? "";
    return isDirection(saved) ? saved : DEFAULT_DIRECTION;
  } catch {
    return DEFAULT_DIRECTION;
  }
};

/** ブラウザに保存した速度を読む。壊れた値や読めない環境では既定に落とす。 */
const loadFlowSpeed = (): FlowSpeed => {
  try {
    const saved = localStorage.getItem(FLOW_SPEED_STORAGE_KEY);
    return isFlowSpeed(saved) ? saved : DEFAULT_FLOW_SPEED;
  } catch {
    return DEFAULT_FLOW_SPEED;
  }
};

/** 選び直した設定を保存する。保存できなくてもその投稿には効かせる。 */
const saveSetting = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 保存が失敗しても投稿は続けられる。
  }
};

const root = document.getElementById("app");
if (!root) throw new Error("app root element not found");

const element = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  // 投稿やサーバーの文字列は必ず textContent で描く。
  if (text !== undefined) el.textContent = text;
  return el;
};

type ChipOption<T> = Readonly<{
  value: T;
  label: string;
  color?: string;
  icon?: () => Node;
}>;
type ChipGroup<T> = Readonly<{
  element: HTMLElement;
  get: () => T;
  set: (value: T) => void;
}>;

/** 選択肢をボタンで並べ、選んだ値だけを状態として持つ。 */
const chipGroup = <T>(
  labelText: string,
  options: readonly ChipOption<T>[],
  initial: T,
  onChange?: (value: T) => void,
): ChipGroup<T> => {
  const group = element("div", "field chip-field");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", labelText);
  group.appendChild(element("span", "field-label", labelText));
  const row = element("div", "chip-row");
  group.appendChild(row);

  let selected = initial;
  const buttons: HTMLButtonElement[] = [];
  const paint = (): void => {
    for (const [index, button] of buttons.entries()) {
      const active = options[index]?.value === selected;
      button.classList.toggle("is-selected", active);
      button.setAttribute("aria-pressed", String(active));
    }
  };

  for (const option of options) {
    const button = element("button", "chip", option.icon ? undefined : option.label);
    button.type = "button";
    button.setAttribute("aria-label", option.label);
    if (option.icon) {
      button.classList.add("chip-icon");
      button.appendChild(option.icon());
    }
    if (option.color) {
      button.style.setProperty("--chip-color", option.color);
      button.dataset.color = option.color;
    }
    button.addEventListener("click", () => {
      selected = option.value;
      paint();
      onChange?.(option.value);
    });
    buttons.push(button);
    row.appendChild(button);
  }
  paint();

  return {
    element: group,
    get: () => selected,
    set: (value: T): void => {
      selected = value;
      paint();
    },
  };
};

/** サーバーが返した `{ error }` の文を取り出す。読めなければ汎用文を返す。 */
const errorMessageFrom = async (response: Response): Promise<string> => {
  try {
    const data = (await response.json()) as { error?: unknown };
    return typeof data.error === "string" && data.error.length > 0 ? data.error : GENERIC_ERROR;
  } catch {
    return GENERIC_ERROR;
  }
};

const renderLogin = (errorText = ""): void => {
  const container = element("div", "app");
  const link = element("a", "login-button", "Google でログイン");
  link.href = "/auth/google/start";
  container.appendChild(link);
  if (errorText) {
    container.appendChild(element("p", "error", errorText));
  }
  root.replaceChildren(container);
};

const renderPosting = (me: Me): void => {
  const container = element("div", "app");

  // 上部のバー。誰としてログインしているかと、ログアウトを置く。
  const topBar = element("header", "top-bar");
  topBar.appendChild(element("span", "top-user", `${me.name} さん`));
  const logoutButton = element("button", "logout-button", "ログアウト");
  logoutButton.type = "button";
  topBar.appendChild(logoutButton);

  // 設定のカード。向きと速度は投稿ごとに保ち、前回の値を localStorage から読む (設計書 4.4、7)。
  // 折り畳めるようにし、閉じていても今の選択が分かるようにする。
  const settings = element("details", "card settings-card");
  const settingsSummary = element("summary", "settings-summary");
  settingsSummary.appendChild(element("span", "settings-title", "流れの設定"));
  const settingsValues = element("span", "settings-values");
  settingsSummary.appendChild(settingsValues);
  settings.appendChild(settingsSummary);
  const settingsBody = element("div", "settings-body");

  const updateSettingsValues = (): void => {
    settingsValues.replaceChildren(
      arrowIcon(directionGroup.get()),
      document.createTextNode(`・${FLOW_SPEEDS[flowSpeedGroup.get()].label}`),
    );
  };

  const directionGroup = chipGroup<Direction>(
    "向き",
    DIRECTIONS.map((direction) => ({
      value: direction,
      label: DIRECTION_ARIA[direction],
      icon: () => arrowIcon(direction),
    })),
    loadDirection(),
    (value) => {
      saveSetting(DIRECTION_STORAGE_KEY, value);
      updateSettingsValues();
    },
  );
  const flowSpeedGroup = chipGroup<FlowSpeed>(
    "速度",
    (Object.keys(FLOW_SPEEDS) as FlowSpeed[]).map((id) => ({
      value: id,
      label: FLOW_SPEEDS[id].label,
    })),
    loadFlowSpeed(),
    (value) => {
      saveSetting(FLOW_SPEED_STORAGE_KEY, value);
      updateSettingsValues();
    },
  );
  updateSettingsValues();

  settingsBody.appendChild(element("p", "card-note", "向きと速度は次回も引き継がれます"));
  settingsBody.appendChild(directionGroup.element);
  settingsBody.appendChild(flowSpeedGroup.element);
  settings.appendChild(settingsBody);

  // 投稿のカード。本文、スパチャ、残り文字数、エラー、送信ボタンをまとめる。
  const form = element("form", "card post-card");
  form.appendChild(element("h2", "card-title", "コメントを送る"));

  const bodyInput = element("textarea", "comment-body");
  bodyInput.id = "comment-body";
  bodyInput.maxLength = MAX_COMMENT_BODY_CHARS;
  bodyInput.placeholder = "コメントを入力";
  bodyInput.setAttribute("aria-label", "コメント本文");
  const counter = element("span", "counter");
  const updateCounter = (): void => {
    const remaining = MAX_COMMENT_BODY_CHARS - codePointLength(bodyInput.value);
    counter.textContent = `あと ${remaining} 文字`;
  };
  bodyInput.addEventListener("input", updateCounter);
  updateCounter();

  // スパチャは送るコメントに付くので、送信ボタンと同じカードに置く。
  const superchatGroup = chipGroup<SuperchatAmount | undefined>(
    "スパチャ",
    [
      { value: undefined, label: "なし" },
      ...SUPERCHATS.map((superchat) => ({
        value: superchat.amount,
        label: `${superchat.amount}円`,
        color: superchat.color,
      })),
    ],
    undefined,
  );
  const total = element("p", "total", `あなたのスパチャ合計金額: ${me.superchatTotal} 円`);

  const errorEl = element("p", "error");
  errorEl.setAttribute("role", "alert");

  const submitButton = element("button", "submit-button", "送信");
  submitButton.type = "submit";

  form.appendChild(bodyInput);
  form.appendChild(counter);
  form.appendChild(superchatGroup.element);
  form.appendChild(total);
  form.appendChild(errorEl);
  form.appendChild(submitButton);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitComment();
  });

  const submitComment = async (): Promise<void> => {
    const superchatAmount = superchatGroup.get();
    const payload = {
      body: bodyInput.value,
      direction: directionGroup.get(),
      flowSpeed: flowSpeedGroup.get(),
      clientId: crypto.randomUUID(),
      ...(superchatAmount === undefined ? {} : { superchatAmount }),
    };
    submitButton.disabled = true;
    errorEl.textContent = "";
    try {
      const response = await fetch("/api/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        errorEl.textContent = await errorMessageFrom(response);
        return;
      }
      const data = (await response.json()) as { superchatTotal: number };
      bodyInput.value = "";
      updateCounter();
      superchatGroup.set(undefined);
      total.textContent = `あなたのスパチャ合計金額: ${data.superchatTotal} 円`;
    } catch {
      errorEl.textContent = GENERIC_ERROR;
    } finally {
      submitButton.disabled = false;
    }
  };

  // リアクション (設計書 4.5、7)。押された回数を種類ごとに数え、1 秒ごとにまとめて送る。
  const reactionBar = element("div", "reaction-bar");
  const pendingCounts = new Map<ReactionId, number>();
  let pendingTotal = 0;

  const floatPressedEmoji = (wrap: HTMLElement, emoji: string): void => {
    const node = element("span", "reaction-float", emoji);
    wrap.appendChild(node);
    const animation = node.animate(
      [
        { transform: "translate(-50%, 0px)", opacity: 1 },
        { transform: "translate(-50%, -44px)", opacity: 0 },
      ],
      { duration: 800, easing: "ease-out" },
    );
    let removed = false;
    const remove = (): void => {
      if (removed) return;
      removed = true;
      node.remove();
    };
    animation.onfinish = remove;
    animation.oncancel = remove;
  };

  for (const reaction of REACTIONS) {
    const wrap = element("span", "reaction-button-wrap");
    const button = element("button", "reaction-button", reaction.emoji);
    button.type = "button";
    button.setAttribute("aria-label", reaction.meaning);
    button.addEventListener("click", () => {
      floatPressedEmoji(wrap, reaction.emoji);
      // 1 リクエストの合計上限を超えた分は捨てる (持ち越さない)。
      if (pendingTotal >= MAX_REACTIONS_PER_REQUEST) return;
      pendingCounts.set(reaction.id, (pendingCounts.get(reaction.id) ?? 0) + 1);
      pendingTotal += 1;
    });
    wrap.appendChild(button);
    reactionBar.appendChild(wrap);
  }

  const sendPendingReactions = (): void => {
    if (pendingTotal === 0) return;
    const counts: Partial<Record<ReactionId, number>> = {};
    for (const [id, count] of pendingCounts) {
      counts[id] = count;
    }
    pendingCounts.clear();
    pendingTotal = 0;
    void (async (): Promise<void> => {
      try {
        const response = await fetch("/api/reactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ counts }),
        });
        if (!response.ok) {
          // 裏で送るため画面には出さない (失敗しても投稿の流れは止めない)。
          console.error(`リアクションの送信に失敗しました: HTTP ${response.status}`);
        }
      } catch (error) {
        console.error(error);
      }
    })();
  };
  const reactionTimer = window.setInterval(sendPendingReactions, 1000);

  logoutButton.addEventListener("click", () => {
    void (async (): Promise<void> => {
      try {
        const response = await fetch("/auth/logout", { method: "POST" });
        if (!response.ok) {
          errorEl.textContent = await errorMessageFrom(response);
          return;
        }
        // ログアウトしたら定期送信を止める。設定は localStorage に残す。
        window.clearInterval(reactionTimer);
        window.location.href = "/";
      } catch {
        errorEl.textContent = GENERIC_ERROR;
      }
    })();
  });

  container.appendChild(topBar);
  container.appendChild(settings);
  container.appendChild(form);
  container.appendChild(reactionBar);
  root.replaceChildren(container);
};

const main = async (): Promise<void> => {
  let response: Response;
  try {
    response = await fetch("/api/me");
  } catch {
    renderLogin(GENERIC_ERROR);
    return;
  }
  if (response.status === 401) {
    renderLogin();
    return;
  }
  if (!response.ok) {
    renderLogin(await errorMessageFrom(response));
    return;
  }
  const data = (await response.json()) as { user: Me };
  renderPosting(data.user);
};

void main();
