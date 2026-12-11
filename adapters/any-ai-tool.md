# Using Job Radar with other AI tools

The repo is the interface. Any tool that can read and write files in a git repo (or that you can paste files into)
can maintain it. Paste one of these prompts.

## Tools with repo access (Cursor, Claude Code, Codex, Copilot agent, Gemini CLI, Aider)

```
Open this repo and read AGENT.md. Then do task B (scheduled refresh) / task A for <company or job link>.
Run `node scripts/validate.js --fix` before committing. Don't touch existing entries in data/tracking.json.
New open roles go in data/candidates.json; after pushing, run `node scripts/await-guard.js` to see which passed.
```

## Chat tools without repo access (ChatGPT, Gemini, Claude chat with web search)

```
I'm attaching AGENT.md, data/profile.json, data/pipeline.json and data/parked.json from my job-hunt tracker.
Follow AGENT.md task A for: <company or job link>.
Return ONLY the new or changed JSON entries: open roles for data/candidates.json, leads for pipeline.json, rejects
for parked.json. Verify every link you include actually loads.
```

Then paste the returned entries into the files and run `node scripts/validate.js --fix`, or ask the tool to open a
pull request if it can.

## Your own script or another agent framework

`lib/core.js` exports `score`, `validate`, `normalize` and `followUpsDue`, so a script can load the JSON, add entries
and check its work the same way the app does:

```js
const core = require('./lib/core.js');
const db = { pipeline: require('./data/pipeline.json'), parked: require('./data/parked.json'),
  tracking: require('./data/tracking.json'), skills: require('./data/skills.json') };
console.log(core.validate(db));
```
