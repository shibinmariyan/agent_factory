# Agent Factory workspace

An AI agent, acting as Principal AI Engineer, builds the **Agent Factory**: a skill that turns a request or a detailed brief into a governed agent pack. The pack is mapped to OWASP and other standards, with enforced permissions and approval gates, and it installs and runs on the user's own machine.

## Layout

| Path | Purpose |
|---|---|
| `CLAUDE.md` | Operating instructions for the Principal AI Engineer |
| `AGENTS.md` | Points other agents (VS Code Copilot, Codex) to CLAUDE.md |
| `docs/decisions.md` | Live decisions table. Edit it to change a default. |
| `docs/factory/`, `docs/adr/` | Where the agent writes its phase reports and ADRs |
| `catalog/standards-seed.md` | Candidate standards to verify in Phase 1 |
| `docs/references.md` | Design references and rejected sources (records, verified in Phase 1) |
| `requests/` | Brief template and test briefs (S7). The installed factory reads briefs from the user's project. |
| `policies/` | Test policies. The installed factory reads policies from the user's project. |

## Start

1. Unzip. The folder is already a git repository with an initial commit, so worktrees work straight away.
2. Open the folder in Claude Code (`claude`).
3. Paste: `Read CLAUDE.md and start.`
4. At each gate, review the phase report and reply `approved` (with any changes), or answer its questions.
5. Before milestone M2, add your real briefs to `requests/` (copy `_template.md`) so the evaluation also runs on your agents.
6. Delete any stale copies of older prompts (for example `task.md`) next to this folder so the agent doesn't read them.

New session at any point: `Read CLAUDE.md, docs/decisions.md and docs/factory/. Tell me the last approved gate and the next step, then wait.`

## Model choice

Use a strong model to *build* the factory. Use your users' likely models, including small local ones through Ollama, to *test* the packs it generates.
