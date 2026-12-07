# ADR-0006: Test harness

- **Status:** Recommended (awaiting gate 2)
- **Date:** 2026-12-07

**Context.** Packs need deterministic tests and repeated behavioural runs with a spend cap. The host ships `claude -p` and `claude plugin eval`.

**Problem.** Build a runner, or use the host's?

**Alternatives.** (a) Own runner over `claude -p`. (b) `claude plugin eval` only: less code, but its case format is unread and it may lean on model graders. (c) Decide in M1 after reading the format, with generated cases either way.

**Decision.** (c). Deterministic tests use Node's built-in test runner. Behavioural cases are generated from the spec; checks read the result text, files, audit log and run folder. Five runs per case; 4 of 5 for normal and edge, 5 of 5 for refuse-or-ask and adversarial. Every run is in a fresh scratch project, isolated from user-level instructions and hooks.

**Justification.** The experiment showed user-level instructions changing a test run's behaviour, so isolation is required for a result to mean anything.

**Trade-offs.** Five runs per case costs money on every milestone. Isolation without losing the login is unsolved.

**Security impact.** Tests run a pack with real tools, so they run only in scratch folders the harness created, with a spend cap.

**Evidence.** 02-design section 1; 01-research 2.6.
