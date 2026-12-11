# Job Radar

A job-hunt tracker you own. A GitHub Action pulls fresh job posts for your role from job sites every morning, an AI
researches the best of them (and freshly funded startups) twice a week, another Action throws out dead job links,
and a small web app shows the list and tracks your outreach.

- **Your data** is plain JSON in your own private GitHub repo (`data/`).
- **The app** (`app/`) is a static page with no server and no analytics. It reads your repo with your own token,
  which never leaves your browser.
- **The research** is done by any AI agent that follows `AGENT.md` (Claude scheduled tasks, Claude Code, Cursor,
  ChatGPT…). `data/profile.json` holds every rule, so nothing in the code is specific to one person.

```
data/          profile · pipeline · candidates · parked · skills · playbook · sources (agent)   tracking (you)
               feed.json + scout-log.txt (written by the job scout)
lib/core.js    scoring, enums, validation (shared by app, scripts, agents)
app/           the web app
scripts/       validate.js · job-scout.js · link-guard.js · await-guard.js · build-site.js
AGENT.md       the contract every AI agent follows
adapters/      ready-made prompts: setup-profile, claude-scheduled-task, any-ai-tool
```

## What you need

- A GitHub account (free).
- A Claude plan that includes scheduled tasks, with GitHub connected in Claude. Any other AI tool that can edit a
  git repo also works; see `adapters/any-ai-tool.md`.
- About 20 minutes. No coding.

## What is shared and what stays private

Only the code and prompts in this template are public. Your profile, job list and outreach notes live in your own
private repo.

| Piece | Where it lives | Who can see it |
| --- | --- | --- |
| This template (code, `AGENT.md`, prompts, blank profile) | `Aswin-Dot/job-radar-template` | Public |
| Your data (profile, pipeline, tracking) | Your own private repo, made from this template | Only you |
| The web app | The shared copy at <https://job-radar.aswincse10.workers.dev>, or your own | A static page that holds no data |
| Your GitHub token | Your browser only | Only you; the app sends it only to `api.github.com` |
| Research runs | A Claude scheduled task on your own account | Only you |
| Dead-link checks | GitHub Actions in your repo (`link-guard`, `validate`) | Only you |

Everything person-specific (which job titles count, location tiers, pay tiers) lives in `data/profile.json` under
`matching`, so you never edit code to retarget the tool.

## Set up

1. **Make your copy.** Click **Use this template → Create a new repository**. Owner: your personal account.
   Name: `job-radar`. Visibility: **Private**.
2. **Fill in your profile.** Every `EDIT ME` in `data/profile.json` needs a real value. Easiest: in Claude, attach
   your new repo and paste the prompt from `adapters/setup-profile.md`. Claude interviews you and fills in your
   target titles, the job-title keywords a post must contain, your location and pay tiers, proof points and message
   templates, then validates and pushes. Agents refuse to research until the name is filled in.
3. **Make a token for the app.** GitHub → Settings → Developer settings → Personal access tokens → Fine-grained
   tokens → Generate. Repository access: *only* your `job-radar`. Permissions: *Contents: Read and write*. Set an
   expiry (90 days is fine).
4. **Open the app** — pick one:
   - **Shared copy:** open <https://job-radar.aswincse10.workers.dev>, click **Connect**, and enter your GitHub
     username, `job-radar` and your token. The page is static: your token is stored only in your browser and the app
     talks only to `api.github.com`, so the person hosting it never sees your token or data.
   - **Host your own (free):** Cloudflare → Workers & Pages → Create → import your repo. The committed
     `wrangler.jsonc` builds with `node scripts/build-site.js` and uploads only `site/` (app + lib, never `data/`).
     After it deploys, check that `<your-site>/data/pipeline.json` is a 404.
   - **Locally:** `npm run serve`, then open <http://localhost:4321/app/>.
5. **Check the link guard.** Repo → Actions: make sure workflows are enabled. `link-guard` runs on every push to
   `data/` and daily. If it ever fails to push, go to Settings → Actions → General → Workflow permissions and choose
   **Read and write permissions**.
6. **Turn on the research run** (next section).

## Turn on the twice-weekly research run

In Claude, with GitHub connected and your repo attached, create a scheduled task for Monday and Thursday mornings.
Paste this prompt and replace `<YOUR-GITHUB-USERNAME>`:

```text
Twice-weekly refresh of my job-hunt tracker in the GitHub repo <YOUR-GITHUB-USERNAME>/job-radar (branch main).
1. Attach and clone the repo, then read AGENT.md in full and follow task B ("Scheduled refresh") exactly.
2. New open roles go to data/candidates.json, never straight into the pipeline. After each push run
   `node scripts/await-guard.js`; the link guard adds live posts to the pipeline and rejects dead ones.
3. Keep researching in rounds until profile.batch's target (10-15 roles added) is met or maxRounds is reached.
   Never relax a rule to hit the target. Run `node scripts/validate.js --fix` and fix every error before each commit.
4. Never change existing entries in data/tracking.json. Never contact anyone or apply anywhere.
5. Finish with the report from AGENT.md task B step 9.
```

Each run researches roles, pushes them to `data/candidates.json`, and waits while the link guard opens every post
from GitHub's servers. Only live posts reach the pipeline you see in the app. Other AI tools (Claude Code, Cursor,
ChatGPT) can do the same job with the prompts in `adapters/any-ai-tool.md`.

## Use it

- **Pipeline:** best fit first. Click a company for the contact, route in, opening angle, sources and the score
  breakdown. Set status and follow-up date inline; marking "Contacted" adds a follow-up 7 days out.
- **Follow-ups:** what's due today, plus every active conversation.
- **Skills:** what's worth sharpening for your path, with job-post evidence.
- **Playbook:** channels to work, your rate tiers and message templates (one-click copy).
- **Profile:** who the tool works for. Edit `data/profile.json` to change any rule.

## Costs and limits

- **GitHub:** free. A private repo and the two Actions fit in the free minutes.
- **App hosting:** free on Cloudflare, or none at all if you use the shared copy.
- **Claude:** you need your own plan with scheduled tasks. A run uses a lot of web search and can hit the
  200-search limit after a single round, so some runs find fewer roles.
- **Shared app:** if its owner changes or removes it, it changes or stops for you too. Host your own copy from your
  repo if you want to be independent.
- **Tokens:** fine-grained tokens expire. When the app says "token invalid or expired", make a new one and click
  Connect again.

## Ownership rules

You own `data/tracking.json` (status, follow-ups, notes). Agents own everything else and may only *add* an entry to
`tracking.json` for a new company. The app writes nothing but `tracking.json`. New job posts go into
`data/candidates.json` first; the link guard opens each one from GitHub's servers and only live posts reach your
pipeline.

## Privacy

Keep your repo private. Treat the token like a password: limit it to this repo and give it an expiry. Agents follow
`AGENT.md`: public professional information only, and they never contact anyone or apply anywhere for you.
