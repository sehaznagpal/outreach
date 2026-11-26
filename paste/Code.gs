/**
 * Db.gs — Sheet read/write helpers. The Sheet is the database.
 * Every cell is stored as text (number format "@") so ISO timestamps are never
 * converted into Date cells. Types are restored on read using BOOLS / NUMS.
 */

var TZ = 'Asia/Kolkata';

var SCHEMA = {
  Companies: ['id', 'name', 'industry', 'domain', 'website', 'opening_title', 'opening_url', 'pitch_page_url', 'email_pattern', 'notes', 'copy_ids', 'followup_copy_ids', 'batch_size', 'followup_after_days', 'max_followups', 'status', 'created_at', 'replied_at', 'replied_by', 'source'],
  Contacts: ['id', 'company_id', 'name', 'first_name', 'role', 'email', 'linkedin_url', 'line_override', 'copy_override_id', 'status', 'assigned_line', 'assigned_copy_id', 'batch_id', 'thread_id', 'first_sent_at', 'last_sent_at', 'followups_sent', 'replied_at', 'created_at', 'type', 'followup_override_id'],
  Lines: ['id', 'company_id', 'text'],
  Copies: ['id', 'name', 'kind', 'tags', 'subject', 'body_html', 'uses_vars', 'image_url', 'signature_id', 'auto_link', 'archived', 'updated_at', 'company_id'],
  Batches: ['id', 'company_id', 'type', 'scheduled_at', 'status', 'contact_ids', 'sent_at', 'created_at', 'reason'],
  Links: ['id', 'label', 'url', 'key', 'auto_words', 'is_primary', 'scope', 'company_id', 'contact_id', 'created_at', 'track_clicks'],
  Signatures: ['id', 'name', 'html', 'image_url', 'is_default', 'updated_at'],
  ImportLog: ['id', 'run_at', 'trigger', 'imported', 'imported_names', 'skipped', 'lines_added', 'errors'],
  SendLog: ['id', 'contact_id', 'company_id', 'batch_id', 'type', 'copy_id', 'line_used', 'subject', 'sent_at', 'thread_id', 'result', 'error', 'to'],
  Events: ['id', 'send_id', 'contact_id', 'company_id', 'batch_id', 'copy_id', 'type', 'link_key', 'at', 'user_agent', 'likely_auto'],
  Roles: ['role'],
  Settings: ['key', 'value']
};

var BOOLS = { auto_link: 1, archived: 1, is_primary: 1, is_default: 1, track_clicks: 1, likely_auto: 1 };
var NUMS = { batch_size: 1, followup_after_days: 1, max_followups: 1, followups_sent: 1 };

var SEED_ROLES = ['Founder', 'Co-founder', 'CEO', 'CTO', 'CPO', 'Chief of Staff', "Founder's Office", 'Head of Product', 'Product Manager', 'Associate Product Manager', 'Head of Design', 'Design Lead', 'Design Manager', 'Product Designer', 'UX Researcher', 'Engineering Manager', 'Hiring Manager', 'HR', 'HR Business Partner', 'Talent Acquisition', 'Recruiter', 'Other'];

var DEFAULT_SETTINGS = {
  daily_cap: '15',
  send_days: 'Mon,Tue,Wed,Thu,Fri',
  default_send_time: '10:30',
  followup_after_days: '4',
  max_followups: '1',
  sender_name: 'Sehaz',
  test_mode: 'true',
  test_email: '',
  paused: 'false',
  weekly_goal_companies: '5',
  import_per_day: '4',
  tracking: 'true',
  site_url: ''
};

var CACHE_ = {};

// ---------- small utils ----------

function uid_() {
  return Utilities.getUuid().replace(/-/g, '').slice(0, 10);
}

function isoFromDate_(d) {
  return Utilities.formatDate(d, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function nowIso_() {
  return isoFromDate_(new Date());
}

function dateOf_(iso) {
  return String(iso || '').slice(0, 10);
}

/** Accepts 'yyyy-MM-ddTHH:mm' from the UI or a full ISO string; returns a full IST ISO string. */
function normalizeIso_(s) {
  s = String(s || '');
  if (s.length === 16) return s + ':00+05:30';
  if (s.length === 19) return s + '+05:30';
  return isoFromDate_(new Date(s));
}

function csv_(s) {
  return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
}

function toStr_(v) {
  if (v === null || v === undefined) return '';
  if (v === true) return 'true';
  if (v === false) return 'false';
  return String(v);
}

function fromCell_(col, v) {
  if (BOOLS[col]) return v === true || String(v).toLowerCase() === 'true';
  if (NUMS[col]) { return v === '' || v === null || v === undefined ? null : Number(v); }
  return v === null || v === undefined ? '' : String(v);
}

// ---------- spreadsheet access ----------

var SS_ = null;
var SHEETS_ = {};

function ss_() {
  if (SS_) return SS_;
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new Error('SHEET_ID is not set in Script Properties');
  SS_ = SpreadsheetApp.openById(id);
  return SS_;
}

function sheet_(name) {
  if (SHEETS_[name]) return SHEETS_[name];
  var sh = ss_().getSheetByName(name);
  if (!sh) throw new Error('Missing tab "' + name + '". Run setup() once from the Apps Script editor.');
  SHEETS_[name] = sh;
  return sh;
}

function getAll_(name) {
  if (CACHE_[name]) return CACHE_[name];
  var sh = sheet_(name);
  var cols = SCHEMA[name];
  var last = sh.getLastRow();
  var rows = [];
  if (last > 1) {
    var values = sh.getRange(2, 1, last - 1, cols.length).getValues();
    for (var i = 0; i < values.length; i++) {
      var o = { _row: i + 2 };
      for (var c = 0; c < cols.length; c++) o[cols[c]] = fromCell_(cols[c], values[i][c]);
      if (name === 'Roles' ? !o.role : !o.id && !o.key) continue;
      rows.push(o);
    }
  }
  CACHE_[name] = rows;
  return rows;
}

function stripRow_(o) {
  var out = {};
  for (var k in o) if (k !== '_row') out[k] = o[k];
  return out;
}

function toRow_(name, o) {
  return SCHEMA[name].map(function (c) { return toStr_(o[c]); });
}

function byId_(name, id) {
  var rows = getAll_(name);
  for (var i = 0; i < rows.length; i++) if (rows[i].id === id) return rows[i];
  return null;
}

function insert_(name, o) {
  // clients may supply their own id (optimistic UI); keep it only if it looks sane and is unused
  if (o.id && (!/^[a-z0-9]{6,12}$/.test(o.id) || byId_(name, o.id))) o.id = '';
  if (!o.id && name !== 'Roles') o.id = uid_();
  var sh = sheet_(name);
  sh.appendRow(toRow_(name, o));
  o._row = sh.getLastRow();
  getAll_(name).push(o);
  return o;
}

/** Merge `patch` into the row with this id and write it back. */
function update_(name, id, patch) {
  var o = byId_(name, id);
  if (!o) throw new Error(name + ' ' + id + ' not found');
  for (var k in patch) if (SCHEMA[name].indexOf(k) >= 0 && k !== 'id') o[k] = patch[k];
  sheet_(name).getRange(o._row, 1, 1, SCHEMA[name].length).setValues([toRow_(name, o)]);
  return o;
}

function remove_(name, id) {
  var o = byId_(name, id);
  if (!o) return;
  sheet_(name).deleteRow(o._row);
  delete CACHE_[name]; // row numbers shifted
}

function where_(name, fn) {
  return getAll_(name).filter(fn);
}

// ---------- settings ----------

function rawSettings_() {
  var out = {};
  for (var k in DEFAULT_SETTINGS) out[k] = DEFAULT_SETTINGS[k];
  getAll_('Settings').forEach(function (r) { out[r.key] = r.value; });
  return out;
}

/** Strict boolean: Sheet cells are text, so "false" must never count as true. */
function bool_(v) {
  return v === true || String(v).trim().toLowerCase() === 'true';
}

/** Parsed settings. */
function settings_() {
  var r = rawSettings_();
  var days = csv_(r.send_days);
  return {
    daily_cap: Number(r.daily_cap) || 15,
    send_days: days.length ? days : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    default_send_time: /^\d{2}:\d{2}$/.test(r.default_send_time) ? r.default_send_time : '10:30',
    followup_after_days: Number(r.followup_after_days) || 4,
    max_followups: r.max_followups === '' ? 1 : Number(r.max_followups),
    sender_name: r.sender_name || '',
    test_mode: bool_(r.test_mode),
    test_email: r.test_email || '',
    paused: bool_(r.paused),
    weekly_goal_companies: Number(r.weekly_goal_companies) || 5,
    import_per_day: r.import_per_day === '' ? 4 : Math.max(0, Math.min(50, Number(r.import_per_day))),
    tracking: String(r.tracking) !== 'false',
    site_url: String(r.site_url || '').replace(/\/+$/, '')
  };
}

function saveSetting_(key, value) {
  var rows = getAll_('Settings');
  var v = Array.isArray(value) ? value.join(',') : toStr_(value);
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].key === key) {
      rows[i].value = v;
      sheet_('Settings').getRange(rows[i]._row, 1, 1, 2).setValues([[key, v]]);
      return;
    }
  }
  var sh = sheet_('Settings');
  sh.appendRow([key, v]);
  rows.push({ _row: sh.getLastRow(), key: key, value: v });
}

// ---------- deltas: what changed, returned to the client ----------

function newDelta_() {
  return { upsert: {}, remove: {} };
}

