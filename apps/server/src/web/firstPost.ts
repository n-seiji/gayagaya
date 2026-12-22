export type Nudge = Readonly<{
  isActive: () => boolean;
  /** 消す。一度消したら戻さない。 */
  dismiss: () => void;
}>;

/** 「ここを押す」の案内を出している間だけ true の状態。消えたときに 1 度だけ onChange(false) で知らせる。 */
export const createNudge = (onChange: (active: boolean) => void): Nudge => {
  let active = true;
  return {
    isActive: () => active,
    dismiss: () => {
      if (!active) return;
      active = false;
      onChange(false);
    },
  };
};
