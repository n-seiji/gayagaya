/** コメントが画面を流れる向きの一覧。既定は `rtl` (右から左)。 */
export const DIRECTIONS = ["rtl", "ltr", "ttb", "btt", "tl-br", "tr-bl", "bl-tr", "br-tl"] as const;

export type Direction = (typeof DIRECTIONS)[number];

export const DEFAULT_DIRECTION: Direction = "rtl";

export const isDirection = (value: string): value is Direction =>
  (DIRECTIONS as readonly string[]).includes(value);
