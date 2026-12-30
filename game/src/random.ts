export type Random = () => number;

const mix = (h: number, k: number) => {
  h = Math.imul(h ^ k, 0x9e3779b1);
  return (h ^ (h >>> 15)) >>> 0;
};

/** A generator for everything that is drawn differently from room to room. */
export function seeded(...parts: (number | bigint)[]): Random {
  let a = 0x243f6a88;
  let b = 0x85a308d3;
  for (const part of parts) {
    const n = BigInt.asUintN(64, BigInt(part));
    for (const word of [n & 0xffffffffn, n >> 32n]) {
      a = mix(a, Number(word));
      b = mix(b ^ a, Number(word) + 0x13198a2e);
    }
  }
  let c = mix(a, b);
  let d = 1;

  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 8; i++) next();
  return next;
}

export const pick = <T>(random: Random, items: readonly T[]): T =>
  items[Math.floor(random() * items.length)];

export const between = (random: Random, from: number, to: number) =>
  from + (to - from) * random();
