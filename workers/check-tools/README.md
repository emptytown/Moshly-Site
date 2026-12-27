# moshly-check-tools

Cron Worker (minutes 7 and 37 of every hour) that opens Moshly and every tool and emails the
owner when something stops answering, when the list changes and when everything is back.
It replaced a scheduled GitHub Action that GitHub never started.

- The email leaves through `POST /api/internal/alert` on moshly.io, with the site's Resend key. So **nobody is
  told while moshly.io itself is down**. To cover that, give the Worker its own `RESEND_API_KEY`: it then sends directly.
- It sees a tool that is down, not single errors inside a tool.
- New tool: add it to `CHECKS` in `src/index.js` and deploy.

## Deploy
Merging does not deploy it. From this folder:
```bash
npx wrangler deploy                      # creates the STATE namespace the first time
npx wrangler secret put ALERT_SECRET     # same value as in KV AUTH_KV: `alertsecret:<secret>` = who gets the alerts
# Optional, to be told also when moshly.io is down:
npx wrangler secret put RESEND_API_KEY   # "Sending access" key
npx wrangler secret put ALERT_TO         # who gets the alerts
```

## Tests
`npm test`
