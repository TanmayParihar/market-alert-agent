import { describe, expect, it } from 'vitest';
import { formatAlert, mergeAlerts, splitText, type Msgable } from '../src/core/format';
import { truncateWords, sanitize } from '../src/util/text';
import { formatIST } from '../src/util/time';
import { SEVERITIES } from '../src/core/severity';
import { impactBar } from '../src/core/gold';

const NOW = Date.parse('2026-11-13T09:02:00Z'); // 14:32 IST
const alert = (severity: Msgable['severity'], headline = 'Test headline', extra: Partial<Msgable> = {}): Msgable => ({
  severity, headline, what: 'Something happened: key number 3.2%.', impact: 'GOLD ↑ (likely direction)', source: 'Reuters', sourceTime: NOW, ...extra,
});

describe('message format (gold impact on top)', () => {
  const fed = alert('HIGH', 'Fed cuts rates 50bp in surprise move, the first emergency cut since March 2020', {
    kind: 'news', what: 'Fed cut 50 bp between meetings; S&P futures +2.1%.', impact: 'Also moves: Dollar ↓ · US 10Y yield ↓',
    gold: { impact: 95, direction: 'bullish', reason: 'Lower real yields and a weaker dollar support gold.' }, sourceTime: NOW - 2 * 60_000,
  });

  it('Telegram: bold gold line first, full headline, bar, then what / why / related / time', () => {
    const lines = formatAlert(fed, NOW, 'telegram').split('\n');
    expect(lines[0]).toBe('<b>🟢 GOLD BULLISH ▲ · 95% IMPACT</b>');
    expect(lines[1]).toBe('Fed cuts rates 50bp in surprise move, the first emergency cut since March 2020'); // never cut short
    expect(lines[2]).toBe('▰▰▰▰▰▰▰▰▰▰');
    expect(lines[4]).toBe('📰 Fed cut 50 bp between meetings; S&amp;P futures +2.1%.');
    expect(lines[5]).toBe('💡 Lower real yields and a weaker dollar support gold.');
    expect(lines[6]).toBe('📊 Also moves: Dollar ↓ · US 10Y yield ↓');
    expect(lines[7]).toBe('🕒 14:30 IST · Reuters · ⏱ 2 min after publication');
  });

  it('no LOW / MEDIUM / HIGH / WORLD-ENDING labels anywhere', () => {
    for (const sev of SEVERITIES) {
      const t = formatAlert({ ...fed, severity: sev }, NOW, 'telegram');
      expect(t).not.toMatch(/\b(LOW|MEDIUM|HIGH|WORLD-ENDING)\b/);
    }
  });

  it('each gold direction has its own marker and word', () => {
    const dirs = ['bullish', 'bearish', 'neutral', 'unclear'] as const;
    const first = dirs.map((d) => formatAlert({ ...fed, gold: { impact: 50, direction: d, reason: '' } }, NOW).split('\n')[0]);
    expect(first).toEqual(['*🟢 GOLD BULLISH ▲ · 50% IMPACT*', '*🔴 GOLD BEARISH ▼ · 50% IMPACT*', '*⚪ GOLD NEUTRAL • · 50% IMPACT*', '*🟡 GOLD DIRECTION UNCLEAR ↕ · 50% IMPACT*']);
  });

  it('escapes HTML in untrusted text so Telegram never rejects the markup', () => {
    const t = formatAlert(alert('LOW', 'A <script> & B', { gold: { impact: 20, direction: 'unclear', reason: '' } }), NOW, 'telegram');
    expect(t).toContain('A &lt;script&gt; &amp; B');
  });

  it('price alerts say "live"; system alerts keep their own marker', () => {
    const p = formatAlert(alert('HIGH', 'Gold fell 0.6% in 15 min', { kind: 'price', sourceTime: NOW - 20_000, gold: { impact: 100, direction: 'bearish', reason: 'Gold itself is moving.' } }), NOW);
    expect(p).toContain('⏱ live');
    expect(formatAlert(alert('MEDIUM', 'x', { marker: '⚙️ SYSTEM' }), NOW).startsWith('*⚙️ SYSTEM: x*')).toBe(true);
  });

  it('shows the date when the source time is not today (IST)', () => {
    expect(formatIST(Date.parse('2026-11-12T09:02:00Z'), NOW)).toBe('12 Nov 14:32 IST');
    expect(formatIST(NOW, NOW)).toBe('14:32 IST');
  });

  it('impact bar and words helpers', () => {
    expect(impactBar(0)).toBe('▱▱▱▱▱▱▱▱▱▱');
    expect(impactBar(45)).toBe('▰▰▰▰▰▱▱▱▱▱');
    expect(truncateWords('one two three', 12)).toBe('one two three');
  });

  it('sanitises untrusted text (urls, markup, control chars)', () => {
    expect(sanitize('Hello <b>world</b> http://evil.example/x \u0007 &amp; more')).toBe('Hello world & more');
  });
});


describe('merging alerts that fire in the same minute', () => {
  it('puts everything into one message when it fits, highest severity first', () => {
    const m = mergeAlerts([alert('MEDIUM', 'medium one'), alert('WORLD_ENDING', 'world one'), alert('HIGH', 'high one')], 2000, 3, NOW);
    expect(m.messages).toHaveLength(1);
    expect(m.messages[0].startsWith('📬 3 alerts')).toBe(true);
    const text = m.messages[0];
    expect(text.indexOf('world one')).toBeLessThan(text.indexOf('high one'));
    expect(text.indexOf('high one')).toBeLessThan(text.indexOf('medium one'));
  });

  it('never drops an alert: overflow is reported, not lost', () => {
    const items = Array.from({ length: 12 }, (_, i) => alert('MEDIUM', `headline ${i}`));
    const m = mergeAlerts(items, 400, 2, NOW);
    expect(m.messages.length).toBeLessThanOrEqual(2);
    expect(m.messages.every((x) => x.length <= 400)).toBe(true);
    expect([...m.included, ...m.overflowed].sort((a, b) => a - b)).toEqual(items.map((_, i) => i));
    expect(m.overflowed.length).toBeGreaterThan(0);
  });

  it('a single oversize alert is compacted to fit', () => {
    const big = alert('HIGH', 'big', { what: 'x'.repeat(1500) });
    const m = mergeAlerts([big], 600, 1, NOW);
    expect(m.messages[0].length).toBeLessThanOrEqual(600);
    expect(m.overflowed).toEqual([]);
  });

  it('splits long digests on line boundaries', () => {
    const text = Array.from({ length: 40 }, (_, i) => `line number ${i} with some padding text`).join('\n');
    const parts = splitText(text, 300);
    expect(parts.every((p) => p.length <= 300)).toBe(true);
    expect(parts.join('\n')).toBe(text);
  });
});
