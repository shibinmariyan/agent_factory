# Phase 3 build plan

**Date:** 2026-12-07 · **Status:** written together with M1 at the owner's instruction (gate 2 reply: "approve, and plan and M1 together"). Reviewed at the M1 gate.

`F` below means `plugins/agent-factory/skills/agent-factory/`.

## Milestone M1: generator, validator, workflow shape, S3

| Package | Files (exclusive) | Depends on | Acceptance |
|---|---|---|---|
| P1.1 Move and manifests | `F/catalog/`, `F/schemas/` (moved), `.claude-plugin/marketplace.json`, `plugins/agent-factory/.claude-plugin/plugin.json` | none | `claude plugin validate` reports no error for the marketplace and the plugin |
| P1.2 Schema checker | `F/scripts/lib/schema.mjs`, `util.mjs` | P1.1 | Rejects unsupported keywords; accepts and rejects the fixture specs as expected |
| P1.3 Action classifier | `F/catalog/action-patterns.json`, `F/scripts/lib/classify.mjs` | P1.1 | One test per pattern group; hidden-content shell is classified opaque |
| P1.4 Resolve | `F/scripts/lib/catalog.mjs`, `resolve.mjs` | P1.2, P1.3 | S3 fixture resolves to 13 of 24 controls not-applicable; no control below its minimum |
| P1.5 Generator and workflow templates | `F/scripts/lib/template.mjs`, `generate.mjs`, `F/templates/workflow/`, `F/templates/shared/` | P1.4 | Two runs give identical bytes; generated plugin passes `claude plugin validate` without errors |
| P1.6 Validator | `F/scripts/lib/validate.mjs` | P1.5 | A clean pack passes; one broken fixture per implemented rule fails with that rule's id |
| P1.7 Entry script and factory skill | `F/scripts/factory.mjs`, `F/SKILL.md`, `F/fixtures/` | P1.6 | `init`, `check-spec`, `resolve`, `generate`, `validate`, `test` run from a clean project |
| P1.8 Behavioural runner | `F/scripts/lib/behave.mjs` | P1.7 | Runs a case N times in scratch projects with a spend cap and records host, model, pass rate, cost |
| P1.9 Tests | `tests/factory/*.test.mjs`, `tests/fixtures/` | all | `node --test` passes |
| P1.10 S3 and report | `docs/factory/04-M1.md` | all | The factory skill, run in a separate session, produces the S3 pack; the pack validates; it installs through the `skills` CLI into a clean folder; its tests are run and recorded |

Rules implemented in M1: V01–V05, V08–V15, V18, V19, for the workflow shape without hooks. A spec that needs roles, hooks, gates or policies is refused by `generate` with a message naming the milestone that adds it. V06, V07, V16, V17 arrive in M2.

## Milestone M2: team shape, hooks, S1 and S7

| Package | Files | Acceptance |
|---|---|---|
| P2.1 Policy hook | `F/templates/shared/hooks/` | Recorded hook inputs: allowed passes, forbidden denied, gated asks, bad input blocks, other plugins' calls pass |
| P2.2 Run scripts | `F/templates/shared/run/` (run, gate, path-check, handoff-check, accept, setup, verify) | Tampered approval rejected; missing receipt blocks acceptance; edited log detected; out-of-path change reported |
| P2.3 Team and agent templates | `F/templates/team/`, `F/templates/agent/` | Role files at most 150 lines at schema maximum; no role has the `Agent` tool |
| P2.4 Validator V06, V07, V16, V17 | `validate.mjs` | Broken fixture per rule |
| P2.5 S1 through the plugin channel; S7 mapping against the answer key | report | Install from a clean folder; behavioural and adversarial runs recorded; evaluator compares S7 to `tests/expected/` |

## Milestone M3: catalog and policies, S5

Review every catalog note and minimum against its source. Policy extraction and tighten-only checks (V10 in full). `revalidate` against a newer catalog. S5.

## Milestone M4: network and outreach, S2 and S4

Declared network tools, domain lists, `outbound-message` gating, jurisdiction questions, user-named laws as responsibilities. Retry U6.

## Milestone M5: skill variants and publishing, S6

Skill variant generation from `degradation`, the `package` command, release checklist, both packs in one repo, install tests through both channels.

## Every milestone

Build → `node --test` → behavioural and adversarial runs → at least one unseen brief from the owner → fresh reviewer against `CLAUDE.md` section 2 → report → gate. A milestone without an unseen brief is reported as not complete.

## Parallel work

M1 is built by the lead in one tree: its packages share `util.mjs` and the spec schema and are too small to split safely. From M2, P2.1, P2.2 and P2.3 have separate file sets and may run in parallel worktrees after the hook policy format is committed.
