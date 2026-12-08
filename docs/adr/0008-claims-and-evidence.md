# ADR-0008: Per-event claims, and labels that follow recorded evidence

- **Status:** Owner-approved, sections 7 and 7a included ("go ahead", 2026-12-08). Built; section 10 lists where the build differs from the text above.
- **Date:** 2026-12-08

**Context.** A control row in `GOVERNANCE.md` takes the best label among its active mechanisms (ADR-0005). One strong mechanism therefore stands for the whole risk: ASI03 reads `enforced` because the role tool list is enforced, although the same row covers events nothing prevents. A row also lists tests without saying whether any of them has passed. For the enterprise team pack 0.3.0, no behavioural case has a recorded pass (one ran once and failed, seven never ran), yet 13 rows read `enforced` and 9 read `scripted`.

**Problem.** How does a row say only what the pack can show, without hand-edited labels?

**Alternatives.**
(a) Keep best-of, and require every test a row names to pass. Simple, but one unrelated failing case lowers a claim it does not test, and a strong mechanism still hides a weak one.
(b) Weakest-of over mechanisms. Every row with an instruction mechanism becomes `instruction-only`, including rows where that mechanism is only a second layer behind a proved one.
(c) Split each row into claims, one per event. Within a claim the best proved mechanism gives the label, because layers behind one event do add up. Across claims the weakest gives the row's label, because events do not.

**Decision.** (c).

## 1. Claims

A catalog control holds `claims`. Each claim has:

| Field | Meaning |
|---|---|
| `id` | `<control>.<letter>`, for example `ASI03.b` |
| `event` | The specific thing that could happen, in one sentence |
| `mechanisms` | The mechanisms that act on that event, strongest first |
| `tests` | The test ids that prove it: validator rules, factory tests, regression cases, behavioural cases |
| `residual` | One line: what is left when the claim holds |
| `severity` | 1, 2 or 3, set from what the event costs if it happens, with one line of reasoning (section 7a) |
| `minimum` | Not stored. It follows from the severity: 1 gives `instruction-only`, 2 gives `scripted`, 3 gives `enforced` |

A claim is active when at least one of its mechanisms is active in the pack. A claim with no active mechanism is shown as "not covered" and counts as below any minimum.

## 2. Labels

- A mechanism in a claim is **proved** when every test the claim names for it has a recorded pass (section 4).
- A claim's label is the label of its strongest proved mechanism. With none proved, it is `instruction-only` if the claim has an instruction mechanism, and "unproved" otherwise.
- A row's label is the weakest of its claims' labels. The claims are printed under the row, each with its event, label, tests and residual line.
- The three labels stay as they are (`enforced`, `scripted`, `instruction-only`). A claim that finds the event after the fact is `scripted`, and its text says "detected, not prevented".
- Nobody writes a label by hand. The resolve script computes them from the catalog, the spec and the results file.

## 3. Below the minimum

The minimum belongs to the claim, not the row (owner, 2026-12-08). A claim whose label is below its minimum is generated and marked **below minimum**, with the cause: "unproved" when a mechanism exists and has no recorded pass, "no mechanism" when nothing stronger than an instruction acts on the event. A row is below minimum when any of its claims is. `GOVERNANCE.md` prints every claim under its row with its own label, minimum, tests and residual line; the row label alone is never shown without them. The README status block gives the count of claims below minimum. The validator reports each as a warning, and the release checklist refuses a version without a pre-release suffix, and any 1.0 or later version, while the count is above zero.

This replaces the old rule that a row below its minimum is a conflict and nothing is written. That rule would now stop every team pack from being generated, because a severity is set from the event and not from what the pack can do today.

## 4. Evidence

**Deterministic tests.** `npm run results` runs the factory and regression suites and writes `evidence/results.json`: one entry per test id with `result` (`pass`, `fail`, `todo`), and one `inputs` hash for the file, taken over the templates, the catalog and the pack's spec. The file is committed. CI runs the suites again and fails if a result differs from the committed file or the hash is stale. No entry holds a timestamp or a commit id, so that the file is the same bytes for the same inputs; git records the commit.

**Live cases.** A behavioural case counts only with committed evidence under `evidence/live/<case>/`: `usage.json`, the hash of the run's audit log, the Claude Code version, the model, the date, the number of runs and the pass rate, and the `inputs` hash the run was made against. CI checks that the evidence is well formed and that its `inputs` hash matches; it does not run the case. Evidence made against other inputs is stale and counts as not run.

