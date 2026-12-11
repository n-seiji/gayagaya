import { ROOM_NOT_FOUND_MESSAGE, type GoogleSignInError } from "@gayagaya/shared";

// 参加者のページに出る文言。画面ごとの文字列はここに集める (向きの読み上げ名は directions.ts、速度の名前は shared)。
export const ROOM_NOT_FOUND_TEXT = ROOM_NOT_FOUND_MESSAGE;
export const GENERIC_ERROR = "Something went wrong. Try again.";
/** 暗号が使えないページ (HTTPS でも localhost でもない) の行き止まり。コメントは端末の中で暗号化してから送る。 */
export const ENCRYPTION_UNAVAILABLE_TEXT =
  "Comments are encrypted on your device before they're sent, and this page can't do that. Open it over a secure (HTTPS) connection.";

export const LANDING_NOTE =
  "Hosts create rooms in the gayagaya desktop app. Join with the link or QR code the host shows.";

export const NICKNAME_LABEL = "Nickname";
export const JOIN_LABEL = "Join";

export const SIGN_IN_LABEL = "Sign in with Google";
export const SIGN_IN_NOTE =
  "This room is only for people signed in with Google. We don't keep your email address.";
export const SIGN_IN_ERROR_TEXTS: Readonly<Record<GoogleSignInError, string>> = {
  denied: "Sign-in was cancelled. Try again when you're ready.",
  domain: "This room is only open to certain email domains. Try a different Google account.",
  unverified: "That Google account's email isn't verified. Try a different account.",
  limited: "Too many sign-ins from this network. Wait a minute, then try again.",
  failed: "Couldn't sign you in. Try again.",
  expired: "That sign-in expired. Open the room link again.",
};

/** 入口の署名を触ると騒がしくなる隠し演出のボタン名。読み上げにだけ出る。 */
export const EGG_LABEL = "Make some noise";

export const LEAVE_LABEL = "Leave";

export const FORM_TITLE = "Send a comment";
export const SUBMIT_LABEL = "Send";
export const SENT_LABEL = "Sent";
export const NUDGE_LABEL = "Tap to send";
export const SUPERCHAT_GROUP_LABEL = "Tip";
export const SUPERCHAT_NONE_LABEL = "None";
export const COMMENT_PLACEHOLDER = "Type a comment";
export const COMMENT_ARIA_LABEL = "Comment";
export const charsLeftText = (left: number): string => `${left} left`;

export const SETTINGS_TITLE = "Flow settings";
export const DIRECTION_GROUP_LABEL = "Direction";
export const SPEED_GROUP_LABEL = "Speed";
export const SETTINGS_NOTE = "Your direction and speed are remembered for next time.";

export const REACTION_FULL_HINT = "Slow down, wait a moment";

export const QUIZ_TITLE = "Quiz time";
export const QUIZ_PICK_HINT = "Pick an answer. The question is on the big screen.";
export const QUIZ_WAITING_TEXT = "Waiting for the result…";
export const QUIZ_TIMES_UP_TEXT = "Time's up. Waiting for the result…";
export const QUIZ_OFFLINE_TEXT = "Reconnecting… your answer can't be sent right now.";
export const QUIZ_CORRECT_TEXT = "Correct!";
export const QUIZ_DISMISS_LABEL = "Close";
export const quizAnswerLabel = (letter: string): string => `Answer ${letter}`;
export const quizPickedText = (letter: string): string => `You picked ${letter}`;
export const quizAnswerWasText = (letter: string): string => `The answer was ${letter}`;
export const quizRankText = (rank: number): string => `You're #${rank}`;
export const quizStreakText = (streak: number): string => `${streak} in a row`;
export const quizSecondsText = (seconds: number): string => `${seconds}s`;
