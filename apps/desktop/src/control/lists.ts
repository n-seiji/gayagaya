import {
  SUPERCHATS,
  TAGLINE,
  formatAmount,
  type Comment,
  type SuperchatAmount,
} from "@gayagaya/shared";
import { DIRECTION_GLYPHS } from "./directions";
import { button, el, formatTime } from "./dom";
import { createKeyedRows } from "./keyedRows";
import { sameCommentRow, sameUserRow } from "./rowSame";
import type { UserTotal } from "../shared/userTotals";
import { t } from "./texts";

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
    const amount = el("span", "superchat", formatAmount(comment.superchatAmount));
    amount.style.setProperty(
      "--amount-color",
      superchatColor(comment.superchatAmount) ?? "transparent",
    );
    meta.append(amount);
  }
  return meta;
};

const commentRow = (comment: Comment, onDelete: (id: string) => Promise<void>): HTMLElement => {
  const row = el("li", "comment-row");
  const deleteButton = button(
    t.deleteComment,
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
  row.append(
    el("span", "user-name", user.name),
    el("span", "user-total", formatAmount(user.total)),
  );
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
  commentsSection.append(panelHead(t.commentsTitle), empty, commentsList);
  const usersSection = el("section", "panel panel-users");
  usersSection.append(panelHead(t.peopleTitle), usersList);
  const element = el("main", "lists");
  element.append(commentsSection, usersSection);

  const commentRows = createKeyedRows(commentsList, {
    keyOf: (comment: Comment) => comment.id,
    same: sameCommentRow,
    create: (comment) => commentRow(comment, onDelete),
  });
  const userRows = createKeyedRows(usersList, {
    keyOf: (user: UserTotal) => user.id,
    same: sameUserRow,
    create: userRow,
  });

  const render = (comments: readonly Comment[], totals: readonly UserTotal[]): void => {
    commentRows.sync(comments);
    userRows.sync(totals);
    empty.hidden = comments.length > 0;
  };
  return { element, render };
};
