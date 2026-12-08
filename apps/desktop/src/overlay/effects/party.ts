import { pickConfettiColor, runCanvasEffect } from "./canvas";

/** 紙吹雪が降る時間 (ミリ秒)。スパチャの演出 (フェーズ 9) からも再利用する。 */
const PARTY_CONFETTI_DURATION_MS = 4500;

type PartyParticle = Readonly<{
  x: number;
  startY: number;
  delayMs: number;
  fallPerSecond: number;
  sway: number;
  flutter: number;
  phase: number;
  spin: number;
  size: number;
  color: string;
}>;

const createPartyParticles = (random: () => number): PartyParticle[] =>
  Array.from({ length: 320 }, () => ({
    x: random(),
    startY: -0.05 - random() * 0.3,
    delayMs: random() * 1200,
    fallPerSecond: 0.2 + random() * 0.16,
    sway: 0.01 + random() * 0.03,
    flutter: 1.5 + random() * 3,
    phase: random() * Math.PI * 2,
    spin: (random() - 0.5) * 8,
    size: 6 + random() * 9,
    color: pickConfettiColor(random),
  }));

/**
 * 紙吹雪 (設計書 8.5)。画面の上から全体に降らせる。
 * フェーズ 9 のスパチャ演出からも名前付きで再利用できるようにする。
 */
export const playPartyConfetti = (host: HTMLElement): void => {
  const particles = createPartyParticles(Math.random);
  runCanvasEffect(host, PARTY_CONFETTI_DURATION_MS, (context, width, height, elapsedMs) => {
    const fadeOut = Math.min(1, (PARTY_CONFETTI_DURATION_MS - elapsedMs) / 800);
    for (const particle of particles) {
      const ageMs = elapsedMs - particle.delayMs;
      if (ageMs < 0) continue;
      const age = ageMs / 1000;
      const x =
        (particle.x + Math.sin(age * particle.flutter + particle.phase) * particle.sway) * width;
      const y = (particle.startY + particle.fallPerSecond * age) * height;
      if (y < -32 || y > height + 32) continue;
      context.save();
      context.translate(x, y);
      context.rotate(particle.phase + age * particle.spin);
      context.scale(1, Math.cos(particle.phase + age * particle.flutter));
      context.globalAlpha = fadeOut;
      context.fillStyle = particle.color;
      context.fillRect(-particle.size / 2, -particle.size / 4, particle.size, particle.size / 2);
      context.restore();
    }
  });
};
