# Outreach

A personal cold-email tool for job hunting: add companies, write once, send in small batches from your own Gmail, and stop as soon as someone replies.

**Built by:** [Sehaz Nagpal](https://sehaznagpal.vercel.app)

![The Outreach dashboard with demo data: next batch, weekly goal, activity grid and a funnel from sent to replied](docs/screenshot.png)

## Why I built it
I was sending job outreach by hand and wanted it to be consistent and personal without paying for a sales tool.

## What it does
- Keeps a page per company, with people, shared inboxes, notes and personal lines.
- Sends in small, scheduled batches from your own Gmail, with follow-ups in the same thread.
- Lets you use shared email copies, or write a custom one for a single company.
- Stops outreach to a whole company when anyone there replies.
- Shows what was sent, opened (approximate), clicked and replied to.

![A company page with demo people, chosen email copies and personal lines](docs/company-page.png)

## Design decisions
- **One reply stops the whole company:** nobody gets chased after a colleague has already answered. The trade-off is that you resume by hand if the reply was a dead end.
- **A broken email never sends:** if a variable is empty or unknown, the email is held and the app says what is missing. A held email is better than "Hi {{first_name}}".
- **The personal line is optional:** copies are written to work without it, so personalising never blocks sending.
- **A Google Sheet is the database:** it is free and readable, at the cost of speed. The interface updates first and confirms afterwards.

## How it works

```
┌──────────────────────────┐      POST (JSON as text/plain)     ┌───────────────────────────┐
│  web/  (Vite + React)    │  ───────────────────────────────▶  │  apps-script/             │
│  hosted on Netlify       │  ◀───────────────────────────────  │  Gmail sending, triggers  │
│  open and click functions│ ───────────── events ────────────▶ │  reply detection          │
└──────────────────────────┘                                    └─────────────┬─────────────┘
                                                                              │
                                                                ┌─────────────▼─────────────┐
                                                                │  Google Sheet = database  │
                                                                └───────────────────────────┘
```

## What I'd measure
Reply rate per email copy, which the Content page shows once a copy has 20 sends. Opens are only approximate.

## What I'd do differently
Test real sending earlier. Follow-ups once went to my own address, which a short live run would have caught.

## Built with
React, TypeScript, Vite, Google Apps Script, Gmail, Google Sheets and Netlify Functions. Built with Claude Code from a written spec: [`SPEC.md`](SPEC.md) describes the product and [`CLAUDE.md`](CLAUDE.md) holds the rules the AI worked to.

## Run it yourself
You need your own Google account, Sheet and Netlify site. Follow [`docs/SETUP.md`](docs/SETUP.md).

```bash
cd web
npm install
npm run dev
```