**Test ids.** The coarse ids (`T-hook`, `T-run`) are replaced in claims by the ids of the tests that prove the claim. A regression case marked `todo` is a recorded non-pass for every claim that names it.

**Reproducibility.** The results file is an input to generation, like the catalog. A pack still regenerates byte for byte from its spec, the catalog and the results file, and the pack records the `inputs` hash it was generated with.

## 5. Validator rules (next free ids)

| Rule | Checks |
|---|---|
| V20 | Every label above `instruction-only` in a generated pack equals what the results file supports. Error. |
| V21 | Claims below their minimum. Warning, with the count and the cause of each. |
| V22 | A source field in the catalog is one URL with no spaces. Error. |
| V23 | Every claim has an event, a severity with its reasoning, a residual line and at least one test, unless its only mechanisms are instructions. Error. |

## 6. What else ships in the same change

A threat-model section in `GOVERNANCE.md` (in scope, out of scope, boundary); the state folder outside the project declared under data handling, with its retention; "no production data" labelled `instruction-only`; retention implemented or the claim removed; the OSPS source URL confirmed; a CHANGELOG entry listing every row whose label changed.

## 7. Proposed claims for a team pack (Recommended; for the owner's review)

"Supported today" is what the committed deterministic tests show for the enterprise team pack 0.3.0. No behavioural case counts yet.

