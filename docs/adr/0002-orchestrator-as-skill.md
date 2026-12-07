# ADR-0002: Orchestrator as a main-session skill

- **Status:** Recommended (awaiting gate 2)
- **Date:** 2026-12-07

**Context.** A team needs a manager that starts roles as subagents. A role started as a subagent must not itself run the team.

**Problem.** Is the manager a skill in the user's ordinary session, or a main-session agent started with `claude --agent`?

**Alternatives.** (a) Skill in the main session. (b) Main-session agent: documented, but users must start the host differently and it does not exist on a skills-only install. (c) The orchestrator as a subagent: rejected, since roles must not nest.

**Decision.** (a). The orchestrator is `skills/<pack>/SKILL.md`. It names each role agent, checks first that the role agents exist, and never does a role's work.

**Justification.** The experiment showed a skill starting two named plugin roles in order. One command for the user, and the same file is the base of the skill variant.

**Trade-offs.** The orchestrator runs with the main session's tools, so its limits come from the hook during an active run, not from a tool list. Reliability over many runs is unmeasured until M2.

**Security impact.** The main session is the most privileged caller. The hook applies the orchestrator's action policy only while a run is active; outside a run it does nothing.

**Evidence.** 02-design section 1 (U2 verified, one run).
