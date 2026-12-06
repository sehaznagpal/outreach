import { csv, type Batch, type Company, type Contact, type Data, type Problem } from '../types';
import {
  addDays,
  dateOf,
  diffDays,
  fmtDay,
  isWeekday,
  nextSendDayAfter,
  nowIso,
  startOfWeek,
  timeOf,
  todayStr,
} from './dates';
import { trackBySend } from './tracking';

export interface AttentionItem {
  id: string;
  text: string;
  to: string;
}
export interface HeatDay {
  first: number;
  fu: number;
}

export type PlanState = 'finding' | 'ready' | 'scheduled' | 'sent';

/** Where a company planned with "Send on" stands: finding people, ready, scheduled or sent. */
export function planState(d: Data, c: Company): PlanState {
  const people = d.contacts.filter((x) => x.company_id === c.id);
  if (people.some((x) => x.first_sent_at && dateOf(x.first_sent_at) >= c.send_on)) return 'sent';
  const hasBatch = d.batches.some((b) => b.company_id === c.id && b.type === 'first' && b.status === 'planned');
  if (hasBatch || people.some((x) => x.status === 'scheduled')) return 'scheduled';
  const withEmail = people.filter((x) => x.email && (x.status === 'draft' || x.status === 'ready')).length;
  return withEmail >= 2 ? 'ready' : 'finding';
}

export const PLAN_LABEL: Record<PlanState, string> = {
  finding: 'Finding people',
  ready: 'Ready',
  scheduled: 'Scheduled',
  sent: 'Sent',
};

export const batchSize = (b: Batch) => csv(b.contact_ids).length;

