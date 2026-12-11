# Job Radar

This repo is a job-hunt tracker. Before changing anything in `data/`, read `AGENT.md` and follow it exactly:
profile first, working links only, the role and admission rules, never edit existing entries in
`data/tracking.json`, and run `node scripts/validate.js --fix` before every commit. Push to `main`; the app reads
data straight from the repo, so no deploy is needed for data changes. If you host the app on Cloudflare via
`wrangler.jsonc`, it uploads only `site/` and never `data/`. Never change that config to serve the repo root.
