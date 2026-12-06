/**
 * Render.gs: template + contact + company → final email (subject, HTML, plain).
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

/** The one project link whose topics appear in the company's industry or notes (first match), or null. Never for follow-ups. */
function psLinkFor_(company, links) {
  if (!company || !company.id) return null;
  var hay = (String(company.industry || '') + ' ' + String(company.notes || '')).toLowerCase();
  var hit = where_('Links', function (l) {
    if (!l.key || !l.ps_line || !csv_(l.topics).length) return false;
    if (!(l.scope === 'global' || (l.scope === 'company' && l.company_id === company.id))) return false;
    return links[l.key] && links[l.key].url;
  }).filter(function (l) {
    return csv_(l.topics).some(function (t) { return hay.indexOf(t.toLowerCase()) >= 0; });
  })[0];
  return hit || null;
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
  var psLink = opts.noSubject ? null : psLinkFor_(company, links);
  var psTpl = psLink ? normalizeVars_(psLink.ps_line) : '';
  var all = (opts.noSubject ? '' : subjectTpl) + '\n' + bodyTpl + '\n' + sigTpl + '\n' + psTpl;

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
  var psBody = '';
  if (psLink) {
    var psUsed = {};
    psBody = resolveLinkTokens_(fill_(psTpl, vars, true, keep), links, psUsed, href);
    if (!psUsed[psLink.key]) {
      var one = {};
      var pl = links[psLink.key];
      one[psLink.key] = { key: pl.key, label: pl.label, url: pl.url, auto_words: pl.auto_words.length ? pl.auto_words : [pl.label], track_clicks: pl.track_clicks, level: pl.level };
      psBody = autoLink_(psBody, one, psUsed, href);
    }
    if (!psUsed[psLink.key]) psBody += ' <a href="' + escHtml_(href(psLink.key, pl)) + '">' + escHtml_(pl.label) + '</a>';
    Object.keys(psUsed).forEach(function (k) { used[k] = psUsed[k]; });
  }

  // anything still looking like a placeholder in the visible text blocks the send
  var visible = function (h) { return h.replace(/<mark>[\s\S]*?<\/mark>/g, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' '); };
  var stray = strayRe_();
  var wrapped = /[{\[]\s*\{\{\w+\}\}[}\]]*|\{\{\w+\}\}\s*[}\]]+/g; // e.g. {[role]}: extra braces around a variable
  [opts.noSubject ? '' : subjectTpl, visible(bodyTpl), visible(sigTpl)].forEach(function (t) {
    (t.match(wrapped) || []).forEach(function (x) { addMissing('stray:' + x.trim()); });
  });
  [opts.noSubject ? '' : subject, visible(body), visible(sigBody), visible(psBody)].forEach(function (t) {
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
    psBody = mark(psBody);
    // the subject is shown as plain text, so unresolved variables stay written out
    subject = subjectTpl.replace(/\{\{(\w+)\}\}/g, function (m, v) { return vars[v] || v === 'line' ? (vars[v] || '') : m; })
      .replace(/\{\{link:([\w-]+)\}\}/g, linkLabel);
  }
  subject = subject.replace(/^\s*subject:\s*/i, '');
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
  if (psBody) parts.push('<div style="margin-top:16px">' + psBody + '</div>');
  var inner = parts.join('\n');
  if (opts.banner) inner = '<div style="margin-bottom:16px;padding:8px 12px;border:1px solid #999;font-size:12px">' + escHtml_(opts.banner) + '</div>' + inner;

  var html = '<div style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5">' + inner + '</div>';
  if (track) html += '<img src="' + S.site_url + '/o/' + opts.sendId + '.gif" width="1" height="1" alt="" style="display:block;border:0">';
  var plain = (opts.banner ? opts.banner + '\n\n' : '') + htmlToPlain_(body);
  if (sigRendered) plain += '\n\n' + htmlToPlain_(sigRendered);
  if (psBody) plain += '\n\n' + htmlToPlain_(psBody);
  var linksUsed = Object.keys(used).map(function (k) {
    return { key: k, label: used[k].label, url: used[k].url, level: used[k].level };
  });
  return { subject: subject, html: html, plain: plain, missing: missing, links_used: linksUsed };
}

/** The follow-up copies in order: the company's own list, else every live follow-up copy sorted by name. */
function followupCopies_(company) {
  var own = csv_(company.followup_copy_ids).map(function (id) { return byId_('Copies', id); }).filter(Boolean);
  if (own.length) return own;
  return where_('Copies', function (c) { return c.kind === 'followup' && !c.archived; })
    .sort(function (a, b) { return String(a.name).toLowerCase() < String(b.name).toLowerCase() ? -1 : 1; });
}

/** Pick the copy a contact should be rendered with. The nth follow-up uses the nth follow-up copy (the last one is reused). */
function copyFor_(contact, company, kind) {
  var id = kind === 'followup' ? contact.followup_override_id : (contact.assigned_copy_id || contact.copy_override_id);
  if (id) { var c = byId_('Copies', id); if (c) return c; }
  if (kind === 'followup') {
    var list = followupCopies_(company);
    return list.length ? list[Math.min(contact.followups_sent || 0, list.length - 1)] : null;
  }
  var ids = csv_(company.copy_ids);
  if (ids.length) {
    var pick = byId_('Copies', ids[Math.floor(Math.random() * ids.length)]);
    if (pick) return pick;
  }
  return null;
}
