import { HIGH_SUPERCHAT_DISPLAY_MS, type Comment } from "@nico-dou/shared";

const formatMoney = (amount: number): string => `¥${amount.toLocaleString("ja-JP")}`;

// 高額スパチャの上部表示 (設計書 8.6)。同時に 1 件だけ出し、重なったら順番に出す。
export const createSpotlightLayer = (stage: HTMLElement): { enqueue(comment: Comment): void } => {
  const queue: Comment[] = [];
  let showing = false;

  const showNext = (): void => {
    const comment = queue.shift();
    if (!comment) {
      showing = false;
      return;
    }
    if (comment.superchatAmount === null) {
      showNext();
      return;
    }
    showing = true;
    const node = document.createElement("div");
    node.className = "superchat-spotlight";
    node.setAttribute("aria-hidden", "true");
    const name = document.createElement("span");
    name.className = "superchat-spotlight-name";
    name.textContent = comment.user.name;
    const amount = document.createElement("span");
    amount.className = "superchat-spotlight-amount";
    amount.textContent = formatMoney(comment.superchatAmount);
    const body = document.createElement("div");
    body.className = "superchat-spotlight-body";
    body.textContent = comment.body;
    node.append(name, amount, body);
    stage.appendChild(node);
    setTimeout(() => {
      node.remove();
      showNext();
    }, HIGH_SUPERCHAT_DISPLAY_MS);
  };

  const enqueue = (comment: Comment): void => {
    queue.push(comment);
    if (!showing) showNext();
  };

  return { enqueue };
};
