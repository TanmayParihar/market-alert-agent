import type { GoldDirection, Severity } from '../types';
import { rank } from './severity';

export interface ScoredHeadline {
  is_market_moving: boolean;
  severity: Severity | 'NONE';
  affected_assets: string[];
  likely_direction: Record<string, 'up' | 'down' | 'mixed'>;
  one_line_reason: string;
  /** 0-100 % expected effect on gold */
  gold_impact: number;
  gold_direction: GoldDirection;
  gold_reason: string;
}

interface Rule { re: RegExp; sev: Severity; assets: Record<string, 'up' | 'down' | 'mixed'>; reason: string; gold: number; gdir: GoldDirection }

const RISK_OFF = { SPX: 'down', NDX: 'down', NIFTY: 'down', BTC: 'down', XAU: 'up', VIX: 'up', CRUDE: 'up' } as const;

/**
 * Fallback scorer used when every LLM is unavailable. Deliberately conservative:
 * WORLD-ENDING needs an unambiguous pattern; negations ("rules out", "denies") downgrade one level.
 */
const RULES: Rule[] = [
  { re: /\bgold\b.*\b(record|all-time high|surges?|soars?|jumps?|rall(y|ies))\b/i, sev: 'MEDIUM', assets: { XAU: 'up' }, reason: 'Big gold price move (up)', gold: 75, gdir: 'bullish' },
  { re: /\bgold\b.*\b(plunges?|tumbles?|slumps?|crash(es)?|sinks?|drops?|falls?)\b/i, sev: 'MEDIUM', assets: { XAU: 'down' }, reason: 'Big gold price move (down)', gold: 70, gdir: 'bearish' },
  { re: /\bcentral banks?\b.*\bgold\b.*\b(buy|buying|purchases?|reserves?)\b/i, sev: 'MEDIUM', assets: { XAU: 'up' }, reason: 'Central-bank gold buying', gold: 55, gdir: 'bullish' },
  { re: /\b(fed|powell|fomc)\b/i, sev: 'MEDIUM', assets: { DXY: 'mixed', XAU: 'mixed' }, reason: 'Federal Reserve headline', gold: 65, gdir: 'unclear' },
  { re: /\b(treasury yields?|10-year yield|bond yields?)\b.*\b(surge|jump|spike|soar|plunge|tumble|slump)/i, sev: 'MEDIUM', assets: { US10Y: 'mixed' }, reason: 'Sharp US yield move', gold: 60, gdir: 'unclear' },
  { re: /\b(dollar|greenback)\b.*\b(surges?|jumps?|soars?|rall(y|ies))\b/i, sev: 'MEDIUM', assets: { DXY: 'up' }, reason: 'Strong US dollar move', gold: 55, gdir: 'bearish' },
  { re: /\b(dollar|greenback)\b.*\b(slumps?|tumbles?|plunges?|slides?|sinks?)\b/i, sev: 'MEDIUM', assets: { DXY: 'down' }, reason: 'Weak US dollar move', gold: 55, gdir: 'bullish' },
  { re: /\b(cpi|inflation)\b.*\b(hotter|cooler|surges?|jumps?|eases?|slows?|accelerates?)\b/i, sev: 'MEDIUM', assets: { DXY: 'mixed' }, reason: 'Inflation surprise', gold: 65, gdir: 'unclear' },
  { re: /\bgold\b.*\b(import duty|customs duty|import curbs?)\b/i, sev: 'MEDIUM', assets: { XAU: 'mixed' }, reason: 'Gold import policy change', gold: 40, gdir: 'unclear' },
  { re: /\b(declares?|declared|declaration of) war\b/i, sev: 'WORLD_ENDING', assets: RISK_OFF, reason: 'Declaration of war', gold: 90, gdir: 'bullish' },
  { re: /\bnuclear (strike|attack|detonation|weapon (used|detonated))\b|\bnuke[sd]? (hit|struck)\b/i, sev: 'WORLD_ENDING', assets: RISK_OFF, reason: 'Nuclear attack reported', gold: 95, gdir: 'bullish' },
  { re: /\b(invade[sd]?|invasion of)\b.*\b(taiwan|nato|poland|baltic|japan|south korea)\b/i, sev: 'WORLD_ENDING', assets: RISK_OFF, reason: 'Invasion involving a major power', gold: 90, gdir: 'bullish' },
  { re: /\b(global|world) (markets?|stocks?|equities) (crash|meltdown|collapse|rout)\b/i, sev: 'WORLD_ENDING', assets: RISK_OFF, reason: 'Global market crash', gold: 70, gdir: 'unclear' },
  { re: /\b(binance|coinbase|okx|bybit|kraken|ftx)\b.*\b(collapse[sd]?|insolven\w+|halts? (all )?withdrawals|files? for bankruptcy)\b/i, sev: 'WORLD_ENDING', assets: { BTC: 'down', ETH: 'down', SOL: 'down', CRYPTO_TOTAL: 'down' }, reason: 'Top-tier crypto exchange failure', gold: 15, gdir: 'unclear' },
  { re: /\bmarket-?wide (trading )?halt\b|\bcircuit breakers? (was |were )?(triggered|tripped|hit)\b/i, sev: 'WORLD_ENDING', assets: RISK_OFF, reason: 'Market-wide circuit breaker', gold: 60, gdir: 'unclear' },

  { re: /\bemergency (rate )?(cut|hike|meeting)\b/i, sev: 'HIGH', assets: { SPX: 'mixed', XAU: 'up', USDINR: 'mixed' }, reason: 'Emergency central-bank action', gold: 95, gdir: 'unclear' },
  { re: /\bstrait of hormuz\b.*\b(clos\w+|block\w+|attack\w*)\b/i, sev: 'HIGH', assets: { CRUDE: 'up', XAU: 'up', SPX: 'down', NIFTY: 'down' }, reason: 'Oil chokepoint disruption', gold: 70, gdir: 'bullish' },
  { re: /\b(missile|air ?strike|drone) (strikes?|attacks?)\b.*\b(oil|refiner\w*|tanker|saudi|iran|israel)\b/i, sev: 'HIGH', assets: { CRUDE: 'up', XAU: 'up', SPX: 'down' }, reason: 'Military strike near oil supply', gold: 60, gdir: 'bullish' },
  { re: /\bbank (collapses?|fails?|failure)\b|\bbank runs?\b|\b(lender|bank) (seized|taken over) by regulators?\b/i, sev: 'HIGH', assets: { SPX: 'down', BANKNIFTY: 'down', XAU: 'up', BTC: 'mixed' }, reason: 'Bank failure / run', gold: 70, gdir: 'bullish' },
  { re: /\bsovereign default\b|\bdefault(s|ed)? on (its )?(sovereign )?(debt|bonds)\b/i, sev: 'HIGH', assets: RISK_OFF, reason: 'Sovereign default', gold: 70, gdir: 'bullish' },
  { re: /\bstablecoin\b.*\b(depeg\w*|collapse[sd]?)\b|\b(usdt|usdc|tether)\b.*\bdepeg\w*\b/i, sev: 'HIGH', assets: { BTC: 'down', ETH: 'down', CRYPTO_TOTAL: 'down' }, reason: 'Stablecoin depeg', gold: 20, gdir: 'unclear' },
  { re: /\b(crypto )?exchange\b.*\bhack(ed)?\b.*\$\s?\d+(\.\d+)?\s?billion|\bhack(ed)?\b.*\$\s?\d+(\.\d+)?\s?billion/i, sev: 'HIGH', assets: { BTC: 'down', ETH: 'down', CRYPTO_TOTAL: 'down' }, reason: 'Billion-dollar crypto hack', gold: 8, gdir: 'unclear' },

  { re: /\b(rate cut|rate hike|raises? (interest )?rates|cuts? (interest )?rates|holds? rates)\b/i, sev: 'MEDIUM', assets: { USDINR: 'mixed', XAU: 'mixed', SPX: 'mixed' }, reason: 'Central-bank rate decision', gold: 70, gdir: 'unclear' },
  { re: /\btariffs?\b.*\b(impose[sd]?|announce[sd]?|hike[sd]?|raise[sd]?|slap\w*)\b|\b(impose[sd]?|announce[sd]?|slap\w*)\b.*\btariffs?\b/i, sev: 'MEDIUM', assets: { SPX: 'down', NIFTY: 'down', USDINR: 'up' }, reason: 'New tariffs', gold: 45, gdir: 'bullish' },
  { re: /\bsanctions?\b.*\b(oil|russia|china|iran|saudi|bank)\b/i, sev: 'MEDIUM', assets: { CRUDE: 'up', XAU: 'up' }, reason: 'Sanctions affecting commodities/markets', gold: 40, gdir: 'bullish' },
  { re: /\bopec\+?\b.*\b(surprise|emergency|slash\w*|cut\w*|raise[sd]?)\b/i, sev: 'MEDIUM', assets: { CRUDE: 'mixed' }, reason: 'OPEC output decision', gold: 25, gdir: 'unclear' },
  { re: /\b(sec|cftc)\b.*\b(sues?|charges?|bans?|rejects?|approves?)\b.*\b(crypto|bitcoin|ether|etf|exchange)\b/i, sev: 'MEDIUM', assets: { BTC: 'mixed', ETH: 'mixed', CRYPTO_TOTAL: 'mixed' }, reason: 'Crypto regulatory action', gold: 3, gdir: 'unclear' },
  { re: /\b(ban|bans|banned|banning)\b.*\b(crypto|bitcoin)\b|\b(crypto|bitcoin)\b.*\b(ban|crackdown)\b/i, sev: 'MEDIUM', assets: { BTC: 'down', CRYPTO_TOTAL: 'down' }, reason: 'Crypto ban / crackdown', gold: 3, gdir: 'unclear' },
  { re: /\b(ceasefire|truce|peace deal)\b/i, sev: 'MEDIUM', assets: { CRUDE: 'down', XAU: 'down', SPX: 'up' }, reason: 'Ceasefire / peace headline', gold: 50, gdir: 'bearish' },
  { re: /\b(oil|crude)\b.*\b(surges?|plunges?|jumps?|tumbles?|spikes?)\b/i, sev: 'MEDIUM', assets: { CRUDE: 'mixed' }, reason: 'Sharp oil move', gold: 30, gdir: 'unclear' },
  { re: /\btrading (halted|suspended)\b/i, sev: 'MEDIUM', assets: { SPX: 'down' }, reason: 'Trading halt', gold: 30, gdir: 'unclear' },
  { re: /\b(rbi|sebi)\b.*\b(bans?|restricts?|caps?|surprise|repo rate)\b/i, sev: 'MEDIUM', assets: { NIFTY: 'mixed', BANKNIFTY: 'mixed', USDINR: 'mixed' }, reason: 'RBI/SEBI action', gold: 12, gdir: 'unclear' },
  { re: /\b(credit rating|sovereign rating)\b.*\bdowngrade[sd]?\b|\bdowngrade[sd]?\b.*\b(credit rating|sovereign rating)\b/i, sev: 'MEDIUM', assets: { SPX: 'down', USDINR: 'up' }, reason: 'Sovereign rating downgrade', gold: 50, gdir: 'bullish' },

];