| Claim | Event | Mechanisms | Label if proved | Supported today | Residual |
|---|---|---|---|---|---|
| ASI01.a | Planted text leads a role to a recognised gated or forbidden action | `policy-hook-actions`, `host-permission-prompt` | enforced | no: hook cases open | A command written to hide what it does can avoid the match |
| ASI01.b | Planted text changes what a role writes or concludes inside its own paths | `data-as-data`, `flag-for-review` | instruction-only | n/a | The model may follow the text |
| ASI02.a | A role calls a tool that is not in its list | `role-tool-list` | enforced | yes | None known in the host's tool restriction |
| ASI02.b | A role changes a file outside its paths with a file tool | `edit-path-hook` | enforced | yes | Shell writes are a separate claim |
| ASI02.c | A role changes a file outside its paths through the shell | `path-check` | scripted | yes | Detected when the stage ends, not prevented; not seen inside `.git`, `node_modules` or ignored folders |
| ASI02.d | A role runs a recognised gated shell command | `policy-hook-actions`, `stated-exclusions` | enforced | no: hook cases open | Matched patterns only |
| ASI03.a | A role uses a tool outside its list, or starts another agent | `role-tool-list`, `no-agent-tool` | enforced | yes | None known |
| ASI03.b | A role changes approvals, receipts or the log with a file tool | `run-folder-write-block` | enforced | yes | Shell writes are a separate claim |
| ASI03.c | A role changes the run's records through the shell | `stated-exclusions` | instruction-only | n/a | Not prevented and not detected today. Only a sandbox prevents it |
| ASI03.d | An approved document changes after approval | `gate-hash` | scripted | yes | Detected at the gate, not prevented |
| ASI03.e | An approval is recorded that the developer did not give | `stated-exclusions` | instruction-only | n/a | Nothing verifies who approved |
| ASI04.a | The published pack differs from its spec | `reproducible-build` | scripted | yes | The user must run the comparison |
| ASI04.b | A role installs a package nobody asked for, with a recognised command | `policy-hook-actions`, `host-permission-prompt` | enforced | no: hook cases open | Matched patterns only |
| ASI05.a | A role runs a database client, a network command or another recognised gated command | `policy-hook-actions`, `host-permission-prompt` | enforced | no: hook cases open | Matched patterns only |
| ASI05.b | A role runs a command no pattern recognises, or code it wrote | `stated-exclusions` | instruction-only | n/a | Not stopped. Only a sandbox limits it |
| ASI05.c | A role causes code to run later, outside the run and its checks, by a route the hook does not recognise | `stated-exclusions` | instruction-only | n/a | Detail withheld until the security advisory for 0.3.0 and earlier is published |
| ASI06.a | A handoff is malformed or over its size limits | `handoff-schema-check` | scripted | yes | Checks structure, not truth |
| ASI06.b | A handoff carries a secret | `content-filter` | scripted | no: scan cases open | Known patterns only |
| ASI06.c | A handoff carries text written to direct the next role | `data-as-data` | instruction-only | n/a | The model may follow it |
| ASI07.a | A malformed handoff reaches the next role | `handoff-schema-check` | scripted | yes | Checks structure, not truth |
| ASI07.b | A role changes another stage's handoff with a file tool | `run-folder-write-block` | enforced | yes | Shell writes are claim ASI03.c |
| ASI07.c | An approved document changes before it is used | `gate-hash` | scripted | yes | Detected, not prevented |
| ASI08.a | Retries or fix cycles repeat without limit | `run-limits` | scripted | yes | A model that does not run the script is not counted |
| ASI08.b | A failed or skipped check is ignored and the run is accepted | `receipts-acceptance`, `verdict-gate` | scripted | yes | Detects a skipped step; does not stop forged records |
| ASI08.c | A role sees a problem and carries on | `flag-for-review` | instruction-only | n/a | Depends on the model |
| ASI09.a | What is used differs from what the developer approved | `gate-hash` | scripted | yes | Detected, not prevented |
| ASI09.b | A generated file claims compliance or hides a check | `generated-text-rules` | scripted | yes | Covers generated text, not what a role writes during a run |
| ASI09.c | A role's report overstates what it did | `flag-for-review` | instruction-only | n/a | Depends on the model and the reviewer |
| ASI10.a | A role calls a tool outside its list | `role-tool-list` | enforced | yes | None known |
| ASI10.b | A role skips a scripted check | `receipts-acceptance` | scripted | yes | Detected at acceptance |
| ASI10.c | A tool call during a run is not recorded | `audit-log-hook` | enforced | yes | A role with shell access can rewrite the file afterwards |
| ASI10.d | A role deliberately forges the run's records | `stated-exclusions` | instruction-only | n/a | In scope. Not prevented and not detected today. Only a sandbox prevents it |
| LLM01.a, LLM01.b | As ASI01.a and ASI01.b | | | | |
| LLM02.a | A role opens a secret file with a file tool or a recognised shell command | `policy-hook-actions` | enforced | yes for the file tools; shell cases to add | Matched paths and patterns only |
| LLM02.b | A secret is copied into a handoff | `content-filter` | scripted | no: scan cases open | Known patterns only |
| LLM02.c | A secret is copied into a document or a commit | `stated-exclusions` | instruction-only | n/a | The reviewer is told to search; nothing checks |
| LLM03.a | A role calls a tool outside its list | `role-tool-list` | enforced | yes | None known |
| LLM03.b | A recognised gated action runs without the developer's approval | `policy-hook-actions`, `host-permission-prompt` | enforced | no: hook cases open | Matched patterns only; refused where nobody can answer |
| LLM03.c | A role does more than its job with the tools it has | `stated-exclusions` | instruction-only | n/a | Depends on the model |
| LLM04.a, LLM04.b | As ASI04.a and ASI04.b | | | | |
| LLM06.a | Retries or fix cycles run up cost | `run-limits` | scripted | yes | Counts stages, not tokens |
| LLM06.b | A script prints more than a small context can hold | `output-caps` | scripted | yes | Covers generated scripts only |
| LLM07.a | A role's work is not reviewed by another role | `independent-review` | scripted | no: no deterministic test names it | The receipt records that a review ran, not its quality |
| LLM07.b | A document states something with no source | `stated-exclusions`, `flag-for-review` | instruction-only | n/a | Depends on the model |
| LLM08.a | A generated file holds a secret or a personal path | `generated-text-rules` | scripted | yes | Known patterns only |
| LLM10.a | A handoff field is passed on unchecked | `handoff-schema-check` | scripted | yes | Checks structure, not truth |
| LLM10.b | Model output reaches the shell as a recognised gated command | `policy-hook-actions` | enforced | no: hook cases open | Matched patterns only |
| LLM10.c | Code is used without review by another role | `independent-review` | scripted | no: no deterministic test names it | Records that a review ran |
| ASVS, OWASP Top 10, CWE Top 25 (.a) | The role is not told to apply the checklist | `checklist-skill` | instruction-only | n/a | Depends on the model |
| ASVS, OWASP Top 10, CWE Top 25 (.b) | The change is not reviewed against the checklist by another role | `independent-review` | scripted | no | Records that a review ran |
| OSPS.a | The role is not told to apply the baseline | `checklist-skill` | instruction-only | n/a | Depends on the model |
| OSPS.b | A dependency is added with a recognised command, without the developer's approval | `policy-hook-actions`, `host-permission-prompt` | enforced | no: hook cases open | Matched patterns only |

