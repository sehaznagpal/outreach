# Setup

One-time setup, about 20 minutes. Test mode is on by default, so nothing goes to a real person until you turn it off in Settings.

## Back end (Google Apps Script)
1. Install clasp and log in:
   ```bash
   npm i -g @google/clasp
   clasp login
   ```
2. Turn on the Apps Script API at https://script.google.com/home/usersettings.
3. Create a blank Google Sheet and copy its ID from the URL.
4. Create the script from the `apps-script/` folder. If asked about `appsscript.json`, accept the overwrite.
   ```bash
   cd apps-script
   clasp create --type standalone --title Outreach
   clasp push
   ```
5. In the Apps Script editor, open Project Settings, then Script Properties, and add:
   | Property | Value |
   |---|---|
   | `SHEET_ID` | the Sheet ID from step 3 |
   | `API_TOKEN` | a long random string, for example from `openssl rand -hex 32` |
   | `SCOUT_SHEET_ID` | optional: the ID of a sheet to import companies from (see `SPEC.md`, section 5.7) |
6. In the editor, pick `setup` in the function menu and press Run, then approve the permissions. It creates the Sheet tabs and installs the triggers.
7. Choose Deploy, New deployment, Web app. Execute as: Me. Who has access: Anyone. Copy the Web App URL.

To update later and keep the same URL:
```bash
clasp push
clasp deploy -i <deploymentId>
```

## Front end (Netlify)
1. Create a Netlify site from your copy of this repo, with base directory `web`, build command `npm run build` and publish directory `dist`.
2. Under Site configuration, Environment variables, add:
   | Variable | Value |
   |---|---|
   | `VITE_API_URL` | the Web App URL |
   | `OUTREACH_API_URL` | the same Web App URL, used by the open and click functions |
   | `OUTREACH_API_TOKEN` | the same value as `API_TOKEN` |
   | `OUTREACH_FALLBACK_URL` | optional: where an unknown tracked link goes. Set it to your own site. |
3. Deploy. Open the site, go to Settings, paste the API token and press Save and connect.
4. In Settings, check that Site address shows your Netlify URL. Tracking needs it.

`OUTREACH_API_URL` is required for tracked links: without it, every tracked link goes to the fallback address.

## Local development
```bash
cd web
cp .env.example .env
npm install
npm run dev
```
Put your Web App URL in `.env`. Other scripts: `npm run build`, `npm run typecheck`, `npm run format`.

## Before sending for real
- In Settings, set a test email. In Content, write your signature. Then use Send test to me on a company page.
- Leave test mode on and mark a few people ready. Batches go to your test address only, so you can check timing.
- The seeded Portfolio link and fallback address point to the author's site. Change them to yours.
- Turn test mode off when you are happy.

## Notes
- Emails go out around the scheduled time, within about ten minutes.
- Test sends are logged in SendLog as `test` and never count toward the daily cap or the stats.
- For email images, put files in `web/public/email/` and paste the full site URL into the copy's Image URL field.
