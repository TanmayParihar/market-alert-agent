import type { AgentConfig, FeedDef } from '../types';

export interface NewsRouteIn {
  /** 0-100 % expected effect on gold */
  goldImpact: number;
  trust: FeedDef['trust'];
  /** distinct publishers that carried this story so far (including this one) */
  distinctSources: number;
  /** minutes between publication and now (null if unknown) */
  ageMin: number | null;
  /** instant 40-69 % news alerts already sent this hour */
  midThisHour: number;
}

export interface NewsRouteOut {
  status: 'pending' | 'digest_pending' | 'ignore';
  /** possibly capped */
  goldImpact: number;
  reason: string | null;
  awaitingCorroboration: boolean;
}

/**
 * Routing for a scored headline, by GOLD IMPACT (the old LOW/MEDIUM/HIGH labels are gone):
 *  - < gold.digestMin (15 %): ignored (kept in news_items for review only).
 *  - gold.digestMin..instantMin-1 (15-39 %): next digest.
 *  - >= gold.instantMin (40 %): instant.
 *  - Stale (older than maxAgeMinutesForInstant): digest, never instant.
 *  - One unverified, non-official source cannot claim more than gold.singleSourceCap (80 %) until a second publisher
 *    carries it (guards against fake headlines and prompt-injected scores); the second source triggers the full alert.
 *  - 40-69 % news beyond gold.maxMidPerHour in an hour goes to the digest (70 %+ is never throttled).
 */
export function routeNews(i: NewsRouteIn, cfg: Pick<AgentConfig, 'gold' | 'news'>): NewsRouteOut {
  let impact = i.goldImpact;
  if (impact < cfg.gold.digestMin) return { status: 'ignore', goldImpact: impact, reason: null, awaitingCorroboration: false };
  if (impact < cfg.gold.instantMin) return { status: 'digest_pending', goldImpact: impact, reason: `gold impact ${impact}%: collected for the digest`, awaitingCorroboration: false };
  if (i.ageMin !== null && i.ageMin > cfg.news.maxAgeMinutesForInstant) {
    return { status: 'digest_pending', goldImpact: impact, reason: `stale: published ${Math.round(i.ageMin)} min ago`, awaitingCorroboration: false };
  }
  let awaiting = false;
  let reason: string | null = null;
  if (impact > cfg.gold.singleSourceCap && i.trust !== 'official' && i.distinctSources < 2) {
    impact = cfg.gold.singleSourceCap;
    awaiting = true;
    reason = `single unverified source: capped at ${cfg.gold.singleSourceCap}% until a second publisher confirms`;
  }
  if (impact < 70 && i.midThisHour >= cfg.gold.maxMidPerHour) {
    return { status: 'digest_pending', goldImpact: impact, reason: 'burst cap: many 40-69% news alerts this hour', awaitingCorroboration: false };
  }
  return { status: 'pending', goldImpact: impact, reason, awaitingCorroboration: awaiting };
}
