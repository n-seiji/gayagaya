/**
 * 入口の絵を触ったときの隠し演出のうち、決めるだけの部分。何を・どの段に・どの速さで流すかを返し、
 * DOM には触らない。時計と乱数は外から渡す (テストで固定するため)。
 */

export type EggMood = "kusa" | "clap" | "plain";

export type EggItem = Readonly<{
  text: string;
  mood: EggMood;
  sizePx: number;
  /** 流す段。0 が上。画面のどこに当たるかは描く側が決める。 */
  lane: number;
  durationMs: number;
  delayMs: number;
  /** 「弾幕！」の 1 行。 */
  big: boolean;
}>;

export type EggReaction = Readonly<{
  items: readonly EggItem[];
  /** 観客を跳ねさせる。 */
  kick: boolean;
  /** 視差効果を減らす設定のとき、動かす代わりに画面のコメントを一瞬薄くする。 */
  pulse: boolean;
  /** この 1 回で大きな場面が始まったか。 */
  escalated: boolean;
}>;

export type EggOptions = Readonly<{
  now: () => number;
  random: () => number;
  reducedMotion: () => boolean;
}>;

export const LANES = 8;
/** 画面に同時に出しておく要素の上限。スマホの負荷を抑える。 */
export const MAX_ACTIVE = 40;
export const BURST_MIN = 2;
export const BURST_MAX = 5;
/** この時間内の触った回数を「熱」とする。これだけ触られなければ熱は冷める。 */
export const HEAT_WINDOW_MS = 3000;
export const ESCALATE_TAPS = 8;
export const WALL_SIZE = 24;

const BIG_LINE = "弾幕！";
const BIG_SIZE_PX = 60;
const BIG_DURATION_MS = 2800;
const BIG_DELAY_MS = 250;
const BIG_LANE = LANES / 2 - 1;

const BURST_DURATION_MS = { min: 2400, spread: 1400 };
const WALL_DURATION_MS = { min: 1900, spread: 900 };
const WALL_ROW_DELAY_MS = 600;
const WALL_JITTER_MS = 200;
const BURST_JITTER_MS = 160;
/** 触るごとに塊が 1 つ増えるまでの熱。 */
const TAPS_PER_EXTRA_ITEM = 2;

type Word = Readonly<{ text: string; mood: EggMood }>;

/** 色の分け方はオーバーレイと同じ (草・www は緑、888 は黄色)。 */
const WORDS: readonly Word[] = [
  { text: "www", mood: "kusa" },
  { text: "wwwww", mood: "kusa" },
  { text: "草", mood: "kusa" },
  { text: "888", mood: "clap" },
  { text: "8888", mood: "clap" },
  { text: "!?", mood: "plain" },
  { text: "きた", mood: "plain" },
  { text: "nice", mood: "plain" },
];

/** 文字数の上限ごとの大きさ。短いほど大きい (オーバーレイと同じ考え方)。 */
const SIZE_TIERS: readonly Readonly<{ maxChars: number; sizePx: number }>[] = [
  { maxChars: 2, sizePx: 30 },
  { maxChars: 4, sizePx: 24 },
];
const LONGEST_SIZE_PX = 20;

const sizeOf = (text: string): number =>
  SIZE_TIERS.find(({ maxChars }) => text.length <= maxChars)?.sizePx ?? LONGEST_SIZE_PX;

const NO_REACTION: EggReaction = { items: [], kick: false, pulse: false, escalated: false };

export const createEgg = ({ now, random, reducedMotion }: EggOptions) => {
  let taps: readonly number[] = [];
  let armed = true;

  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  const between = ({ min, spread }: { min: number; spread: number }): number =>
    min + random() * spread;

  const comment = (lane: number, delayMs: number, durationMs: number): EggItem => {
    const word = pick(WORDS);
    return { ...word, sizePx: sizeOf(word.text), lane, durationMs, delayMs, big: false };
  };

  /** 段を重ならないように count 個選ぶ。同じ段に速さの違う文字を並べると、後ろが追いついて読めなくなる。 */
  const pickLanes = (count: number): readonly number[] => {
    const pool = Array.from({ length: LANES }, (_, lane) => lane);
    return Array.from(
      { length: count },
      () => pool.splice(Math.floor(random() * pool.length), 1)[0] as number,
    );
  };

  const burst = (heat: number): readonly EggItem[] => {
    const count = Math.min(BURST_MAX, BURST_MIN + Math.floor((heat - 1) / TAPS_PER_EXTRA_ITEM));
    return pickLanes(count).map((lane) =>
      comment(lane, random() * BURST_JITTER_MS, between(BURST_DURATION_MS)),
    );
  };

  /** 大きな 1 行を先頭に置く。枠が足りないときは後ろの壁から削られる。 */
  const scene = (): readonly EggItem[] => {
    // 同じ段の速さは揃える。違うと後ろの文字が前の文字に追いついて重なる。
    const laneDurations = Array.from({ length: LANES }, () => between(WALL_DURATION_MS));
    return [
      {
        text: BIG_LINE,
        mood: "plain",
        sizePx: BIG_SIZE_PX,
        lane: BIG_LANE,
        durationMs: BIG_DURATION_MS,
        delayMs: BIG_DELAY_MS,
        big: true,
      },
      ...Array.from({ length: WALL_SIZE }, (_, index) =>
        comment(
          index % LANES,
          Math.floor(index / LANES) * WALL_ROW_DELAY_MS + random() * WALL_JITTER_MS,
          laneDurations[index % LANES] ?? WALL_DURATION_MS.min,
        ),
      ),
    ];
  };

  /** 1 回触る。`active` は今画面に出ている要素の数。 */
  const tap = (active: number): EggReaction => {
    if (reducedMotion()) return { ...NO_REACTION, pulse: true };
    const at = now();
    const recent = taps.filter((time) => time > at - HEAT_WINDOW_MS);
    // 熱が冷めきってから触られたときだけ、次の大きな場面を撃てる状態に戻す。
    if (recent.length === 0) armed = true;
    taps = [...recent, at];
    const escalated = armed && taps.length >= ESCALATE_TAPS;
    if (escalated) armed = false;
    const room = Math.max(0, MAX_ACTIVE - active);
    const items = (escalated ? scene() : burst(taps.length)).slice(0, room);
    return { items, kick: true, pulse: false, escalated };
  };

  return { tap };
};
