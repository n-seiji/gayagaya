import feverCrowdCheerWin from "./assets/fever-crowd-cheer-win.wav?inline";
import feverHooray from "./assets/fever-hooray.wav?inline";
import feverShortCrowdCheer from "./assets/fever-short-crowd-cheer.wav?inline";
import highTipRegister from "./assets/high-tip-register.wav?inline";
import milestoneApplauseChurch from "./assets/milestone-applause-church.wav?inline";
import milestoneConcertApplause from "./assets/milestone-concert-applause.wav?inline";
import quizRankingBuzzRollRimshot from "./assets/quiz-ranking-buzz-roll-rimshot.wav?inline";
import type { SampleName } from "./sounds";

// `?inline` で録音を data URL としてバンドルに入れる。パッケージしたアプリのオーバーレイは `file://` の
// asar から読まれ、`file://` への fetch は Chromium で当てにならないので、ファイルを別に配って読むことはしない。
export const SAMPLE_DATA_URLS: Readonly<Record<SampleName, string>> = {
  "high-tip-register": highTipRegister,
  "fever-crowd-cheer-win": feverCrowdCheerWin,
  "fever-hooray": feverHooray,
  "fever-short-crowd-cheer": feverShortCrowdCheer,
  "milestone-applause-church": milestoneApplauseChurch,
  "milestone-concert-applause": milestoneConcertApplause,
  "quiz-ranking-buzz-roll-rimshot": quizRankingBuzzRollRimshot,
};
