# First-time setup: let an AI fill in your profile

Run this once, right after you create your copy of the repo. It works in Claude (with the repo attached), Claude
Code, Cursor, Codex or any tool that can edit files in your repo. Paste the prompt below.

```
Set up my Job Radar repo (<OWNER>/<REPO>, branch main) for me.
1. Read AGENT.md and data/profile.json. Every field marked "EDIT ME" needs a real value.
2. Interview me, a few questions at a time, until you can fill in every field: where I live and can legally work,
   my target titles, main stack, what I want from the next role, deal-breakers, rates (floor / standard / lead,
   hourly and yearly, plus my local full-time band), proof points with numbers, portfolio link, the markets to
   search, and the batch mix.
3. Fill profile.matching from my answers:
   - roleLabel: a short name for my target (e.g. "mobile / React Native", "data engineering").
   - roleKeywords: words that MUST appear in a job title for it to count (lowercase). Show me the list and a few
     example titles that would pass and fail before saving.
   - locationTiers: rename the six tiers for my country and city, best to worst, keep scores and tones.
   - payTiers: five labels, best to worst, ending with "Unknown" and "Below floor".
   - broadTitleKeywords and stackKeywords: wider titles that also count when the post lists my stack (e.g.
     "full stack", "product engineer" with "react native"). Leave broadTitleKeywords empty to count only roleKeywords.
   - scout: regexes for my country/region, my city and other cities in my country; my local-currency pay floor per
     year; titles of other stacks to drop; and the search terms for job boards. Show me example locations that
     would pass and fail.
   - profile.seniority: which levels count (e.g. senior and mid-level, never junior).
4. Rewrite data/playbook.json for me: rate tiers with my numbers, channels that fit my field, and message
   templates that use my proof points. Keep the same JSON shape.
5. Run `node scripts/validate.js --fix`, fix every error, then commit "Set up my profile" and push to main.
Ask me rather than guess. Never invent proof points.
```

After this, set up the twice-weekly research run with `adapters/claude-scheduled-task.md`.