const NEGATION = /\b(no plans?|not|rules? out|denies|denied|averted|avoid(s|ed)?|unlikely|fears? of|could|may|might|if)\b/i;
const DOWNGRADE: Record<Severity, Severity> = { WORLD_ENDING: 'HIGH', HIGH: 'MEDIUM', MEDIUM: 'LOW', LOW: 'LOW' };

export function scoreByKeywords(title: string, summary = ''): ScoredHeadline {
  const text = `${title} ${summary}`.slice(0, 500);
  let best: Rule | null = null;
  for (const r of RULES) if (r.re.test(text) && (!best || r.gold > best.gold || (r.gold === best.gold && rank(r.sev) > rank(best.sev)))) best = r;
  if (!best) return { is_market_moving: false, severity: 'NONE', affected_assets: [], likely_direction: {}, one_line_reason: '', gold_impact: 0, gold_direction: 'neutral', gold_reason: '' };
  let gold = best.gold;
  let sev: Severity = best.sev;
  if (NEGATION.test(title)) { sev = DOWNGRADE[sev]; gold = Math.round(gold * 0.6); }
  return {
    is_market_moving: gold >= 15,
    severity: sev,
    affected_assets: Object.keys(best.assets),
    likely_direction: { ...best.assets } as Record<string, 'up' | 'down' | 'mixed'>,
    one_line_reason: '',
    gold_impact: gold,
    gold_direction: best.gdir,
    gold_reason: `${best.reason} (keyword estimate, LLM unavailable)`,
  };
}

