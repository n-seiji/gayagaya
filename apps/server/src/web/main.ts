import {
  DEFAULT_DIRECTION,
  DIRECTIONS,
  MAX_COMMENT_BODY_CHARS,
  SUPERCHATS,
  codePointLength,
  isDirection,
  isSuperchatAmount,
  type Direction,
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
    const amount = Number(superchatSelect.value);
    const superchatAmount: SuperchatAmount | undefined =
      superchatSelect.value !== "" && isSuperchatAmount(amount) ? amount : undefined;
    const payload = {
      body: bodyInput.value,
      direction,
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
        window.location.href = "/";
      } catch {
        errorEl.textContent = GENERIC_ERROR;
      }
    })();
  });

  container.appendChild(form);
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
