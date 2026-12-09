import { logout, type Me } from "./api";
import { appendAll, element } from "./dom";
import { createPostForm } from "./postForm";
import { createReactionBar } from "./reactions";
import { createSettingsCard } from "./settingsCard";
import { loadFlowSettings } from "./settings";
import { wordmark } from "./wordmark";

/** 上部のバー。ブランドと、誰としてログインしているか、ログアウトを置く。 */
const createTopBar = (me: Me, onLogout: () => void): HTMLElement => {
  const bar = element("header", "top-bar");
  const logoutButton = element("button", "logout-button", "ログアウト");
  logoutButton.type = "button";
  logoutButton.addEventListener("click", onLogout);
  appendAll(bar, wordmark(), element("span", "top-user", `${me.name} さん`), logoutButton);
  return bar;
};

/** ログイン済みの画面。上から、上部のバー、設定、投稿、リアクションのバーを置く (設計書 7)。 */
export const renderPosting = (root: HTMLElement, me: Me): void => {
  const flow = loadFlowSettings();
  const form = createPostForm(me, flow);
  const reactions = createReactionBar();
  const settings = createSettingsCard(flow, form.setFlow);

  const onLogout = (): void => {
    void (async (): Promise<void> => {
      const result = await logout();
      if (!result.ok) {
        form.showError(result.error);
        return;
      }
      // ログアウトしたら定期送信を止める。設定は localStorage に残す。
      reactions.stop();
      window.location.href = "/";
    })();
  };

  const container = element("main", "app");
  appendAll(container, createTopBar(me, onLogout), settings, form.element, reactions.element);
  root.replaceChildren(container);
};
