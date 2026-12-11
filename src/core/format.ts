import type { GoldImpact, Severity } from '../types';
import { rank } from './severity';
import { DIR_LABEL, impactBar } from './gold';
import { formatIST } from '../util/time';
import { truncate } from '../util/text';

export interface Msgable {
  severity: Severity; // internal only, never shown
  headline: string;
  what: string | null;
  /** "related assets" line */
  impact: string | null;
  source: string | null;
  sourceTime: number | null; // epoch ms: publication time (news) or data time (prices)
  marker?: string;
  gold?: GoldImpact;
  kind?: string;
}

export type Channel = 'telegram' | 'text';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** "⏱ 2 min after publication" (news) / "⏱ live" (prices) */
export function freshness(a: Msgable, nowMs: number): string {
  if (!a.sourceTime) return '';
  const min = Math.max(0, Math.round((nowMs - a.sourceTime) / 60000));
  if (a.kind === 'news') return min <= 0 ? '⏱ just published' : `⏱ ${min} min after publication`;
  if (a.kind === 'macro') return '';
  return min <= 1 ? '⏱ live' : `⏱ data ${min} min old`;
}

/**
 * Layout (one message per alert, readable on a lock screen):
 *   🟢 GOLD BULLISH ▲ · 85% IMPACT        <- bold: the effect on gold
 *   Full headline (never cut)
 *   ▰▰▰▰▰▰▰▰▱▱
 *
 *   📰 What happened, with the key number
 *   💡 Why it matters for gold
 *   📊 Other assets likely affected
 *   🕒 14:32 IST · Source · ⏱ 2 min after publication
 */
export function formatAlert(a: Msgable, nowMs: number = Date.now(), channel: Channel = 'text'): string {
  const html = channel === 'telegram';
  const e = (s: string) => (html ? esc(s) : s);
  const bold = (s: string) => (html ? `<b>${esc(s)}</b>` : `*${s}*`);
  const lines: string[] = [];
  if (a.marker) {
    lines.push(bold(`${a.marker}: ${a.headline}`));
    if (a.what) lines.push(e(a.what));
  } else {
    if (a.gold) {
      const d = DIR_LABEL[a.gold.direction];
      lines.push(bold(`${d.emoji} GOLD ${d.word} ${d.arrow} · ${a.gold.impact}% IMPACT`));
    }
    lines.push(e(a.headline));
    if (a.gold) lines.push(impactBar(a.gold.impact));
    lines.push('');
    if (a.what) lines.push(`📰 ${e(a.what)}`);
    if (a.gold?.reason) lines.push(`💡 ${e(a.gold.reason)}`);
    if (a.impact) lines.push(`📊 ${e(a.impact)}`);
  }
  const tail = [formatIST(a.sourceTime ?? nowMs, nowMs), a.source, freshness(a, nowMs)].filter(Boolean).join(' · ');
  lines.push(`🕒 ${e(tail)}`);
  return lines.join('\n');
}

/** Highest gold impact first (then legacy severity, then arrival order). */
export function byGoldImpact<T extends { msg: Msgable }>(items: T[]): T[] {
  return items
    .map((it, i) => ({ it, i }))
    .sort((x, y) => (y.it.msg.gold?.impact ?? -1) - (x.it.msg.gold?.impact ?? -1) || rank(y.it.msg.severity) - rank(x.it.msg.severity) || x.i - y.i)
    .map((x) => x.it);
}

/**
 * Merge several alerts into as few messages as possible (used only for overflow summaries and tests).
 * Never drops an alert: whatever does not fit `maxMessages` is reported in `overflowed`.
 */
export function mergeAlerts(
  items: Msgable[], maxChars: number, maxMessages: number, nowMs: number = Date.now(),
): { messages: string[]; included: number[]; overflowed: number[] } {
  const budget = maxChars - 40;
  const order = items.map((_, i) => i).sort((a, b) => (items[b].gold?.impact ?? -1) - (items[a].gold?.impact ?? -1) || rank(items[b].severity) - rank(items[a].severity) || a - b);
  const texts = new Map<number, string>();
  for (const i of order) texts.set(i, truncate(formatAlert(items[i], nowMs), budget));
  const groups: number[][] = [];
  let len = 0;
  for (const i of order) {
    const l = texts.get(i)!.length + 2;
    if (groups.length && len + l <= budget) { groups[groups.length - 1].push(i); len += l; } else { groups.push([i]); len = l; }
  }
  const used = groups.slice(0, maxMessages);
  const messages = used.map((g) => (g.length > 1 ? `📬 ${g.length} alerts · ${formatIST(nowMs, nowMs)}\n\n` : '') + g.map((i) => texts.get(i)!).join('\n\n'));
  return { messages, included: used.flat(), overflowed: groups.slice(maxMessages).flat() };
}

/** Split a long plain text (digest) on line boundaries into chunks <= max chars. */
export function splitText(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let cur = '';
  for (const line of text.split('\n')) {
    const l = line.length > max ? truncate(line, max) : line;
    if (cur.length + l.length + 1 > max && cur) { out.push(cur.trimEnd()); cur = ''; }
    cur += l + '\n';
  }
  if (cur.trim()) out.push(cur.trimEnd());
  return out;
}
