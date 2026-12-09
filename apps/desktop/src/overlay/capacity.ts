/** 同時に画面に置けるコメントの上限 (設計書 8.2)。超えた分は流さない。 */
export const MAX_COMMENTS_ON_SCREEN = 100;
/** 残像と弾幕の複製を置ける上限。差の 40 枠は、他の人の本物のコメントのために空けておく。 */
const MAX_COPIES_ON_SCREEN = 60;

export type NodeKind = "original" | "copy";

/** 画面に onScreen 個ある (遅れて出るものも数える) とき、この種類をもう 1 つ置けるか。 */
export const canShow = (kind: NodeKind, onScreen: number): boolean =>
  onScreen < (kind === "copy" ? MAX_COPIES_ON_SCREEN : MAX_COMMENTS_ON_SCREEN);
