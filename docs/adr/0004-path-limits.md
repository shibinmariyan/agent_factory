# ADR-0004: Path limits by hook and snapshot, not worktrees

- **Status:** Recommended (awaiting gate 2)
- **Date:** 2026-12-07

**Context.** File-changing roles must stay inside their paths. CLAUDE.md 5.5 allows worktrees or snapshots.

**Problem.** Which one, given that worktree isolation branches from the default branch?

**Alternatives.** (a) Worktree per role: clean attribution, but the role may not see uncommitted or feature-branch work, and results must be merged back. (b) Snapshot before and after each role step. (c) Hook check on file-edit tools only: misses shell writes.

**Decision.** (b) and (c) together. The hook denies file-edit tools outside the role's globs. `path-check` hashes the tree before and after and compares the changed set with the role's write paths, leaving a receipt.

**Justification.** Roles work on the user's real tree, so nothing has to be merged, and it works in a project without git.

**Trade-offs.** Copies of one role running at once cannot be told apart by the snapshot; the batch is checked as a whole. Hashing a very large tree is slow, so the walk skips ignored folders and uses git's file list when git is present.

**Security impact.** File-edit limits are `enforced`; shell writes are detected after the fact (`scripted`); writes outside the project are not seen at all.

**Evidence.** 01-research 2.1 and C2; 02-design section 1 (hook sees `tool_input.file_path`).
