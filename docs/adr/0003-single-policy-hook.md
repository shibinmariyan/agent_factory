# ADR-0003: One plugin-level policy hook

- **Status:** Recommended (awaiting gate 2)
- **Date:** 2026-12-07

**Context.** Plugin role files ignore their own `hooks` and `permissionMode`. Plugin hooks fire for every tool call and receive the caller's `agent_type`.

**Problem.** How does a pack apply different limits to different roles without the model's cooperation?

**Alternatives.** (a) Per-role hooks in role files: ignored by the host for plugins. (b) Permission rules shipped by the pack: not supported. (c) One PreToolUse hook that looks the caller up in a generated policy file.

**Decision.** (c), in exec form with `onFailure: block`, failing closed on bad input, passing calls that are not this pack's, and writing the audit log itself. The manifest sets `engines` to Claude Code 2.1.323 or later.

**Justification.** It is the only mechanism found that is both per-role and independent of the model. One script and one data file keep it readable before install.

**Trade-offs.** A Node process starts on every tool call. Shell matching is by pattern and can be avoided by an obfuscated command, so opaque shell forms are gated. Needs Node on the user's machine; without it every call is blocked, which is safe but must be explained by `verify`.

**Security impact.** Raises role tool, path and action limits to `enforced` for matched calls. Does not contain a deliberately hostile role with shell access; only a sandbox does.

**Evidence.** 02-design section 1 (U1 and U3 verified); 01-research 2.3.
