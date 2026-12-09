import { ROOM_NOT_FOUND_MESSAGE } from "@gayagaya/shared";

// 参加者のページに出る文言。画面ごとの文字列はここに集める (向きの読み上げ名は directions.ts、速度の名前は shared)。
export const TAGLINE = "Probably, definitely gets loud.";
export const ROOM_NOT_FOUND_TEXT = ROOM_NOT_FOUND_MESSAGE;
export const GENERIC_ERROR = "Something went wrong. Try again.";

export const LANDING_NOTE =
  "Hosts create rooms in the gayagaya desktop app. Join with the link or QR code the host shows.";

export const NICKNAME_LABEL = "Nickname";
export const JOIN_LABEL = "Join";

export const LEAVE_LABEL = "Leave";

export const FORM_TITLE = "Send a comment";
export const SUBMIT_LABEL = "Send";
export const SENT_LABEL = "Sent!";
export const SUPERCHAT_GROUP_LABEL = "ｶﾞﾔ";
export const SUPERCHAT_NONE_LABEL = "None";
export const COMMENT_PLACEHOLDER = "Type a comment";
export const COMMENT_ARIA_LABEL = "Comment";
export const charsLeftText = (left: number): string => `${left} left`;
export const PREVIEW_PLACEHOLDER = "It flows like this";

export const SETTINGS_TITLE = "Flow settings";
export const DIRECTION_GROUP_LABEL = "Direction";
export const SPEED_GROUP_LABEL = "Speed";
export const SETTINGS_NOTE = "Your direction and speed are remembered for next time.";

export const REACTION_FULL_HINT = "Easy! Wait a moment.";
