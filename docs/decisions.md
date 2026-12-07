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
| D18 | Orchestrator placement | A skill in the main session that calls role subagents, confirmed by experiment before Phase 2 ends. Fallback: a main-session agent started with `claude --agent`. | Recommended (gate 1, decision 1) |
| D19 | Node.js floor | Node 22 or later for the factory, its packs and this build machine | Recommended (gate 1, decision 2) |
| D20 | Test harness | Non-interactive `claude -p` runs with a spend cap. `claude plugin validate --strict` is called when present. `claude plugin eval` is evaluated in Phase 2 before any custom harness is designed. | Recommended (gate 1, decision 3) |
| D21 | Minimum Claude Code version for packs | 2.1.295, so policy hooks can set `onFailure: "block"` | Recommended (gate 1, decision 4) |
| D22 | Channels for v1 | Claude Code plugin marketplace and skills.sh. VS Code after M5. Gemini CLI and Codex out of scope. | Recommended (gate 1, decision 5) |
| D23 | Supply-chain checklist | OpenSSF OSPS Baseline, Level 1 | Recommended (gate 1, decision 6) |
| D24 | Role agents and delegation | Every generated role omits the `Agent` tool, so roles cannot start subagents | Recommended (from `01-research.md` section 3) |

## Unresolved
- Owner to reconfirm the amended wording of D12 at gate 1 (D1, D10, D11 reconfirmed 2026-12-07).
- Phase 2: detail the validator rules and behavioural tests for model-written skill text (CLAUDE.md 5.2 step 3, 5.6).
- Phase 2: the restricted frontmatter subset, and the hand-written JSON schema checker design.
- Phase 2: which integrity controls a host or OS sandbox could make tamper-resistant, from Phase 1's sandbox research.
- Release: whether a git signing key is configured (signed vs annotated tags).
- Phase 1 (see `docs/factory/01-research.md` section 9): U1 hook `agent_type` for plugin subagents, U2 skill-directed subagent calls, U3 `onFailure: "block"` behaviour, U4 what `npx skills add` copies. All four need a small experiment (gate 1, decision 7).
- Phase 1: U5 ISO/IEC 42001 edition; U6 official texts of GDPR and India's DPDP Act (sites refused automated access); U7 content licences of the OSPS Baseline and the web Top 10; U8 date inconsistencies for the LLM Top 10 2026; U9 VS Code behaviour; U10 whether a plugin can ship settings.
- Phase 1: worktree isolation branches from the default branch (CLAUDE.md 5.5 path limits). Phase 2 chooses between worktrees with a defined base and the snapshot approach.
- Local-model testing: Ollama is not installed on the build machine, so packs will say "not tested on local models" until one is available.
- (The agent adds items here.)
