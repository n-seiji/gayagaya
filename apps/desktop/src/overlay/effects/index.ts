import type { ReactionId } from "@gayagaya/shared";
import { playClapCrackers } from "./clap";
import { playHeartEffect } from "./heart";
import { playLaughEffect } from "./laugh";
import { playPartyConfetti } from "./party";
import { playRocketEffect } from "./rocket";
import { playThumbsupEffect } from "./thumbsup";
import {
  playAmbulanceEffect,
  playCrabEffect,
  playPoliceEffect,
  playRacecarEffect,
} from "./runners";
import { playWowEffect } from "./wow";

export const playEffectByReaction: Readonly<Record<ReactionId, (host: HTMLElement) => void>> = {
  clap: playClapCrackers,
  laugh: playLaughEffect,
  party: playPartyConfetti,
  heart: playHeartEffect,
  wow: playWowEffect,
  thumbsup: playThumbsupEffect,
  rocket: playRocketEffect,
  ambulance: playAmbulanceEffect,
  police: playPoliceEffect,
  racecar: playRacecarEffect,
  crab: playCrabEffect,
};
