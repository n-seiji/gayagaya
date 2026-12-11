/**
 * オーバーレイ窓で効果音を鳴らしてよいか。ホストが「Sound」を入れていて、
 * かつオーバーレイ窓が見えているとき (見えない窓から音だけ出ないように)。
 */
export const overlaySoundEnabled = (soundOn: boolean, overlayVisible: boolean): boolean =>
  soundOn && overlayVisible;