function dUp_(delta, name, row) {
  if (!delta.upsert[name]) delta.upsert[name] = [];
  var list = delta.upsert[name];
  var clean = stripRow_(row);
  for (var i = 0; i < list.length; i++) if (list[i].id === clean.id) { list[i] = clean; return; }
  list.push(clean);
}

function dRm_(delta, name, id) {
  if (!delta.remove[name]) delta.remove[name] = [];
  delta.remove[name].push(id);
  if (delta.upsert[name]) delta.upsert[name] = delta.upsert[name].filter(function (r) { return r.id !== id; });
}


// ---------- re-read straight from the Sheet ----------

function fresh_(name, id) {
  delete CACHE_[name];
  return byId_(name, id);
}

// ---------- schema + content migration ----------

var SCHEMA_VERSION = '11';

function transformCopy_(o) {
  if (o.include_signature !== undefined) {
    o.signature_id = String(o.include_signature).toLowerCase() === 'false' ? 'none' : '';
  }
  if (o.auto_link === undefined || o.auto_link === '') o.auto_link = 'true';
}

/** Creates missing tabs and rewrites any tab whose header differs from SCHEMA, keeping data. */
function migrateSchema_() {
  SHEETS_ = {};
  var ss = ss_();
  Object.keys(SCHEMA).forEach(function (name) {
    var cols = SCHEMA[name];
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
    var oldHeader = lastRow >= 1 && lastCol >= 1 ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String) : [];
    var same = oldHeader.length === cols.length && cols.every(function (c, i) { return oldHeader[i] === c; });
    var out = [];
    if (!same) {
      var oldRows = lastRow > 1 ? sh.getRange(2, 1, lastRow - 1, lastCol).getValues() : [];
      oldRows.forEach(function (r) {
        var o = {}, any = false;
        oldHeader.forEach(function (h, i) { if (h) { o[h] = r[i]; if (r[i] !== '') any = true; } });
        if (!any) return;
        if (name === 'Copies') transformCopy_(o);
        if (name === 'Links' && (o.track_clicks === undefined || o.track_clicks === '')) o.track_clicks = 'true';
        out.push(cols.map(function (c) { return toStr_(o[c]); }));
      });
      sh.clearContents();
    }
    if (sh.getMaxColumns() < cols.length) sh.insertColumnsAfter(sh.getMaxColumns(), cols.length - sh.getMaxColumns());
    sh.getRange(1, 1, sh.getMaxRows(), cols.length).setNumberFormat('@');
    sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
    if (out.length) sh.getRange(2, 1, out.length, cols.length).setValues(out);
  });
  CACHE_ = {};
  SHEETS_ = {};
}

/** Seeds the three links and moves the old Settings signature / portfolio into Content. */
function migrateContent_() {
  CACHE_ = {};
  var sig = '', port = '';
  getAll_('Settings').forEach(function (r) {
    if (r.key === 'signature_html') sig = String(r.value || '');
    if (r.key === 'portfolio_url') port = String(r.value || '');
  });
  if (!getAll_('Links').length) {
    var base = { scope: 'global', company_id: '', contact_id: '', created_at: nowIso_() };
    [
      { label: 'Portfolio', url: port.trim() || 'https://sehaznagpal.vercel.app', key: 'portfolio', auto_words: 'portfolio, my work', is_primary: true },
      { label: 'CV', url: '', key: 'cv', auto_words: '', is_primary: false },
      { label: 'LinkedIn', url: '', key: 'linkedin', auto_words: '', is_primary: false }
    ].forEach(function (l) { for (var k in base) l[k] = base[k]; insert_('Links', l); });
  } else if (port.trim()) {
    var pl = where_('Links', function (l) { return l.scope === 'global' && l.key === 'portfolio'; })[0];
    if (pl && !pl.url) update_('Links', pl.id, { url: port.trim() });
  }
  if (sig.trim()) {
    var hasDefault = getAll_('Signatures').some(function (x) { return x.is_default; });
    insert_('Signatures', { name: 'Default', html: sig, image_url: '', is_default: !hasDefault, updated_at: nowIso_() });
  }
  getAll_('Settings').forEach(function (r) {
    if ((r.key === 'signature_html' || r.key === 'portfolio_url') && r.value !== '') {
      sheet_('Settings').getRange(r._row, 2).setValue('');
      r.value = '';
    }
  });
}

function ensureMigrated_() {
  var props = PropertiesService.getScriptProperties();
  var upToDate = props.getProperty('SCHEMA_VERSION') === SCHEMA_VERSION;
  if (upToDate) {
    var pending = getAll_('Settings').some(function (r) {
      return (r.key === 'signature_html' || r.key === 'portfolio_url') && String(r.value).trim() !== '';
    });
    if (!pending) return;
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    CACHE_ = {};
    if (props.getProperty('SCHEMA_VERSION') !== SCHEMA_VERSION) {
      migrateSchema_();
      props.setProperty('SCHEMA_VERSION', SCHEMA_VERSION);
    }
    migrateContent_();
  } finally {
    lock.releaseLock();
  }
  CACHE_ = {};
}
/**
 * Render.gs — template + contact + company → final email (subject, HTML, plain).
 * Order: normalise placeholders → variables → {{link:key}} / href="link:key" → auto-link words → signature.
 * Nothing else (front end included) replaces variables.
 */

var VAR_NAMES = ['first_name', 'name', 'role', 'company', 'line', 'opening_title', 'opening_url', 'pitch_page_url', 'portfolio_url', 'sender_name'];

/** Every name that can be used as a variable: the built-ins plus any Contacts, Companies or Settings column. */
function knownVars_() {
  var seen = {};
  VAR_NAMES.concat(SCHEMA.Contacts, SCHEMA.Companies, Object.keys(DEFAULT_SETTINGS)).forEach(function (k) { seen[k] = true; });
  return seen;
}

