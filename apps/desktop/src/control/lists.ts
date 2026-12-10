import {
  SUPERCHATS,
  TAGLINE,
  formatGaya,
  type Comment,
  type SuperchatAmount,
} from "@gayagaya/shared";
import { DIRECTION_GLYPHS } from "./directions";
import { appendGayaText, button, el, formatTime } from "./dom";
import type { UserTotal } from "./state";

/** 一覧に出す色。発表者の画面に流れる色 (color) ではなく、暗い面になじむ色 (uiColor) を使う。 */
const superchatColor = (amount: SuperchatAmount | null): string | undefined =>
  SUPERCHATS.find((s) => s.amount === amount)?.uiColor;

const commentMeta = (comment: Comment): HTMLElement => {
  const meta = el("p", "comment-meta");
  meta.append(
    el("span", "comment-name", comment.user.name),
    el("span", "comment-direction", DIRECTION_GLYPHS[comment.direction]),
    el("span", "comment-time", formatTime(comment.createdAt)),
  );
  if (comment.superchatAmount !== null) {
    const amount = el("span", "superchat");
    appendGayaText(amount, formatGaya(comment.superchatAmount));
    amount.style.color = superchatColor(comment.superchatAmount) ?? "";
    meta.append(amount);
  }
  return meta;
};

const commentRow = (comment: Comment, onDelete: (id: string) => Promise<void>): HTMLElement => {
  const row = el("li", "comment-row");
  const deleteButton = button(
    "Delete",
    () => {
      deleteButton.disabled = true;
      void onDelete(comment.id).finally(() => {
        deleteButton.disabled = false;
      });
    },
    "delete-button",
  );
  row.append(el("p", "comment-body", comment.body), commentMeta(comment), deleteButton);
  return row;
};

const userRow = (user: UserTotal): HTMLElement => {
  const row = el("li", "user-row");
  const total = el("span", "user-total");
  appendGayaText(total, formatGaya(user.total));
  row.append(el("span", "user-name", user.name), total);
  return row;
};

const panelHead = (title: string): HTMLElement => {
  const head = el("div", "panel-head");
  head.append(el("h2", undefined, title));
  return head;
};

export const createLists = (
  onDelete: (id: string) => Promise<void>,
): Readonly<{
  element: HTMLElement;
  render: (comments: readonly Comment[], totals: readonly UserTotal[]) => void;
}> => {
  const commentsList = el("ul", "comments");
  const usersList = el("ul", "users");
  // コメントが無い間は、一覧の代わりにプロダクトの一言を置く (空の枠にしない)。
  const empty = el("p", "empty", TAGLINE);

  const commentsSection = el("section", "panel panel-comments");
  commentsSection.append(panelHead("Comments"), empty, commentsList);
  const usersSection = el("section", "panel panel-users");
  usersSection.append(panelHead("People"), usersList);
  const element = el("main", "lists");
  element.append(commentsSection, usersSection);

  const render = (comments: readonly Comment[], totals: readonly UserTotal[]): void => {
    commentsList.replaceChildren(...comments.map((c) => commentRow(c, onDelete)));
    usersList.replaceChildren(...totals.map(userRow));
    empty.hidden = comments.length > 0;
  };
  return { element, render };
};
