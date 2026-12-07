# ADR-0001: Repo and pack layout

- **Status:** Recommended (awaiting gate 2)
- **Date:** 2026-12-07

**Context.** One repo must serve the Claude Code plugin channel and skills.sh, and hold the factory plus several packs. The `skills` CLI copies a skill folder and nothing beside it.

**Problem.** Where do the factory's scripts, templates, catalog and schemas live so that both install routes get a working factory?

**Alternatives.** (a) Top-level `scripts/`, `templates/`, `catalog/`: tidy, but a skills.sh install would receive a skill with nothing behind it. (b) Top-level sources plus a build step that copies them into the skill: two copies to keep in step. (c) Everything inside the skill folder.

**Decision.** (c). A marketplace file at the root, `plugins/agent-factory/skills/agent-factory/` holding SKILL.md, scripts, templates, catalog and schemas, and published packs under `plugins/<pack>/`. A generated pack keeps its run scripts inside its main skill folder for the same reason.

**Justification.** One copy of every file, and the same folder works through both channels.

**Trade-offs.** Deep paths. The top-level `catalog/` and `schemas/` written in Phase 2 move in M1.

**Security impact.** None directly. Keeps the published factory identical across channels, so one review covers both.

**Evidence.** 01-research 5.1 (CLI copies the skill folder; discovers skills from plugin manifests), 2.5 (one repo, many plugins). U4 still to confirm by install.