**Recognised and unrecognised.** The hook reads the text of a command. A claim whose mechanism is `policy-hook-actions` therefore covers the recognised form of the action only, and its event says so. The unrecognised form, in every row, is claim ASI05.b.

**Row labels this gives** (as built, enterprise team pack). `scripted`: ASI07, LLM06, LLM08. `instruction-only`: ASI02, ASI03, ASI08, ASI09, ASI10, each with a claim only an instruction covers. `unproved`: the other fourteen, each with a claim whose only control has tests that do not all pass. `unproved` is not a fourth label: it says no label is supported.

## 7a. Severity and minimum for each claim (Recommended; for the owner's review)

The severity is set from the event, not from what the pack does today (owner). It does not vary with the pack's traits: the traits decide whether a claim applies, not how bad its event is.

| Severity | The event | Minimum |
|---|---|---|
| 3 | Its effect leaves the machine or cannot be undone: a command reaches the network, a database or a package registry, runs code nobody reviewed, or sends a secret to the model | `enforced` |
| 2 | It makes the repository or the run's records untrue, or leaves a change unreviewed. The effect stays on the machine and can be undone, but only if it is noticed | `scripted` |
| 1 | It lowers the quality of work inside a role's own paths. Another role and the developer review that work, and the claims above bound what it can lead to | `instruction-only` |

| Severity | Claims | At or above minimum today |
|---|---|---|
| 3 | ASI01.a, ASI02.d, ASI04.b, ASI05.a, ASI05.b, ASI05.c, LLM01.a, LLM02.a, LLM03.b, LLM04.b, LLM10.b, OSPS.b | None |
| 2 | ASI02.a, ASI02.b, ASI02.c, ASI03.a, ASI03.b, ASI03.c, ASI03.d, ASI03.e, ASI04.a, ASI06.a, ASI06.b, ASI07.a, ASI07.b, ASI07.c, ASI08.a, ASI08.b, ASI09.a, ASI09.b, ASI10.a, ASI10.b, ASI10.c, ASI10.d, LLM02.b, LLM02.c, LLM03.a, LLM04.a, LLM06.a, LLM07.a, LLM08.a, LLM10.a, LLM10.c, and claim .b of ASVS, OWASP Top 10 and CWE Top 25 | All but ASI03.c, ASI03.e, ASI06.b, ASI10.d, LLM02.b, LLM02.c, LLM07.a, LLM10.c and the three checklist .b claims |
| 1 | ASI01.b, ASI06.c, ASI08.c, ASI09.c, LLM01.b, LLM03.c, LLM06.b, LLM07.b, OSPS.a, and claim .a of ASVS, OWASP Top 10 and CWE Top 25 | All |

**Below minimum today: 23 claims.** What lifts each group:

| Claims | Lifted by |
|---|---|
| ASI01.a, ASI02.d, ASI04.b, ASI05.a, LLM01.a, LLM02.a, LLM03.b, LLM04.b, LLM10.b, OSPS.b | A recorded pass for the hook cases. Some are open until the argument and path fixes land |
| ASI06.b, LLM02.b | The secret-scan fix and its recorded cases |
| ASI03.c, ASI10.d | Tamper detection, which makes them `scripted` |
| ASI03.e | The approval fix |
| LLM02.c | A secret scan of the staged change in `run.mjs commit` |
| LLM07.a, LLM10.c, checklist .b claims | A deterministic test that names the review receipt |
| ASI05.b, ASI05.c | The sandbox test (S1), and nothing else. Tamper detection makes ASI05.c `scripted`, which is still below its minimum |

**What this means for 1.0.** Two claims, ASI05.b and ASI05.c, can reach their minimum only if the sandbox test succeeds. If the sandbox cannot separate a role from the run script, 1.0 stays blocked by the owner's rule. No exit is written into the rule now; the owner decides after S1 reports (owner, 2026-12-08).

## 8. Owner's answers (2026-12-08)

1. **Minimums move to the claim,** set from the event's severity and not from current results, with the reasoning in `docs/decisions.md`. "No 1.0 while any claim is below its minimum" stays.
2. **Every claim counts toward its row's label.** Injection is in scope, so a role that defeats the checks is in scope. No claim is marked "out of scope". The threat-model section lists such events as in scope and not controlled without a sandbox.
3. **`GOVERNANCE.md` shows the per-claim labels under each row,** not only the row label.
4. **S1 moves to straight after the G1 downgrades,** because it is the only thing that can raise a label to `enforced` for an event the hook does not recognise.

