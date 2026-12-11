import type { AgentConfig, Env, GoldImpact } from '../types';
import { formatAlert, type Msgable } from '../core/format';
import { sendTelegram, sendWhatsApp, waConfigured, type ChannelIO } from './channels';

/** Four samples spanning the gold-impact scale (FOMC 100 % ... CEO change ~0 %). Clearly marked as tests. */
const SAMPLES: Array<{ msg: Omit<Msgable, 'sourceTime'>; label: string }> = [
  { label: '100% FOMC', msg: { severity: 'WORLD_ENDING', kind: 'macro', headline: 'TEST · Fed rate decision: 4.25%, BELOW forecast (cut 25 bp)',
    what: 'Actual 4.25% vs forecast 4.50% (previous 4.50%).', impact: null, source: 'TEST (not a real event)',
    gold: { impact: 100, direction: 'bullish', reason: 'More dovish than expected: USD and real yields down, gold UP.' } } },
  { label: '90% US CPI', msg: { severity: 'WORLD_ENDING', kind: 'macro', headline: 'TEST · US CPI (m/m): 0.5%, ABOVE forecast',
    what: 'Actual 0.5% vs forecast 0.3% (previous 0.3%).', impact: 'Also moves: Dollar ↑ · US 10Y yield ↑ · S&P 500 ↓', source: 'TEST (not a real event)',
    gold: { impact: 90, direction: 'bearish', reason: 'Hot inflation: fewer Fed cuts priced, USD and yields up, gold DOWN.' } } },
  { label: '100% gold price', msg: { severity: 'HIGH', kind: 'price', headline: 'TEST · Gold (spot XAU/USD) fell 0.62% in 15 min to $3,661.20',
    what: 'Gold (spot XAU/USD) $3,661.20 · 15m -0.62% · 1h -0.80% · day -1.10%.', impact: null, source: 'TEST (not a real event)',
    gold: { impact: 100, direction: 'bearish', reason: 'Gold itself is moving.' } } },
  { label: '2% CEO change', msg: { severity: 'LOW', kind: 'news', headline: 'TEST · Tech giant appoints new CEO',
    what: 'A large technology company named a new chief executive.', impact: null, source: 'TEST (not a real event)',
    gold: { impact: 2, direction: 'neutral', reason: 'Company-specific news: no link to gold. (In real use this would NOT be sent.)' } } },
];

export async function sendSamples(env: Env, cfg: AgentConfig, opts: { dryRun?: boolean; log?: (s: string) => void; gapMs?: number } = {}) {
  const io: ChannelIO = { dryRun: opts.dryRun, log: opts.log };
  const results: Array<{ sample: string; whatsapp?: boolean; telegram?: boolean }> = [];
  const now = Date.now();
  for (const s of SAMPLES) {
    if (results.length) await new Promise((r) => setTimeout(r, opts.gapMs ?? 1500));
    const msg: Msgable = { ...s.msg, sourceTime: now };
    const tg = (await sendTelegram(env, formatAlert(msg, now, 'telegram'), cfg, io, { html: true })).ok;
    const wa = waConfigured(env, io) ? (await sendWhatsApp(env, formatAlert(msg, now, 'text'), cfg, io)).ok : undefined;
    results.push({ sample: s.label, telegram: tg, whatsapp: wa });
  }
  return results;
}

export type { GoldImpact };
