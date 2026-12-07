# ADR-0007: Setup and verify scripts in packs

- **Status:** Recommended (awaiting gate 2)
- **Date:** 2026-12-07

**Context.** A plugin cannot ship permission rules or require the sandbox, and a missing Node makes the hook block everything. The owner suggested letting an agent follow the README to set a pack up.

**Problem.** How does a user get the settings a pack needs, without an agent executing prose from a downloaded repo?

**Alternatives.** (a) README instructions for an agent to follow: unrepeatable, and the same pattern as the goal-hijack risk the packs guard against. (b) README for people only: users skip it. (c) A fixed `setup` script that prints and, on confirmation, writes the settings, plus a `verify` script.

**Decision.** (c), with a README for people. `setup` never writes without confirmation and never touches user-level settings. Limits that depend on it are labelled `user-responsibility`.

**Justification.** Deterministic, reviewable, and the user sees the exact change.

**Trade-offs.** One more step for the user. The pack cannot know whether setup was run, so it cannot claim those limits.

**Security impact.** Lets a user reach sandbox-backed limits. Editing a settings file is itself a privileged change, so the script shows a diff first.

**Evidence.** 02-design section 1 (U10); 01-research 2.4.
