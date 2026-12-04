// Helpers for the editors and previews. Variables are replaced only by apps-script/Render.gs (renderEmail).
import type { Data } from '../types';

export const VARIABLES = [
  'first_name',
  'name',
  'role',
  'company',
  'line',
  'opening_title',
  'opening_url',
  'pitch_page_url',
  'portfolio_url',
  'sender_name',
] as const;

export type Level = 'global' | 'company' | 'contact';
export interface Resolved {
  key: string;
  label: string;
  url: string;
  level: Level;
  auto_words: string[];
}
export type LinkMap = Record<string, Resolved>;

const words = (s: string) =>
  String(s || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

export const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** Links visible to a contact: global, then company, then person (later levels win on the same key). */
export const resolveLinks = (d: Pick<Data, 'links'>, companyId?: string, contactId?: string): LinkMap => {
  const map: LinkMap = {};
  const put = (l: Data['links'][number], level: Level) => {
    if (l.key) map[l.key] = { key: l.key, label: l.label, url: l.url, level, auto_words: words(l.auto_words) };
  };
  d.links.filter((l) => l.scope === 'global').forEach((l) => put(l, 'global'));
  if (companyId)
    d.links.filter((l) => l.scope === 'company' && l.company_id === companyId).forEach((l) => put(l, 'company'));
  if (contactId)
    d.links.filter((l) => l.scope === 'contact' && l.contact_id === contactId).forEach((l) => put(l, 'contact'));
  return map;
};

export const iframeDoc = (html: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light"><base target="_blank"></head><body style="margin:0;padding:20px">${html}</body></html>`;