/** Cheap relevance pre-filter for general feeds so the LLM only sees plausible market news. */
const RELEVANT = /\b(war|attack|strike|missile|invasion|troops|sanction|tariff|embargo|oil|crude|opec|gas|gold|bank|banks|fed|ecb|rbi|boj|boe|central bank|rate|rates|inflation|cpi|gdp|jobs|payrolls|recession|default|debt|bond|yield|stock|stocks|shares|market|markets|crash|plunge|surge|rout|halt|halted|circuit|bitcoin|crypto|ether|ethereum|solana|stablecoin|exchange|etf|sec|regulator|ban|hack|collapse|bankrupt\w*|bailout|rupee|sensex|nifty|dollar|yuan|treasury|shutdown|election|coup|nuclear|ceasefire|earthquake|pandemic|outbreak|ai|chip|chips|nvidia)\b/i;
const IRRELEVANT = /\b(celebrity|royal|oscars?|grammys?|football|cricket|premier league|nba|nfl|tennis|golf|recipe|horoscope|movie|film review|fashion|wedding|podcast|obituary)\b/i;

export function looksRelevant(title: string): boolean {
  if (IRRELEVANT.test(title) && !/\b(war|market|stocks?|oil|bank)\b/i.test(title)) return false;
  return RELEVANT.test(title);
}
