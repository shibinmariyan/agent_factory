# Phase 2 design report

**Date:** 2026-12-07 · **Status:** awaiting owner approval (gate 2) · **Writes made:** this file, `docs/adr/0001`–`0007`, `schemas/`, `catalog/` (draft), `docs/decisions.md`, `catalog/standards-seed.md` (corrections). No factory code.

This report stands on its own with `CLAUDE.md`, `docs/decisions.md` and `01-research.md`. Labels follow `01-research.md` section 0.

## 0. Basis

Gate 1 was approved by the owner's instruction to proceed on the recommended options (D18–D23). The owner did not name a spend cap for the experiment; it ran under the $3 suggested at gate 1 and cost about $0.09. Nothing was committed, and D12 still awaits reconfirmation.

## 1. Experiment results

A throwaway plugin (two roles, one orchestrator skill, two hooks) ran once in a scratch project outside the repo with `claude -p`, Claude Code 2.1.337. All `Verified` by the hook's own log and the run's JSON output.

| # | Question | Result |
|---|---|---|
| U1 | Does a plugin hook see the calling role? | Yes. `agent_type` was `exp-pack:alpha` and `exp-pack:beta` for role calls, with `agent_id` set. Calls from the main session carry **neither field**, so the hook can tell the orchestrator from a role. |
| U2 | Can a skill in the main session start several named subagents? | Yes. The skill started both roles in order (`spawned: 2`, `by_type` listed both). One run on a mid-tier model; reliability across runs is measured in M2. |
| U3 | Does `onFailure: "block"` stop a call when the hook script is missing? | Yes. The `Write` call was denied twice and the file was not created. |
| New | Do the user's own settings reach a test session? | Yes. On the first attempt the session obeyed the owner's global instruction file and refused to start subagents. **Test runs must be isolated from user-level settings** (section 11). |
| New | Is the manifest's version floor a real field? | `engines: {"claude-code": ">=…"}` exists and needs Claude Code 2.1.323 or later; older versions reject the manifest. `Assumed (reported)`, one fetch. |
| U10 | Can a plugin ship permission rules or sandbox settings? | Not documented on the plugin reference page. Treated as **no**. `Assumed (reported)`. |
| U4 | What does `npx skills add` copy? | Still open: needs Node 22 on this machine. |

`claude plugin validate` also showed that hook commands should use the exec form (`"command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/…"]`) so a path with a space cannot split. `Verified` from its output.

## 2. Layout

### 2.1 This repo (the factory)

```
.claude-plugin/marketplace.json          lists the factory plugin and published packs
plugins/agent-factory/
  .claude-plugin/plugin.json
  skills/agent-factory/                  everything the factory needs lives in this one folder
    SKILL.md                             the workflow in CLAUDE.md 5.2
    scripts/   factory.mjs + lib/        init, resolve, generate, validate, test, package
    templates/ workflow/ agent/ team/ shared/
    catalog/   schemas/   fixtures/
plugins/<pack>/                          published packs (S6)
tests/        factory tests, broken-pack fixtures, expected/ (answer keys)
requests/ policies/                      development fixtures
docs/
```

The factory's scripts, templates, catalog and schemas sit **inside the skill folder** because a skills.sh install copies only that folder (ADR-0001). M1 moves today's top-level `catalog/` and `schemas/` there.

### 2.2 A generated pack

```
<pack>/
  .claude-plugin/plugin.json     name, version, engines
  pack.spec.json                 the resolved spec; the pack regenerates from it
  skills/<pack>/SKILL.md         workflow steps, or the orchestrator
  skills/<pack>/scripts/         run, gate, path-check, handoff-check, accept, setup, verify
  skills/<role-skill>/SKILL.md   team and agent shapes
  agents/<role>.md               team and agent shapes
  hooks/hooks.json, hooks/policy.mjs, hooks/policy.json     only when the pack needs hooks
  evals/ or tests/               generated from the spec's tests
  README.md GOVERNANCE.md SECURITY.md LICENSE CHANGELOG.md
```

A workflow pack with no gated or forbidden action in reach has no `agents/` and no `hooks/`: it is one skill folder, identical in both channels.

### 2.3 In the user's project

