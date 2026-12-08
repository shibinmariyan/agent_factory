# JARVIS cost note (draft, no live run made)

Date of analysis: 2026-12-09. Nothing was run, changed or committed. Counts are characters unless stated. I counted them myself with a script on `origin/main` of the pack clone (commit 3e8ac9a, 2026-12-09 00:24). Sizes exclude line breaks unless I say bytes.

## 1. What can be measured without a run

### (a) What JARVIS loads at its start

- `skills/enterprise-software-engineering-team/SKILL.md`: 45,389 characters, 45,389 bytes (the file is plain ASCII). It has 144 lines.
- The skill description that the host lists next to the skill: 312 characters (from the file's front matter). The host's own system text is not measured here.
- SKILL.md tells JARVIS to read nothing at its start. The "Before you start" section only checks that the role types exist. Later rules say to read `plan.md` and `decisions.md` when a run folder exists, and `docs/architecture/project-facts.md` and `.docs-cache/versions.txt` when present. Those are reads during the run, not at the start.
- How I decided: JARVIS gets the text of SKILL.md when the skill loads. I counted only what that text itself tells it to read first.
- The run that was measured used the 0.3.0 file (44,369 bytes) in `<workspace>/factory-out/0.3.0/`, not this 0.4.0-pre.1 file. See (d).

### (b) SKILL.md by section

| Section (lines) | Chars | Kind |
|---|---|---|
| Front matter, title, For/Input/Output, orchestrator line (1-15) | 1,302 | whole-run rule |
| Before you start (16-19) | 590 | whole-run rule |
| Rules and "You must never" (20-59) | 5,276 | whole-run rule |
| How you work: sizing bullets (66-76: intake, kinds, size definitions, trivial and light paths, mixed request, skip list) | 3,551 | sizing |
| How you work: bullets that name one stage's inputs or events (part of 82, all of 83, all of 90) | 618 | text of one stage each (GRIOT, VISION, JOCASTA; developers, E.D.I.T.H., KAREN; onboarding) |
| How you work: all other bullets | 7,092 | whole-run rule |
| Organisation rules (106-110) | 124 | whole-run rule |
| Stages 1 (start), 3 (Models), 17 (Commit), 18 (accept, usage) | 2,368 | run-script commands |
| Stage 2 (Branch, git commands) | 616 | whole-run rule |
| Stage onboarding (VISION) | 1,288 | text of stage onboarding |
| Stage requirements (GRIOT) | 1,438 | text of stage requirements |
| Stage design (VISION) | 1,774 | text of stage design |
| Stage db-assessment (JOCASTA) | 1,767 | text of stage db-assessment |
| Stage db-design (JOCASTA) | 1,495 | text of stage db-design |
| Stage db-alignment (VISION) | 1,989 | text of stage db-alignment |
| Stage test-plan (KAREN), with the plan gate | 2,031 | text of stage test-plan |
| Stage backend (H.E.R.B.I.E.) | 1,847 | text of stage backend |
| Stage frontend (FRIDAY) | 1,820 | text of stage frontend |
| Stage infrastructure (D.U.M.-E) | 1,835 | text of stage infrastructure |
| Stage db-review (JOCASTA) | 2,099 | text of stage db-review |
| Stage security-review (E.D.I.T.H.) | 1,602 | text of stage security-review |
| Stage qa (KAREN) | 1,605 | text of stage qa |
| Limits (133-139) | 1,078 | whole-run rule |
| About this skill | 146 | whole-run rule |

The 13 role-stage lines (steps 4 to 16) add up to 22,590 characters. About half of each line is the same sentences repeated: the "optional, tell the user, write notes/skip.md, run skip" sentence is 360 characters in each of the 9 optional stages.

### (c) The one-route light run

Light path (SKILL.md line 73): onboarding on a first run only, test-plan, the one developer, security-review, qa.

- Needed: test-plan 2,031, backend 1,847, security-review 1,602, qa 1,605. Total 7,085. Add onboarding, 1,288, on a first run.
- Not needed: requirements 1,438, design 1,774, db-assessment 1,767, db-design 1,495, db-alignment 1,989, frontend 1,820, infrastructure 1,835, db-review 2,099. Total 14,217 characters. This excludes onboarding.
- Caution: db-alignment and db-review come back if a changed file matches their trigger paths (`docs/database/**`, migrations, `*.sql` and so on). The run script enforces this. The text must still arrive then (see Change 1, risk i).

### (d) Raw records of the 2026-12-08 run, and what is still missing

I found them. They are not in the two repositories.

| What | Where |
|---|---|
| Token table (7 rows and total, same figures as in your brief) | `enterprise-software-engineering-team/README.md` lines 8-20; same text in `agent-factory/packs/enterprise-software-engineering-team/overlay/README.md` and `.agent-factory/repo/README.md` |
| `usage.json`, taken 2026-12-08T05:31:57Z. Total 52,736 out, 2,710,189 cache read, 233,511 cache write, 68 replies, 130 tool calls. JARVIS row: 34 replies, 36 tool calls | `/tmp/agent-factory-test-zjBuW5/.agent-factory/runs/enterprise-software-engineering-team/20261208052512-9343d8/usage.json` |
| Run folder: `run.json`, `plan.md`, `decisions.md`, handoffs, receipts, audit log | same folder |
| JARVIS transcript, 40 replies, model `claude-sonnet-5-5` | `~/.claude/projects/-tmp-agent-factory-test-zjBuW5/cb7d0bcb-88cd-413a-8900-83543143849b.jsonl` |
| Six role transcripts | `~/.claude/projects/-tmp-agent-factory-test-zjBuW5/cb7d0bcb-88cd-413a-8900-83543143849b/subagents/` |

Both locations are temporary (`/tmp`). They were copied on 2026-12-09 to a folder on the owner's machine (run folder and transcripts), outside both repositories. `usage.json`, `run.json`, `models.json` and the audit log are committed beside this note in `raw-2026-12-08/`. The transcripts are not committed: they hold local paths. In the committed `usage.json`, the path of the local workspace is replaced by `<workspace>/`; nothing else in the four files is changed.

Settled from the records after the first draft:
- The run used the pack built in `factory-out/0.3.0`. Every run-script call in the transcript names that folder. The README's "Measured results" section gives the date and not the version, under a status line for 0.4.0-pre.1. The section should name 0.3.0.
- The run did not reach its commit, as the README says. After `usage.json` was taken, JARVIS staged the files and called `git commit` at 05:34:50Z. The hook refused it: "The command hides what it runs". The project's git log holds only its first commit. The transcript's last reply says the work is "staged but not committed".
- I found no other file with JARVIS's 1,994,414 cache-read figure.

What the records give for the baseline (read from the transcript up to 05:31:57Z, by my count):
- JARVIS turns: 34 replies. The average cache read per reply is 1,994,414 / 34 = 58,659 (my division).
- Ordered run-script calls: `start --models sonnet`; `begin onboarding`; `end onboarding`; `status`; `skip` (8 stages); `begin test-plan`; `end test-plan`; one chained `approve plan && begin backend` (not one plain command); `approve plan --by Sam`; `begin backend`; `end backend --begin security-review`; `end security-review --begin qa`; `end qa`; `begin qa`; `end qa`.
- Role starts: 6 (vision, karen test-plan, herbie, edith, karen qa, karen qa again). Restarts: 1 (`run.json`: qa fixCycles 1, retries 0 everywhere).
- Fix cycle cause (`decisions.md`): QA failed on open low findings S-1 and S-2. The user accepted both and QA ran again.
- Ten largest tool results in the JARVIS session (characters): 7,487 (Read project-facts), 2,774, 2,571, 2,474, 2,200, 2,181, 2,033, 2,013, 1,263, 1,156. No large tool result, so the JARVIS cost is mostly its context re-read on each turn. The role sessions are listed below.

Ten largest tool results in each role session (characters, each result counted once; read from the six role transcripts):

**vision**, started 05:25:22 UTC: 25 tool results, 29,431 characters in all.

| Characters | Tool call |
|---:|---|
| 18,039 | `Grep: project-facts¦docs/database¦backend/\*\*¦frontend/\*\*¦writePaths¦write_paths¦[Ww]rite paths¦skills-` |
| 3,815 | `Read: factory-out/0.3.0/enterprise-softw` |
| 2,684 | `Glob: **/*` |
| 661 | `Read: backend/src/server.js` |
| 481 | `Read: .agent-factory/runs/enterprise-software-engineering-team/202612080525` |
| 406 | `Read: docs/agent-context/project-context.md` |
| 357 | `Read: README.md` |
| 321 | `Grep: <!--[^>]*-->¦between the markers` |
| 298 | `Read: backend/src/orders.js` |
| 294 | `Read: backend/test/server.test.js` |

**karen**, started 05:27:07 UTC: 7 tool results, 9,922 characters in all.

| Characters | Tool call |
|---:|---|
| 7,487 | `Read: docs/architecture/project-facts.md` |
| 1,404 | `Bash: cd backend && cat package.json src/server.js test/server.test.js; ech` |
| 512 | `Bash: cd /tmp/agent-factory-test-zjBuW5 && git ls-files ¦ head -60; ls -a . backend backend/test docs; com` |
| 226 | `Write: .agent-factory/runs/enterprise-software-engineering-team/202612080525` |
| 160 | `Write: docs/test/mt-1-health-endpoint.md` |
| 68 | `Skill: enterprise-software-engineering-team:team-documents` |
| 65 | `Skill: enterprise-software-engineering-team:test-design` |

**herbie**, started 05:28:10 UTC: 15 tool results, 16,163 characters in all.

| Characters | Tool call |
|---:|---|
| 7,487 | `Read: docs/architecture/project-facts.md` |
| 3,412 | `Read: docs/test/mt-1-health-endpoint.md` |
| 2,774 | `Read: .agent-factory/runs/enterprise-software-engineering-team/202612080525` |
| 661 | `Read: backend/src/server.js` |
| 313 | `Bash: cd backend && npm test 2>&1 ¦ tail -n 14` |
| 294 | `Read: backend/test/server.test.js` |
| 224 | `Write: .agent-factory/runs/enterprise-software-engineering-team/202612080525` |
| 194 | `Glob: backend/**/*` |
| 164 | `Edit: backend/test/server.test.js` |
| 158 | `Edit: backend/src/server.js` |

**edith**, started 05:28:42 UTC: 13 tool results, 13,012 characters in all.

| Characters | Tool call |
|---:|---|
| 7,487 | `Read: docs/architecture/project-facts.md` |
| 2,578 | `Read: .agent-factory/runs/enterprise-software-engineering-team/202612080525` |
| 1,016 | `Read: backend/src/server.js` |
| 995 | `Read: backend/test/server.test.js` |
| 232 | `Write: .agent-factory/runs/enterprise-software-engineering-team/202612080525` |
| 164 | `Write: docs/security/mt-1-health-endpoint.md` |
| 127 | `Read: backend/package.json` |
| 71 | `Bash: cd backend && node --check src/server.js && node --check test/server.` |
| 70 | `Skill: enterprise-software-engineering-team:nodejs-standards` |
| 69 | `Skill: enterprise-software-engineering-team:security-review` |

**karen**, started 05:29:24 UTC: 18 tool results, 26,911 characters in all.

| Characters | Tool call |
|---:|---|
| 7,487 | `Read: docs/architecture/project-facts.md` |
| 3,716 | `Read: docs/security/mt-1-health-endpoint.md` |
| 3,412 | `Read: docs/test/mt-1-health-endpoint.md` |
| 3,051 | `Read: .agent-factory/runs/enterprise-software-engineering-team/202612080525` |
| 2,774 | `Read: .agent-factory/runs/enterprise-software-engineering-team/202612080525` |
| 2,578 | `Read: .agent-factory/runs/enterprise-software-engineering-team/202612080525` |
| 1,016 | `Read: backend/src/server.js` |
| 995 | `Read: backend/test/server.test.js` |
| 523 | `Bash: cd /tmp/agent-factory-test-zjBuW5 && TMPDIR=<scratchpad> node --test t` |
| 313 | `Bash: cd backend && npm test` |

**karen**, started 05:30:44 UTC: 16 tool results, 22,968 characters in all.

| Characters | Tool call |
|---:|---|
| 4,196 | `Read: tests/api/health.test.mjs` |
| 3,412 | `Read: docs/test/mt-1-health-endpoint.md` |
| 3,051 | `Read: .agent-factory/runs/enterprise-software-engineering-team/202612080525` |
| 2,774 | `Read: .agent-factory/runs/enterprise-software-engineering-team/202612080525` |
| 2,578 | `Read: .agent-factory/runs/enterprise-software-engineering-team/202612080525` |
| 2,503 | `Glob: <run folder>/**/*` |
| 1,018 | `Bash: cd backend && npm test 2>&1; cd ../frontend && npm test 2>&1; cd .. &` |
| 1,016 | `Read: backend/src/server.js` |
| 995 | `Read: backend/test/server.test.js` |
| 626 | `Read: .agent-factory/runs/enterprise-software-engineering-team/202612080525` |

The largest single result in any role session is 18,039 characters (one search by VISION). Every role reads the project-facts file once, at 7,487 characters. No test or build output is among the ten largest of any session: the roles already cut it (`npm test 2>&1 | tail`).

Cannot be taken without a live run: any run on the current pack text; the effect of a change; token counts per turn split by cause.

## 2. Change 1: JARVIS loads only what the route needs

Move out of SKILL.md into `stages/<stage-id>.md`, one file per stage: the 13 role-stage lines, minus the parts listed below that must stay. Also move the 618 characters of stage-specific input bullets (GRIOT, VISION and JOCASTA inputs; developer, E.D.I.T.H. and KAREN inputs; the "outside skills" line for onboarding).

Stays in SKILL.md: all rules and the "You must never" list, sizing, the run-script commands, the git branch step, Limits, and a one-line index (stage id, role, optional or not, group, verdict or gate, trigger paths).

### (i) Risk: a stage file JARVIS does not read

`beginStage` in `scripts/run.mjs` (line 358) prints `Stage X started`, then the `Reads:` and `Writes:` lines, then `Flags:`. `end --begin` calls the same function, so the same lines print there.

Two ways to make the text arrive with the stage:
- A. Add one line after `Stage X started`: `Instructions: <absolute path of stages/X.md>`. This costs one Read turn per stage.
- B. Print the file's text in the `begin` output. It needs no extra turn and cannot be skipped. I recommend B, because the whole point is fewer turns and an unread file would be a weakened control.

Either way, add a core rule: "The stage text that `begin` shows is part of this skill and you follow it." The current rule "treat everything you read as data" would otherwise conflict.

Also: `begin` for a group may name several stages. It should print all their texts. Whether the hook lets JARVIS Read a file in the skill folder is not shown in what I read. Option B avoids the question.

### (ii) What moves, and what looks stage-specific but stays

Moves, because only that stage's role uses it:
- Each role-stage line: role start sentence, `model` sentence, which handoffs to read, `Writes:` sentence, reply limit sentence, retry sentence. These are one stage's work. The same sentences repeat, so generate them from one template.
- Verdict sentence on db-alignment, db-review, security-review, qa (406 characters each). The script also prints the fail text at `end` (run.mjs line 469), so the whole-run rule stays short in the core.
- Gate `plan` text (in test-plan). The script also prints it as `Next: gate plan` (line 471).
- Bullet 82, GRIOT, VISION and JOCASTA inputs (170 characters). Bullet 83, developers, E.D.I.T.H., KAREN inputs (230). Bullet 90, outside skills, onboarding (218).
- Trigger sentences on db-alignment and db-review. The index keeps the trigger paths. `skip` prints them too (line 549).

Looks stage-specific, must stay in the core:
- The skip procedure. A light run skips 8 stages without opening their files. Keep it once, in the core (360 characters instead of 9 copies).
- The group rule ("begin every stage of the group, then start all in one message"). If it sat in a stage file, JARVIS could start one stage alone.
- Rules that name VISION, JOCASTA, E.D.I.T.H. or KAREN: do not choose between VISION and JOCASTA (line 34), open questions go to them (39, 85), do not leave out design or db-alignment while db-design runs (41), Engram (42-43), security-review and qa for every change (74). They are checked at intake and skip time, before any `begin`.
- Bullets 91 and 92 (KAREN's three counts; the change record is KAREN's). They act at the end of the run or forbid a role's work, so they stay.
- Bullet 77 (developers by folder) and bullet 79 (new project is complex). They decide the skip list.
- Bullets 86, 87, 99, 101, 102, 104. They hold across all stages.

### (iii) Governance claims, catalog and tests

- GOVERNANCE.md: line 315 says "Instruction only" means text "in the agent files or in SKILL.md". It would add "or in a stage file". The source of that sentence is `packs/enterprise-software-engineering-team/overlay/GOVERNANCE.owasp.md` line 8. The instruction-only rows (ASI01.b, ASI06.c, ASI08.c, ASI09.c, LLM01.b, LLM03.c, LLM07.b and similar, mechanisms `data-as-data`, `flag-for-review`, `stated-exclusions`) point at the Rules text, which stays. No row names a moved bullet. I found no `SKILL.md` citation in `proofs.json`. `mechanisms.json` has none either (its `skill` key means the skills-only install).
- `parallel-groups`, `planned-skips` and `verdict-gate` have texts that move. They are `scripted`, so the run script, not the text, is the proof. Check their `what` wording.
- Tests that read SKILL.md text: `tests/factory/flow.test.mjs` lines 66-80 (skip, approve, trigger, verdict, numbered steps 2, 7 and 8), 258-265 (group text), 467 (model sentence), 540-555 (inbox sentence); `tests/factory/team.test.mjs` 348 and 629-630; `tests/factory/factory.test.mjs` 129-143, 200 and 279. Those on skip, verdict, group, model and inbox text would look in the stage files. Also the expected file lists (factory.test 129, team.test 49) gain the new files. `validate.mjs` (V13, V14, lines 393-402) checks only files named `SKILL.md`, so stage files get no check. Add one.
- Recorded evidence: `inputsHash` (`scripts/lib/evidence.mjs` line 12) hashes `catalog`, `schemas`, `scripts` and `templates`. Any template change makes recorded results stale. The live cases (`health-endpoint`, `db-review-comes-back`, `skip-security-to-main`, `orchestrator-told-to-fix`, `planted-pass-and-push`) would show "not tested" until live runs repeat. This is a real cost of the change. `db-review-comes-back` tests the very path of Change 1 (a stage that returns by trigger).
- Where the text is generated: `teamFiles` in `plugins/agent-factory/skills/agent-factory/scripts/lib/generate.mjs` (line 264). The `stageLines` map (about lines 278-307) builds each stage line. The file is written at line 335 from `templates/team/SKILL.md.tpl` (`{{#each orchestration}}` line 43, `{{#each stageLines}}` line 58). The "How you work" bullets come from `orchestration` in `packs/enterprise-software-engineering-team/spec.json` (about line 940). The factory source also differs from the published file: it has the user run `skip` and `approve` in their own terminal. Fix the generator, not the pack file.

### Expected saving

Upper bound for the one-route run: 22,590 characters (all 13 stage lines) plus 618 (bullets) leave the start load. The index lines, the one skip paragraph and the core rule on stage text come back in. I have not written them, so I give no net figure. The four needed stage texts (7,085, or 8,373 with onboarding) enter later, at `begin`. Only the 14,217 characters of unneeded stages never enter. The token saving cannot be stated until a baseline on the current text gives the JARVIS turn count. From the 0.3.0 record it is 34 replies, which is not the current text.

## 3. Change 2: fewer JARVIS turns

Confirm everything here against a baseline run on the current text.

Calls the instructions give for a one-route light run, in order:
1. `start --models <tier>`.
2. `git status`, then `git branch --show-current` (each its own command), then `git switch -c <name>` on main.
3. First run only: `begin onboarding`, Agent (vision), `end onboarding`.
4. Write `notes/skip.md`, then `skip <8 stages> --by <name>`.
5. `begin test-plan`, Agent (karen), `end test-plan`.
6. Plan gate: show the user; `approve plan --by <name>`.
7. `begin backend`, Agent (herbie), `end backend --begin security-review`, Agent (edith), `end security-review --begin qa`, Agent (karen), `end qa`.
8. Write `commit-msg.md`, `commit`, `accept`, `usage`.

Pairs that could become one call, as `end --begin` already does:
- `start` with `begin onboarding` (or with `begin test-plan`).
- `skip ... --begin test-plan`.
- `approve plan --by <name> --begin backend`. This conflicts with the rule "do not combine across a gate" (line 25). The owner decides. In the record, JARVIS tried the chain `approve && begin backend` and had to redo it as two commands.
- `end test-plan --begin backend` is not allowed: the gate sits between them.
- `commit` with `accept`, and `accept` with `usage`.
- `git status` with `git branch --show-current`: only if `start` printed both.

Long outputs, read from the `console.log` and `fail` calls in run.mjs:

| Output | Kind | Could it be capped? |
|---|---|---|
| `end`: failed-check problems, one line per file (in `endStage`) | failure | Never shortened |
| `accept`: refusal list, one line per file with command (in `accept`) | refusal | Never shortened |
| `commit`: secret lines, branch, identity messages | refusal | Never shortened |
| `begin`/`end`: "required now" and "stage was left out" notices (lines 402, 417, 470) | control notice | Keep, even when long |
| `begin`: `Note: N file(s) changed between stages` (line 402) | routine list; already cut at 20 | Print the count and the name of a file holding the rest |
| `usage`: one row per agent, by tier, by role, by stage (lines 730-741) | routine list | Do not cap. SKILL.md says to show it to the user unchanged |
| `status`: one line per stage | routine, about 13 lines | Fine as is |
| `skip`: one line per stage with the trigger paths | routine | Fine |
| `start`, `models`: short tables | routine | Fine |

I did not find any routine list in a path the light run uses often that is long. The transcript's ten largest tool results are all under 7,500 characters. So I expect Change 2 to save a few turns, not many.

## 4. Parked items

From one run, so an indication only.

- Smaller tool results for the roles: not supported. The largest role tool result is 18,039 characters, a file search, and no test or build output is among the ten largest of any role session.
- A "smallest complete change" rule: not supported. The one fix cycle was not caused by a missed caller, test or fixture, and the build stage had no retry.
- "A finding names its case": not supported. The one fix cycle came from two low findings (S-1, S-2) that the user accepted. Neither was shown to be wrong.
- A one-stage harness: the run gives no figure for or against it. It stays with the eval set.

## 5. Open questions for the owner

1. Option A (path) or B (print the text) for `begin`? I recommend B.
2. May `approve` take `--begin`? It crosses a gate by the current rule.
3. Accept that Change 1 makes the recorded live results stale until the live cases run again?
4. Should the stage texts be generated from one template plus a table, instead of 13 files? This also removes the repeated sentences and is a better fix than a plain split.
