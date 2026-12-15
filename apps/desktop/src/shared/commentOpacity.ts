export const SEE_THROUGH_COMMENT_OPACITY = 0.2;

/** 操作窓の「See-through comments」の設定から、流れる文字の濃さを決める。 */
export const commentOpacity = (seeThrough: boolean): number =>
  seeThrough ? SEE_THROUGH_COMMENT_OPACITY : 1;
