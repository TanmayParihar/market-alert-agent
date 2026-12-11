// Gold impact: the one number every alert leads with. 0-100 % = how much this is expected to move GOLD.
// Anchors (also given to the LLM): FOMC decision 100 %, US CPI 90 %, major-power war outbreak 90 %, NFP 85 %,
// big USD / US-yield move 75 %, Middle-East escalation 60-70 %, central-bank gold buying 55 %, oil shock 35 %,
// equity sell-off 30 %, India stock-market news 5 %, crypto news 5 %, a CEO change at a tech company ~0 %.
import type { AgentConfig, AssetDef, GoldDirection, GoldImpact, Severity } from '../types';

export const clampImpact = (n: unknown): number => {
  const v = typeof n === 'number' ? n : typeof n === 'string' ? parseFloat(n) : NaN;
  return Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : 0;
};

export function parseDirection(v: unknown): GoldDirection {
  const t = String(v ?? '').toLowerCase();
  if (/bull|up|rise|higher|positive/.test(t)) return 'bullish';
  if (/bear|down|fall|lower|negative/.test(t)) return 'bearish';
  if (/neutral|none|no effect/.test(t)) return 'neutral';
  return 'unclear';
}

/** direction for gold given an asset's link sign and which way that asset moved */
export function directionFrom(sign: 1 | -1 | 0, moveSign: number): GoldDirection {
  if (sign === 0 || moveSign === 0) return 'unclear';
  return sign * moveSign > 0 ? 'bullish' : 'bearish';
}

const SIZE: Record<Severity, number> = { LOW: 0.5, MEDIUM: 0.75, HIGH: 0.9, WORLD_ENDING: 1 };

/**
 * Price move -> gold impact. Gold itself moving = 100 %. Otherwise the asset's link weight (DXY 75, US10Y 75, silver 55,
 * VIX 40, crude 35, S&P 30, USD/INR 25, crypto <= 10, Indian indices 5) scaled by how unusual the move is.
 */
export function priceGoldImpact(asset: AssetDef, severity: Severity, pct: number): GoldImpact {
  const w = asset.gold.weight;
  const impact = w >= 100 ? 100 : clampImpact(w * SIZE[severity]);
  const direction = directionFrom(asset.gold.sign, Math.sign(pct));
  const reason =
    w >= 100 ? 'Gold itself is moving.'
    : asset.id === 'DXY' ? `A ${pct > 0 ? 'stronger' : 'weaker'} US dollar usually pushes gold ${pct > 0 ? 'down' : 'up'}.`
    : asset.id === 'US10Y' ? `${pct > 0 ? 'Higher' : 'Lower'} US yields raise/lower the cost of holding gold: usually gold ${pct > 0 ? 'down' : 'up'}.`
    : asset.cls === 'commodity' && asset.id === 'XAG' ? 'Silver and gold usually move together.'
    : asset.id === 'VIX' ? (pct > 0 ? 'Fear spike: safe-haven demand can lift gold (forced selling can briefly hit it first).' : 'Calmer markets reduce safe-haven demand.')
    : asset.id === 'CRUDE' ? `Oil ${pct > 0 ? 'up' : 'down'} shifts inflation expectations ${pct > 0 ? 'up (supportive for gold)' : 'down'}.`
    : asset.id === 'USDINR' ? `Rupee ${pct > 0 ? 'weaker' : 'stronger'}: MCX gold in INR moves ${pct > 0 ? 'up' : 'down'} even if dollar gold is flat.`
    : asset.cls === 'index' && asset.region === 'US' ? (pct < 0 ? 'Equity sell-off: some safe-haven flow into gold.' : 'Risk-on equities: mild headwind for gold.')
    : 'Weak link to gold.';
  return { impact, direction, reason };
}

/** Macro release -> gold impact: base for the event, scaled up by the size of the surprise. */
export function macroGoldImpact(base: number, z: number | null, diffSign: number, goldSignHigher: 1 | -1 | 0): GoldImpact {
  const scale = z === null ? 0.8 : 0.6 + 0.4 * Math.min(1, z / 2);
  const direction: GoldDirection = z !== null && z < 0.25 ? 'neutral' : directionFrom(goldSignHigher, diffSign);
  return { impact: clampImpact(base * scale), direction, reason: '' };
}

/** Kept for the database column and cooldowns only (never shown): impact bands -> legacy severity. */
export function severityFromImpact(impact: number): Severity {
  return impact >= 85 ? 'WORLD_ENDING' : impact >= 70 ? 'HIGH' : impact >= 40 ? 'MEDIUM' : 'LOW';
}

export type GoldRoute = 'instant' | 'digest' | 'ignore';
export function goldRoute(impact: number, cfg: Pick<AgentConfig, 'gold'>): GoldRoute {
  return impact >= cfg.gold.instantMin ? 'instant' : impact >= cfg.gold.digestMin ? 'digest' : 'ignore';
}

/** ▰▰▰▰▰▰▰▱▱▱ */
export function impactBar(impact: number): string {
  const n = Math.round(clampImpact(impact) / 10);
  return '▰'.repeat(n) + '▱'.repeat(10 - n);
}

export const DIR_LABEL: Record<GoldDirection, { emoji: string; word: string; arrow: string }> = {
  bullish: { emoji: '🟢', word: 'BULLISH', arrow: '▲' },
  bearish: { emoji: '🔴', word: 'BEARISH', arrow: '▼' },
  neutral: { emoji: '⚪', word: 'NEUTRAL', arrow: '•' },
  unclear: { emoji: '🟡', word: 'DIRECTION UNCLEAR', arrow: '↕' },
};
