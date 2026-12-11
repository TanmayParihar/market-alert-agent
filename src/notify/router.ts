import type { AgentConfig, AlertStatus, DeliveryAttempt, Env, Severity } from '../types';
import { byGoldImpact, formatAlert, type Msgable } from '../core/format';
import { sleep } from '../util/http';
import { sendTelegram, sendWhatsApp, waConfigured, type ChannelIO } from './channels';

export interface DeliverItem {
  id: string;
  msg: Msgable;
  severity: Severity; // internal only
  /** force both channels (system failure alerts) */
  forceBoth?: boolean;
  priorAttempts?: number;
}

export interface Outcome {
  id: string;
  status: AlertStatus; // 'sent' | 'pending' | 'failed'
  channels: string[];
  attempts: DeliveryAttempt[];
  reason?: string;
}

export interface WaState { fails: number; down: boolean }

export interface DeliverResult { outcomes: Outcome[]; wa: WaState; waChanged: boolean }

const WA_FAILOVER_NOTE = '⚠️ WhatsApp delivery failed - sent via Telegram';
const MAX_ATTEMPT_ROUNDS = 12; // roughly 12 minutes of retrying before an alert is marked failed

/**
 * Delivery policy
 *  - ONE message per alert (no more merged blocks), highest gold impact first, at most maxMessagesPerRun per minute;
 *    the rest stays 'pending' for the next minute. Telegram messages are HTML so the gold-impact line is bold.
 *  - Telegram-only mode when WhatsApp (CallMeBot) is not configured.
 *  - With WhatsApp: gold impact >= gold.bothChannelsMin (and system alerts) go to BOTH channels; others WhatsApp first,
 *    then Telegram with a failure note if WhatsApp fails after retries.
 *  - Nothing is dropped: an alert no channel accepted stays 'pending' and is retried each minute.
 *  - Consecutive WhatsApp failures -> ONE "WhatsApp looks down" Telegram note, and ONE note when it recovers.
 */
export async function deliver(items: DeliverItem[], env: Env, cfg: AgentConfig, wa: WaState, io: ChannelIO): Promise<DeliverResult> {
  const outcomes: Outcome[] = [];
  const now = (io.now ?? Date.now)();
  const sl = io.sleepFn ?? sleep;
  let state: WaState = { ...wa };
  let waChanged = false;
  const waOn = waConfigured(env, io);

  const ordered = byGoldImpact(items);
  const sendNow = ordered.slice(0, cfg.channels.maxMessagesPerRun);
  for (const it of ordered.slice(cfg.channels.maxMessagesPerRun)) {
    outcomes.push({ id: it.id, status: 'pending', channels: [], attempts: [], reason: 'queued: message limit this minute' });
  }

  const noteWa = async (ok: boolean) => {
    const before = state;
    if (ok) {
      state = { fails: 0, down: false };
      if (before.down) { waChanged = true; await sendTelegram(env, '✅ WhatsApp delivery has recovered. Alerts are flowing to WhatsApp again.', cfg, io); }
      else if (before.fails) waChanged = true;
    } else {
      const fails = before.fails + 1;
      state = { fails, down: before.down };
      waChanged = true;
      if (fails >= cfg.channels.whatsappDownAfter && !before.down) {
        state.down = true;
        await sendTelegram(env, `⚠️ WhatsApp looks down: ${fails} sends in a row failed (CallMeBot). Alerts keep going to Telegram; I will tell you when WhatsApp recovers.`, cfg, io);
      }
    }
  };

  const record = (it: DeliverItem, ok: boolean, channels: string[], attempts: DeliveryAttempt[]) => {
    const rounds = (it.priorAttempts ?? 0) + 1;
    outcomes.push({
      id: it.id,
      status: ok ? 'sent' : rounds >= MAX_ATTEMPT_ROUNDS ? 'failed' : 'pending',
      channels: ok ? channels : [],
      attempts,
      reason: ok ? undefined : rounds >= MAX_ATTEMPT_ROUNDS ? 'all channels failed repeatedly' : 'delivery failed, will retry',
    });
  };

  for (let i = 0; i < sendNow.length; i++) {
    const it = sendNow[i];
    if (i > 0) await sl(1100); // Telegram: about 1 message per second per chat
    const tgText = formatAlert(it.msg, now, 'telegram');
    if (!waOn) {
      const t = await sendTelegram(env, tgText, cfg, io, { html: true });
      record(it, t.ok, ['telegram'], t.attempts);
      continue;
    }
    const waText = formatAlert(it.msg, now, 'text');
    const both = it.forceBoth || (it.msg.gold?.impact ?? 0) >= cfg.gold.bothChannelsMin;
    if (both) {
      const [w, t] = await Promise.all([sendWhatsApp(env, waText, cfg, io), sendTelegram(env, tgText, cfg, io, { html: true })]);
      await noteWa(w.ok);
      const ch = [...(w.ok ? ['whatsapp'] : []), ...(t.ok ? ['telegram'] : [])];
      record(it, ch.length > 0, ch, [...w.attempts, ...t.attempts]);
    } else {
      const w = await sendWhatsApp(env, waText, cfg, io);
      await noteWa(w.ok);
      if (w.ok) { record(it, true, ['whatsapp'], w.attempts); continue; }
      const t = await sendTelegram(env, `${WA_FAILOVER_NOTE}\n\n${tgText}`, cfg, io, { html: true });
      record(it, t.ok, ['telegram'], [...w.attempts, ...t.attempts]);
    }
  }
  return { outcomes, wa: state, waChanged };
}