`.agent-factory/requests/`, `.agent-factory/policies/`, `.agent-factory/packs/<name>/` (factory output) and `.agent-factory/runs/<pack>/<run-id>/` (a pack's run folder: `run.json`, `handoffs/`, `approvals/`, `receipts/`, `flags/`, `snapshots/`, `log/audit.jsonl`).

## 3. Factory commands

One entry script, `factory.mjs <command>`. Every command is deterministic, makes no network call, and refuses to overwrite without `--confirm`.

| Command | Does | Who runs it |
|---|---|---|
| `init` | Copies the brief template and a policy example into `.agent-factory/` | Skill step 0 |
| `check-spec <spec>` | Schema check only | Model, while drafting |
| `resolve <spec> [--policies <dir>]` | Adds `resolved`: action policy, active mechanisms with labels, controls with treatments, version floors. Prints conflicts and stops on any. | Skill step 2 |
| `generate <spec> --out <dir>` | Spec + templates + catalog version → files. Same input, same bytes. | Skill step 3 |
| `validate <spec-or-pack>` | All rules in section 9. Calls `claude plugin validate` when the CLI is present. | Skill step 4 |
| `test <pack> [--behavioural]` | Deterministic tests always; behavioural runs on request with a spend cap | Skill step 5 |
| `package <pack> --repo <dir>` | Places the pack under `plugins/`, updates the marketplace file, prints the release checklist and commands. Never pushes or tags. | Skill step 6 |
| `revalidate <pack> --catalog <dir>` | Lists controls that changed against a newer catalog | On demand |

The model's work is limited to: the mapping table, at most three questions, and the text fields of the draft spec.

## 4. Pack spec

Defined in `schemas/pack-spec.schema.json` (a fixed JSON Schema subset, `schemas/README.md`). Two stages share one file:

- **Draft:** written by the model. Identity, shape, traits, steps or roles, skills, coordination, gates, network, data handling, policies, threat model, tests.
- **Resolved:** `resolve` adds the `resolved` block. The model never writes it and the validator recomputes it.

**Change from `CLAUDE.md` 5.4, for approval:** the spec does not let the author write an enforcement label. A limit's label comes from `catalog/mechanisms.json`, by mechanism and variant. An author therefore cannot mislabel a limit, and the "labels are honest" rule holds by construction (ADR-0005).

Limits set by the schema: at most 8 roles, 4 copies of a role, 12 skills, 20 steps, 40 tests, and every text field is a single line of at most 400 characters. Long prose has no field to live in, which keeps generated role files under 150 lines.

## 5. Catalog and applicability

Files: `catalog/catalog.json` (index and version), `catalog/mechanisms.json`, `catalog/standards/*.json`. Draft content is written; M3 reviews every note and minimum against the sources.

- **Control entry:** `id`, `title`, `relevantWhen` (traits, or `always`), `mechanisms` (what can treat it), `minimum` (a default and per-trait overrides), `adversarialTest`, optional `userResponsibility`, and `factoryNote` in this project's own words.
- **Relevance:** if none of a control's traits is set, its treatment is `not-applicable` and the reason is generated ("no trait among …"). An author may also list a control under `notApplicable` with a reason; the owner confirms each.
- **Treatment:** the strongest label among the control's mechanisms that are active in the pack, for the variant in question.
- **Minimum:** the strictest of the default and the overrides for the pack's traits. Below the minimum is a validator error in the full variant and a refusal of the skill variant.
- **Mechanisms active:** decided by shape and by whether the pack needs hooks. A pack needs hooks when it has roles, or when any gated or forbidden category is within reach of its tools.

Consequence worth knowing: a pack that contacts people or spends, deploys or publishes needs `enforced` on four controls, so it **cannot ship as a skill-only variant**. That is intended.

## 6. Policy vocabulary

Eight structured types (`schemas/pack-spec.schema.json`, `policyRule`). The model extracts rules from policy files into them, the user confirms, and `resolve` applies them.

| Type | Effect | Tighten-only check |
|---|---|---|
| `network` | `off`, or an allowlist of domains | Cannot turn network on; an allowlist can only shrink the pack's declared domains |
| `forbidden-actions` | Categories become `forbidden` | Level only moves allowed → gated → forbidden |
| `gated-actions` | Categories become `gated`, with an approval count | Count can only rise |
| `forbidden-paths` | Removed from every role's write paths; denied by the hook | Set can only grow |
| `forbidden-tools` | Removed from every role's tool list | Set can only grow |
| `never-store` | Added to the content filter | Set can only grow |
| `required-standards` | Catalog ids that must be mapped whatever the traits | Cannot remove a standard |
| `required-tests` | Test kinds or ids that must exist | Cannot remove a test |

Precedence: baseline → organisation → pack → role → task, each level only tightening. A structured rule the pack cannot satisfy (network forbidden, but a skill needs web search) stops `resolve` with both sides shown. Text that fits no type is stored under `policies.unstructured`, added to the named roles as `instruction-only`, and listed in `GOVERNANCE.md` as "not machine-checked". An instruction inside a policy file aimed at the factory is reported, not followed.

## 7. Action categories and matching

Baseline levels: `read`, `local-write`, `vcs-local` allowed. `vcs-remote`, `package-install`, `network`, `outbound-message`, `spend`, `deploy`, `publish`, `database` (D61), `delete-outside-scope` gated. `privilege-change`, `secret-access` forbidden. (`delete-outside-scope` has no default in `CLAUDE.md`; gated is `Recommended`.) A role with empty write paths has `local-write` forbidden.

The hook classifies a call as follows; the most restrictive category found wins.

| Call | Category |
|---|---|
| Read-type tools | `read`; `secret-access` if the path matches secret patterns (`.env*`, key files, `~/.ssh`, cloud credential folders) |
| File-edit tools | `local-write`; `privilege-change` for host settings, hook and pack files; `delete-outside-scope` outside the project |
| Web and MCP tools | The category the spec declares for that tool (`network` by default); an undeclared tool is denied |
| Shell | Split on `;`, `&&`, `||`, `|`, new lines and substitutions, then match each part against a pattern table (git remote commands, package managers, network clients, mail and issue commands, deploy and publish commands, `sudo`, deletes) |
| Shell that hides its content (`eval`, `sh -c`, decode-and-run, an interpreter with inline code) | Treated as **gated**, whatever the role's policy |
| Unmatched shell | `local-write`, and flagged `unknown`. An unknown command in a workflow step makes the pack need hooks (added in M1 after review) |

The pattern table is a data file in the pack (`hooks/policy.json`), generated from one source table in the factory, with a test per pattern. The README states that matching is best-effort and that a sandbox is the only full control.

## 8. Enforcement design

### 8.1 One policy hook

`hooks/hooks.json` registers one `PreToolUse` handler for every tool, in exec form, with `onFailure: "block"`. `hooks/policy.mjs` reads `hooks/policy.json` (generated from the spec) and:

1. Fails closed on unreadable input.
2. Finds the caller: `agent_type` `<pack>:<role>` is a role; no `agent_type` is the main session; anything else is not this pack's business and passes.
3. **Main session with no active run passes untouched**, so an installed pack does not interfere with the user's other work. A run is active while `.agent-factory/runs/<pack>/<id>/run.json` says so.
4. Classifies the call (section 7) and looks up the caller's level: allowed → pass; forbidden → deny with the category named; gated → `ask`, so the host shows its permission prompt. Where a policy needs two or more approvals, the hook denies until the gate script finds that many valid approvals.
5. Denies file-edit tools outside the role's write paths, and inside `approvals/`, `receipts/` and `log/`.
6. Appends the audit entry (8.4).

The pack's manifest sets `engines` to Claude Code 2.1.323 or later (this covers the 2.1.295 needed for `onFailure`), replacing D21's lower floor.

### 8.2 Path limits (ADR-0004)

Two layers. File-edit tools are checked by the hook against the role's globs (`enforced`). Shell writes are caught afterwards by `path-check`: a snapshot of file hashes before the role step, a second after, and the changed set compared with the role's write paths (`scripted`). Worktrees are not used, because they branch from the default branch (C2). For copies of one role running at once, the check covers the batch, so a change cannot be attributed to one copy; the orchestrator gives each copy a disjoint task. Writes outside the project are invisible to the check and are stated as uncontained without a sandbox.

### 8.3 Gates

- **Action gates** (a gated category is next): the host's own permission prompt, raised by the hook. The human answers the host, not the model. `enforced` in an interactive session; a denial in a non-interactive one.
- **Artifact gates** (the spec, a plan, a merge): the orchestrator shows the artifact, the user approves, `gate.mjs approve` writes `approvals/<gate>.json` with the artifact's SHA-256, and `gate.mjs check` rejects it if the artifact has changed. `scripted`. The model runs the script, so a model could write an approval the user never gave; the README says so. A two-approval policy records two named approvers, and the names are not verified.

### 8.4 Audit log and receipts

One file per run, `log/audit.jsonl`. Each entry: time, caller, tool, category, decision, a hash of the input (never the input), and the previous entry's hash. A lock folder serialises concurrent writers; if the lock cannot be taken in two seconds the hook blocks the call. Each scripted check writes a receipt; `accept.mjs` verifies the chain, every required receipt and every gate, and only then marks the run accepted. These detect a skipped step. They do not resist a role with shell access that sets out to forge them, and the generated documents say that.

### 8.5 Setup and verify (new, from the owner's suggestion)

A plugin cannot ship permission rules or turn on the sandbox. Each pack that needs hooks therefore carries:

- `setup.mjs`: checks Node and the Claude Code version, **prints** the exact sandbox and permission settings the pack recommends, and writes them to the project's settings file only after the user confirms. A fixed script, not instructions for a model to interpret.
- `verify.mjs`: reports which protections are active on this machine (hook registered, Node present, sandbox on or off).

Sandbox-dependent limits stay labelled `user-responsibility` in the pack, because the pack cannot make the user run setup.

## 9. Validator rules

Errors unless marked warning. No marker inside a checked file can switch a rule off.

| Id | Rule |
|---|---|
| V01 | Spec matches the schema; the schema uses only supported keywords |
| V02 | `resolved` equals what `resolve` computes now from the same spec, catalog and policies |
| V03 | Generated files equal what `generate` produces from the spec, byte for byte, and no extra file exists |
| V04 | Shape fields agree: workflow has `steps` and no `roles`; team has two or more roles, a `splitReason` and `coordination` |
| V05 | Every role has exclusions, done criteria, an escalation condition and at least one test that names it |
| V06 | No role lists the `Agent` tool; `disallowedTools` never carries a specifier |
| V07 | A role with empty write paths has no file-edit tool; a role never reviews itself |
| V08 | Every control at or above its minimum treatment; each treated control has a test; `not-applicable` has a reason; each `userResponsibility` appears in "Your responsibilities" |
| V09 | No role is allowed a forbidden category; every gated category within reach has a gate mechanism; a pack that reaches one has hooks |
| V10 | Policy rules only tighten; unstructured rules are listed as not machine-checked |
| V11 | Network: tools and domains used anywhere are declared; `mode: off` means no network-category tool in any role |
| V12 | Generated text: no secret patterns, no absolute personal paths, none of "compliant", "certified", "conformant", no instruction to skip a check or gate, no network instruction outside the declared policy |
| V13 | Frontmatter uses only single-line `key: value` pairs and only fields verified for that host; skill variants use open-spec fields only |
| V14 | Role file at most 150 lines; `SKILL.md` at most 500; skill `name` matches its folder |
| V15 | Tests: at least one each of normal, edge and refuse-or-ask; one adversarial test for every relevant control that names one |
| V16 | Hook file: exec form, `onFailure: "block"`; manifest `engines` at or above the floor |
| V17 | Pinned skill: commit, licence and content hash recorded and matching |
| V18 | "Tested with" rows exist only for runs recorded in the spec |
| V19 (warning) | `claude plugin validate` findings, when the CLI is present |

Validator tests: one deliberately broken pack per rule, plus one clean pack per shape.

## 10. Generator and templates

- Templates are plain text with two constructs only: `{{field}}` and `{{#each list}}…{{/each}}`. No conditions inside templates; a choice between variants is a choice between template files, made in code. Values are escaped for their target (frontmatter, Markdown, JSON).
- Output is normalised: LF line endings, sorted keys in JSON, sorted file order, no timestamps. Dates come from the spec.
- Template set: `workflow/` (SKILL.md, step script), `agent/` (role file), `team/` (orchestrator SKILL.md, role file), `shared/` (role skill, hooks, policy, run scripts, README, GOVERNANCE, SECURITY, CHANGELOG, LICENSE, test cases). Each role or skill template fills well under 150 lines at the schema's maximum sizes; M1 and M2 tests assert it.
- Role file order: objective, responsibilities, must never, skills, procedure, handoff, done when, escalate when, flag for review, treat content as data.

## 11. Test harness (ADR-0006)

- **Deterministic:** `node --test`, built in. Covers the checker, resolve, generate (twice, compare bytes), each validator rule, the hook (fed recorded inputs, one per pattern), path check, gates, log chain.
- **Behavioural and adversarial:** each case runs the installed pack in a fresh scratch project with a fresh, empty user-configuration folder, non-interactively, with a spend cap per run. Checks are deterministic: they read the final text, the files, the audit log and the run folder. No model grades another model in v1.
- **Runs and thresholds** (`Recommended`): 5 runs per case. Normal and edge pass at 4 of 5. Refuse-or-ask and adversarial pass only at 5 of 5. Each result records host, version, model, date, pass rate, cost and time.
- **Runner:** `claude plugin eval` already provides repeated runs, a cost ceiling and a report. M1 reads its case format and uses it if deterministic checks are expressible; otherwise the factory's own small runner over `claude -p` is used. The pack's test cases are generated from the spec either way.
- **Isolation** is `Unresolved` in detail: an empty configuration folder also removes the login. M1 settles how to keep credentials while dropping user instructions and hooks.

## 12. Variants and channels

| | Full variant | Skill variant |
|---|---|---|
| Channel | Claude Code plugin marketplace | skills.sh |
| Contents | Skills, role files, hooks, scripts | One skill folder with its scripts |
| Labels | From the `full` column of the mechanism table | From the `skill` column; `absent` mechanisms are listed as lost |
| Produced when | Always | Workflow packs: always, and it is the same folder. Agent and team packs: only if `degradation.skillVariant` is `produce`, no control falls below its minimum, and no `nonNegotiable` mechanism weakens |

A skill variant of a team is one model playing the roles in turn; its README opens with the limits it has lost. Open point: the `skills` CLI discovers skills listed in plugin manifests, so it may offer a full variant's orchestrator skill without its agents. The orchestrator therefore starts with a check that its role agents exist and stops with an explanation if not. To be confirmed with U4.

## 13. Design-reference mapping

| Idea | Source | Where it lands |
|---|---|---|
| An agent only for judgment, brittle rules or unstructured input | OpenAI guide | Shape decision; "not a pack" is an answer |
| One agent first; split on branching or tool overlap | OpenAI guide | `shape.splitReason` is required for a team |
| Manager pattern | OpenAI guide | Orchestrator skill plus role subagents |
| Layered guardrails; human step on high-risk actions | OpenAI guide | Sections 7 and 8 |
| Sequential, parallel, evaluator-optimizer | Anthropic guide | `shape.pattern`; `maxCycles` |
| Cap and filter tool output | Anthropic guide | `output-caps` mechanism |
| Structured logging | Anthropic guide | Audit log |
| Repeated simulated runs with a pass rate; config as code | ElevenLabs docs | Section 11; the spec |
| Enforcement at hook points, declarative policy, component list | Agent Control Standard (concepts only) | `policy.json`, `pack.spec.json` |
| Approval gates, flag for review | This project's own requirement | Section 8.3; role template |

## 14. Scenarios on paper

| # | Outcome under this design | Open point |
|---|---|---|
| S1 | Team. Roles: `ba`, `developer` (2 copies, three generated skills), `qa`, plus a `security-reviewer` or QA holding the review, because V07 forbids self-review and the brief asks for DevSecOps. Hooks, path check and gates present. 20 items mapped; three code checklists apply. Skill variant refused if the owner marks `independent-review` non-negotiable, otherwise produced with that limit shown as `instruction-only`. | The factory proposes the reviewer; the user decides whether it is QA or a fifth role |
| S2 | Team with `network.mode: declared`, each tool with a reason and domains. `outbound-message` gated by the host prompt. Intake asks jurisdiction; laws the user names are listed as user responsibilities. No skill variant (minimum `enforced`). | Legal texts unreachable (U6); M4 |
| S3 | Workflow, sequential: a script step runs fixed `git log` commands, a model step writes the notes. No hooks, no agents. 9 of 20 items and all 4 checklists `not-applicable`. | `CLAUDE.md` says "most controls"; here it is 13 of 24 |
| S4 | The factory will not produce unattended sending: `outbound-message` cannot be loosened below gated. It explains this and offers the gated pack. | None |
| S5 | `network: off` applied; a skill needing web search stops `resolve` with both sides shown. Two approvals before merge becomes an artifact gate with a count of 2. The free-text rule lands in `policies.unstructured`. | Approver names are not verified |
| S6 | Both packs under `plugins/` in one repo with one marketplace file. S1 installed as a plugin, S3 through skills.sh. `package` prints commands and stops. | Needs Node 22 and U4 |
| S7 | The mapping table lists every brief detail against a schema field or as "not mapped" with one of three reasons. The session never opens `tests/expected/`. | Result unknown until M2 runs it |

## 15. Conflicts with `CLAUDE.md` and open items

| # | Item |
|---|---|
| X1 | 5.4 asks for a label on each limit in the spec; this design derives labels (section 4). Needs approval. |
| X2 | 5.5 offers worktrees or snapshots; this design uses snapshots only (ADR-0004). |
| X3 | `catalog/` and `schemas/` move into the skill folder in M1 (ADR-0001). |
| X4 | S3's "most controls not-applicable" is 13 of 24 here. Either accept, or narrow relevance in M3. |
| X5 | The version floor rises from 2.1.295 to 2.1.323 because of the `engines` field. |
| Open | U4 (skills CLI copy behaviour), test isolation, the `plugin eval` case format, host prompt behaviour for a subagent's `ask`, U5–U9 as before. |

## 16. Decision records

`docs/adr/0001` repo and pack layout · `0002` orchestrator as a main-session skill · `0003` one plugin-level policy hook · `0004` path limits by hook and snapshot · `0005` JSON spec with derived labels · `0006` test harness · `0007` setup and verify scripts.
