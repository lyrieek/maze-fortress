/** Normalizes a 4-digit HEX string (optional leading `#`) into uppercase `0000`-`FFFF`, or returns null if invalid. */
export function normalizeHex(raw: string): string | null {
    const cleaned = raw.trim().replace(/^#/, '').toUpperCase();
    return /^[0-9A-F]{4}$/.test(cleaned) ? cleaned : null;
}

/** Generates a random 4-digit uppercase HEX seed (`0000`-`FFFF`). */
export function randomHex(random: () => number = Math.random): string {
    const value = Math.floor(random() * 0x10000) & 0xffff;
    return value.toString(16).toUpperCase().padStart(4, '0');
}

/** Creates a deterministic PRNG from a 4-digit HEX seed with avalanche mixing. */
export function createHexRng(hex: string, salt = 0): () => number {
    const n = (parseInt(hex, 16) ^ salt) >>> 0;
    let state = (n ^ 0x9e3779b9) >>> 0;
    state = Math.imul(state ^ (state >>> 16), 0x85ebca6b) >>> 0;
    state = Math.imul(state ^ (state >>> 13), 0xc2b2ae35) >>> 0;
    state = (state ^ (state >>> 16)) >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function pick<T>(items: readonly T[], rng: () => number): T {
    return items[Math.floor(rng() * items.length)];
}

export function range(min: number, max: number, rng: () => number): number {
    return Number((min + rng() * (max - min)).toFixed(3));
}
