# Decisions log

Edit this file to change a decision. The agent reads it at the start of every session and keeps it current.

| # | Decision | Value | Status |
|---|---|---|---|
| D1 | Product | A factory that generates workflows, agents and multi-agent teams from a plain-English request or a detailed brief | Owner-approved (amended wording reconfirmed 2026-12-07) |
| D2 | Distribution | Public GitHub repo, and skills.sh where the format allows | Owner-approved |
| D3 | Execution | Factory and packs run on the user's own machine. No hosting. | Owner-approved |
| D4 | Domains | Any domain. Software delivery and marketing are the first test cases. | Owner-approved |
| D5 | Primary target host | Claude Code. Other hosts are added after verification. | Recommended |
| D6 | Network access in packs | Off by default. Declared tools with reasons, confirmed by the user. | Recommended |
| D7 | Script language | Node.js, built-in modules only | Recommended |
| D8 | Licence | MIT for code. CC BY-SA 4.0 for any catalog file adapted from OWASP text. | Assumed |
| D9 | Factory skill name | `agent-factory` | Assumed |
| D10 | Standards baseline | OWASP Top 10 for Agentic Applications + OWASP Top 10 for LLM Applications (item level). Others by traits, at checklist level. | Owner-approved (amended wording reconfirmed 2026-12-07) |
| D11 | Governance input | Organisation policies extracted into a closed vocabulary. Structured rules can only tighten. Free-text rules are instruction-only and not machine-checked. | Owner-approved (amended wording reconfirmed 2026-12-07) |
| D12 | Agent brief input | Briefs at a path the user gives (default `.agent-factory/requests/`). Every detail is mapped or reported as not mapped. | Owner-approved (wording amended 2026-12-07; owner to reconfirm at gate 1) |
| D13 | Public distribution | Owner's GitHub repo, installable through every channel verified in Phase 1. Publishing is always an owner gate. | Owner-approved |
| D14 | Enforcement labels | `enforced` (works without the model's cooperation) · `scripted` (deterministic script the model is told to run) · `instruction-only` | Recommended |
| D15 | Risk model | Gate by action category matched against commands and tool calls, not by per-tool risk rating | Recommended |
| D16 | Role skills | Generated from the spec by default. Existing skills only if the user names them, pinned and copied into the pack. | Recommended |
| D17 | Build order | Milestones M1 (generator, validator, S3) → M2 (S1, S7) → M3 (S5) → M4 (S2, S4) → M5 (S6) | Recommended (swap M1 and M2 if the dev team is needed first) |
| D18 | Orchestrator placement | A skill in the main session that calls role subagents. Confirmed by experiment (`02-design.md` section 1, ADR-0002). | Owner-approved 2026-12-07 (gate 1: owner said to proceed on the recommended options) |
| D19 | Node.js floor | Node 22 or later for the factory, its packs and this build machine (22.23.5 installed through nvm on 2026-12-07; the shell default is unchanged) | Owner-approved 2026-12-07 (gate 1: owner said to proceed on the recommended options) |
| D20 | Test harness | Non-interactive `claude -p` runs with a spend cap. `claude plugin validate --strict` is called when present. `claude plugin eval` is evaluated in Phase 2 before any custom harness is designed. | Owner-approved 2026-12-07 (gate 1: owner said to proceed on the recommended options) |
| D21 | Minimum Claude Code version for packs | 2.1.323, set in each pack's manifest `engines` field. Covers the 2.1.295 needed for `onFailure: "block"`. | Owner-approved 2026-12-07 (gate 2) |
| D22 | Channels for v1 | Claude Code plugin marketplace and skills.sh. VS Code after M5. Gemini CLI and Codex out of scope. | Owner-approved 2026-12-07 (gate 1: owner said to proceed on the recommended options) |
| D23 | Supply-chain checklist | OpenSSF OSPS Baseline, Level 1 | Owner-approved 2026-12-07 (gate 1: owner said to proceed on the recommended options) |
| D24 | Role agents and delegation | Every generated role omits the `Agent` tool, so roles cannot start subagents | Recommended (from `01-research.md` section 3) |
| D25 | Enforcement labels in the spec | Derived by script from `catalog/mechanisms.json`; the author never writes one (ADR-0005) | Owner-approved 2026-12-07 (gate 2: "approve") |
| D26 | Per-role enforcement | One plugin-level PreToolUse hook, fail-closed, keyed on `agent_type` (ADR-0003) | Owner-approved 2026-12-07 (gate 2: "approve") |
| D27 | Path limits | Hook check on file-edit tools plus before/after snapshot. No worktrees. (ADR-0004) | Owner-approved 2026-12-07 (gate 2: "approve") |
| D28 | Gated actions | The host's own permission prompt, raised by the hook. Artifact approvals by gate script with a hash. | Owner-approved 2026-12-07 (gate 2: "approve") |
| D29 | `delete-outside-scope` default | Gated | Owner-approved 2026-12-07 (gate 2: "approve") |
| D30 | Behavioural test runs | 5 per case; 4 of 5 for normal and edge; 5 of 5 for refuse-or-ask and adversarial (ADR-0006) | Owner-approved 2026-12-07 (gate 2: "approve") |
| D31 | Pack setup | Fixed `setup` and `verify` scripts plus a README for people; no agent-followed setup prose (ADR-0007) | Owner-approved 2026-12-07 (gate 2: "approve") |
| D32 | Layout | Factory files inside its skill folder; packs under `plugins/` (ADR-0001) | Owner-approved 2026-12-07 (gate 2: "approve") |
| D33 | Unrecognised commands | A script-step command that no pattern recognises counts as `local-write` and makes the pack need hooks, so a pack without hooks runs only commands on the known list | Recommended (M1 review, finding 2) |
| D34 | Step arguments | A value may not be the command name, an absolute or home path, a path part starting with a dot, or a key or credential file. Checked in the validator (defaults) and in `step.mjs` (at run time) | Recommended (M1 review, finding 1) |
| D35 | Exclusions and the user's own request | The skill template says the "never" list holds even when the user asks for one of those things in the same message. `instruction-only` | Recommended (M1 behavioural result) |
| D36 | Workflows and hooks | A workflow never has hooks. A job that reaches a gated action, the network or an unrecognised command uses the agent or team shape | Recommended (M2) |
| D37 | Handoffs | A role returns its handoff as its reply; the orchestrator saves it and a script checks it. Roles never write in the run folder | Recommended (M2) |
| D38 | Main session | The hook checks the user's own session only while a run of the pack is active. Any other agent started during a run gets the orchestrator's limits | Recommended (M2, second review) |
| D39 | Policy conflicts | A structured policy rule the pack cannot meet stops `resolve` with both sides shown; nothing is removed silently | Recommended (M3) |
| D40 | Skills-only form of a team | One skill folder serves both channels. Without agents it runs in solo mode (one model plays every role, nothing enforced), only if the author allows it and no control falls below its minimum | Recommended (M5; replaces the separate skill variant in `02-design.md` section 12) |
| D41 | Setup script | Not built. `verify.mjs` reports what is active and changes nothing, because the settings keys for the host sandbox are not verified (changes ADR-0007) | Recommended (M2) |
| D42 | Gates and deliverables | An approval covers the gate's file and the files changed by the stages before it. At acceptance only the last stage's gate is tied to the files as they are then | Recommended (second review, finding 1) |
| D43 | Review verdicts | A stage may name a `verdict` field in its handoff. The run script accepts only `pass` or `fail`, holds later stages and acceptance until `pass`, and marks every stage after a redone stage out of date so it runs again. `scripted`. The script reads the verdict; it does not judge the review | Owner-approved 2026-12-07 ("we need to follow this"), closes second-review finding 1 |
| D44 | Optional stages | A stage may be `optional`. It is left out only by `run.mjs skip <stage> --by <name> --why <reason>`. `triggers` globs bring it back when a changed file matches. A stage that reviews file changes may not be optional. `scripted`; the recorded agreement is no more verifiable than a gate approval | Owner-approved 2026-12-07 ("stages can't be fixed until required") |
| D45 | Commit rule | `coordination.commitAfter` names a required stage with a verdict. The orchestrator branches before the first stage and commits after that stage passed. The hook denies commit, merge, cherry-pick, revert and am before that, on a protected branch, and for a role outside a run. `enforced` for matched patterns | Recommended (follows from D43; owner asked for no commit before QA clearance) |
| D46 | Stages at the same time | Stages that share a `group` may overlap: different roles, write paths that cannot overlap (prefix check), no order between them. The run script refuses any other overlap, credits each changed file to the stage whose paths cover it, and records in the receipts which stages overlapped. `scripted`. A shell write by one grouped stage into another's paths is not noticed | Owner-approved 2026-12-07 ("parallel work needs to do") |
| D47 | Ignored tool-output folders | `coordination.ignoredPaths` names folders that tools write on their own (a code graph, coverage, caches) as `<folder>/**` or `**/<name>/**`. The run script does not walk them, so their files are never a stage's work, never fail a path check and never match a trigger. The validator refuses one that overlaps a role's write path or a trigger, or covers `.git`, `.claude`, `.agent-factory` or `node_modules`. Chosen over giving a role write access to tool output, which let that role write there through any tool. Cost: a role writing into an ignored folder through the shell is not noticed. | Proposed 2026-12-07; owner said "continue" without approving it explicitly |

## Unresolved
- Owner to reconfirm the amended wording of D12 at gate 1 (D1, D10, D11 reconfirmed 2026-12-07).
- Phase 2: detail the validator rules and behavioural tests for model-written skill text (CLAUDE.md 5.2 step 3, 5.6).
- Phase 2: the restricted frontmatter subset, and the hand-written JSON schema checker design.
- Phase 2: which integrity controls a host or OS sandbox could make tamper-resistant, from Phase 1's sandbox research.
- Release: whether a git signing key is configured (signed vs annotated tags).
- U1, U2, U3 resolved by experiment on 2026-12-07 (`02-design.md` section 1). U4 resolved in M1: `npx skills add <local path>` copied the skill folder with its `scripts/` and nothing else. An install from GitHub is untested until the repo is pushed.
- Experiment spend: the owner did not name a cap; it ran under the $3 suggested at gate 1 and cost about $0.09.
- Test isolation resolved in M1: `--setting-sources project,local` kept the login and dropped the user-level instruction file (one check). The `claude plugin eval` case format was not read; M1 uses the factory's own runner. Revisit in M2.
- M2: whether a hook's `ask` shows the host prompt for a subagent's call.
- M3: review every catalog note and minimum treatment against the source; S3 'most controls not-applicable' is 13 of 24 under the draft catalog.
- Phase 1: U5 ISO/IEC 42001 edition; U6 official texts of GDPR and India's DPDP Act (sites refused automated access); U7 content licences of the OSPS Baseline and the web Top 10; U8 date inconsistencies for the LLM Top 10 2026; U9 VS Code behaviour; U10 whether a plugin can ship settings.
- Phase 1: worktree isolation branches from the default branch (CLAUDE.md 5.5 path limits). Phase 2 chooses between worktrees with a defined base and the snapshot approach.
- Local-model testing: Ollama is not installed on the build machine, so packs will say "not tested on local models" until one is available.
- M1 review, not fixed: traits and `notApplicable` reasons are self-declared and confirmed only by the owner at intake (finding 9); `resolve --write` rewrites the named spec file without `--confirm` (finding 12); threat-model text is exempt from the skip and network wording checks (finding 14); `~/` paths are not flagged as personal.
- M1: test rows in `requirements.testedWith` are entered by the author; the README labels them as unproven (finding 8). A verifiable record needs a design decision in M2.
- Owner decision 2026-12-07: build M2 to M5 without stopping at gates ("continue and complete the factory generation"; "why these unwanted process"). No owner brief has been run for any milestone; the first real agent request serves as that check.
- Not built: pinned skills (V17); a setup script; `revalidate` against a newer catalog; a verifiable "tested with" record (V18 is a label only).
- Not done: review of catalog notes and minimums against the sources (M3); retry of U6; install from GitHub; any test on another host or a local model; comparison of S7 output with `tests/expected/`.
- Second review, not fixed: `delete-outside-scope` misses some path forms (finding 9); secret detection through folder-wide search (finding 10, part); the validator accepts a team with no gate (finding 13, part); a reviewer's verdict is not read by `accept` (finding 1, part; closed by D43).
- D43 to D47 are covered by unit tests only (`tests/factory/flow.test.mjs`). No live run has used a verdict, an optional stage, a group or the commit rule yet. For D46 in particular, whether the host really runs two role subagents at once from one message is untested here.
- D45: the commit rule does not cover the user's own session outside a run, or a commit made by a tool other than the git command line.
- Role limit stays at 8 plus the orchestrator (owner said on 2026-12-07 it may be raised; not needed for nine named agents).
- D47: the overlap check reads literal prefixes and tries a few sample paths. A pattern that starts with `**` and matches only deep inside an ignored folder (for example `**/*.sql` under `.engram/`) is not caught.
- (The agent adds items here.)
