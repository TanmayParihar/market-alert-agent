import type { AgentConfig, DeliveryAttempt, Env } from '../types';
import { HttpError, request, sleep, type Budget, type Fetcher } from '../util/http';

export interface ChannelIO {
  fetch?: Fetcher;
  budget?: Budget;
  /** print instead of sending */
  dryRun?: boolean;
  log?: (s: string) => void;
  sleepFn?: (ms: number) => Promise<void>;
  now?: () => number;
}

/**
 * WhatsApp is OPTIONAL. Without a CallMeBot phone + key (e.g. CallMeBot's bot was full and nobody could activate), the
 * agent runs Telegram-only: no WhatsApp attempts, no "WhatsApp failed" prefixes, no "WhatsApp looks down" notices.
 * Adding the two secrets later switches WhatsApp on automatically. Dry runs always show both channels.
 */
export const waConfigured = (env: Env, io?: { dryRun?: boolean }): boolean => !!io?.dryRun || !!(env.CALLMEBOT_PHONE && env.CALLMEBOT_APIKEY);

export interface SendResult { ok: boolean; attempts: DeliveryAttempt[] }

const CALLMEBOT_FAIL = /error|not (valid|activated|registered)|invalid|blocked|wrong|unauthori[sz]ed|forbidden/i;

async function withRetry(
  channel: 'whatsapp' | 'telegram', cfg: AgentConfig, io: ChannelIO, fn: (attempt: number) => Promise<string>, retries: number,
): Promise<SendResult> {
  const attempts: DeliveryAttempt[] = [];
  const sl = io.sleepFn ?? sleep;
  for (let i = 1; i <= retries; i++) {
    try {
      const detail = await fn(i);
      attempts.push({ channel, ok: true, at: new Date((io.now ?? Date.now)()).toISOString(), attempt: i, detail: detail.slice(0, 120) });
      return { ok: true, attempts };
    } catch (e) {
      const msg = e instanceof HttpError ? `HTTP ${e.status}: ${e.body.slice(0, 100)}` : (e as Error).message.slice(0, 120);
      attempts.push({ channel, ok: false, at: new Date((io.now ?? Date.now)()).toISOString(), attempt: i, detail: msg });
      if ((e as Error).name === 'BudgetExceeded') break;
      if (i < retries) {
        let wait = cfg.channels.backoffMs[Math.min(i - 1, cfg.channels.backoffMs.length - 1)] ?? 1500;
        if (e instanceof HttpError && e.status === 429) {
          const ra = Number(/"retry_after":\s*(\d+)/.exec(e.body)?.[1] ?? e.headers?.get('retry-after'));
          if (Number.isFinite(ra) && ra > 0) wait = Math.min(ra * 1000 + 200, 4000);
        }
        await sl(wait);
      }
    }
  }
  return { ok: false, attempts };
}

/** CallMeBot WhatsApp (free, personal use, sends only to your own activated number). */
export async function sendWhatsApp(env: Env, text: string, cfg: AgentConfig, io: ChannelIO): Promise<SendResult> {
  if (io.dryRun) {
    (io.log ?? console.log)(`\n[DRY-RUN whatsapp]\n${text}\n`);
    return { ok: true, attempts: [{ channel: 'whatsapp', ok: true, at: new Date().toISOString(), attempt: 1, detail: 'dry-run' }] };
  }
  return withRetry('whatsapp', cfg, io, async () => {
    if (!env.CALLMEBOT_PHONE || !env.CALLMEBOT_APIKEY) throw new Error('CallMeBot secrets missing');
    const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(env.CALLMEBOT_PHONE)}&text=${encodeURIComponent(text)}&apikey=${encodeURIComponent(env.CALLMEBOT_APIKEY)}`;
    const { text: body } = await request(url, { fetch: io.fetch, budget: io.budget, priority: true, timeoutMs: cfg.channels.timeoutMs });
    // CallMeBot answers HTTP 200 with a human-readable body; "queued" is the only acknowledgement it gives
    if (CALLMEBOT_FAIL.test(body)) throw new Error(`CallMeBot: ${body.replace(/<[^>]+>/g, ' ').slice(0, 100)}`);
    return body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }, cfg.channels.retries);
}

/** Telegram Bot API (official, free). html=true sends parse_mode HTML (bold gold line); falls back to plain text if rejected. */
export async function sendTelegram(env: Env, text: string, cfg: AgentConfig, io: ChannelIO, opts: { html?: boolean } = {}): Promise<SendResult> {
  if (io.dryRun) {
    (io.log ?? console.log)(`\n[DRY-RUN telegram]\n${text}\n`);
    return { ok: true, attempts: [{ channel: 'telegram', ok: true, at: new Date().toISOString(), attempt: 1, detail: 'dry-run' }] };
  }
  let html = !!opts.html;
  return withRetry('telegram', cfg, io, async () => {
    if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) throw new Error('Telegram secrets missing');
    const payload: Record<string, unknown> = { chat_id: env.TELEGRAM_CHAT_ID, text: (html ? text : stripHtml(text)).slice(0, 4000), disable_web_page_preview: true };
    if (html) payload.parse_mode = 'HTML';
    try {
      const { text: body } = await request(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        fetch: io.fetch, budget: io.budget, priority: true, timeoutMs: cfg.channels.timeoutMs, method: 'POST',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
      });
      const j = JSON.parse(body);
      if (!j.ok) throw new Error(`Telegram: ${j.description ?? 'not ok'}`);
      return `message_id ${j.result?.message_id}`;
    } catch (e) {
      // a markup problem must never cost an alert: next attempt goes as plain text
      if (html && /can't parse|parse entities|Bad Request/i.test(String((e as any)?.body ?? (e as Error).message))) html = false;
      throw e;
    }
  }, 3);
}

/** <b>x</b> -> x and &amp; -> & (plain-text fallback) */
export function stripHtml(s: string): string {
  return s.replace(/<\/?b>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
