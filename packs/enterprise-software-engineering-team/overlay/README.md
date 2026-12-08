# enterprise-software-engineering-team

A multi-agent software engineering team made of an orchestrator and eight Claude Code subagents, for a developer or a small team who want one request taken from requirements to a security-reviewed, tested commit on a local branch, with human approval of the plan.

> **Status: 0.4.0-pre.1, pre-release. 10 of its 58 claims about what it controls are below their minimum ([GOVERNANCE.md](GOVERNANCE.md) lists each one), so there is no stable version yet. No run has reached a commit yet.** Sonnet, all roles on Sonnet (2026-12-08, Claude Code 2.1.337, a one-route change): one run passed the security review and QA with 3 of 3 acceptance criteria verified, then stopped before the commit because the hook refused three of JARVIS's own commands (two that named the run folder, and a `git commit` whose message held braces and escaped quotes), each stop needed an answer, and the run's money cap was reached. The commit step is checked by a hook test, not yet by a live run: the refused commit was traced to an escaped quote in its message, which the hook reads as a hidden command, and the commit is now made by the run script, which reads its message from a file (checked by regression tests, not yet by a live run). The pack's behavioural test therefore records 0 of 1. The deterministic checks (validator, reproducible build, hook and run-script tests) pass.
>
> Tokens for that run, read by the run script from the host's records, up to the QA pass:
>
> | Who | Stage | Out | Cache read | Cache write |
> |---|---|---|---|---|
> | JARVIS | whole run | 17,422 | 1,994,414 | 59,931 |
> | VISION | onboarding | 9,867 | 185,601 | 41,110 |
> | KAREN | test plan | 4,126 | 65,787 | 21,492 |
> | H.E.R.B.I.E. | backend | 3,769 | 113,514 | 30,199 |
> | E.D.I.T.H. | security review | 5,422 | 67,535 | 30,868 |
> | KAREN | QA | 7,641 | 207,031 | 26,776 |
> | KAREN | QA, fix cycle 1 | 4,489 | 76,307 | 23,135 |
> | Total | | 52,736 | 2,710,189 | 233,511 |
>
> One run is an indication, not an average. An earlier run with JARVIS on Opus stopped at QA; its figures are in [PACK-README.md](PACK-README.md).

## How it is built

```mermaid
flowchart TD
    U([You]) -->|request and approvals| J[JARVIS orchestrator]
    J -->|starts one role per stage, with a model tier| R[Role subagent]
    J -->|begin, end, skip, approve, accept| S[Run script]
    R -->|code and documents, own write paths only| P[(Project files)]
    R -->|handoff| I[(Inbox file)]
    I --> S
    S -->|checks, then copies| H[(Run folder: handoffs, verdicts, usage)]
    S -->|status and verdicts| J
    K{{Policy hook}} -. checks tool calls .-> R
    K -. checks role starts and git .-> J
    J -->|commit after QA passes| G[(Local task branch)]
```

You talk only to JARVIS. Each role is a separate subagent with its own tools and write paths. The run script is a fixed program that JARVIS is told to run; the policy hook works without the model's cooperation.

## Quick start

Requires Claude Code 2.1.323 or later and Node.js 22 or later, in a git repository that has at least one commit.

```bash
claude plugin marketplace add shibinmariyan/enterprise-software-engineering-team
claude plugin install enterprise-software-engineering-team@enterprise-software-engineering-team
```

Then ask for the job in plain words, in a Claude Code session in your project:

```text
Use enterprise-software-engineering-team: add a GET /health endpoint to the API in backend/ that returns the service version from backend/package.json, with a test. Ticket MT-1.
```

JARVIS sizes the request, shows its reason, and asks you before it leaves any optional stage out. On a first run in a project it starts with onboarding. Install it as a plugin, not as plain skills: a skills-only copy does not run, because one model playing every role removes the separation between author and reviewer. Read the files under `hooks/` and `skills/enterprise-software-engineering-team/scripts/` before installing, because an installed plugin runs on your machine with your permissions.

## What a run looks like

JARVIS runs the stages in order. VISION writes the project facts on a first run. GRIOT writes requirements and acceptance criteria. VISION designs and JOCASTA assesses the database. KAREN writes the test plan, and then you give human approval of the plan. The developers build. E.D.I.T.H. does the security review and code review. KAREN runs the QA. Only after QA passes does JARVIS commit.

