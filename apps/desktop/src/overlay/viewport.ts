export type ViewportInput = Readonly<{
  /** 窓が載るディスプレイの上端。`screenY` と同じ、全画面を通した座標。 */
  displayTop: number;
  screenY: number;
  innerHeight: number;
  screenHeight: number;
}>;

/** これより見えている高さが小さければ、窓が画面の外にあるとみなして切らない (px)。 */
const MIN_VISIBLE_HEIGHT_PX = 200;

/**
 * 窓のうち画面に見えている高さ (px)。
 * 窓は画面全体の高さで作るが、macOS がメニューバーの下へ押し下げるので、下端が画面の外に出る。
 * 窓の高さを画面に合わせる方法は採らない: ぴったりの窓は、他のアプリが全画面になると
 * macOS に画面の外へ追い出され、全画面の上に流せなくなる。
 */
export const visibleHeightPx = (input: ViewportInput): number => {
  const visible = input.screenHeight - (input.screenY - input.displayTop);
  if (!Number.isFinite(visible) || visible < MIN_VISIBLE_HEIGHT_PX) return input.innerHeight;
  return Math.min(input.innerHeight, visible);
};
