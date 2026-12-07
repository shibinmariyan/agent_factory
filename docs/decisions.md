# Decisions log

Edit this file to change a decision. The agent reads it at the start of every session and keeps it current.

| # | Decision | Value | Status |
|---|---|---|---|
| D1 | Product | A factory that generates workflows, agents and multi-agent teams from a plain-English request or a detailed brief | Owner-approved |
| D2 | Distribution | Public GitHub repo, and skills.sh where the format allows | Owner-approved |
| D3 | Execution | Factory and packs run on the user's own machine. No hosting. | Owner-approved |
| D4 | Domains | Any domain. Software delivery and marketing are the first test cases. | Owner-approved |
| D5 | Primary target host | Claude Code. Other hosts are added after verification. | Recommended |
| D6 | Network access in packs | Off by default. Declared tools with reasons, confirmed by the user. | Recommended |
| D7 | Script language | Node.js, built-in modules only | Recommended |
| D8 | Licence | MIT for code. CC BY-SA 4.0 for any catalog file adapted from OWASP text. | Assumed |
| D9 | Factory skill name | `agent-factory` | Assumed |
| D10 | Standards baseline | OWASP Top 10 for Agentic Applications + OWASP Top 10 for LLM Applications (item level). Others by traits, at checklist level. | Owner-approved |
| D11 | Governance input | Organisation policies extracted into a closed vocabulary. Structured rules can only tighten. Free-text rules are instruction-only and not machine-checked. | Owner-approved |
| D12 | Agent brief input | Briefs at a path the user gives (default `.agent-factory/requests/`). Every detail is mapped or reported as not mapped. | Owner-approved |
| D13 | Public distribution | Owner's GitHub repo, installable through every channel verified in Phase 1. Publishing is always an owner gate. | Owner-approved |
| D14 | Enforcement labels | `enforced` (works without the model's cooperation) · `scripted` (deterministic script the model is told to run) · `instruction-only` | Recommended |
| D15 | Risk model | Gate by action category matched against commands and tool calls, not by per-tool risk rating | Recommended |
| D16 | Role skills | Generated from the spec by default. Existing skills only if the user names them, pinned and copied into the pack. | Recommended |
| D17 | Build order | Milestones M1 (generator, validator, S3) → M2 (S1, S7) → M3 (S5) → M4 (S2, S4) → M5 (S6) | Recommended (swap M1 and M2 if the dev team is needed first) |

## Unresolved
- (The agent adds items here.)
