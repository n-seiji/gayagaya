import { pickConfettiColor, runCanvasEffect } from "./canvas";

/** クラッカーの粒が飛んで落ちる時間 (ミリ秒)。フェーズ 9 のお祝いからも再利用する。 */
const CLAP_CRACKER_DURATION_MS = 3500;

type ClapParticle = Readonly<{
  side: -1 | 1;
  startX: number;
  startY: number;
  delayMs: number;
  speedX: number;
  speedY: number;
  drag: number;
  fallPerSecond: number;
  spin: number;
  flutter: number;
  sway: number;
  phase: number;
  size: number;
  streamer: boolean;
  color: string;
}>;

// conf-board の confetti.ts と同じく、速度ではなく位置を正規化して数える。
// 方向は画面の左下と右下から斜め上、粒は飛んだあと落下する。
const createClapParticles = (random: () => number): ClapParticle[] =>
  Array.from({ length: 800 }, () => ({
    side: random() < 0.5 ? -1 : 1,
    startX: random() * 0.06,
    startY: 0.55 + random() * 0.42,
    delayMs: random() * 450,
    speedX: 0.2 + random() * 0.55,
    speedY: 0.45 + random() * 0.6,
    drag: 1.2 + random() * 1.6,
    fallPerSecond: 0.08 + random() * 0.12,
    spin: (random() - 0.5) * 12,
    flutter: 2 + random() * 7,
    sway: 0.008 + random() * 0.025,
    phase: random() * Math.PI * 2,
    size: 5 + random() * 10,
    streamer: random() < 0.3,
    color: pickConfettiColor(random),
  }));

/**
 * クラッカー (設計書 8.5)。画面の左下と右下から紙テープと紙吹雪を斜め上に飛ばす。
 * フェーズ 9 の合計金額のお祝いからも名前付きで再利用できるようにする。
 */
export const playClapCrackers = (host: HTMLElement): void => {
  const particles = createClapParticles(Math.random);
  runCanvasEffect(host, CLAP_CRACKER_DURATION_MS, (context, width, height, elapsedMs) => {
    const fadeOut = Math.min(1, (CLAP_CRACKER_DURATION_MS - elapsedMs) / 600);
    for (const particle of particles) {
      const ageMs = elapsedMs - particle.delayMs;
      if (ageMs < 0) continue;
      const age = ageMs / 1000;
      const travel = 1 - Math.exp(-age * particle.drag);
      const inward = particle.startX + particle.speedX * travel;
      const x =
        ((particle.side === -1 ? inward : 1 - inward) +
          Math.sin(age * particle.flutter + particle.phase) * particle.sway * Math.min(1, age)) *
        width;
      const y =
        (particle.startY - particle.speedY * travel + age * particle.fallPerSecond) * height;
      context.save();
      context.translate(x, y);
      context.rotate(particle.phase + age * particle.spin);
      context.scale(1, Math.cos(particle.phase + age * particle.flutter));
      context.globalAlpha = fadeOut;
      context.fillStyle = particle.color;
      if (particle.streamer) {
        // 紙テープは細く長い粒にする。
        context.fillRect(
          -particle.size / 6,
          -particle.size * 1.6,
          particle.size / 3,
          particle.size * 3.2,
        );
      } else {
        context.fillRect(-particle.size / 2, -particle.size / 4, particle.size, particle.size / 2);
      }
      context.restore();
    }
  });
};