```mermaid
flowchart LR
    A([Request]) --> B{JARVIS sizes it}
    B --> ON[onboarding]:::opt --> RQ[requirements]:::opt
    RQ --> DS[design]:::opt & DA[db-assessment]:::opt
    DS & DA --> DD[db-design]:::opt --> AL[db-alignment]:::opt --> TP[test-plan]:::opt
    TP --> PA{{Plan approval by you}}
    subgraph BUILD [build]
        BE[backend]:::opt
        FE[frontend]:::opt
        INF[infrastructure]:::opt
    end
    PA --> BE & FE & INF
    BE & FE & INF --> DR[db-review]:::opt --> SR[security-review] --> QA[qa] --> C([Commit on local task branch])
    AL -. "fail: back to db-design" .-> DD
    DR -. "fail: back to the author" .-> BUILD
    SR -. "fail: back to the author, at most 3 times" .-> BUILD
    QA -. "fail: back to the author" .-> BUILD
    classDef opt stroke-dasharray: 5 5
```

Dashed boxes are optional stages. The security review and QA always run.

JARVIS asks you before leaving an optional stage out. `design` and `db-assessment` run at the same time, and so do `backend`, `frontend` and `infrastructure`. db-alignment, db-review, the security review and QA each give a verdict that blocks everything after it until it is `pass`. A failed verdict sends the work back to the stage of the role that wrote it, at most 3 times for a stage; then the run stops for you. db-alignment and db-review come back automatically when database files change.

## The team

| Name | Role | May change |
|---|---|---|
| JARVIS | Orchestrator: runs the stages, records approvals, commits | the run's `plan.md` and `decisions.md`, and the commit after QA passes. During a run the hook refuses its other file edits and limits its shell to a short list |
| GRIOT | Business analyst: requirements and acceptance criteria | `docs/brd/`, `docs/prd/` |
| VISION | Technical architect: project context, design, API contract, ADR drafts, database alignment check | `docs/architecture/`, `docs/tdd/`, `docs/lld/`, `docs/adr/` |
| JOCASTA | Database architect: assessment, schema and migration design, database review | `docs/database/` |
| H.E.R.B.I.E. | Backend engineer | backend, migration and test folders |
| FRIDAY | Frontend engineer | frontend folders |
| D.U.M.-E | DevOps and cloud architect; writes infrastructure and pipeline files and applies nothing | infrastructure and pipeline folders |
| E.D.I.T.H. | DevSecOps reviewer; does not change code | `docs/security/` |
| KAREN | QA engineer; does not change application code | her own end-to-end and API test folders, `docs/test/`, `docs/changes/`, `docs/INDEX.md` |

E.D.I.T.H. checks each change against the ten OWASP Top 10:2025 categories, reports a finding with severity, file and line, and blocks a pass on any critical, high or medium finding. Roles that write code never review it. Each role runs on a model level, not a named model: design and review roles run on JARVIS's own tier, never above Opus, and build roles run one tier lower, never below Sonnet. During a run the hook refuses a role started on any other tier.

## When to use it, and when a single session is better

Use the team when a change needs a second pair of eyes: a new feature, a bug fix or a change that touches several folders, a sign-in or permission change, a database change, or a new project. These are the changes where an independent security review and a QA verdict on tests that were actually run are worth the extra agents.