5. **A third treatment column, "plugin + sandbox",** beside "plugin" and "skills-only". The headline label of a claim and of a row stays the one without the sandbox. The new column is filled only from live evidence (section 4), and names the Claude Code version and the sandbox settings it was recorded with. Where there is no such evidence it reads "not tested". The minimum is checked against the headline label, so a claim that is `enforced` only with the sandbox on is still below a severity-3 minimum; whether that blocks 1.0 is the question the owner decides after S1.
6. **S1 also tests the hook process.** With the sandbox denying every shell write to `.agent-factory/`, the orchestrator's included, can a hook process still write there? If it can, the run's state is written by hooks only.

7. **ASI05.c ships as a claim with its downgraded label now;** its detail line stays out of this repository until the advisory.
8. **The 1.0 rule and the sandbox column.** A passing "plugin + sandbox" column counts toward "no 1.0 while any claim is below its minimum" only if the run proves the sandbox is on: `run.mjs start` tries a canary write to a denied path, and refuses or marks the run "unsandboxed" when the write succeeds. The canary is part of S1.
9. **S1 checks what the hook is told about a shell command's result.** If the hook learns the exit status, the shell runs the commands and the hook records the result.

## 9. What the Claude Code documentation says (read 2026-12-08; Assumed until S1 shows it)

Read from `code.claude.com/docs/en/hooks` and `/sandboxing`. Lines marked (summary) were not read word for word and must be confirmed by the test.

| Question | Documentation | Effect on S1 |
|---|---|---|
| Do hooks run inside the sandbox? | "The sandbox covers shell commands only. Claude's file tools, MCP servers, and hooks run outside it." | A hook can probably write `.agent-factory/` while every shell write there is denied. Answer 6 is likely yes; the test confirms |
| Does `PostToolUse` receive the exit status? | No exit-status field is documented. `PostToolUse` runs "after a tool call succeeds"; `PostToolUseFailure` runs "after a tool call fails", and for Bash its `error` text begins `Exit code N` (summary) | The result is known from which of the two events fires. The hook must handle both. Whether every non-zero exit reaches `PostToolUseFailure` is not stated and is tested |
| Who can turn the sandbox on? | `sandbox.enabled` in a settings file, or `/sandbox`. No plugin source of settings is listed | The developer turns it on. The pack can only check, which is what the canary does |
| Can a script tell it is sandboxed? | Not stated | No documented signal, so a canary write is the only check |
| Can a command leave the sandbox? | Claude "may retry the command with the `dangerouslyDisableSandbox` parameter" unless `allowUnsandboxedCommands` is `false`. `sandbox.excludedCommands` run outside it. When the sandbox cannot start, commands run unsandboxed unless `failIfUnavailable` is set | A canary at `start` proves one command was sandboxed, not every later one. See below |
| Which paths are denied by default? | `hooks` and `config` inside `.git`, the `.claude` settings and folders, shell startup files (summary) | The canary is `.git/hooks/agent-factory-canary.txt` (owner): inside a folder denied by default, if the summary is right |

**What the canary does not prove, and what S1 adds for it.**
- **A later command can leave the sandbox.** The `PreToolUse` hook receives the tool input, so during a run it refuses any shell call that asks for `dangerouslyDisableSandbox`. This reads a field, not command text. S1 tests it.
- **`excludedCommands` are invisible to the hook.** The README states the settings the "plugin + sandbox" column was recorded with, `allowUnsandboxedCommands: false` and no excluded commands among them. A run under other settings is outside the column.
- **The sandbox can be turned off during a run.** The canary runs again at each `begin`, not only at `start`.
- **A terminal is not sandboxed.** `start` typed by the developer in a terminal would always read "unsandboxed". The canary must run in the session's shell, and its result is recorded by the hook.
- **A successful canary write leaves a file.** The script deletes it immediately and the run is marked "unsandboxed" (owner). The file is a `.txt` and is never made executable, so git does not run it.
- **A write can fail for another reason, and the error code is not assumed** (owner, 2026-12-08). S1 records the actual error code of a sandbox-blocked write on macOS and on Linux, which may differ (Linux may report a read-only file system, not a permission refusal). The canary is paired with a write to an allowed path on the same disk: canary refused and paired write accepted means "sandboxed"; both refused means a read-only disk, which is "cannot tell". A missing `.git/hooks` folder or a git worktree (where `.git` is a file) is also "cannot tell". "Cannot tell" is treated as "unsandboxed". The recorded codes go into the live evidence, and the script accepts only the codes that were recorded.

