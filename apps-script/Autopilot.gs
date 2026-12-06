/**
 * Autopilot.gs: picks companies and people, picks copies, and marks them ready through setReady_.
 * Runs in the evening (about 18:50) to plan the next send day, plus a morning safety run (about 08:40) for companies
 * planned for today whose people arrived late. Only when the `autopilot` setting is on and sending is not paused.
 * Also holds the health email and the one-off backfillThreads().
 */

var AP_COPY_ = {
  inboxOpening: '64qrcw3o21', inbox: '8f3tqk1tfg', opening: 'rqe8r64vkt', agency: 'cnbrpnfvgv',
  founder: 'rse78rrclp', wellKnown: '60lfy5jehy', fallback: '2quqqwl4nz'
};

var AP_CITY_RE_ = /delhi|gurgaon|gurugram|noida|\bncr\b|remote/i;

/** Lower rank = reach out first. -1 = not a role autopilot contacts. */
function roleRank_(c) {
  if (c.type === 'company') return 5;
  var r = String(c.role || '').toLowerCase();
  if (/founder'?s?\s*office|chief of staff/.test(r)) return 1;
  if (/\bco-?founder\b|\bfounder\b|\bceo\b/.test(r)) return 0;
  if (/head of (product|design)|design lead|\bcpo\b/.test(r)) return 2;
  if (/product designer|product manager/.test(r)) return 3;
  if (/\bhr\b|talent acquisition|recruit/.test(r)) return 4;
  return -1;
}

function isFounderish_(c) {
  var k = roleRank_(c);
  return c.type !== 'company' && (k === 0 || k === 1);
}

/** Open Scout jobs marked match or maybe, grouped by normalised company name. Never throws. */
function scoutJobs_() {
  var out = {};
  try {
    var sh = SpreadsheetApp.openById(scoutSheetId_()).getSheetByName('Jobs');
    if (!sh) return out;
    var values = sh.getDataRange().getValues();
    var head = values[0].map(function (h) { return String(h).trim().toLowerCase(); });
    var col = function (n) { return head.indexOf(n); };
    var ci = col('company'), ti = col('title'), ui = col('url'), vi = col('verdict'), si = col('status');
    if (ci < 0 || vi < 0) return out;
    values.slice(1).forEach(function (row) {
      var verdict = String(row[vi]).trim().toLowerCase();
      if (verdict !== 'match' && verdict !== 'maybe') return;
      if (si >= 0 && /closed|gone|expired|dismiss|applied|removed/i.test(String(row[si]))) return;
      var key = normName_(row[ci]);
      if (!key) return;
      (out[key] = out[key] || []).push({ verdict: verdict, title: String(row[ti] || ''), url: String(row[ui] || '') });
    });
  } catch (e) { console.error('autopilot: could not read Jobs: ' + e); }
  return out;
}

function companyHasCustomCopy_(company) {
  var ids = csv_(company.copy_ids).concat(csv_(company.followup_copy_ids));
  return getAll_('Copies').some(function (cp) {
    var custom = csv_(cp.tags).some(function (t) { return t.toLowerCase() === 'custom'; });
    return custom && (cp.company_id === company.id || ids.indexOf(cp.id) >= 0);
  });
}

function cityOk_(company) {
  var city = String(company.city || '').trim();
  if (!city) return company.source === 'scout';
  return AP_CITY_RE_.test(city);
}

/** Draft contacts autopilot may use at a company, best role first. */
function eligiblePeople_(company, people) {
  var verified = people.some(function (c) { return c.email_source === 'verified'; });
  var patternOk = !!String(company.email_pattern || '').trim() && verified;
  return people.filter(function (c) {
    if (c.status !== 'draft' || !c.email || roleRank_(c) < 0) return false;
    if (c.email_source === 'pattern' && !patternOk) return false;
    return true;
  }).sort(function (a, b) { return roleRank_(a) - roleRank_(b); });
}

/** Ranked companies autopilot could work on, each with its eligible people and any open match job.
 *  Companies planned with "Send on" = `date` come first (in created order) and skip the city rule. */
function autopilotCandidates_(date) {
  var jobs = scoutJobs_();
  var all = getAll_('Contacts');
  var list = [];
  var short = [];
  getAll_('Companies').forEach(function (company) {
    if (company.status !== 'active') return;
    var people = all.filter(function (c) { return c.company_id === company.id; });
    var touched = people.some(function (c) {
      return c.first_sent_at || ['ready', 'scheduled', 'sent', 'followed_up', 'replied', 'bounced'].indexOf(c.status) >= 0;
    });
    var planned = !!date && company.send_on === date;
    if (touched || companyHasCustomCopy_(company) || (!planned && !cityOk_(company))) return;
    var picks = eligiblePeople_(company, people);
    if (picks.length < 2) {
      if (planned) short.push({ company: company.name, id: company.id, have: picks.length });
      return;
    }
    var js = jobs[normName_(company.name)] || [];
    list.push({
      company: company, people: picks, planned: planned, hasJob: js.length > 0,
      match: js.filter(function (j) { return j.verdict === 'match'; })[0] || null
    });
  });
  list.short = short;
  return list.sort(function (a, b) {
    if (a.planned !== b.planned) return a.planned ? -1 : 1;
    if (!a.planned && a.hasJob !== b.hasJob) return a.hasJob ? -1 : 1;
    return a.company.created_at < b.company.created_at ? -1 : (a.company.created_at > b.company.created_at ? 1 : 0);
  });
}

function autopilotCopyFor_(company, c) {
  var ap = AP_COPY_;
  var opening = !!String(company.opening_title || '').trim();
  var id;
  if (c.type === 'company') id = opening ? ap.inboxOpening : ap.inbox;
  else if (opening) id = ap.opening;
  else if (company.tier === 'agency') id = ap.agency;
  else if (isFounderish_(c) && company.tier === 'startup') id = ap.founder;
  else if (company.tier === 'well_known') id = ap.wellKnown;
  else id = ap.fallback;
  return byId_('Copies', id) ? id : '';
}

/** The day today's batch goes out: today at default_send_time if still ahead on a send day, else the next send day. */
function autopilotDate_(S) {
  var now = nowIso_();
  var d = nextSendDay_(dateOf_(now), S, true);
  while (atTime_(d, S.default_send_time) <= now) d = nextSendDay_(d, S, false);
  return d;
}

/** Morning safety run: only companies planned for today that were not scheduled the evening before. */
function runAutopilotMorning() {
  return runAutopilot(false, 'morning');
}

/**
 * Evening trigger: plans the next send day. Pass force = true from the editor to run again on the same day.
 * mode 'morning' only handles companies planned for the target date and never fills.
 */
function runAutopilot(force, mode) {
  mode = mode === 'morning' ? 'morning' : 'evening';
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { skipped: 'busy' };
  try {
    CACHE_ = {};
    var S = settings_();
    if (!S.autopilot || S.paused) return { skipped: S.paused ? 'paused' : 'autopilot is off' };
    var today = dateOf_(nowIso_());
    var guard = 'autopilot_last_run_' + mode;
    if (force !== true && rawSettings_()[guard] === today) return { skipped: 'already ran today' };

    var date = autopilotDate_(S);
    var room = Math.min(S.autopilot_max_new_per_day, S.daily_cap - dayLoad_(date));
    var result = { date: date, at: atTime_(date, S.default_send_time), mode: mode, companies: [], short: [], errors: [] };
    var anyPlanned = getAll_('Companies').some(function (c) { return c.status === 'active' && c.send_on === date; });
    var fills = 0;

    var cands = autopilotCandidates_(date);
    result.short = cands.short || [];
    cands.forEach(function (cand) {
      if (!cand.planned) {
        if (mode === 'morning' || anyPlanned || !S.autopilot_fill || fills >= S.autopilot_companies_per_day) return;
      }
      var take = cand.people.slice(0, Math.min(S.contacts_per_company, room));
      if (take.length < 2) return;
      var company = cand.company;

      if (!String(company.opening_title || '').trim() && cand.match) {
        company = update_('Companies', company.id, { opening_title: cand.match.title, opening_url: cand.match.url });
      }
      take.forEach(function (c) {
        if (csv_(company.copy_ids).length || c.copy_override_id) return;
        var id = autopilotCopyFor_(company, c);
        if (id) update_('Contacts', c.id, { copy_override_id: id });
      });

      var res = setReady_(take.map(function (c) { return c.id; }), true);
      res.errors.forEach(function (e) { result.errors.push(company.name + ': ' + e.message); });
      var planned = take.map(function (c) { return byId_('Contacts', c.id); }).filter(function (c) { return c.status === 'scheduled'; });
      if (!planned.length) return;
      room -= planned.length;
      if (!cand.planned) fills++;
      result.companies.push({
        company: company.name, id: company.id, planned: cand.planned, opening: company.opening_title || '',
        people: planned.map(function (c) {
          var copy = byId_('Copies', c.assigned_copy_id);
          var batch = byId_('Batches', c.batch_id);
          return { name: c.name, role: c.role, email: c.email, source: c.email_source, copy: copy ? copy.name : '', at: batch ? batch.scheduled_at : '' };
        })
      });
    });

    saveSetting_(guard, today);
    saveSetting_('autopilot_last', JSON.stringify(result));
    console.log(JSON.stringify(result, null, 2));
    return result;
  } finally {
    lock.releaseLock();
  }
}

// ---------- backfill ----------

/** One-off: fills thread_id for sent / followed-up contacts that have none, from Sent mail (newest first). */
function backfillThreads() {
  CACHE_ = {};
  var fixed = [], missed = [];
  getAll_('Contacts').slice().forEach(function (c) {
    if ((c.status !== 'sent' && c.status !== 'followed_up') || c.thread_id || !c.email) return;
    var found = GmailApp.search('in:sent to:' + c.email, 0, 1);
    if (found.length) {
      update_('Contacts', c.id, { thread_id: found[0].getId() });
      fixed.push(c.name + ' <' + c.email + '> ' + found[0].getId());
    } else {
      missed.push(c.name + ' <' + c.email + '>');
    }
  });
  console.log('Thread ids filled: ' + fixed.length + '\n' + fixed.join('\n') + '\nNo thread found: ' + (missed.join(', ') || 'none'));
  return { fixed: fixed, missed: missed };
}

// ---------- health email ----------

function sendHealthEmail() {
  CACHE_ = {};
  var S = settings_();
  if (!S.health_email) return;
  var now = nowIso_(), today = dateOf_(now);
  var target = autopilotDate_(S); // the day autopilot plans: the next send day once today's send time has passed
  var co = function (id) { var c = byId_('Companies', id); return c ? c.name : 'a company'; };
  var ct = function (id) { var c = byId_('Contacts', id); return c ? c.name : 'someone'; };
  var lines = [];

  lines.push('TOMORROW (' + target + ')');
  var site = S.site_url;
  var tBatches = where_('Batches', function (b) { return b.status === 'planned' && dateOf_(b.scheduled_at) === target; });
  var planned = 0, due = 0;
  var firstBatches = tBatches.filter(function (b) { return b.type === 'first'; });
  if (!firstBatches.length) lines.push('  No new companies scheduled.');
  firstBatches.forEach(function (b) {
    lines.push('  ' + co(b.company_id) + ' at ' + b.scheduled_at.slice(11, 16) + (site ? '  ' + site + '/companies/' + b.company_id : ''));
    csv_(b.contact_ids).forEach(function (id) {
      var c = byId_('Contacts', id);
      if (!c) return;
      var copy = byId_('Copies', c.assigned_copy_id);
      planned++;
      lines.push('    - ' + c.name + (c.role ? ', ' + c.role : '') + ' <' + c.email + '> (' + (c.email_source || 'manual') + ')  copy: ' + (copy ? copy.name : 'none'));
    });
  });
  tBatches.filter(function (b) { return b.type === 'followup'; }).forEach(function (b) {
    due += csv_(b.contact_ids).length;
    lines.push('  Follow-ups: ' + co(b.company_id) + ', ' + csv_(b.contact_ids).length + ' at ' + b.scheduled_at.slice(11, 16));
  });
  var shortList = [];
  try { shortList = JSON.parse(rawSettings_().autopilot_last || '{}').short || []; } catch (e) { /* ignore */ }
  shortList.forEach(function (x) {
    var c = byId_('Companies', x.id);
    if (c && c.send_on === target) lines.push('  NOT SCHEDULED: ' + x.company + ' is planned but has ' + x.have + ' person with a usable email (needs 2)' + (site ? '  ' + site + '/companies/' + x.id : ''));
  });
  lines.push('  Change a copy or remove someone in the app before 9:30 to adjust.');
  lines.push('');

  var logToday = where_('SendLog', function (r) { return dateOf_(r.sent_at) === today; });
  var okToday = logToday.filter(function (r) { return r.result === 'ok'; });
  var firsts = okToday.filter(function (r) { return r.type === 'first'; }).length;
  lines.push('SENT TODAY: ' + firsts + ' first emails, ' + (okToday.length - firsts) + ' follow-ups');
  var byCo = {};
  okToday.forEach(function (r) { var n = co(r.company_id); (byCo[n] = byCo[n] || []).push(ct(r.contact_id) + (r.type === 'first' ? '' : ' (follow-up)')); });
  Object.keys(byCo).forEach(function (n) { lines.push('  ' + n + ': ' + byCo[n].join(', ')); });
  var errs = logToday.filter(function (r) { return r.result === 'error'; });
  if (errs.length) {
    lines.push('Errors:');
    errs.forEach(function (r) { lines.push('  ' + co(r.company_id) + ', ' + ct(r.contact_id) + ': ' + r.error); });
  }

  lines.push('', 'REPLIES AND BOUNCES');
  var replied = getAll_('Contacts').filter(function (c) { return dateOf_(c.replied_at) === today; });
  lines.push(replied.length ? 'Replies today: ' + replied.map(function (c) { return c.name + ' at ' + co(c.company_id); }).join(', ') : 'Replies today: none');
  var recent = addDays_(today, -2);
  var bounced = getAll_('Contacts').filter(function (c) { return c.status === 'bounced' && dateOf_(c.last_sent_at) >= recent; });
  lines.push(bounced.length ? 'Recent bounces: ' + bounced.map(function (c) { return c.name + ' <' + c.email + '>'; }).join(', ') : 'Recent bounces: none');

  lines.push('', 'PIPELINE');
  try {
    var names = {}, domains = {};
    getAll_('Companies').forEach(function (c) { names[normName_(c.name)] = true; domains[cleanDomain_(c.domain)] = true; domains[cleanDomain_(c.website)] = true; });
    var waiting = readScout_().filter(function (r) {
      return String(r.status).trim().toLowerCase() === 'approved' && !/applied/i.test(String(r.history || '')) &&
        cleanDomain_(r.website) && !domains[cleanDomain_(r.website)] && !names[normName_(r.company)];
    }).length;
    lines.push('Approved in Scout, not imported yet: ' + waiting);
  } catch (e) { lines.push('Approved in Scout, not imported yet: could not read Scout (' + e.message + ')'); }
  var allContacts = getAll_('Contacts');
  var empty = getAll_('Companies').filter(function (c) {
    return c.status === 'active' && !allContacts.some(function (x) { return x.company_id === c.id; });
  });
  lines.push('Imported companies with 0 contacts: ' + empty.length + (empty.length ? ' (' + empty.slice(0, 15).map(function (c) { return c.name; }).join(', ') + (empty.length > 15 ? ', ...' : '') + ')' : ''));
  lines.push('Companies ready for autopilot: ' + autopilotCandidates_(target).length);
  var last = rawSettings_().autopilot_last;
  if (last) {
    try {
      var r = JSON.parse(last);
      lines.push('Autopilot last planned ' + r.companies.length + ' companies for ' + r.date + ': ' + r.companies.map(function (x) { return x.company + ' (' + x.people.length + ')'; }).join(', '));
    } catch (e) { /* ignore */ }
  }

  lines.push('', 'IMPORT');
  var logs = getAll_('ImportLog').slice().sort(function (a, b) { return a.run_at < b.run_at ? 1 : -1; });
  if (logs.length) {
    var l = logs[0];
    lines.push('Last run ' + l.run_at.slice(0, 16).replace('T', ' ') + ': imported ' + l.imported + (l.imported_names ? ' (' + l.imported_names + ')' : ''));
    if (l.errors) lines.push('IMPORT ERROR: ' + l.errors);
  } else lines.push('No import runs yet.');

  lines.push('', 'NEEDS ATTENTION');
  var attn = [];
  if (S.paused) attn.push('Sending is paused.');
  if (S.test_mode) attn.push('Test mode is ON. Nothing real is being sent.');
  if (rawSettings_().cap_hit_date === today) attn.push('Daily cap reached today.');
  if (logs.length && logs[0].errors) attn.push('Last import failed: ' + logs[0].errors);
  getAll_('Batches').forEach(function (b) { if (b.status === 'partial' && dateOf_(b.scheduled_at) >= addDays_(today, -3)) attn.push('Batch for ' + co(b.company_id) + ' was only partly sent.'); });
  checkEmails_().problems.forEach(function (p) { attn.push(co(p.company_id) + ': ' + p.messages.join('. ')); });
  lines.push(attn.length ? attn.map(function (a) { return '  - ' + a; }).join('\n') : 'Nothing.');

  var to = myEmail_();
  var subject = 'Outreach: ' + okToday.length + ' sent today, ' + (planned + due) + ' planned tomorrow';
  GmailApp.sendEmail(to, subject, lines.join('\n'), { name: 'Outreach' });
  return { to: to, subject: subject };
}
