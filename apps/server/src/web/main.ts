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
  isSuperchatAmount,
  type Direction,
  type FlowSpeed,
  type ReactionId,
  type SuperchatAmount,
} from "@nico-dou/shared";
import "./style.css";

const DIRECTION_LABELS: Readonly<Record<Direction, string>> = {
  rtl: "右 → 左",
  ltr: "左 → 右",
  ttb: "上 → 下",
  btt: "下 → 上",
  "tl-br": "左上 → 右下",
  "tr-bl": "右上 → 左下",
  "bl-tr": "左下 → 右上",
  "br-tl": "右下 → 左上",
};

type Me = Readonly<{ name: string; email: string; superchatTotal: number }>;

const GENERIC_ERROR = "送信に失敗しました。もう一度お試しください";

const FLOW_SPEED_STORAGE_KEY = "nico-dou:flowSpeed";

/** ブラウザに保存した速度を読む。壊れた値や読めない環境では既定に落とす。 */
const loadFlowSpeed = (): FlowSpeed => {
  try {
    const saved = localStorage.getItem(FLOW_SPEED_STORAGE_KEY);
    return isFlowSpeed(saved) ? saved : DEFAULT_FLOW_SPEED;
  } catch {
    return DEFAULT_FLOW_SPEED;
  }
};

/** 選び直した速度を保存する。保存できなくてもその投稿には効かせる。 */
const saveFlowSpeed = (speed: FlowSpeed): void => {
  try {
    localStorage.setItem(FLOW_SPEED_STORAGE_KEY, speed);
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

  const form = element("form");

  const bodyLabel = element("label", undefined, "コメント");
  bodyLabel.htmlFor = "comment-body";
  const bodyInput = element("textarea");
  bodyInput.id = "comment-body";
  bodyInput.maxLength = MAX_COMMENT_BODY_CHARS;
  bodyInput.placeholder = "コメントを入力";
  const counter = element("span", "counter");
  const updateCounter = (): void => {
    const remaining = MAX_COMMENT_BODY_CHARS - codePointLength(bodyInput.value);
    counter.textContent = `あと ${remaining} 文字`;
  };
  bodyInput.addEventListener("input", updateCounter);
  updateCounter();

  const bodyField = element("div", "field");
  bodyField.appendChild(bodyLabel);
  bodyField.appendChild(bodyInput);
  bodyField.appendChild(counter);

  const directionLabel = element("label", undefined, "向き");
  directionLabel.htmlFor = "comment-direction";
  const directionSelect = element("select");
  directionSelect.id = "comment-direction";
  for (const direction of DIRECTIONS) {
    const option = element("option", undefined, DIRECTION_LABELS[direction]);
    option.value = direction;
    option.selected = direction === DEFAULT_DIRECTION;
    directionSelect.appendChild(option);
  }
  const directionField = element("div", "field");
  directionField.appendChild(directionLabel);
  directionField.appendChild(directionSelect);

  // 速度は投稿ページの設定。保存した値を選んだままにし、投稿ごとに送る (設計書 4.4、7)。
  const selectedFlowSpeed = loadFlowSpeed();
  const flowSpeedLabel = element("label", undefined, "速度");
  flowSpeedLabel.htmlFor = "comment-flow-speed";
  const flowSpeedSelect = element("select");
  flowSpeedSelect.id = "comment-flow-speed";
  for (const [id, config] of Object.entries(FLOW_SPEEDS)) {
    const option = element("option", undefined, config.label);
    option.value = id;
    option.selected = id === selectedFlowSpeed;
    flowSpeedSelect.appendChild(option);
  }
  flowSpeedSelect.addEventListener("change", () => {
    if (isFlowSpeed(flowSpeedSelect.value)) saveFlowSpeed(flowSpeedSelect.value);
  });
  const flowSpeedField = element("div", "field");
  flowSpeedField.appendChild(flowSpeedLabel);
  flowSpeedField.appendChild(flowSpeedSelect);

  const superchatLabel = element("label", undefined, "スパチャ");
  superchatLabel.htmlFor = "comment-superchat";
  const superchatSelect = element("select");
  superchatSelect.id = "comment-superchat";
  const noneOption = element("option", undefined, "なし");
  noneOption.value = "";
  noneOption.selected = true;
  superchatSelect.appendChild(noneOption);
  for (const superchat of SUPERCHATS) {
    const option = element("option", undefined, `${superchat.amount}円 (${superchat.colorName})`);
    option.value = String(superchat.amount);
    superchatSelect.appendChild(option);
  }
  const superchatChip = element("span", "superchat-chip");
  superchatChip.style.backgroundColor = "transparent";
  const updateSuperchatChip = (): void => {
    const amount = Number(superchatSelect.value);
    const selected = SUPERCHATS.find((superchat) => superchat.amount === amount);
    superchatChip.style.backgroundColor = selected ? selected.color : "transparent";
  };
  superchatSelect.addEventListener("change", updateSuperchatChip);
  updateSuperchatChip();

  const superchatRow = element("div", "superchat-row");
  superchatRow.appendChild(superchatSelect);
  superchatRow.appendChild(superchatChip);
  const superchatField = element("div", "field");
  superchatField.appendChild(superchatLabel);
  superchatField.appendChild(superchatRow);

  const total = element("p", "total", `あなたのスパチャ合計金額: ${me.superchatTotal} 円`);

  const errorEl = element("p", "error");
  errorEl.setAttribute("role", "alert");

  const submitButton = element("button", "submit-button", "送信");
  submitButton.type = "submit";

  form.appendChild(bodyField);
  form.appendChild(directionField);
  form.appendChild(flowSpeedField);
  form.appendChild(superchatField);
  form.appendChild(total);
  form.appendChild(errorEl);
  form.appendChild(submitButton);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitComment();
  });

  const submitComment = async (): Promise<void> => {
    const direction = isDirection(directionSelect.value)
      ? directionSelect.value
      : DEFAULT_DIRECTION;
    const flowSpeed = isFlowSpeed(flowSpeedSelect.value)
      ? flowSpeedSelect.value
      : DEFAULT_FLOW_SPEED;
    const amount = Number(superchatSelect.value);
    const superchatAmount: SuperchatAmount | undefined =
      superchatSelect.value !== "" && isSuperchatAmount(amount) ? amount : undefined;
    const payload = {
      body: bodyInput.value,
      direction,
      flowSpeed,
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
      superchatSelect.value = "";
      updateSuperchatChip();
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

  const logoutButton = element("button", "logout-button", "ログアウト");
  logoutButton.type = "button";
  logoutButton.addEventListener("click", () => {
    void (async (): Promise<void> => {
      try {
        const response = await fetch("/auth/logout", { method: "POST" });
        if (!response.ok) {
          errorEl.textContent = await errorMessageFrom(response);
          return;
        }
        // ログアウトしたら定期送信を止める。
        window.clearInterval(reactionTimer);
        window.location.href = "/";
      } catch {
        errorEl.textContent = GENERIC_ERROR;
      }
    })();
  });

  container.appendChild(form);
  container.appendChild(reactionBar);
  container.appendChild(logoutButton);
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
