# Job Radar

A job-hunt tracker you own. An AI researches live job posts and freshly funded startups for you twice a week, a
GitHub Action throws out dead job links, and a small web app shows the list and tracks your outreach.

- **Your data** is plain JSON in your own private GitHub repo (`data/`).
- **The app** (`app/`) is a static page with no server and no analytics. It reads your repo with your own token,
  which never leaves your browser.
- **The research** is done by any AI agent that follows `AGENT.md` (Claude scheduled tasks, Claude Code, Cursor,
  ChatGPT…). `data/profile.json` holds every rule, so nothing in the code is specific to one person.

```
data/          profile · pipeline · candidates · parked · skills · playbook (agent)   tracking (you)
lib/core.js    scoring, enums, validation (shared by app, scripts, agents)
app/           the web app
scripts/       validate.js · link-guard.js · await-guard.js · build-site.js
AGENT.md       the contract every AI agent follows
adapters/      ready-made prompts: setup-profile, claude-scheduled-task, any-ai-tool
```

## Set up (about 20 minutes)

1. **Make your copy.** Click **Use this template → Create a new repository**. Owner: your personal account.
   Name: `job-radar`. Visibility: **Private**.
2. **Fill in your profile.** Every `EDIT ME` in `data/profile.json` needs a real value. Easiest: open
   `adapters/setup-profile.md` and paste its prompt into an AI that can edit your repo; it interviews you and fills
   in the profile, your target-role keywords, location and pay tiers, and your message templates. Agents refuse to
   research until the name is filled in.
3. **Make a token for the app.** GitHub → Settings → Developer settings → Personal access tokens → Fine-grained
   tokens → Generate. Repository access: *only* your `job-radar`. Permissions: *Contents: Read and write*. Set an
   expiry (90 days is fine).
4. **Open the app** — pick one:
   - Use a hosted copy someone shared with you: open it, click **Connect**, enter your GitHub username, `job-radar`
     and your token. The page is static: your token is stored only in your browser and the app talks only to
     `api.github.com`, so the person hosting it never sees your token or data.
   - Host your own (free): Cloudflare → Workers & Pages → Create → import your repo. The committed `wrangler.jsonc`
     builds with `node scripts/build-site.js` and uploads only `site/` (app + lib, never `data/`). After it
     deploys, check that `<your-site>/data/pipeline.json` is a 404.
   - Locally: `npm run serve`, then open <http://localhost:4321/app/>.
5. **Turn on the research run.** In Claude, connect GitHub, then create a scheduled task for Monday and Thursday
   mornings with the prompt in `adapters/claude-scheduled-task.md` (replace `<OWNER>/<REPO>`). Other AI tools:
   `adapters/any-ai-tool.md`.
6. **Check the link guard.** Repo → Actions: `link-guard` runs on every push to `data/` and daily. If it fails to
   push, go to Settings → Actions → General → Workflow permissions and choose **Read and write permissions**.

## Use it

- **Pipeline:** best fit first. Click a company for the contact, route in, opening angle, sources and the score
  breakdown. Set status and follow-up date inline; marking "Contacted" adds a follow-up 7 days out.
- **Follow-ups:** what's due today, plus every active conversation.
- **Skills:** what's worth sharpening for your path, with job-post evidence.
- **Playbook:** channels to work, your rate tiers and message templates (one-click copy).
- **Profile:** who the tool works for. Edit `data/profile.json` to change any rule.

## Ownership rules

You own `data/tracking.json` (status, follow-ups, notes). Agents own everything else and may only *add* an entry to
`tracking.json` for a new company. The app writes nothing but `tracking.json`. New job posts go into
`data/candidates.json` first; the link guard opens each one from GitHub's servers and only live posts reach your
pipeline.

## Privacy

Keep your repo private. Treat the token like a password: limit it to this repo and give it an expiry. Agents follow
`AGENT.md`: public professional information only, and they never contact anyone or apply anywhere for you.
