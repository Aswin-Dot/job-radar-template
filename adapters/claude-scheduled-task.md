# Prompt for a scheduled Claude task (Claude Code / claude.ai scheduled tasks)

Schedule it for Monday and Thursday mornings. The session needs push access to the data repo.

```
Twice-weekly refresh of my job-hunt tracker in the GitHub repo <OWNER>/<REPO> (branch main).
1. Attach and clone the repo, then read AGENT.md in full and follow task B ("Scheduled refresh") exactly.
2. Start with data/feed.json (live posts the job scout already filtered; research status "new" first), then
   search for more. Add any Greenhouse/Lever/Ashby/Workable board you find to data/sources.json.
   New open roles go to data/candidates.json, never straight into the pipeline. After each push run
   `node scripts/await-guard.js`; the link guard adds live posts to the pipeline and rejects dead ones.
3. Keep researching in rounds until profile.batch's target is met or maxRounds is reached; don't stop after one round.
   Never relax a rule to hit the target. Run `node scripts/validate.js --fix` and fix every error before each commit.
4. Never change existing entries in data/tracking.json. Never contact anyone or apply anywhere.
5. Finish with the report from AGENT.md task B step 9.
```