export function computeStats(d: Data, problems: Problem[] = []) {
  const today = todayStr();
  const now = nowIso();
  const weekStart = startOfWeek(today);
  const ok = d.sendlog.filter((r) => r.result === 'ok');
  const co = (id: string) => d.companies.find((c) => c.id === id);

  const sentThisWeek = ok.filter((r) => dateOf(r.sent_at) >= weekStart).length;
  const repliedThisWeek = new Set<string>();
  d.contacts.forEach((c) => {
    if (c.replied_at && dateOf(c.replied_at) >= weekStart) repliedThisWeek.add(c.company_id);
  });
  d.companies.forEach((c) => {
    if (c.replied_at && dateOf(c.replied_at) >= weekStart) repliedThisWeek.add(c.id);
  });
  const repliesThisWeek = repliedThisWeek.size;
  const everSent = d.contacts.filter((c) => c.first_sent_at).length;
  const everReplied = d.contacts.filter((c) => c.replied_at).length;
  const replyRate = everSent ? Math.round((everReplied / everSent) * 100) : 0;
  const activeCompanies = d.companies.filter((c) => c.status === 'active').length;

  const planned = d.batches
    .filter((b) => b.status === 'planned')
    .sort((a, b) => (a.scheduled_at < b.scheduled_at ? -1 : 1));
  const horizon = addDays(today, 7);
  const queued7 = planned.filter((b) => dateOf(b.scheduled_at) <= horizon).reduce((n, b) => n + batchSize(b), 0);
  const upcoming = planned.filter((b) => b.scheduled_at > now);
  const nextBatch = upcoming[0] || null;
  const todayBatches = planned.filter((b) => dateOf(b.scheduled_at) === today && b.scheduled_at > now);
  const todayEmails = todayBatches.reduce((n, b) => n + batchSize(b), 0);

  // heatmap + streak
  const heat: Record<string, HeatDay> = {};
  ok.forEach((r) => {
    const k = dateOf(r.sent_at);
    const h = heat[k] || (heat[k] = { first: 0, fu: 0 });
    if (r.type === 'first') h.first++;
    else h.fu++;
  });
  let streak = 0;
  for (let day = today, i = 0; i < 400; day = addDays(day, -1), i++) {
    if (!isWeekday(day)) continue;
    const n = heat[day] ? heat[day].first + heat[day].fu : 0;
    if (n > 0) streak++;
    else if (day === today) continue;
    else break;
  }

  const companiesThisWeek = d.companies.filter((c) => dateOf(c.created_at) >= weekStart).length;

  // company-level replies (one reply stops the company); legacy contact replies fill in where a company has none
  const firstEmail = (companyId: string) =>
    d.contacts
      .filter((c) => c.company_id === companyId && c.first_sent_at)
      .map((c) => c.first_sent_at)
      .sort()[0] || '';
  const replyRows: Array<{ company: Data['companies'][number]; who: string; at: string; days: number | null }> = [];
  d.companies.forEach((c) => {
    if (c.replied_at) {
      const f = firstEmail(c.id);
      replyRows.push({
        company: c,
        who: c.replied_by,
        at: c.replied_at,
        days: f ? Math.max(0, diffDays(dateOf(f), dateOf(c.replied_at))) : null,
      });
    } else {
      const r = d.contacts
        .filter((x) => x.company_id === c.id && x.replied_at)
        .sort((a, b) => (a.replied_at < b.replied_at ? 1 : -1))[0];
      if (r)
        replyRows.push({
          company: c,
          who: r.name,
          at: r.replied_at,
          days: r.first_sent_at ? Math.max(0, diffDays(dateOf(r.first_sent_at), dateOf(r.replied_at))) : null,
        });
    }
  });
  const recentReplies = replyRows.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 5);

  // needs attention
  const attention: AttentionItem[] = [];
  if (d.settings.paused)
    attention.push({
      id: 'paused',
      text: 'Sending is paused. Nothing will go out until you switch it back on.',
      to: '/logs',
    });
  if (d.meta.cap_hit_date === today)
    attention.push({ id: 'cap', text: 'Daily cap reached today. Remaining batches wait for tomorrow.', to: '/logs' });
  const lastImport = [...(d.importlog || [])].sort((a, b) => (a.run_at < b.run_at ? 1 : -1))[0];
  if (lastImport && lastImport.errors)
    attention.push({
      id: 'import',
      text: `The last import (${fmtDay(dateOf(lastImport.run_at))}) failed: ${lastImport.errors}`,
      to: '/settings',
    });
  if (timeOf(now) >= '19:30') {
    const next = nextSendDayAfter(today, d.settings.send_days);
    d.companies
      .filter((c) => c.send_on === next && planState(d, c) === 'finding')
      .forEach((c) =>
        attention.push({
          id: 'plan' + c.id,
          text: `${c.name} is planned for ${fmtDay(next)} but still has fewer than 2 people with emails.`,
          to: `/companies/${c.id}`,
        }),
      );
  }
  d.sendlog
    .filter(
      (r) =>
        r.result === 'error' &&
        r.error.startsWith('Blocked: recipient is your own address') &&
        dateOf(r.sent_at) >= addDays(today, -3),
    )
    .forEach((r) =>
      attention.push({
        id: 'own' + r.id,
        text: `A send to ${co(r.company_id)?.name || 'a company'} was blocked because the recipient was your own address. Nothing went out.`,
        to: '/logs',
      }),
    );
  d.contacts
    .filter((c) => c.status === 'bounced')
    .forEach((c) =>
      attention.push({
        id: 'b' + c.id,
        text: `${c.name} at ${co(c.company_id)?.name || 'a company'} bounced (${c.email}).`,
        to: `/companies/${c.company_id}`,
      }),
    );
  d.companies.forEach((c) => {
    if (c.status === 'replied') return;
    const n = d.contacts.filter((x) => x.company_id === c.id && x.status === 'ready' && !x.batch_id).length;
    if (n)
      attention.push({
        id: 'r' + c.id,
        text: `${c.name} has ${n} ready ${n === 1 ? 'contact' : 'contacts'} with no batch.`,
        to: '/logs',
      });
  });
  const perDay: Record<string, number> = {};
  d.batches
    .filter((b) => b.status === 'planned')
    .forEach((b) => {
      const k = dateOf(b.scheduled_at);
      perDay[k] = (perDay[k] || 0) + batchSize(b);
    });
  Object.keys(perDay)
    .sort()
    .forEach((k) => {
      if (perDay[k] > d.settings.daily_cap)
        attention.push({
          id: 'cap' + k,
          text: `${fmtDay(k)} has ${perDay[k]} emails planned, over the cap of ${d.settings.daily_cap}.`,
          to: '/logs',
        });
    });
  d.batches
    .filter((b) => b.status === 'partial')
    .slice(-5)
    .forEach((b) =>
      attention.push({
        id: 'p' + b.id,
        text: `A batch for ${co(b.company_id)?.name || 'a company'} on ${fmtDay(dateOf(b.scheduled_at))} was only partly sent.`,
        to: '/logs',
      }),
    );
  problems.forEach((p) =>
    attention.push({
      id: 'v' + p.contact_id,
      text: `${co(p.company_id)?.name || 'A company'}: ${p.messages.join('. ')}. Not sending until fixed.`,
      to: `/companies/${p.company_id}`,
    }),
  );

  // funnel: people emailed in the last 30 days, and how far each got (opens are approximate)
  const since30 = addDays(today, -30);
  const tr = trackBySend(d);
  const funnelIds = new Set<string>(),
    fOpened = new Set<string>(),
    fClicked = new Set<string>(),
    fReplied = new Set<string>();
  ok.filter((r) => dateOf(r.sent_at) >= since30).forEach((r) => {
    funnelIds.add(r.contact_id);
    if (tr[r.id]?.opens) fOpened.add(r.contact_id);
    if (tr[r.id]?.clicks) fClicked.add(r.contact_id);
    if (d.contacts.find((c) => c.id === r.contact_id)?.replied_at) fReplied.add(r.contact_id);
  });
  const funnel = [
    { label: 'Sent', n: funnelIds.size },
    { label: 'Opened (approx.)', n: fOpened.size },
    { label: 'Clicked', n: fClicked.size },
    { label: 'Replied', n: fReplied.size },
  ];

  return {
    funnel,
    today,
    weekStart,
    sentThisWeek,
    repliesThisWeek,
    replyRate,
    activeCompanies,
    queued7,
    nextBatch,
    todayBatches,
    todayEmails,
    heat,
    streak,
    companiesThisWeek,
    recentReplies,
    attention,
  };
}
