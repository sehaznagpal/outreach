/**
 * Api.gs: doPost router + token check, plus setup().
 * Request:  { token, action, payload }   Response: { ok, data | error }
 */

function doGet() {
  return out_({ ok: true, data: 'Outreach API. Use POST.' });
}

function doPost(e) {
  try {
    var req = JSON.parse(e.postData.contents);
    var expected = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
    if (!expected || !req.token || req.token !== expected) return out_({ ok: false, error: 'Unauthorized' });
    var entry = ACTIONS[req.action];
    if (!entry) return out_({ ok: false, error: 'Unknown action: ' + req.action });

    var lock = null;
    if (entry.write) {
      lock = LockService.getScriptLock();
      lock.waitLock(25000);
    }
    try {
      CACHE_ = {};
      return out_({ ok: true, data: entry.fn(req.payload || {}) });
    } finally {
      if (lock) lock.releaseLock();
    }
  } catch (err) {
    return out_({ ok: false, error: String((err && err.message) || err) });
  }
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function rows_(name, filter) {
  var r = getAll_(name);
  if (filter) r = r.filter(filter);
  return r.map(stripRow_);
}

function csvOf_(v) {
  return Array.isArray(v) ? v.join(',') : toStr_(v);
}

function sheetUrl_() {
  try { return ss_().getUrl(); } catch (e) { return ''; }
}

// ---------- read actions ----------

function bootstrap_() {
  ensureMigrated_();
  var since = isoFromDate_(new Date(Date.now() - 120 * 86400000));
  var raw = rawSettings_();
  return {
    settings: settings_(),
    roles: getAll_('Roles').map(function (r) { return r.role; }),
    companies: rows_('Companies'),
    contacts: rows_('Contacts'),
    lines: rows_('Lines'),
    copies: rows_('Copies'),
    links: rows_('Links'),
    signatures: rows_('Signatures'),
    importlog: rows_('ImportLog').slice(-20),
    batches: rows_('Batches', function (b) { return b.status === 'planned' || b.scheduled_at >= since; }),
    sendlog: rows_('SendLog', function (r) { return r.sent_at >= since; }),
    events: rows_('Events', function (r) { return r.at >= since; }),
    meta: {
      sheet_url: sheetUrl_(),
      me: Session.getEffectiveUser().getEmail(),
      server_time: nowIso_(),
      cap_hit_date: raw.cap_hit_date || ''
    }
  };
}

function getCompany_(p) {
  var company = byId_('Companies', p.id);
  if (!company) throw new Error('Company not found');
  return {
    company: stripRow_(company),
    contacts: rows_('Contacts', function (c) { return c.company_id === p.id; }),
    lines: rows_('Lines', function (l) { return l.company_id === p.id; }),
    batches: rows_('Batches', function (b) { return b.company_id === p.id; })
  };
}

function listBatches_(p) {
  var from = p.from || '0000-00-00', to = p.to || '9999-99-99';
  return { batches: rows_('Batches', function (b) { var d = dateOf_(b.scheduled_at); return d >= from && d <= to; }) };
}

function getCalendar_(p) {
  var month = p.month; // 'yyyy-MM'
  var inMonth = function (iso) { return String(iso).slice(0, 7) === month; };
  return {
    sendlog: rows_('SendLog', function (r) { return inMonth(r.sent_at) && r.result === 'ok'; }),
    batches: rows_('Batches', function (b) { return inMonth(b.scheduled_at); })
  };
}

function previewLine_(c, company) {
  return c.assigned_line || c.line_override || companyLines_(company.id)[0] || '';
}

function previewContext_(p) {
  var c = byId_('Contacts', p.contact_id);
  if (!c) throw new Error('Contact not found');
  var company = byId_('Companies', c.company_id);
  var copy = p.copy_id ? byId_('Copies', p.copy_id) : null;
  if (!copy) {
    var firstId = csv_(company.copy_ids)[0];
    copy = (c.assigned_copy_id && byId_('Copies', c.assigned_copy_id)) ||
      (c.copy_override_id && byId_('Copies', c.copy_override_id)) ||
      (firstId && byId_('Copies', firstId));
  }
  if (!copy) throw new Error('This company has no copy selected yet.');
  return { c: c, company: company, copy: copy, line: previewLine_(c, company) };
}

function previewEmail_(p) {
  var x = previewContext_(p);
  var r = renderEmail(x.c, x.company, x.copy, settings_(), { line: x.line, highlight: true });
  r.problems = r.missing.map(function (m) { return problemText_(m, x.c); });
  r.to = x.c.email;
  r.copy_id = x.copy.id;
  return r;
}

function sendTest_(p) {
  var S = settings_();
  var x = previewContext_(p);
  var banner = 'Test email. Real recipient would be ' + x.c.email + '.';
  var r = renderEmail(x.c, x.company, x.copy, S, { line: x.line, banner: banner });
  if (r.missing.length) throw new Error(problemsText_(r.missing, x.c));
  var to = S.test_email || Session.getEffectiveUser().getEmail();
  GmailApp.sendEmail(to, r.subject, r.plain, { htmlBody: r.html, name: S.sender_name });
  return { sent_to: to };
}

/** Content tab previews (a copy or signature draft) with a sample contact, through the same renderer. */
function renderPreview_(p) {
  var S = settings_();
  var contact = { id: '', name: 'Priya Sharma', first_name: 'Priya', role: 'Head of Product', email: 'priya@example.com', linkedin_url: 'https://linkedin.com/in/priya' };
  var company = {
    id: '', name: 'Northwind', industry: 'Software', domain: 'example.com', website: 'https://example.com',
    opening_title: 'Senior Product Designer', opening_url: 'https://example.com/careers/design', pitch_page_url: 'https://example.com/pitch'
  };
  var opts = { line: 'I liked how your onboarding flow explains pricing before asking for a card.', highlight: true };
  var copy = p.copy || { subject: '', body_html: '', signature_id: 'none', auto_link: false, image_url: '' };
  if (p.signature) opts.signature = p.signature;
  var r = renderEmail(contact, company, copy, S, opts);
  r.problems = r.missing.map(function (m) { return problemText_(m, contact); });
  return r;
}

/** Why a contact's next email would not render cleanly (empty list when it would). */
function contactProblems_(c, company, S) {
  var followup = c.status === 'sent' || c.status === 'followed_up';
  var ids;
  if (followup) { var fc = copyFor_(c, company, 'followup'); ids = fc ? [fc.id] : []; }
  else if (c.assigned_copy_id || c.copy_override_id) ids = [c.assigned_copy_id || c.copy_override_id];
  else ids = csv_(company.copy_ids);
  var line = c.assigned_line || c.line_override || companyLines_(company.id)[0] || '';
  var found = [];
  ids.forEach(function (id) {
    var copy = byId_('Copies', id);
    if (!copy) return;
    renderEmail(c, company, copy, S, { line: line, noSubject: followup }).missing.forEach(function (m) {
      var text = problemText_(m, c);
      if (found.indexOf(text) < 0) found.push(text);
    });
  });
  return found;
}

function checkEmails_() {
  var S = settings_();
  var out = [];
  getAll_('Contacts').forEach(function (c) {
    if (['draft', 'ready', 'scheduled', 'sent', 'followed_up'].indexOf(c.status) < 0) return;
    // people already emailed only matter while a follow-up is queued
    if ((c.status === 'sent' || c.status === 'followed_up') && !c.batch_id) return;
    var company = byId_('Companies', c.company_id);
    if (!company || company.status === 'replied' || company.status === 'done') return;
    var messages = contactProblems_(c, company, S);
    if (messages.length) out.push({ contact_id: c.id, company_id: c.company_id, messages: messages });
  });
  return { problems: out };
}

// ---------- write actions ----------

var COMPANY_FIELDS = ['name', 'industry', 'domain', 'website', 'opening_title', 'opening_url', 'pitch_page_url', 'email_pattern', 'notes', 'copy_ids', 'followup_copy_ids', 'batch_size', 'followup_after_days', 'max_followups', 'status', 'tier', 'city', 'employee_count', 'send_on'];

function saveCompany_(p) {
  var c = p.company || {};
  var patch = {};
  COMPANY_FIELDS.forEach(function (f) {
    if (c[f] === undefined) return;
    patch[f] = (f === 'copy_ids' || f === 'followup_copy_ids') ? csvOf_(c[f]) : c[f];
  });
  if (patch.status === 'replied') throw new Error('Use Mark as replied for that.');
  var delta = newDelta_();
  var row;
  if (c.id) {
    row = update_('Companies', c.id, patch);
  } else {
    if (!patch.name) throw new Error('Company name is required');
    row = insert_('Companies', {
      name: patch.name, industry: patch.industry || '', domain: patch.domain || '', website: patch.website || '',
      opening_title: '', opening_url: '', pitch_page_url: '', email_pattern: '', notes: '',
      copy_ids: '', followup_copy_ids: '', batch_size: 4, followup_after_days: null, max_followups: null,
      status: 'active', created_at: nowIso_(), replied_at: '', replied_by: '', tier: '', city: '', employee_count: '', send_on: ''
    });
    row = update_('Companies', row.id, patch);
  }
  dUp_(delta, 'Companies', row);
  return { delta: delta, id: row.id };
}

function deleteCompany_(p) {
  var delta = newDelta_();
  where_('Contacts', function (c) { return c.company_id === p.id; }).slice().forEach(function (c) { dRm_(delta, 'Contacts', c.id); });
  where_('Lines', function (l) { return l.company_id === p.id; }).slice().forEach(function (l) { dRm_(delta, 'Lines', l.id); });
  where_('Batches', function (b) { return b.company_id === p.id; }).slice().forEach(function (b) { dRm_(delta, 'Batches', b.id); });
  where_('Links', function (l) { return l.company_id === p.id; }).slice().forEach(function (l) { dRm_(delta, 'Links', l.id); });
  // delete bottom-up so row numbers stay valid
  ['Contacts', 'Lines', 'Batches', 'Links'].forEach(function (name) {
    var ids = (delta.remove[name] || []).slice();
    ids.forEach(function (id) { remove_(name, id); });
  });
  remove_('Companies', p.id);
  dRm_(delta, 'Companies', p.id);
  return { delta: delta };
}

var CONTACT_FIELDS = ['name', 'first_name', 'role', 'email', 'linkedin_url', 'line_override', 'copy_override_id', 'followup_override_id', 'type'];

function saveContacts_(p) {
  var delta = newDelta_();
  var warnings = [];
  var company = byId_('Companies', p.company_id);
  if (!company) throw new Error('Company not found');
  (p.contacts || []).forEach(function (c) {
    var patch = {};
    CONTACT_FIELDS.forEach(function (f) { if (c[f] !== undefined) patch[f] = String(c[f] === null ? '' : c[f]).trim(); });
    if (patch.email !== undefined) patch.email = patch.email.toLowerCase();
    if (patch.email) {
      var dup = where_('Contacts', function (o) { return o.id !== c.id && String(o.email).toLowerCase() === patch.email; })[0];
      if (dup) warnings.push({ email: patch.email, message: 'Already exists in the database.' });
    }
    if (patch.type !== undefined) patch.type = patch.type === 'company' ? 'company' : 'person';
    var existing = c.id ? byId_('Contacts', c.id) : null;
    var isCompanyInbox = (patch.type || (existing && existing.type)) === 'company';
    if (isCompanyInbox) {
      // a company inbox (careers@, info@) is greeted as "team"
      if (c.first_name === undefined && !(existing && existing.first_name)) patch.first_name = 'team';
    } else if (patch.name !== undefined && c.first_name === undefined) {
      patch.first_name = patch.name.split(/\s+/)[0] || '';
    }

    var row;
    if (existing) {
      row = update_('Contacts', c.id, patch);
      if (row.status === 'ready' || row.status === 'scheduled') {
        var re = {};
        if (patch.line_override !== undefined) re.assigned_line = assignLine_(row);
        if (patch.copy_override_id !== undefined) re.assigned_copy_id = assignCopyId_(row, company) || row.assigned_copy_id;
        if (Object.keys(re).length) row = update_('Contacts', row.id, re);
      }
    } else {
      if (!patch.name) return;
      row = insert_('Contacts', {
        id: c.id, company_id: p.company_id, name: patch.name, first_name: patch.first_name || '', role: patch.role || '',
        email: patch.email || '', linkedin_url: patch.linkedin_url || '', line_override: patch.line_override || '',
        copy_override_id: patch.copy_override_id || '', followup_override_id: patch.followup_override_id || '', status: 'draft', assigned_line: '', assigned_copy_id: '',
        batch_id: '', thread_id: '', first_sent_at: '', last_sent_at: '', followups_sent: 0, replied_at: '', created_at: nowIso_(),
        type: patch.type === 'company' ? 'company' : 'person', email_source: 'manual'
      });
    }
    dUp_(delta, 'Contacts', row);
  });
  return { delta: delta, warnings: warnings };
}

function removeContact_(p) {
  var delta = newDelta_();
  var c = byId_('Contacts', p.id);
  if (!c) return { delta: delta };
  if (c.batch_id) {
    dropContactFromBatch_(c.batch_id, c.id, delta);
  }
  where_('Links', function (l) { return l.contact_id === c.id; }).slice().forEach(function (l) { remove_('Links', l.id); dRm_(delta, 'Links', l.id); });
  remove_('Contacts', c.id);
  dRm_(delta, 'Contacts', c.id);
  return { delta: delta };
}

function saveLines_(p) {
  var delta = newDelta_();
  var incoming = (p.lines || []).filter(function (l) { return String(l.text || '').trim(); }).slice(0, 5);
  var existing = where_('Lines', function (l) { return l.company_id === p.company_id; });
  var keep = {};
  incoming.forEach(function (l) {
    var row;
    if (l.id && byId_('Lines', l.id)) row = update_('Lines', l.id, { text: String(l.text).trim() });
    else row = insert_('Lines', { id: l.id, company_id: p.company_id, text: String(l.text).trim() });
    keep[row.id] = true;
    dUp_(delta, 'Lines', row);
  });
  existing.slice().forEach(function (l) {
    if (!keep[l.id]) { remove_('Lines', l.id); dRm_(delta, 'Lines', l.id); }
  });
  return { delta: delta };
}

function saveCopy_(p) {
  var c = p.copy || {};
  var body = c.body_html !== undefined ? c.body_html : '';
  var patch = {
    name: c.name, kind: c.kind === 'followup' ? 'followup' : 'first', tags: csvOf_(c.tags),
    subject: c.subject || '', body_html: body, image_url: c.image_url || '',
    signature_id: c.signature_id || '', auto_link: c.auto_link !== false, updated_at: nowIso_(),
    company_id: String(c.company_id || '') // set for a copy written for one company only
  };
  patch.uses_vars = usedVars_(patch.subject).concat(usedVars_(body)).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(',');
  var row;
  if (c.id && byId_('Copies', c.id)) row = update_('Copies', c.id, patch);
  else {
    if (!patch.name) throw new Error('Copy name is required');
    patch.archived = false;
    patch.id = c.id;
    row = insert_('Copies', patch);
  }
  var delta = newDelta_();
  dUp_(delta, 'Copies', row);
  return { delta: delta, id: row.id };
}

function archiveCopy_(p) {
  var delta = newDelta_();
  dUp_(delta, 'Copies', update_('Copies', p.id, { archived: p.archived !== false, updated_at: nowIso_() }));
  return { delta: delta };
}

function saveLink_(p) {
  var l = p.link || {};
  var delta = newDelta_();
  var scope = l.scope === 'company' || l.scope === 'contact' ? l.scope : 'global';
  var label = String(l.label || '').trim();
  if (!label) throw new Error('Label is required');
  var key = slug_(l.key || label);
  if (!key) throw new Error('Key is required');
  var companyId = scope === 'global' ? '' : String(l.company_id || '');
  var contactId = scope === 'contact' ? String(l.contact_id || '') : '';
  if (scope === 'contact' && !companyId) {
    var owner = byId_('Contacts', contactId);
    companyId = owner ? owner.company_id : '';
  }
  var dup = where_('Links', function (o) {
    return o.id !== l.id && o.key === key && o.scope === scope && o.company_id === companyId && o.contact_id === contactId;
  })[0];
  if (dup) throw new Error('Another link already uses the key "' + key + '".');
  var patch = {
    label: label, url: String(l.url || '').trim(), key: key,
    auto_words: csv_(Array.isArray(l.auto_words) ? l.auto_words.join(',') : l.auto_words).join(', '),
    is_primary: scope === 'global' && !!l.is_primary, track_clicks: l.track_clicks !== false, scope: scope, company_id: companyId, contact_id: contactId
  };
  var row;
  if (l.id && byId_('Links', l.id)) row = update_('Links', l.id, patch);
  else { patch.id = l.id; patch.created_at = nowIso_(); row = insert_('Links', patch); }
  dUp_(delta, 'Links', row);
  if (patch.is_primary) {
    where_('Links', function (o) { return o.scope === 'global' && o.is_primary && o.id !== row.id; }).forEach(function (o) {
      dUp_(delta, 'Links', update_('Links', o.id, { is_primary: false }));
    });
  }
  return { delta: delta, id: row.id };
}

function deleteLink_(p) {
  var delta = newDelta_();
  remove_('Links', p.id);
  dRm_(delta, 'Links', p.id);
  return { delta: delta };
}

function saveSignature_(p) {
  var g = p.signature || {};
  var delta = newDelta_();
  var name = String(g.name || '').trim();
  if (!name) throw new Error('Signature name is required');
  var patch = { name: name, html: g.html || '', image_url: String(g.image_url || '').trim(), is_default: !!g.is_default, updated_at: nowIso_() };
  if (!getAll_('Signatures').length) patch.is_default = true;
  var row;
  if (g.id && byId_('Signatures', g.id)) row = update_('Signatures', g.id, patch);
  else { patch.id = g.id; row = insert_('Signatures', patch); }
  dUp_(delta, 'Signatures', row);
  if (row.is_default) {
    where_('Signatures', function (o) { return o.is_default && o.id !== row.id; }).forEach(function (o) {
      dUp_(delta, 'Signatures', update_('Signatures', o.id, { is_default: false }));
    });
  }
  return { delta: delta, id: row.id };
}

function deleteSignature_(p) {
  var delta = newDelta_();
  var gone = byId_('Signatures', p.id);
  if (!gone) return { delta: delta };
  where_('Copies', function (c) { return c.signature_id === p.id; }).forEach(function (c) {
    dUp_(delta, 'Copies', update_('Copies', c.id, { signature_id: '' }));
  });
  remove_('Signatures', p.id);
  dRm_(delta, 'Signatures', p.id);
  if (gone.is_default) {
    var next = getAll_('Signatures')[0];
    if (next) dUp_(delta, 'Signatures', update_('Signatures', next.id, { is_default: true }));
  }
  return { delta: delta };
}

function saveSettings_(p) {
  var s = p.settings || {};
  var allowed = Object.keys(DEFAULT_SETTINGS);
  Object.keys(s).forEach(function (k) {
    if (allowed.indexOf(k) >= 0) saveSetting_(k, s[k]);
  });
  return { settings: settings_() };
}

function addRole_(p) {
  var role = String(p.role || '').trim();
  if (!role) throw new Error('Role is required');
  var exists = getAll_('Roles').some(function (r) { return r.role.toLowerCase() === role.toLowerCase(); });
  if (!exists) insert_('Roles', { role: role });
  return { roles: getAll_('Roles').map(function (r) { return r.role; }) };
}

var ACTIONS = {
  bootstrap: { fn: bootstrap_ },
  getCompany: { fn: getCompany_ },
  saveCompany: { fn: saveCompany_, write: true },
  deleteCompany: { fn: deleteCompany_, write: true },
  saveContacts: { fn: saveContacts_, write: true },
  setReady: { fn: function (p) { return setReady_(p.ids || [], p.ready !== false); }, write: true },
  removeContact: { fn: removeContact_, write: true },
  saveLines: { fn: saveLines_, write: true },
  listCopies: { fn: function () { return { copies: rows_('Copies') }; } },
  saveCopy: { fn: saveCopy_, write: true },
  archiveCopy: { fn: archiveCopy_, write: true },
  previewEmail: { fn: previewEmail_ },
  renderPreview: { fn: renderPreview_ },
  checkEmails: { fn: checkEmails_ },
  sendTest: { fn: sendTest_ },
  listBatches: { fn: listBatches_ },
  rescheduleBatch: { fn: function (p) { return rescheduleBatch_(p.id, p.scheduled_at); }, write: true },
  cancelBatch: { fn: function (p) { return cancelBatch_(p.id); }, write: true },
  removeFromBatch: { fn: function (p) { return removeFromBatch_(p.batch_id, p.contact_id); }, write: true },
  planBatches: { fn: function (p) { return planBatches_(p.company_ids || [], p.start, p.time, p.spacing, !!p.dry_run, !!p.asap); }, write: true },
  getCalendar: { fn: getCalendar_ },
  getSettings: { fn: function () { return { settings: settings_(), sheet_url: sheetUrl_() }; } },
  listLinks: { fn: function () { return { links: rows_('Links') }; } },
  saveLink: { fn: saveLink_, write: true },
  deleteLink: { fn: deleteLink_, write: true },
  listSignatures: { fn: function () { return { signatures: rows_('Signatures') }; } },
  saveSignature: { fn: saveSignature_, write: true },
  deleteSignature: { fn: deleteSignature_, write: true },
  markCompanyReplied: { fn: function (p) { return markCompanyReplied_(p.company_id, p.contact_id, p.who); }, write: true },
  resumeCompany: { fn: function (p) { return resumeCompany_(p.company_id); }, write: true },
  importNow: { fn: function () { return { log: runImport_('manual') }; } },
  recordEvent: { fn: recordEvent_ }, // appends one row; no lock so it never waits behind a send run
  saveSettings: { fn: saveSettings_, write: true },
  addRole: { fn: addRole_, write: true }
};

// ---------- one-time setup (run from the Apps Script editor) ----------

function setup() {
  CACHE_ = {};
  migrateSchema_();
  var blank = ss_().getSheetByName('Sheet1');
  if (blank && ss_().getSheets().length > 1 && blank.getLastRow() === 0) ss_().deleteSheet(blank);

  CACHE_ = {};
  if (!getAll_('Roles').length) SEED_ROLES.forEach(function (r) { insert_('Roles', { role: r }); });
  seedSettings_();
  migrateContent_();
  PropertiesService.getScriptProperties().setProperty('SCHEMA_VERSION', SCHEMA_VERSION);

  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'runTrigger') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('runTrigger').timeBased().everyMinutes(10).create();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'runDailyImport') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('runDailyImport').timeBased().atHour(8).everyDays(1).create();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['runAutopilot', 'runAutopilotMorning', 'sendHealthEmail'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('runAutopilot').timeBased().atHour(18).nearMinute(50).everyDays(1).create();
  ScriptApp.newTrigger('runAutopilotMorning').timeBased().atHour(8).nearMinute(40).everyDays(1).create();
  ScriptApp.newTrigger('sendHealthEmail').timeBased().atHour(19).nearMinute(5).everyDays(1).create();
  console.log('Setup complete. Triggers installed (send every 10 minutes, import 08:00, autopilot ~18:50 and 08:40, health email ~19:05). Existing data was kept.');
}