function escHtml_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function escRe_(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function slug_(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Links visible to a contact: global, then company, then person (later levels win on the same key). */
function linkMap_(companyId, contactId) {
  var map = {};
  var put = function (l, level) {
    if (!l.key) return;
    map[l.key] = { key: l.key, label: l.label, url: l.url, auto_words: csv_(l.auto_words), track_clicks: l.track_clicks !== false, level: level };
  };
  where_('Links', function (l) { return l.scope === 'global'; }).forEach(function (l) { put(l, 'global'); });
  if (companyId) where_('Links', function (l) { return l.scope === 'company' && l.company_id === companyId; }).forEach(function (l) { put(l, 'company'); });
  if (contactId) where_('Links', function (l) { return l.scope === 'contact' && l.contact_id === contactId; }).forEach(function (l) { put(l, 'contact'); });
  return map;
}

/** Variable map built from the data: Settings, then company columns, then contact columns, then the named ones. */
function varsFor_(contact, company, S, lineOverride, links) {
  var vars = {};
  var put = function (o) {
    Object.keys(o || {}).forEach(function (k) {
      if (k === '_row') return;
      var v = o[k];
      vars[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : toStr_(v);
    });
  };
  put(S);
  put(company);
  put(contact);
  vars.first_name = contact.first_name || String(contact.name || '').split(/\s+/)[0] || '';
  vars.name = contact.name || '';
  vars.role = contact.role || '';
  vars.company = company.name || '';
  vars.line = lineOverride !== undefined ? lineOverride : (contact.assigned_line || '');
  vars.opening_title = company.opening_title || '';
  vars.opening_url = company.opening_url || '';
  vars.pitch_page_url = company.pitch_page_url || '';
  vars.portfolio_url = links && links.portfolio ? links.portfolio.url : '';
  vars.sender_name = S.sender_name || '';
  return vars;
}

/**
 * Rewrites every way of typing a variable to {{name}}: {{ Role }}, {role}, [role], braces typed as HTML entities,
 * &nbsp; inside braces, and rich-text tags splitting the braces or the name. Tags found inside are kept after it.
 * Single braces and square brackets only count around a known name.
 */
function normalizeVars_(text) {
  var known = knownVars_();
  var s = String(text || '')
    .replace(/&#123;|&#x7b;|&lbrace;|&lcub;/gi, '{').replace(/&#125;|&#x7d;|&rbrace;|&rcub;/gi, '}')
    .replace(/&#91;|&#x5b;|&lsqb;|&lbrack;/gi, '[').replace(/&#93;|&#x5d;|&rsqb;|&rbrack;/gi, ']');
  var re = /(\{(?:<[^>]*>)*\{|\{|\[)((?:<[^>]*>|[^{}\[\]<>]){1,200}?)(\}(?:<[^>]*>)*\}|\}|\])/g;
  return s.replace(re, function (m, open, inner, close) {
    var dbl = open.length > 1;
    if (dbl !== (close.length > 1)) return m;
    if (!dbl && (open === '{') !== (close === '}')) return m;
    var tags = (open + inner + close).match(/<[^>]*>/g) || [];
    var name = inner.replace(/<[^>]*>/g, '').replace(/&nbsp;|\u00a0|\u200b/g, ' ').trim().toLowerCase();
    var link = /^link\s*:\s*([\w-]+)$/.exec(name);
    if (link) return dbl ? '{{link:' + link[1] + '}}' + tags.join('') : m;
    var key = name.replace(/[\s-]+/g, '_');
    if (!/^\w{1,40}$/.test(key) || (!dbl && !known[key])) return m;
    return '{{' + key + '}}' + tags.join('');
  });
}

function usedVars_(text) {
  var found = [];
  normalizeVars_(text).replace(/\{\{(\w+)\}\}/g, function (m, v) {
    if (found.indexOf(v) < 0) found.push(v);
    return m;
  });
  return found;
}

/** Braces or brackets still touching a variable name, or a leftover {{ or }}, in text the reader would see. */
function strayRe_() {
  var names = Object.keys(knownVars_()).join('|');
  return new RegExp('[{}\\[\\]]+\\s*(?:' + names + ')\\b[{}\\[\\]]*|\\b(?:' + names + ')\\s*[{}\\[\\]]+|\\{\\{|\\}\\}', 'gi');
}

/** Link keys referenced explicitly, as {{link:key}} or href="link:key". */
function usedLinkKeys_(text) {
  var found = [];
  text = normalizeVars_(text);
  var add = function (m, k) { if (found.indexOf(k) < 0) found.push(k); return m; };
  String(text || '').replace(/\{\{\s*link:([\w-]+)\s*\}\}/g, add).replace(/href="link:([\w-]+)"/g, add);
  return found;
}

/** Replaces canonical {{name}} tokens. With keep, an empty or unknown variable stays visible (previews only). */
function fill_(text, vars, escape, keep) {
  return String(text || '').replace(/\{\{(\w+)\}\}/g, function (m, v) {
    var val = vars[v] === undefined ? '' : String(vars[v]);
    if (!val && keep && v !== 'line') return '<mark>{{' + v + '}}</mark>';
    return escape ? escHtml_(val) : val;
  });
}

function resolveLinkTokens_(html, links, used, href) {
  href = href || function (k, l) { return l.url; };
  html = html.replace(/\{\{\s*link:([\w-]+)\s*\}\}/g, function (m, k) {
    var l = links[k];
    if (!l || !l.url) return '';
    used[k] = l;
    return '<a href="' + escHtml_(href(k, l)) + '">' + escHtml_(l.label) + '</a>';
  });
  return html.replace(/href="link:([\w-]+)"/g, function (m, k) {
    var l = links[k];
    if (!l || !l.url) return 'href="#"';
    used[k] = l;
    return 'href="' + escHtml_(href(k, l)) + '"';
  });
}

/** First whole-word, case-insensitive occurrence of each link's auto words becomes a link (never inside an existing link). */
function autoLink_(html, links, used, href) {
  href = href || function (k, l) { return l.url; };
  Object.keys(links).forEach(function (k) {
    var l = links[k];
    if (!l.url || !l.auto_words.length || used[k]) return;
    var words = l.auto_words.slice().sort(function (a, b) { return b.length - a.length; }).map(escRe_);
    var re = new RegExp('(?<![\\w])(' + words.join('|') + ')(?![\\w])', 'i');
    var parts = html.split(/(<[^>]+>)/);
    var depth = 0, done = false;
    for (var i = 0; i < parts.length && !done; i++) {
      var p = parts[i];
      if (/^<a[\s>]/i.test(p)) depth++;
      else if (/^<\/a\s*>/i.test(p)) depth = Math.max(0, depth - 1);
      else if (p.charAt(0) !== '<' && depth === 0) {
        var m = re.exec(p);
        if (m) {
          parts[i] = p.slice(0, m.index) + '<a href="' + escHtml_(href(k, l)) + '">' + m[0] + '</a>' + p.slice(m.index + m[0].length);
          done = true;
        }
      }
    }
    if (done) { html = parts.join(''); used[k] = l; }
  });
  return html;
}

function htmlToPlain_(html) {
  var s = String(html || '');
  s = s.replace(/<a\s+[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, function (m, href, text) {
    var t = text.replace(/<[^>]+>/g, '');
    return t === href || !href ? t : t + ' (' + href + ')';
  });
  s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(div|p|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, '');
  s = s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

/** The signature a copy uses: its own, the default (blank), or none ("none"). */
function signatureFor_(copy) {
  if (copy.signature_id === 'none') return null;
  if (copy.signature_id) {
    var own = byId_('Signatures', copy.signature_id);
    if (own) return own;
  }
  return where_('Signatures', function (s) { return s.is_default; })[0] || null;
}

/** Human wording for one entry of `missing`. */
function problemText_(code, contact) {
  var who = (contact && (contact.first_name || contact.name)) || 'this contact';
  if (code.indexOf('link:') === 0) return 'Link "' + code.slice(5) + '" has no URL for ' + who;
  if (code.indexOf('stray:') === 0) return 'Unfinished placeholder "' + code.slice(6) + '" in the email for ' + who;
  if (!knownVars_()[code]) return '{{' + code + '}} is not a known variable (' + who + ')';
  var label = code.replace(/_/g, ' ');
  return label.charAt(0).toUpperCase() + label.slice(1) + ' is missing for ' + who;
}

function problemsText_(missing, contact) {
  return missing.map(function (m) { return problemText_(m, contact); }).join('. ') + '.';
}

/**
 * The only place variables are replaced. Every send, scheduling check, preview and test goes through it.
 * copyOrBody: a Copies row (or draft), or an HTML string.
 * Returns { subject, html, plain, missing[], links_used[] }; callers must refuse to send when `missing` is non-empty.
 * opts: { banner, line, sendId, highlight, noSubject, signature }
 *   sendId + tracking on + site_url adds the pixel and click links; highlight marks unresolved placeholders (previews);
 *   noSubject skips the subject check (follow-ups reuse the thread's subject).
 */
function renderEmail(contact, company, copyOrBody, S, opts) {
  S = S || settings_();
  opts = opts || {};
  var copy = typeof copyOrBody === 'string' ? { subject: '', body_html: copyOrBody, signature_id: '', auto_link: true, image_url: '' } : copyOrBody;
  var links = linkMap_(company.id, contact.id);
  var vars = varsFor_(contact, company, S, opts.line, links);
  vars.line = fill_(normalizeVars_(vars.line), vars, false); // a saved line may itself use variables
  var sig = opts.signature !== undefined ? opts.signature : signatureFor_(copy);
  var subjectTpl = normalizeVars_(copy.subject);
  var bodyTpl = normalizeVars_(copy.body_html);
  var sigTpl = sig ? normalizeVars_(sig.html) : '';
  var all = (opts.noSubject ? '' : subjectTpl) + '\n' + bodyTpl + '\n' + sigTpl;

  var missing = [];
  var addMissing = function (x) { if (missing.indexOf(x) < 0) missing.push(x); };
  usedVars_(all).forEach(function (v) {
    if (v === 'line') return; // the personal line is optional: blank when none is set
    if (vars[v] === undefined || vars[v] === '') addMissing(v);
  });
  usedLinkKeys_(all).forEach(function (k) {
    if (!links[k] || !links[k].url) addMissing('link:' + k);
  });

  var used = {};
  var track = !!(opts.sendId && S.tracking && S.site_url);
  var href = function (k, l) {
    return track && l.track_clicks !== false ? S.site_url + '/r/' + opts.sendId + '/' + k : l.url;
  };
  var keep = !!opts.highlight;
  var linkLabel = function (m, k) { return links[k] ? links[k].label : ''; };
  var subject = fill_(subjectTpl, vars, false).replace(/\{\{link:([\w-]+)\}\}/g, linkLabel);
  var body = resolveLinkTokens_(fill_(bodyTpl, vars, true, keep), links, used, href);
  var sigBody = sig ? resolveLinkTokens_(fill_(sigTpl, vars, true, keep), links, used, href) : '';

  // anything still looking like a placeholder in the visible text blocks the send
  var visible = function (h) { return h.replace(/<mark>[\s\S]*?<\/mark>/g, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' '); };
  var stray = strayRe_();
  var wrapped = /[{\[]\s*\{\{\w+\}\}[}\]]*|\{\{\w+\}\}\s*[}\]]+/g; // e.g. {[role]}: extra braces around a variable
  [opts.noSubject ? '' : subjectTpl, visible(bodyTpl), visible(sigTpl)].forEach(function (t) {
    (t.match(wrapped) || []).forEach(function (x) { addMissing('stray:' + x.trim()); });
  });
  [opts.noSubject ? '' : subject, visible(body), visible(sigBody)].forEach(function (t) {
    (t.match(stray) || []).forEach(function (x) { addMissing('stray:' + x.trim()); });
  });
  if (keep) {
    var mark = function (h) {
      return h.split(/(<mark>[\s\S]*?<\/mark>|<[^>]+>)/).map(function (part) {
        return part.charAt(0) === '<' ? part : part.replace(strayRe_(), '<mark>$&</mark>');
      }).join('');
    };
    body = mark(body);
    sigBody = mark(sigBody);
    // the subject is shown as plain text, so unresolved variables stay written out
    subject = subjectTpl.replace(/\{\{(\w+)\}\}/g, function (m, v) { return vars[v] || v === 'line' ? (vars[v] || '') : m; })
      .replace(/\{\{link:([\w-]+)\}\}/g, linkLabel);
  }
  if (copy.auto_link) body = autoLink_(body, links, used, href);

  var parts = [body];
  if (copy.image_url) parts.push('<div><img src="' + escHtml_(copy.image_url) + '" style="max-width:480px;height:auto;" alt=""></div>');
  var sigRendered = '';
  if (sig) {
    sigRendered = sigBody;
    var sigInner = sigRendered;
    if (sig.image_url) sigInner += '<div style="margin-top:8px"><img src="' + escHtml_(sig.image_url) + '" style="max-width:480px;height:auto;" alt=""></div>';
    parts.push('<div style="margin-top:16px">' + sigInner + '</div>');
  }
  var inner = parts.join('\n');
  if (opts.banner) inner = '<div style="margin-bottom:16px;padding:8px 12px;border:1px solid #999;font-size:12px">' + escHtml_(opts.banner) + '</div>' + inner;

  var html = '<div style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5">' + inner + '</div>';
  if (track) html += '<img src="' + S.site_url + '/o/' + opts.sendId + '.gif" width="1" height="1" alt="" style="display:block;border:0">';
  var plain = (opts.banner ? opts.banner + '\n\n' : '') + htmlToPlain_(body);
  if (sigRendered) plain += '\n\n' + htmlToPlain_(sigRendered);
  var linksUsed = Object.keys(used).map(function (k) {
    return { key: k, label: used[k].label, url: used[k].url, level: used[k].level };
  });
  return { subject: subject, html: html, plain: plain, missing: missing, links_used: linksUsed };
}

/** Pick the copy a contact should be rendered with (assigned, override, else the company's first). */
function copyFor_(contact, company, kind) {
  var id = kind === 'followup' ? contact.followup_override_id : (contact.assigned_copy_id || contact.copy_override_id);
  if (id) { var c = byId_('Copies', id); if (c) return c; }
  var ids = csv_(kind === 'followup' ? company.followup_copy_ids : company.copy_ids);
  if (ids.length) {
    var pick = byId_('Copies', ids[Math.floor(Math.random() * ids.length)]);
    if (pick) return pick;
  }
  if (kind === 'followup') {
    var all = where_('Copies', function (c) { return c.kind === 'followup' && !c.archived; });
    return all.length ? all[0] : null;
  }
  return null;
}
/**
 * Scheduler.gs — batch planning, cap checks, ready → batch placement, follow-up scheduling.
 * All dates are 'yyyy-MM-dd' strings in Asia/Kolkata (no DST, fixed +05:30).
 */

// ---------- date helpers ----------

function dow_(dateStr) {
  return Utilities.formatDate(new Date(dateStr + 'T12:00:00+05:30'), TZ, 'EEE');
}

function addDays_(dateStr, n) {
  var d = new Date(dateStr + 'T12:00:00+05:30');
  d.setTime(d.getTime() + n * 86400000);
  return Utilities.formatDate(d, TZ, 'yyyy-MM-dd');
}

function isSendDay_(dateStr, S) {
  return S.send_days.indexOf(dow_(dateStr)) >= 0;
}

function nextSendDay_(dateStr, S, inclusive) {
  var d = inclusive ? dateStr : addDays_(dateStr, 1);
  for (var i = 0; i < 14; i++) {
    if (isSendDay_(d, S)) return d;
    d = addDays_(d, 1);
  }
  return d;
}

function atTime_(dateStr, time) {
  return dateStr + 'T' + time + ':00+05:30';
}

// ---------- assignment ----------

function pickEven_(options, used) {
  if (!options.length) return '';
  var counts = options.map(function (o) { return used.filter(function (u) { return u === o; }).length; });
  var min = Math.min.apply(null, counts);
  var pool = options.filter(function (o, i) { return counts[i] === min; });
  return pool[Math.floor(Math.random() * pool.length)];
}

function companyLines_(companyId) {
  return where_('Lines', function (l) { return l.company_id === companyId; }).map(function (l) { return l.text; });
}

/** Assign a line (and copy, when asked) to a contact, spreading evenly within the company. */
function assignLine_(c) {
  if (c.line_override) return c.line_override;
  var used = where_('Contacts', function (o) { return o.company_id === c.company_id && o.id !== c.id && o.assigned_line; })
    .map(function (o) { return o.assigned_line; });
  return pickEven_(companyLines_(c.company_id), used);
}

function assignCopyId_(c, company) {
  if (c.copy_override_id) return c.copy_override_id;
  var ids = csv_(company.copy_ids).filter(function (id) { return byId_('Copies', id); });
  var used = where_('Contacts', function (o) { return o.company_id === c.company_id && o.id !== c.id && o.assigned_copy_id; })
    .map(function (o) { return o.assigned_copy_id; });
  return pickEven_(ids, used);
}

// ---------- batches ----------

function companyFirstBatchDates_(companyId) {
  var out = {};
  where_('Batches', function (b) { return b.company_id === companyId && b.type === 'first' && b.status !== 'cancelled'; })
    .forEach(function (b) { out[dateOf_(b.scheduled_at)] = true; });
  return out;
}

function placeInBatch_(contact, company, S, delta) {
  var now = nowIso_();
  var size = company.batch_size || 4;
  var open = where_('Batches', function (b) {
    return b.company_id === company.id && b.type === 'first' && b.status === 'planned' && b.scheduled_at > now && csv_(b.contact_ids).length < size;
  }).sort(function (a, b) { return a.scheduled_at < b.scheduled_at ? -1 : 1; });

  var batch;
  if (open.length) {
    batch = open[0];
    var ids = csv_(batch.contact_ids);
    ids.push(contact.id);
    batch = update_('Batches', batch.id, { contact_ids: ids.join(',') });
  } else {
    var dates = Object.keys(companyFirstBatchDates_(company.id)).sort();
    var today = dateOf_(now);
    var candidate = nextSendDay_(today, S, true);
    while (atTime_(candidate, S.default_send_time) <= now) candidate = nextSendDay_(candidate, S, false);
    if (dates.length) {
      var after = nextSendDay_(dates[dates.length - 1], S, false);
      if (after > candidate) candidate = after;
    }
    batch = insert_('Batches', {
      company_id: company.id, type: 'first', scheduled_at: atTime_(candidate, S.default_send_time),
      status: 'planned', contact_ids: contact.id, sent_at: '', created_at: now
    });
  }
  dUp_(delta, 'Batches', batch);
  return batch;
}

function dropContactFromBatch_(batchId, contactId, delta) {
  var b = byId_('Batches', batchId);
  if (!b) return;
  var ids = csv_(b.contact_ids).filter(function (x) { return x !== contactId; });
  if (!ids.length && b.status === 'planned') {
    remove_('Batches', b.id);
    dRm_(delta, 'Batches', b.id);
  } else {
    dUp_(delta, 'Batches', update_('Batches', b.id, { contact_ids: ids.join(',') }));
  }
}

/** Mark contacts ready (placing them in batches) or un-ready them. */
function setReady_(ids, ready) {
  var S = settings_();
  var delta = newDelta_();
  var errors = [];
  ids.forEach(function (id) {
    var c = byId_('Contacts', id);
    if (!c) return;
    var company = byId_('Companies', c.company_id);
    if (!company) return;

    if (!ready) {
      if (c.status !== 'ready' && c.status !== 'scheduled') return;
      if (c.batch_id) dropContactFromBatch_(c.batch_id, c.id, delta);
      dUp_(delta, 'Contacts', update_('Contacts', c.id, { status: 'draft', assigned_line: '', assigned_copy_id: '', batch_id: '' }));
      return;
    }

    if (company.status === 'replied') { errors.push({ contact_id: c.id, message: 'This company replied. Outreach is stopped.' }); return; }
    if (c.status !== 'draft') return;
    if (!c.email) { errors.push({ contact_id: c.id, message: 'No email address.' }); return; }
    var copyId = assignCopyId_(c, company);
    if (!copyId) { errors.push({ contact_id: c.id, message: 'Pick at least one copy for this company first.' }); return; }
    var line = assignLine_(c);
    var copy = byId_('Copies', copyId);
    var probe = renderEmail(c, company, copy, S, { line: line });
    if (probe.missing.length) {
      errors.push({ contact_id: c.id, message: problemsText_(probe.missing, c) });
      return;
    }
    update_('Contacts', c.id, { status: 'ready', assigned_line: line, assigned_copy_id: copyId });
    var batch = placeInBatch_(c, company, S, delta);
    dUp_(delta, 'Contacts', update_('Contacts', c.id, { status: 'scheduled', batch_id: batch.id }));
  });
  return { delta: delta, errors: errors };
}

function removeFromBatch_(batchId, contactId) {
  var delta = newDelta_();
  var b = byId_('Batches', batchId);
  var c = byId_('Contacts', contactId);
  if (!b) throw new Error('Batch not found');
  if (b.status !== 'planned') throw new Error('Only planned batches can be changed');
  dropContactFromBatch_(batchId, contactId, delta);
  if (c) {
    var patch = b.type === 'first' ? { status: 'ready', batch_id: '' } : { batch_id: '' };
    dUp_(delta, 'Contacts', update_('Contacts', c.id, patch));
  }
  return { delta: delta };
}

function cancelBatch_(batchId) {
  var delta = newDelta_();
  var b = byId_('Batches', batchId);
  if (!b) throw new Error('Batch not found');
  if (b.status !== 'planned') throw new Error('Only planned batches can be cancelled');
  csv_(b.contact_ids).forEach(function (cid) {
    var c = byId_('Contacts', cid);
    if (!c || c.batch_id !== b.id) return;
    var patch = b.type === 'first' ? { status: 'ready', batch_id: '' } : { batch_id: '' };
    dUp_(delta, 'Contacts', update_('Contacts', c.id, patch));
  });
  dUp_(delta, 'Batches', update_('Batches', b.id, { status: 'cancelled', reason: 'Cancelled by you' }));
  return { delta: delta };
}

function rescheduleBatch_(batchId, scheduledAt) {
  var delta = newDelta_();
  var b = byId_('Batches', batchId);
  if (!b) throw new Error('Batch not found');
  if (b.status !== 'planned') throw new Error('Only planned batches can be rescheduled');
  dUp_(delta, 'Batches', update_('Batches', b.id, { scheduled_at: normalizeIso_(scheduledAt) }));
  return { delta: delta };
}

/** Total emails planned or sent on a date (batches only; used for cap warnings). */
function dayLoad_(dateStr) {
  var n = 0;
  getAll_('Batches').forEach(function (b) {
    if (b.status === 'cancelled' || dateOf_(b.scheduled_at) !== dateStr) return;
    n += csv_(b.contact_ids).length;
  });
  return n;
}

/**
 * planBatches: create batches for ready-but-unscheduled contacts of the chosen companies.
 * spacing: 'daily' (every send day) | 'every2' (every 2nd send day).
 */
function planBatches_(companyIds, start, time, spacing, dryRun) {
  var S = settings_();
  var now = nowIso_();
  var step = spacing === 'every2' ? 2 : 1;
  var advance = function (d) { for (var i = 0; i < step; i++) d = nextSendDay_(d, S, false); return d; };
  var plan = [];
  var added = {};

  companyIds.forEach(function (cid) {
    var company = byId_('Companies', cid);
    if (!company) return;
    // people whose email would not render cleanly are never scheduled; they show on the company page and in Needs attention
    var ready = where_('Contacts', function (c) { return c.company_id === cid && c.status === 'ready' && !c.batch_id && !contactProblems_(c, company, S).length; });
    if (!ready.length) return;
    var size = company.batch_size || 4;
    var taken = companyFirstBatchDates_(cid);
    var d = nextSendDay_(start, S, true);
    while (atTime_(d, time) <= now) d = nextSendDay_(d, S, false);
    for (var i = 0; i < ready.length; i += size) {
      while (taken[d]) d = advance(d);
      var chunk = ready.slice(i, i + size);
      plan.push({
        company_id: cid, company_name: company.name, date: d, scheduled_at: atTime_(d, time),
        contact_ids: chunk.map(function (c) { return c.id; }), names: chunk.map(function (c) { return c.name; })
      });
      taken[d] = true;
      added[d] = (added[d] || 0) + chunk.length;
      d = advance(d);
    }
  });

  var days = Object.keys(added).sort().map(function (d) {
    var total = dayLoad_(d) + added[d];
    return { date: d, total: total, cap: S.daily_cap, over_cap: total > S.daily_cap };
  });
  if (dryRun) return { plan: plan, days: days };

  var delta = newDelta_();
  plan.forEach(function (p) {
    var batch = insert_('Batches', {
      company_id: p.company_id, type: 'first', scheduled_at: p.scheduled_at, status: 'planned',
      contact_ids: p.contact_ids.join(','), sent_at: '', created_at: now
    });
    dUp_(delta, 'Batches', batch);
    p.contact_ids.forEach(function (id) {
      dUp_(delta, 'Contacts', update_('Contacts', id, { status: 'scheduled', batch_id: batch.id }));
    });
  });
  return { plan: plan, days: days, delta: delta };
}

// ---------- follow-ups ----------

/** After an email is sent, queue the next follow-up (or clear the batch pointer when none is due). */
function scheduleFollowup_(contact, company, S, fromIso) {
  var done = contact.followups_sent || 0;
  var max = company.max_followups !== null ? company.max_followups : S.max_followups;
  if (done >= max) {
    update_('Contacts', contact.id, { batch_id: '' });
    return;
  }
  var days = company.followup_after_days || S.followup_after_days;
  var date = nextSendDay_(addDays_(dateOf_(fromIso), days), S, true);
  var existing = where_('Batches', function (b) {
    return b.company_id === company.id && b.type === 'followup' && b.status === 'planned' && dateOf_(b.scheduled_at) === date;
  })[0];
  var batch;
  if (existing) {
    var ids = csv_(existing.contact_ids);
    ids.push(contact.id);
    batch = update_('Batches', existing.id, { contact_ids: ids.join(',') });
  } else {
    batch = insert_('Batches', {
      company_id: company.id, type: 'followup', scheduled_at: atTime_(date, S.default_send_time),
      status: 'planned', contact_ids: contact.id, sent_at: '', created_at: nowIso_()
    });
  }
  update_('Contacts', contact.id, { batch_id: batch.id });
}

/** Cancel any pending follow-up for this contact. */
function cancelFollowups_(contact) {
  if (!contact.batch_id) return;
  var b = byId_('Batches', contact.batch_id);
  if (b && b.type === 'followup' && b.status === 'planned') dropContactFromBatch_(b.id, contact.id, newDelta_());
  update_('Contacts', contact.id, { batch_id: '' });
}
/**
 * Sender.gs — the 10-minute trigger: send due batches, then check the inbox.
 */

function runTrigger() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return;
  try {
    var S = settings_();
    if (S.paused) return;
    detectReplies_();   // always before sending
    CACHE_ = {};
    sendDue_(S);
    checkBounces_();
  } finally {
    lock.releaseLock();
  }
}

function logSend_(c, batch, type, copyId, line, subject, threadId, result, error, id, to) {
  insert_('SendLog', {
    id: id || '',
    contact_id: c.id, company_id: c.company_id, batch_id: batch.id, type: type, copy_id: copyId || '',
    line_used: line || '', subject: subject || '', sent_at: nowIso_(), thread_id: threadId || '',
    result: result, error: error || '', to: to || ''
  });
}

function alreadyContacted_(c) {
  var email = String(c.email).toLowerCase();
  return getAll_('Contacts').some(function (o) {
    return o.id !== c.id && String(o.email).toLowerCase() === email &&
      ['sent', 'followed_up', 'replied', 'bounced'].indexOf(o.status) >= 0;
  });
}

function alreadyTested_(batchId, contactId) {
  return getAll_('SendLog').some(function (r) { return r.batch_id === batchId && r.contact_id === contactId && r.result === 'test'; });
}

function findThreadId_(to, subject) {
  var q = 'to:' + to + ' subject:"' + subject.replace(/"/g, '') + '" newer_than:1d';
  for (var i = 0; i < 2; i++) {
    var found = GmailApp.search(q, 0, 1);
    if (found.length) return found[0].getId();
    Utilities.sleep(2000);
  }
  return '';
}

function myEmail_() {
  var e = '';
  try { e = Session.getEffectiveUser().getEmail(); } catch (x) { /* ignore */ }
  if (!e) { try { e = Session.getActiveUser().getEmail(); } catch (y) { /* ignore */ } }
  return String(e || '').toLowerCase();
}

function mimeWord_(s) {
  return '=?UTF-8?B?' + Utilities.base64Encode(String(s), Utilities.Charset.UTF_8) + '?=';
}

function mimeBody_(s) {
  return (Utilities.base64Encode(String(s), Utilities.Charset.UTF_8).match(/.{1,76}/g) || ['']).join('\r\n');
}

/** A multipart/alternative MIME message with an explicit To, in-thread headers and a sender name. */
function buildMime_(from, name, to, subject, plain, html, messageId) {
  var boundary = 'b' + Utilities.getUuid().replace(/-/g, '');
  var h = [
    'From: ' + (name ? mimeWord_(name) + ' <' + from + '>' : from),
    'To: ' + to,
    'Subject: ' + mimeWord_(subject),
    'MIME-Version: 1.0'
  ];
  if (messageId) { h.push('In-Reply-To: ' + messageId); h.push('References: ' + messageId); }
  h.push('Content-Type: multipart/alternative; boundary="' + boundary + '"');
  return h.join('\r\n') + '\r\n\r\n' +
    '--' + boundary + '\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + mimeBody_(plain) + '\r\n' +
    '--' + boundary + '\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + mimeBody_(html) + '\r\n' +
    '--' + boundary + '--';
}

/**
 * The one place every email leaves from. o: { to, subject, plain, html, followup, threadId }.
 * Follow-ups go through the Gmail API with an explicit To, never GmailThread.reply().
 * Returns the subject actually used.
 */
function deliver_(S, o) {
  var to = String(o.to || '').trim();
  if (!to) throw new Error('No recipient address');
  if (!S.test_mode && to.toLowerCase() === myEmail_()) throw new Error('Blocked: recipient is your own address (' + to + ')');
  if (!o.followup || S.test_mode) {
    GmailApp.sendEmail(to, o.subject, o.plain, { htmlBody: o.html, name: S.sender_name });
    return o.subject;
  }
  var thread = GmailApp.getThreadById(o.threadId);
  if (!thread) throw new Error('Thread not found');
  var first = thread.getMessages()[0];
  var subject = thread.getFirstMessageSubject();
  if (!/^\s*re:/i.test(subject)) subject = 'Re: ' + subject;
  var raw = Utilities.base64EncodeWebSafe(buildMime_(myEmail_(), S.sender_name, to, subject, o.plain, o.html, first.getHeader('Message-ID')), Utilities.Charset.UTF_8);
  Gmail.Users.Messages.send({ raw: raw, threadId: o.threadId }, 'me');
  return subject;
}

/** Sends one email. Returns true on success (or a test send), false on error (already logged). */
function sendOne_(batch, c, company, S) {
  var isFollowup = batch.type === 'followup';
  var type = isFollowup ? 'followup_' + ((c.followups_sent || 0) + 1) : 'first';
  var copy = copyFor_(c, company, isFollowup ? 'followup' : 'first');
  var to = S.test_mode ? S.test_email : c.email;
  try {
    if (!copy) throw new Error(isFollowup ? 'No follow-up copy available' : 'No copy available');
    if (isFollowup && !c.thread_id && !S.test_mode) throw new Error('No thread to reply to');
    var banner = S.test_mode ? 'Test mode. This would have gone to ' + c.name + ' <' + c.email + '>.' : '';
    var sendId = uid_();
    var r = renderEmail(c, company, copy, S, { banner: banner, sendId: sendId, noSubject: isFollowup });
    if (r.missing.length) throw new Error(problemsText_(r.missing, c));

    if (S.test_mode) {
      if (!S.test_email) throw new Error('Test mode is on but test_email is not set');
      deliver_(S, { to: to, subject: (isFollowup ? '[Follow-up] ' : '') + r.subject, plain: r.plain, html: r.html });
      logSend_(c, batch, type, copy.id, c.assigned_line, r.subject, '', 'test', '', sendId, to);
      return true;
    }

    var threadId = c.thread_id;
    var subject = deliver_(S, { to: to, subject: r.subject, plain: r.plain, html: r.html, followup: isFollowup, threadId: c.thread_id });
    if (!isFollowup) threadId = findThreadId_(c.email, r.subject);
    var now = nowIso_();
    if (isFollowup) {
      c = update_('Contacts', c.id, { status: 'followed_up', followups_sent: (c.followups_sent || 0) + 1, last_sent_at: now });
    } else {
      c = update_('Contacts', c.id, { status: 'sent', first_sent_at: now, last_sent_at: now, thread_id: threadId, assigned_copy_id: copy.id });
    }
    logSend_(c, batch, type, copy.id, c.assigned_line, subject, threadId, 'ok', '', sendId, to);
    scheduleFollowup_(c, company, S, now);
    return true;
  } catch (err) {
    logSend_(c, batch, type, copy ? copy.id : '', c.assigned_line, '', '', 'error', String(err.message || err), '', to);
    return false;
  }
}

function sendDue_(S) {
  var now = nowIso_();
  var today = dateOf_(now);
  var due = where_('Batches', function (b) { return b.status === 'planned' && b.scheduled_at <= now; })
    .sort(function (a, b) { return a.scheduled_at < b.scheduled_at ? -1 : 1; });
  var okToday = where_('SendLog', function (r) { return r.result === 'ok' && dateOf_(r.sent_at) === today; }).length;
  var capHit = false;

  due.forEach(function (batch) {
    var company = fresh_('Companies', batch.company_id);
    if (!company) { update_('Batches', batch.id, { status: 'cancelled', reason: 'Company removed' }); return; }
    if (company.status === 'paused' || company.status === 'done' || company.status === 'replied') return;
    var sent = 0, errors = 0, remaining = 0, held = 0;
    var sentNames = [], skippedNames = [], stopped = false;

    csv_(batch.contact_ids).forEach(function (id) {
      // re-read from the Sheet right before each email
      company = fresh_('Companies', batch.company_id);
      var c = fresh_('Contacts', id);
      if (company && company.status === 'replied') {
        stopped = true;
        if (c) skippedNames.push(c.name);
        return;
      }
      var eligible = c && c.batch_id === batch.id && !c.replied_at &&
        (batch.type === 'first' ? c.status === 'scheduled' : (c.status === 'sent' || c.status === 'followed_up'));
      if (!eligible) return;
      // a follow-up that would not render cleanly waits in the batch until fixed (it is listed in Needs attention)
      if (batch.type === 'followup' && contactProblems_(c, company, S).length) { held++; return; }

      if (S.test_mode) {
        if (!alreadyTested_(batch.id, c.id)) sendOne_(batch, c, company, S);
        return;
      }
      if (okToday >= S.daily_cap) { capHit = true; remaining++; return; }
      if (batch.type === 'first' && alreadyContacted_(c)) {
        logSend_(c, batch, 'first', '', '', '', '', 'error', 'Email already contacted', '', c.email);
        update_('Contacts', c.id, { status: 'stopped', batch_id: '' });
        errors++;
        return;
      }
      if (sendOne_(batch, c, company, S)) { sent++; okToday++; sentNames.push(c.name); }
      else {
        errors++;
        // send the contact back to Ready so it can be re-planned once fixed
        if (batch.type === 'first') update_('Contacts', c.id, { status: 'ready', batch_id: '' });
      }
    });

    if (stopped) {
      update_('Batches', batch.id, {
        status: sent > 0 ? 'partial' : 'cancelled', sent_at: sent > 0 ? now : '',
        reason: 'Company replied. Sent: ' + (sentNames.join(', ') || 'none') + '. Skipped: ' + (skippedNames.join(', ') || 'none') + '.'
      });
      return;
    }
    if (S.test_mode || remaining > 0 || held > 0) return; // batch stays planned
    var status = sent === 0 && errors === 0 ? 'cancelled' : (errors > 0 ? 'partial' : 'sent');
    update_('Batches', batch.id, { status: status, sent_at: now });
  });

  if (capHit) saveSetting_('cap_hit_date', today);
}
/**
 * Inbox.gs — reply + bounce detection. One reply from anyone at a company stops the whole company.
 * Reply detection always runs before sending, inside the same lock as sending and UI writes.
 */

var PUBLIC_DOMAINS = ['gmail.com', 'outlook.com', 'yahoo.com', 'hotmail.com', 'icloud.com', 'proton.me'];

function cleanDomain_(d) {
  return String(d || '').toLowerCase().trim().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[\/?#].*$/, '');
}

function fromEmail_(m) {
  var from = String(m.getFrom() || '');
  var hit = /<([^>]+)>/.exec(from);
  return (hit ? hit[1] : from).trim().toLowerCase();
}

function isOtherSender_(m, me) {
  var from = String(m.getFrom() || '').toLowerCase();
  return from.indexOf(me) < 0 && !/mailer-daemon|postmaster/.test(from);
}

/** Automatic replies do not count: Auto-Submitted header (other than "no") or an auto-looking subject. */
function isAutomatic_(m) {
  var subject = String(m.getSubject() || '').trim().toLowerCase();
  if (/^(automatic reply|auto:|out of office|ooo)/.test(subject)) return true;
  var head = String(m.getRawContent() || '').split(/\r?\n\r?\n/)[0];
  var hit = /^Auto-Submitted:\s*(.+)$/im.exec(head);
  return !!(hit && hit[1].trim().toLowerCase() !== 'no');
}

/** Stops all outreach to a company. Caller must hold the script lock. Returns a delta. */
function companyReplied_(company, contact, who, atIso) {
  var delta = newDelta_();
  atIso = atIso || nowIso_();

  if (contact) dUp_(delta, 'Contacts', update_('Contacts', contact.id, { status: 'replied', replied_at: atIso, batch_id: '' }));
  dUp_(delta, 'Companies', update_('Companies', company.id, { status: 'replied', replied_at: atIso, replied_by: contact ? contact.name : who }));

  where_('Batches', function (b) { return b.company_id === company.id && b.status === 'planned'; }).slice().forEach(function (b) {
    var sentIds = where_('SendLog', function (r) { return r.batch_id === b.id && r.result === 'ok'; }).map(function (r) { return r.contact_id; });
    var sent = [], skipped = [];
    csv_(b.contact_ids).forEach(function (id) {
      var c = byId_('Contacts', id);
      (sentIds.indexOf(id) >= 0 ? sent : skipped).push(c ? c.name : id);
    });
    var partial = sent.length > 0;
    var reason = 'Company replied' + (partial ? '. Sent: ' + sent.join(', ') + '. Skipped: ' + (skipped.join(', ') || 'none') + '.' : '');
    dUp_(delta, 'Batches', update_('Batches', b.id, { status: partial ? 'partial' : 'cancelled', reason: reason, sent_at: partial ? atIso : '' }));
  });

  where_('Contacts', function (c) { return c.company_id === company.id; }).forEach(function (c) {
    if (contact && c.id === contact.id) return;
    if (['draft', 'ready', 'scheduled', 'sent', 'followed_up'].indexOf(c.status) < 0) return;
    dUp_(delta, 'Contacts', update_('Contacts', c.id, { status: 'stopped', batch_id: '' }));
  });
  return delta;
}

function resumeCompany_(companyId) {
  var delta = newDelta_();
  var company = byId_('Companies', companyId);
  if (!company) throw new Error('Company not found');
  dUp_(delta, 'Companies', update_('Companies', company.id, { status: 'active' }));
  where_('Contacts', function (c) { return c.company_id === companyId && c.status === 'stopped'; }).forEach(function (c) {
    dUp_(delta, 'Contacts', update_('Contacts', c.id, { status: 'draft', batch_id: '' }));
  });
  return { delta: delta };
}

function markCompanyReplied_(companyId, contactId, who) {
  var company = byId_('Companies', companyId);
  if (!company) throw new Error('Company not found');
  var contact = contactId ? byId_('Contacts', contactId) : null;
  return { delta: companyReplied_(company, contact, who || 'Someone', nowIso_()) };
}

/** Looks for a reply at every company that has not replied yet. Runs before every send. */
function detectReplies_() {
  var me = Session.getEffectiveUser().getEmail().toLowerCase();
  var cutoff = isoFromDate_(new Date(Date.now() - 30 * 86400000));

  where_('Companies', function (c) { return c.status !== 'replied' && c.status !== 'done'; }).slice().forEach(function (company) {
    try {
      var people = where_('Contacts', function (c) { return c.company_id === company.id; });
      var sentAt = people.filter(function (c) { return c.first_sent_at; }).map(function (c) { return c.first_sent_at; }).sort();
      if (!sentAt.length) return;
      var hit = null;

      // 1. any message from someone else in this company's outreach threads
      people.filter(function (c) {
        return (c.status === 'sent' || c.status === 'followed_up') && c.thread_id && c.first_sent_at >= cutoff;
      }).forEach(function (c) {
        if (hit) return;
        var thread = GmailApp.getThreadById(c.thread_id);
        if (!thread) return;
        thread.getMessages().forEach(function (m) {
          if (hit || !isOtherSender_(m, me) || isAutomatic_(m)) return;
          hit = { contact: c, who: fromEmail_(m), at: m.getDate() };
        });
      });

      // 2. any email from the company's domain after my first email (new threads, forwards)
      var domain = cleanDomain_(company.domain);
      if (!hit && domain && PUBLIC_DOMAINS.indexOf(domain) < 0) {
        var first = new Date(sentAt[0]).getTime();
        GmailApp.search('from:@' + domain + ' after:' + Math.floor(first / 1000), 0, 20).forEach(function (t) {
          t.getMessages().forEach(function (m) {
            if (hit || m.getDate().getTime() < first) return;
            if (String(m.getFrom()).toLowerCase().indexOf('@' + domain) < 0) return;
            if (!isOtherSender_(m, me) || isAutomatic_(m)) return;
            var email = fromEmail_(m);
            var known = people.filter(function (p) { return String(p.email).toLowerCase() === email; })[0] || null;
            hit = { contact: known, who: email, at: m.getDate() };
          });
        });
      }

      if (hit) companyReplied_(company, hit.contact, hit.who, isoFromDate_(hit.at));
    } catch (e) {
      console.error('reply check for ' + company.name + ': ' + e);
    }
  });
}

function checkBounces_() {
  var open = where_('Contacts', function (c) { return c.status === 'sent' || c.status === 'followed_up'; });
  if (!open.length) return;
  GmailApp.search('from:mailer-daemon newer_than:2d', 0, 20).forEach(function (thread) {
    thread.getMessages().forEach(function (m) {
      var body = (m.getPlainBody() || '').toLowerCase();
      open.forEach(function (c) {
        var fresh = byId_('Contacts', c.id);
        if (fresh.status === 'bounced' || !fresh.email) return;
        if (body.indexOf(String(fresh.email).toLowerCase()) >= 0) {
          cancelFollowups_(fresh);
          update_('Contacts', fresh.id, { status: 'bounced', batch_id: '' });
        }
      });
    });
  });
}
/**
 * Import.gs — import approved companies from the Scout sheet and create their company pages:
 * name, industry, domain, website, notes (city, sector, why fit, careers link) and a few starter lines.
 * No paid services and no API keys. People and emails are added by hand in the app.
 */

var SCOUT_SHEET_ID = '14643kPh4A2IzZJQFfs0aUTX-PpXEUMMeARqNWIN7gSs';
var IMPORT_MAX_MS = 270000; // stay clear of the 6-minute limit

function runDailyImport() {
  try { runImport_('daily'); } catch (e) { console.error('daily import: ' + e); }
}

// ---------- helpers ----------

function toTime_(v) {
  if (v instanceof Date) return v.getTime();
  var t = new Date(String(v)).getTime();
  return isNaN(t) ? Infinity : t;
}

function withScriptLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try { CACHE_ = {}; return fn(); } finally { lock.releaseLock(); }
}

function decodeEntities_(s) {
  return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, function (m, n) { return String.fromCharCode(Number(n)); }).replace(/\s+/g, ' ').trim();
}

/** What the company says about itself: its homepage meta description, trimmed to a short phrase. */
function siteDescription_(website, domain) {
  try {
    var url = /^https?:\/\//i.test(String(website)) ? String(website).trim() : 'https://' + domain;
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
    if (res.getResponseCode() >= 400) return '';
    var html = res.getContentText().slice(0, 200000);
    var m = /<meta[^>]+(?:name|property)=["'](?:og:)?description["'][^>]*content=["']([^"']+)["']/i.exec(html) ||
      /<meta[^>]+content=["']([^"']+)["'][^>]*(?:name|property)=["'](?:og:)?description["']/i.exec(html);
    var d = m ? decodeEntities_(m[1]) : '';
    if (d.length < 25) return '';
    if (d.length > 110) d = d.slice(0, 110).replace(/\s+\S*$/, '');
    return d.replace(/[.,;:\s]+$/, '');
  } catch (e) { return ''; }
}

// ---------- starter lines ----------

var GENERAL_LINES = [
  "I've been following what {company} is building, and it's the kind of work I'd love to be part of.",
  '{company} stood out to me as a team I would really like to work with.',
  "I'd love to bring a designer's eye to what {company} is building.",
  'The problems {company} is working on are exactly the kind I enjoy designing for.'
];

var SECTOR_LINES = [
  { re: /fintech|financ|payment|bank|insur|lending|crypto|wealth|invest/, lines: [
    'Making money feel simple and trustworthy is a design problem I care about, and {company} is working on it.',
    'Financial products earn trust through small details, which is the kind of design work I enjoy at {company}.'] },
  { re: /health|medic|clinic|bio|care|pharma|wellness|fitness/, lines: [
    'Health products need to feel clear and calm, and that is the kind of design I want to do at {company}.',
    'Good design makes health easier to understand, which is what draws me to {company}.'] },
  { re: /\bai\b|\bml\b|machine learning|llm|data|analytic/, lines: [
    'AI products only work when the interface makes them understandable, which is where I think I can help {company}.',
    'Turning complex data and models into something people can use is the part of design I enjoy most, and {company} is doing that.'] },
  { re: /saas|b2b|enterprise|software|developer|dev tool|platform|cloud|api|security|infra/, lines: [
    'Complex tools that feel simple to use are what I enjoy designing, and {company} looks like it is in that business.',
    'Making powerful software feel easy is a design challenge I would love to take on at {company}.'] },
  { re: /e-?commerce|retail|consumer|marketplace|fashion|food|travel|d2c|shopping/, lines: [
    'Small details in the buying experience make a big difference, and I would love to work on them at {company}.',
    'Great consumer products feel effortless, which is the standard I like to design to and what I see in {company}.'] },
  { re: /edtech|education|learning|school|course|tutor/, lines: [
    'Helping people learn through good design is something I care about, and {company} is working on exactly that.',
    'Learning products succeed when they are clear and encouraging, which is the design work I would love to do at {company}.'] },
  { re: /gaming|game|media|entertain|music|video|creator|social|community/, lines: [
    'Products people enjoy spending time in are the ones I most like designing, and {company} seems to be building one.',
    'Craft and delight matter a lot in what {company} does, and that is where I like to work.'] },
  { re: /logistic|supply|mobility|transport|automotive|\bev\b|climate|energy|sustain|agri/, lines: [
    'Design that makes real-world systems easier to use is what I enjoy most, and {company} works in that space.',
    'The work {company} is doing has real impact, and I would love to help make it easier to use.'] },
  { re: /\bhr\b|recruit|talent|workplace|productivity|collab|people/, lines: [
    'Tools for how people work should feel effortless, and that is the design problem I would love to work on at {company}.',
    'Helping teams work better together is a space I find interesting, and {company} is right in it.'] }
];

function hash_(s) {
  var h = 0;
  for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 100003;
  return h;
}

/** Up to four starter lines: one from the website, up to two for the industry, then general ones. */
function buildLines_(company, sector, description) {
  var out = [];
  var fill = function (t) { return t.replace(/\{company\}/g, company); };
  if (description) out.push('What ' + company + ' says it does, "' + description + '", is exactly the kind of problem I like working on.');
  var s = String(sector || '').toLowerCase();
  SECTOR_LINES.some(function (g) {
    if (!g.re.test(s)) return false;
    g.lines.slice(0, 2).forEach(function (t) { out.push(fill(t)); });
    return true;
  });
  var start = hash_(company) % GENERAL_LINES.length;
  for (var i = 0; i < GENERAL_LINES.length && out.length < 4; i++) {
    var line = fill(GENERAL_LINES[(start + i) % GENERAL_LINES.length]);
    if (out.indexOf(line) < 0) out.push(line);
  }
  return out.slice(0, 4);
}

// ---------- Scout ----------

function readScout_() {
  var ss = SpreadsheetApp.openById(SCOUT_SHEET_ID);
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    var values = sheets[i].getDataRange().getValues();
    if (!values.length) continue;
    var head = values[0].map(function (h) { return String(h).trim().toLowerCase(); });
    if (head.indexOf('company') < 0 || head.indexOf('status') < 0 || head.indexOf('website') < 0) continue;
    return values.slice(1).map(function (row, n) {
      var o = { _n: n };
      head.forEach(function (h, c) { if (h) o[h] = row[c]; });
      return o;
    });
  }
  throw new Error('Could not find the Scout table (needs company, status and website columns).');
}

// ---------- saving ----------

/** Creates the company page and its starter lines. Returns the number of lines, or -1 if the domain already exists. */
function saveImported_(row, description) {
  return withScriptLock_(function () {
    var dup = getAll_('Companies').some(function (c) { return cleanDomain_(c.domain) === row._domain || cleanDomain_(c.website) === row._domain; });
    if (dup) return -1;
    var name = String(row.company).trim();
    var notes = [];
    if (row.city) notes.push('City: ' + row.city);
    if (row.sector) notes.push('Sector: ' + row.sector);
    if (row.why_fit) notes.push('Why fit: ' + row.why_fit);
    if (row.careers_url) notes.push('Careers: ' + row.careers_url);
    var company = insert_('Companies', {
      name: name, industry: String(row.sector || ''), domain: row._domain, website: String(row.website || ''),
      opening_title: '', opening_url: '', pitch_page_url: '', email_pattern: '',
      notes: notes.join('\n'), copy_ids: '', followup_copy_ids: '', batch_size: 4, followup_after_days: null, max_followups: null,
      status: 'active', created_at: nowIso_(), replied_at: '', replied_by: '', source: 'scout'
    });
    var lines = buildLines_(name, row.sector, description);
    lines.forEach(function (t) { insert_('Lines', { company_id: company.id, text: t }); });
    return lines.length;
  });
}

// ---------- the run ----------

function runImport_(trigger) {
  var userLock = LockService.getUserLock();
  if (!userLock.tryLock(5000)) throw new Error('An import is already running. Try again in a few minutes.');
  var started = Date.now();
  var log = { imported: [], skipped: {}, lines: 0, waiting: 0, errors: [] };
  try {
    CACHE_ = {};
    var S = settings_();
    var existing = {};
    getAll_('Companies').forEach(function (c) {
      var a = cleanDomain_(c.domain), b = cleanDomain_(c.website);
      if (a) existing[a] = true;
      if (b) existing[b] = true;
    });

    var skip = { 'applied': 0, 'no website': 0, 'already in Companies': 0, 'duplicate in Scout': 0 };
    var eligible = [], seen = {};
    readScout_().forEach(function (r) {
      if (String(r.status).trim().toLowerCase() !== 'approved') return;
      if (/applied/i.test(String(r.history || ''))) { skip['applied']++; return; }
      var domain = cleanDomain_(r.website);
      if (!String(r.company || '').trim() || !domain) { skip['no website']++; return; }
      if (existing[domain]) { skip['already in Companies']++; return; }
      if (seen[domain]) { skip['duplicate in Scout']++; return; }
      seen[domain] = true;
      r._domain = domain;
      r._t = toTime_(r.added_on);
      eligible.push(r);
    });
    eligible.sort(function (a, b) { return a._t === b._t ? a._n - b._n : (a._t < b._t ? -1 : 1); });
    Object.keys(skip).forEach(function (k) { if (skip[k]) log.skipped[k] = skip[k]; });

    var batch = eligible.slice(0, S.import_per_day);
    log.waiting = eligible.length - batch.length;
    for (var i = 0; i < batch.length; i++) {
      if (Date.now() - started > IMPORT_MAX_MS) { log.waiting += batch.length - i; break; }
      var row = batch[i];
      try {
        var n = saveImported_(row, siteDescription_(row.website, row._domain));
        if (n < 0) { log.skipped['already in Companies'] = (log.skipped['already in Companies'] || 0) + 1; continue; }
        log.imported.push(String(row.company).trim());
        log.lines += n;
      } catch (e) {
        log.errors.push(String(row.company) + ': ' + (e.message || e));
      }
    }
  } catch (e) {
    log.errors.push(String(e.message || e));
  } finally {
    userLock.releaseLock();
  }

  var skippedText = Object.keys(log.skipped).map(function (k) { return k + ': ' + log.skipped[k]; });
  if (log.waiting) skippedText.push('waiting for a later run: ' + log.waiting);
  return withScriptLock_(function () {
    return stripRow_(insert_('ImportLog', {
      run_at: nowIso_(), trigger: trigger, imported: log.imported.length, imported_names: log.imported.join(', '),
      skipped: skippedText.join(', '), lines_added: log.lines, errors: log.errors.join(' | ')
    }));
  });
}
/**
 * Tracking.gs — open and click events posted by the Netlify functions (/o/:id.gif, /r/:id/:key).
 * Opens are approximate: anything within 2 minutes of sending, or from a known scanner, is marked likely_auto.
 */

var AUTO_UA_ = /bot|crawl|spider|scan|prefetch|preview|barracuda|proofpoint|mimecast|symantec|trend\s?micro|mcafee|safelinks|forcepoint|headless|python|curl|wget|go-http|node-fetch|java\/|slack|facebookexternalhit|twitter|whatsapp|skype/i;

function fallbackUrl_() {
  var l = where_('Links', function (x) { return x.scope === 'global' && x.is_primary && x.url; })[0];
  return l ? l.url : 'https://sehaznagpal.vercel.app';
}

/** payload: { send_id, type: 'open'|'click', link_key, user_agent }. Returns { url } for clicks. */
function recordEvent_(p) {
  var type = p.type === 'click' ? 'click' : 'open';
  var send = byId_('SendLog', String(p.send_id || ''));
  var url = '';
  if (type === 'click') {
    url = fallbackUrl_();
    if (send) {
      var key = String(p.link_key || '');
      var links = linkMap_(send.company_id, send.contact_id);
      if (links[key] && links[key].url) url = links[key].url;
    }
  }
  if (!send || send.result === 'error') return { url: url };
  var now = new Date();
  var ua = String(p.user_agent || '').slice(0, 300);
  var sentMs = new Date(send.sent_at).getTime();
  var auto = type === 'open' && (!ua || AUTO_UA_.test(ua) || (sentMs && now.getTime() - sentMs < 120000));
  var copyBatch = send.batch_id;
  insert_('Events', {
    send_id: send.id, contact_id: send.contact_id, company_id: send.company_id, batch_id: copyBatch,
    copy_id: send.copy_id, type: type, link_key: type === 'click' ? String(p.link_key || '') : '',
    at: isoFromDate_(now), user_agent: ua, likely_auto: auto
  });
  return { url: url };
}
/**
 * Recover.gs — one-off: re-queue today's follow-ups that went to the owner's own address (the GmailThread.reply() bug).
 * Run `recoverFollowups` once from the Apps Script editor. It also asks for the Gmail service permission.
 */

function recoverFollowups() {
  var profile = Gmail.Users.getProfile('me'); // triggers the authorisation prompt for the Gmail service
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  var summary;
  try { summary = recoverFollowups_(String(profile.emailAddress || '').toLowerCase()); }
  finally { lock.releaseLock(); }
  Logger.log(summary);
  return summary;
}

function recoverFollowups_(me) {
  CACHE_ = {};
  var today = dateOf_(nowIso_());
  var bad = where_('SendLog', function (r) {
    return r.result === 'ok' && /^followup/.test(r.type) && dateOf_(r.sent_at) === today && (!r.to || String(r.to).toLowerCase() === me);
  });
  var byContact = {};
  bad.forEach(function (r) { (byContact[r.contact_id] = byContact[r.contact_id] || []).push(r); });

  var skipped = 0, requeue = {}; // company id -> [contact ids]
  Object.keys(byContact).forEach(function (cid) {
    var rows = byContact[cid];
    var c = byId_('Contacts', cid);
    var company = c ? byId_('Companies', c.company_id) : null;
    if (!c || !company || String(c.email).toLowerCase() === me || !c.email) { skipped++; return; }
    if (c.replied_at || company.status === 'replied' || company.status === 'paused' || company.status === 'done' ||
        (c.status !== 'sent' && c.status !== 'followed_up')) { skipped++; return; }

    // earlier sends that did go out, to restore last_sent_at
    var badIds = {};
    rows.forEach(function (r) { badIds[r.id] = true; });
    var earlier = where_('SendLog', function (r) { return r.contact_id === cid && r.result === 'ok' && !badIds[r.id]; })
      .map(function (r) { return r.sent_at; }).sort();
    var n = Math.max(0, (c.followups_sent || 0) - rows.length);
    cancelFollowups_(c);
    update_('Contacts', cid, {
      followups_sent: n, status: n > 0 ? 'followed_up' : 'sent',
      last_sent_at: earlier.length ? earlier[earlier.length - 1] : c.first_sent_at
    });
    rows.forEach(function (r) {
      update_('SendLog', r.id, { result: 'error', error: 'Delivered to your own address by mistake. Re-queued.', to: r.to || me });
    });
    (requeue[company.id] = requeue[company.id] || []).push(cid);
  });

  var now = nowIso_(), count = 0;
  Object.keys(requeue).forEach(function (companyId) {
    var ids = requeue[companyId];
    var batch = insert_('Batches', { company_id: companyId, type: 'followup', scheduled_at: now, status: 'planned', contact_ids: ids.join(','), sent_at: '', created_at: now });
    ids.forEach(function (id) { update_('Contacts', id, { batch_id: batch.id }); });
    count += ids.length;
  });
  return 'Re-queued ' + count + ' follow-up(s) in ' + Object.keys(requeue).length + ' batch(es), due on the next 10-minute run. Skipped ' + skipped + ' (replied, paused, or not found).';
}
/**
 * Api.gs — doPost router + token check, plus setup().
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
  if (followup) ids = c.followup_override_id ? [c.followup_override_id] : csv_(company.followup_copy_ids);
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

var COMPANY_FIELDS = ['name', 'industry', 'domain', 'website', 'opening_title', 'opening_url', 'pitch_page_url', 'email_pattern', 'notes', 'copy_ids', 'followup_copy_ids', 'batch_size', 'followup_after_days', 'max_followups', 'status'];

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
      status: 'active', created_at: nowIso_(), replied_at: '', replied_by: ''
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
        type: patch.type === 'company' ? 'company' : 'person'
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
  planBatches: { fn: function (p) { return planBatches_(p.company_ids || [], p.start, p.time, p.spacing, !!p.dry_run); }, write: true },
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
  var have = {};
  getAll_('Settings').forEach(function (r) { have[r.key] = true; });
  Object.keys(DEFAULT_SETTINGS).forEach(function (k) { if (!have[k]) saveSetting_(k, DEFAULT_SETTINGS[k]); });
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
  console.log('Setup complete. Trigger installed (every 10 minutes). Existing data was kept.');
}
