import "./style.css";
import { roomIdSchema } from "@gayagaya/shared";
import * as v from "valibot";
import { renderLanding } from "./landing";
import { renderMessage } from "./message";
import { runRoomFlow } from "./roomFlow";
import { clearSignInErrorFromUrl, signInErrorFromSearch } from "./signInError";
import { locale, t } from "./texts";

document.documentElement.lang = locale;

const ROOM_PATH = /^\/r\/([^/]+)\/?$/;

const main = async (root: HTMLElement): Promise<void> => {
  const match = ROOM_PATH.exec(window.location.pathname);
  if (!match) {
    const error = signInErrorFromSearch(window.location.search);
    clearSignInErrorFromUrl();
    return renderLanding(root, error);
  }
  const roomId = match[1] ?? "";
  if (!v.is(roomIdSchema, roomId)) return renderMessage(root, t.roomNotFound);
  await runRoomFlow(root, roomId);
};

const root = document.getElementById("app");
if (!root) throw new Error("app root element not found");
void main(root);
