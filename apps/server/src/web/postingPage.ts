import type { SessionUser } from "@gayagaya/shared";
import { leave } from "./api";
import { appendAll, element } from "./dom";
import { pickFirstLine } from "./firstPost";
import { createParticipantSocket } from "./participantSocket";
import { createPostForm } from "./postForm";
import { createQuizPanel } from "./quizPanel";
import { createReactionBar } from "./reactions";
import { roomKeys } from "./roomKey";
import { createSettingsCard } from "./settingsCard";
import { loadFlowSettings } from "./settings";
import { LEAVE_LABEL } from "./texts";
import { brand } from "./wordmark";

/** 上部のバー。ブランドと、誰として参加しているか、退出を置く。 */
const createTopBar = (user: SessionUser, onLeave: () => void): HTMLElement => {
  const bar = element("header", "top-bar");
  const leaveButton = element("button", "leave-button", LEAVE_LABEL);
  leaveButton.type = "button";
  leaveButton.addEventListener("click", onLeave);
  appendAll(bar, brand(), element("span", "top-user", user.name), leaveButton);
  return bar;
};

/** 参加済みの画面。上から、上部のバー、(出題中だけ) クイズの答え、設定、投稿、リアクションのバーを置く (設計書 7)。 */
export const renderPosting = (
  root: HTMLElement,
  roomId: string,
  user: SessionUser,
  publicKey: Uint8Array<ArrayBuffer>,
): void => {
  const flow = loadFlowSettings();
  const form = createPostForm(roomId, publicKey, flow, pickFirstLine(Math.random, user.name));
  const quiz = createQuizPanel({
    sendAnswer: (quizId, choice) => socket.sendQuizAnswer(quizId, choice),
  });
  const socket = createParticipantSocket(roomId, {
    onEvent: quiz.handleEvent,
    onOpenChange: quiz.setConnected,
  });
  const reactions = createReactionBar(socket);
  const settings = createSettingsCard(flow, form.setFlow);

  const onLeave = (): void => {
    void (async (): Promise<void> => {
      const result = await leave(roomId);
      if (!result.ok) {
        form.showError(result.error);
        return;
      }
      // 退出したら定期送信と接続を止め、ルームの公開鍵を忘れる。設定は localStorage に残す。
      reactions.stop();
      quiz.stop();
      socket.close();
      roomKeys.forget(roomId);
      window.location.reload();
    })();
  };

  const container = element("main", "app");
  appendAll(
    container,
    createTopBar(user, onLeave),
    quiz.element,
    settings,
    form.element,
    reactions.element,
  );
  root.replaceChildren(container);
};