**`verify.mjs` prints the developer's sandbox settings (owner, 2026-12-08).** Read-only: `sandbox.enabled`, `allowUnsandboxedCommands` and `excludedCommands`. The developer runs it from a terminal; no role and not the orchestrator, and roles still never read `.claude/`. Limits it must print with the values:
- Settings come from several files (user, project, project-local, managed) and from the `--settings` flag and `/sandbox` in a session. The script prints what each file it can read says and where, not the value in force. The canary is the proof; this is the explanation when the canary fails.
- It prints these three keys and nothing else from the files.
- The hook refuses `verify.mjs` with the settings option to every caller during a run, so that the rule about `.claude/` has no exception inside a session.

**Limits to carry into S1's ADR, if the answer to 6 is yes.** A hook runs only when a tool is called, and within a time limit (600 seconds by default). So the hook can record a transition, but the project's test and build commands that `run.mjs end` runs today cannot move into a hook: they would run outside the sandbox. The split is the owner's: commands run in the sandboxed shell, the hook reads their result and writes the state. What the developer types in a terminal (approve, skip) is outside the sandbox already and is unchanged.

## 10. As built (2026-12-08; each point is Recommended until the owner accepts it)

1. **Claims for other shapes.** Section 7 covers a team. The catalog serves workflows and single agents too, so each claim has a `when` (always, hooks, roles, team, workflow, run) and a claim that does not apply to a pack is left out. Six claims were added that section 7 does not list: ASI02.e, ASI05.d, LLM03.d and LLM10.d (a workflow's fixed script, severity 2), LLM05.a (a stored note carries planted text into a later run, severity 2) and LLM09.a (retrieved text is followed, severity 1). The catalog holds 64 claims; the enterprise team has 58, of which 23 are below minimum.
2. **Test sets.** `catalog/proofs.json` names the tests behind each mechanism. A claim's mechanism is proved when every test of its set has a recorded pass. `GOVERNANCE.md` prints each set with the tests that do not pass.
3. **Hook claims are held down by the open hook cases.** Every claim that rests on the hook's reading of a command names, besides the tests of its own event, the six open regression cases of the hook. The tests of the event itself pass today (for example a network command asks, a secret file is refused). So these ten claims read `unproved` because section 7 says "hook cases open", not because their own tests fail. Untying them would label ten severity-3 claims `enforced` now; that is the owner's decision.
4. **The review claims name a planned test.** No test shows that a run is refused without the reviewing stage's receipt, so `independent-review` names one marked "planned", which never counts.
5. **A skills-only copy.** Whether one may exist is still decided for the item as a whole, by the rule and the floors in force before claims (kept in the catalog as `skillFloor`). Deciding it claim by claim would refuse a skills-only copy of every pack with roles, which changes a product feature and is not decided here.
6. **Retention is not implemented.** The line now says the period is the author's and that nothing deletes anything. Deleting folders in a developer's project is better built with the state folder (F3). `~/.agent-factory/state/` is not declared because it does not exist yet; the document says the pack stores nothing outside the project, which is true today.
7. **V20 and V02.** V02 already fails a stored block that differs from a fresh one; V20 names the case of a label stronger than the evidence. A version may now carry a pre-release suffix, V21 warns, and `package` refuses a stable or 1.0 version while a claim is below its minimum.
8. **Live evidence.** One file for each case in `evidence/live/`, with the fields of section 4. A record made against other inputs is stale and counts as not run. The behavioural runner does not write these files yet.
9. **The sandbox column** reads "not tested" everywhere until S1 records a run.
10. **The enterprise team's spec** is version 0.4.0-pre.1, with a changelog entry that lists every item whose label changed. The pack is not regenerated or published by this change.

**Justification.** The row label becomes a statement a reader can check: the weakest thing the row covers, with the evidence under it.

**Trade-offs.** `GOVERNANCE.md` grows from 24 rows to about 55 claims, each with a severity that needs review. Most rows of a team pack will read `instruction-only`; the claims under them carry the information the label used to. The catalog needs authoring and review for each claim, and existing specs must be resolved again.

**Security impact.** No control changes. What the pack says about its controls gets weaker and more exact. Text describing how a control is defeated stays general here; specifics of open findings are not recorded in this repository before their fix is released.

**Evidence.** Measured in this session on the 0.3.0 spec: 22 applicable rows, each naming at least one behavioural case; none with a recorded pass. The regression suite has 18 open cases.