JARVIS sizes each request first as trivial, light, standard or complex, and shows its reason. A light change, such as one new route that repeats an existing pattern, runs only the test plan, one developer, the security review and QA (and onboarding on a first run). A change in a sensitive area (sign-in, permissions, handling of user input, a query, a secret's name, a dependency, a pipeline or infrastructure file, personal data) is never trivial or light.

A single session is the better choice for a trivial change: one file, nothing a user or another program can observe, no test to change, no sensitive area. In the team it still uses three agents (the one role, E.D.I.T.H. and KAREN). JARVIS tells you a single session is cheaper and lets you choose. If you choose a single session, JARVIS stops and does no work, so you then work without the team. A single session has no independent security review and no QA verdict.

For scale: the one-route change in the status note used about 3.0 million tokens in all on Sonnet (52,736 out; the rest read from or written to the cache) and did not reach its commit. JARVIS used 69% of them. A small change is cheaper in a single session.

## Security model

- Each role is a separate subagent with its own tool list; no role has the Agent tool, so none can start another subagent.
- A policy hook checks every tool call without the model's cooperation: it refuses file edits outside the role's write paths, secret files, `.claude/` folders and changes to `CLAUDE.md`, and it asks you before a shell command in a gated category (network, package install, database, deploy, remote git); where nobody can answer, it refuses.
- The author never reviews its own work: E.D.I.T.H. and KAREN cannot change the code they judge, and the commit is refused until QA has passed and on `main` or `master`.
- The pack limits what a prompt injection can do; it does not prevent one. Roles are told to treat files and tool output as data, which is an instruction, and the hook and your host's permission prompt limit what an injected instruction can do.
- The hook matches command text, so a command written to hide what it does can bypass it. Turn on the host's sandbox: it limits where a shell command can write, and it does not protect files inside your project (see "Limitations" below). See [SECURITY.md](SECURITY.md) to report a vulnerability and [GOVERNANCE.md](GOVERNANCE.md) for the mapping to the OWASP lists, which is not a certification.

## What it never does

These hold for the team as the pack defines it. The hook holds each only as far as it can match command text (see the security model). `GOVERNANCE.md` gives the label of each claim, and says which are below their minimum.

- **Push.** JARVIS is told never to push or open a remote pull request without your approval for that one action. The hook treats `git push`, `git pull`, `git fetch`, `git clone`, `gh` and similar as remote git and asks you; where nobody can answer, it refuses.
- **Use git, except JARVIS locally.** Only JARVIS uses local git: it makes the task branch and the commit. Every other role is denied local git commands such as `add`, `commit` and `checkout`. JARVIS never runs `git init`, never sets a git setting or identity, and the hook refuses its commit before QA has passed and on `main` or `master`.
- **Deploy.** No role applies or deploys anything. D.U.M.-E writes the files and the exact commands for you to run. Deploy tools such as `kubectl`, `terraform` and cloud command-line tools are gated: the hook asks you first.
- **Install.** No role installs a package, an Engram graph or a skill. Package managers are gated: the hook asks you first.
- **Use the network.** No role has a web tool, and the pack adds no MCP server. Shell network commands such as `curl` are gated: the hook asks you first. E.D.I.T.H. reports dependency scanning and dynamic testing as not run, with the command for you.
- **Touch a database.** No role runs a database client, a dump or restore, a migration or a seed; the role writes the exact command for you to run.

## Limitations

[PACK-README.md](PACK-README.md) lists the general limitations and the table of controls with their labels. Also note:

- **Status.** This is a preview. No run has reached a commit yet (see the status line above).
- **Check the write paths against your project.** Each role's folders are fixed when the pack is generated (for example `backend/**`, `frontend/**`, `src/components/**`). If your project uses a different layout, a role's work fails its path check. Regenerate the pack from `pack.spec.json` with your project's folders.
- **Turn on your host's sandbox.** Command matching can be bypassed. With the sandbox on, a shell command from the team could not write outside the project, or change `.git/config` or a file in `.git/hooks/` (recorded on Linux with Claude Code 2.1.339; `GOVERNANCE.md` has the record, and nothing is recorded for macOS yet). The sandbox does not protect files inside your project: a role that runs code can still change them, the run folder and its records included. The pack cannot turn the sandbox on. On Linux, Claude Code runs commands with no sandbox, after a warning, when `bubblewrap` or `socat` is missing; set `sandbox.failIfUnavailable` to stop that. The record was made with `sandbox.allowUnsandboxedCommands: false` and no `excludedCommands`. `run.mjs status` prints whether each stage of a run began inside the sandbox, and `verify.mjs --sandbox`, run by you in a terminal, prints what your settings files say.
- **Local test servers are allowed.** H.E.R.B.I.E., FRIDAY and KAREN may start the project's own application bound to `127.0.0.1` for a test, and must stop it afterwards. Connecting to a database, or to any service the test did not start, needs your approval. This is an instruction: the hook reads command text and cannot fully enforce "127.0.0.1 only". In the Sonnet run KAREN's HTTP tests bound to `127.0.0.1` and closed their servers. Roles are told to check an endpoint through the project's test runner, never from the shell with a command-line client, because the hook asks before such a command.
- **Project facts live in `docs/architecture/project-facts.md`.** VISION writes that file at onboarding and every role reads it first. The team does not write `CLAUDE.md` or `CLAUDE.local.md`.
- **Engram (optional).** The roles can query an [Engram](https://github.com/rhanka/engram) code graph in `.engram/` to read less of the codebase. The pack does not ship, install, build or refresh it; you do, in a terminal, following Engram's own instructions. Before installing Engram, check that the npm package `@sentropic/engram` really comes from that project. [PACK-README.md](PACK-README.md) also describes an optional local documentation folder and skills from framework maintainers.
- **Database commands go through you.** If a member tries one, the hook asks you first, and refuses where nobody can answer. The hook matches command names (`psql`, `mysql`, `prisma migrate`, `alembic`, `manage.py migrate` and similar). It cannot see a test run that connects to a database whose address is in the shell's environment, so run the team in a shell that holds no database credentials, or use a sandbox.
- **Secret files and your Claude files are closed to every member.** Secret files (`.env`, keys, certificates, `secrets.*`, credential files, Terraform variables and state) are refused. `CLAUDE.md` and `CLAUDE.local.md` may be read and never changed. No member reads or writes a `.claude/` folder, in the project or in your home folder. A folder-wide search such as `grep -r` can still read a secret file; only a sandbox stops that.
- **Only the `assess` and `build` groups run at the same time.** The rest of planning, the reviews and QA run one after another, because each depends on the one before. KAREN writes the test plan before development, not during it.
- **VISION and JOCASTA do not hold a conversation.** Each round of discussion is one stage reading the other's handoff, and a disagreement costs one fix cycle. At the limit, JARVIS shows you both positions.
- **Nothing forces the planning stages to run.** JARVIS proposes design, db-assessment, db-design and db-alignment, and you agree to any it leaves out. Only db-alignment and db-review are brought back by the run script, when database files change.
- **Engram use is an instruction.** How much reading the graph saves depends on you keeping it current and on the roles using it. How the hook treats `engram` commands is untested.
- **Source markers are instructions.** The `[Verified]`, `[Inferred]`, `[Assumption]` and `[Unknown]` markers, and the list of things documents must never state, are not checked by any script. KAREN reviews requirements for testability only.
- **Pull request descriptions are not prepared.** No generator is configured yet. JARVIS says so when asked, and opening a remote pull request is always your action.
- **Behavioural tests: one case run once, and it did not pass.** The pack ships eight test cases (`pack.spec.json`, `tests`) for Agent Factory's test runner. Only `health-endpoint` has been run, with the result in the status line. The other seven, including the refusal cases, have not been run.
- **The reply limit is measured, not held.** Roles are told to reply to JARVIS in at most 2,000 characters. That limit is an instruction that is measured and flagged, not refused. In the Opus run all five replies were longer, from 2,650 to 3,798 characters; in the Sonnet run all five were within the limit. The run script now records each reply's length and flags one over the limit in `usage.json`; it does not refuse it. A handoff field over its length is refused.
- **The run script reads this project's session records.** To report usage and reply length, it reads this project's own session records under `~/.claude/projects/`, read-only. It reads no other project's records, writes nothing there and sends nothing anywhere. No role may read that folder.
- **A file changed outside every stage blocks the run.** The run script hashes the project at each stage end. A file a role changed without listing it, or a file changed between stages, is named and the run is not accepted. If you made the change yourself, run the `accept --allow <file>` command JARVIS shows you, in a terminal; the team cannot run it. If a tool writes a cache or report folder, add it to the pack's ignored-paths list and regenerate. This check detects a change; it does not prevent one, and it has not been run live.
- **Nothing checks when an approval was written.** JARVIS is told that an approval counts only after the thing approved was shown, and that it refuses a request to leave out the security review or QA. Both are instructions. JARVIS records the approval itself, so nothing proves a person gave it.
- **Token use is reported, not capped.** Each role writes its handoff to a file and gives JARVIS a short reply. A `usage` command totals tokens for each role, stage and tier from the host's records. Real figures, from the one measured run of 0.2.0 (JARVIS on Opus, a one-route change, 7 role starts, 2026-12-08): Opus tier 85,873 tokens out, 4,284,016 read from the cache, 270,876 written to it; Sonnet tier 7,056 out, 201,421 read, 62,539 written. It had no fix cycle and did not reach the commit, so it is an indication, not an average. 0.3.0 has no complete run to compare with it. Details are in [PACK-README.md](PACK-README.md).

### Requirements

- Claude Code 2.1.323 or later, with the pack installed as a plugin.
- Node.js 22 or later, for the policy hook and the run script.
- A git repository with at least one commit; the run script refuses to start outside one.
- Your host's sandbox, turned on. On Linux it needs `bubblewrap` and `socat`.

### What is in this repository

The repository is the plugin, and it is also the marketplace that lists it. [PACK-README.md](PACK-README.md) covers use and the controls, [GOVERNANCE.md](GOVERNANCE.md) maps the pack to the OWASP agentic and LLM lists and lists your responsibilities, and [SECURITY.md](SECURITY.md) says what to do before you run it and how to report a vulnerability. The pack is generated by Agent Factory 0.1.0 from `pack.spec.json`. Regenerating it from that spec gives the same files byte for byte, with these differences in this repository: the generated `README.md` is shipped as `PACK-README.md`; `README.md`, `SECURITY.md`, `package.json` and `.claude-plugin/marketplace.json` are written by hand; and `GOVERNANCE.md` has one added section, "OWASP agentic items, in detail".

### Licence

MIT. See [LICENSE](LICENSE).
