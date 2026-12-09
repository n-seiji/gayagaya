import { SUPERCHATS, formatGaya, type Comment, type SuperchatAmount } from "@gayagaya/shared";
import { button, el, formatTime } from "./dom";
import type { UserTotal } from "./state";

const superchatColor = (amount: SuperchatAmount | null): string | undefined =>
  SUPERCHATS.find((s) => s.amount === amount)?.color;

const commentMeta = (comment: Comment): HTMLElement => {
  const meta = el("p", "comment-meta");
  meta.append(
    el("span", undefined, comment.user.name),
    el("span", undefined, comment.direction),
    el("span", undefined, formatTime(comment.createdAt)),
  );
  if (comment.superchatAmount !== null) {
    const amount = el("span", "superchat", formatGaya(comment.superchatAmount));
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

export const createLists = (
  onDelete: (id: string) => Promise<void>,
): Readonly<{
  element: HTMLElement;
  render: (comments: readonly Comment[], totals: readonly UserTotal[]) => void;
}> => {
  const commentsList = el("ul", "comments");
  const usersList = el("ul", "users");
  const commentsSection = el("section", "panel");
  commentsSection.append(el("h2", undefined, "Comments"), commentsList);
  const usersSection = el("section", "panel");
  usersSection.append(el("h2", undefined, "People"), usersList);
  const element = el("main", "lists");
  element.append(commentsSection, usersSection);

  const render = (comments: readonly Comment[], totals: readonly UserTotal[]): void => {
    commentsList.replaceChildren(...comments.map((c) => commentRow(c, onDelete)));
    usersList.replaceChildren(
      ...totals.map((user) => {
        const row = el("li", "user-row");
        row.append(
          el("span", "user-name", user.name),
          el("span", "user-total", formatGaya(user.total)),
        );
        return row;
      }),
    );
  };
  return { element, render };
};
