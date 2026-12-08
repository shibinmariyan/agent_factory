# Enterprise Software Engineering Team

**A nine-member software engineering team for Claude Code.** You give one request to JARVIS, the orchestrator. Eight specialist subagents take it from requirements through design, build, security review and QA to a tested commit on a local task branch. You approve the plan, and nothing is pushed or deployed without you.

It is for a developer or a small team who want a second pair of eyes on a change: an author that never reviews its own work, a security review against the OWASP Top 10, and a QA verdict from tests that were actually run.

The pack contains 1 orchestrator, 8 role subagents, 13 skills, a policy hook that checks every tool call, and a run script that records each stage. It is a Claude Code plugin, and this repository is also the marketplace that lists it.

<a id="status"></a>

> [!WARNING]
> **Status: 0.4.1-pre.1, a pre-release. No run has reached a commit yet.** 5 of the pack's 58 claims about what it controls are below their minimum, so there is no stable version. [GOVERNANCE.md](GOVERNANCE.md) lists each one. See [Measured results](#measured-results) for what has been run.

## Contents

- [Quick start](#quick-start)
- [What's inside](#whats-inside)
- [The team](#the-team)
- [How it works](#how-it-works)
- [When to use it](#when-to-use-it)
- [Security model](#security-model)
- [What it never does](#what-it-never-does)
- [Customise the policy](#customise-the-policy)
- [Measured results](#measured-results)
- [Limitations](#limitations)
- [Tests](#tests)
- [Documentation map](#documentation-map)
- [Contributing](#contributing)

## Quick start

You need:

| Requirement | Why |
|---|---|
| Claude Code 2.1.323 or later | the pack is installed as a plugin |
| Node.js 22 or later | the policy hook and the run script |
| A git repository with at least one commit | the run script refuses to start outside one |
| Your host's sandbox, turned on | the hook reads command text, which can be written to avoid it. On Linux the sandbox needs `bubblewrap` and `socat` |

Install the plugin:

```bash
claude plugin marketplace add shibinmariyan/enterprise-software-engineering-team
claude plugin install enterprise-software-engineering-team@enterprise-software-engineering-team
```

Then ask for the job in plain words, in a Claude Code session in your project:

```text
Use enterprise-software-engineering-team: add a GET /health endpoint to the API in backend/ that returns the service version from backend/package.json, with a test. Ticket MT-1.
```

JARVIS sizes the request, shows its reason, and asks you before it leaves any optional stage out. On a first run in a project it starts with onboarding.

Two things to know before you install:

- **Install it as a plugin, not as plain skills.** A skills-only copy does not run, because one model playing every role removes the separation between author and reviewer.
- **Read the code that will run on your machine.** An installed plugin runs with your permissions. Read the files under `hooks/` and `skills/enterprise-software-engineering-team/scripts/` first. [SECURITY.md](SECURITY.md) has the full list of steps.

## What's inside

| Component | Count | Purpose |
|---|---:|---|
| Orchestrator | 1 | JARVIS runs the stages, records approvals and makes the commit |
| Role subagents | 8 | One specialist per kind of work, each with its own tools and write paths |
| Skills | 13 | The orchestrator's procedure, plus standards and methods a role loads when it needs them |
| Policy hook | 1 | Checks every tool call of the team before it runs, with no model involved |
| Run script | 1 | Starts and ends each stage, checks handoffs and changed files, keeps a hash-chained audit log |
| Policy layers | 3 files | Optional organisation, project and approval files that adjust the policy inside a fixed floor |
| Tests | 35 | Automated tests of the hook, the run script and the policy layers, run against the published files (`npm test`) and on every push |
| Behavioural test cases | 8 | Whole-run cases in `pack.spec.json`; one has been run, and it did not pass |

Skills by area:

| Area | Skills |
|---|---|
| Orchestration | `enterprise-software-engineering-team` |
| Requirements and design | `requirements-analysis`, `solution-architecture`, `team-documents` |
| Coding standards | `nodejs-standards`, `nestjs-standards`, `python-standards`, `frontend-standards`, `database-standards`, `infra-standards` |
| Security and testing | `secure-coding`, `security-review`, `test-design` |

The pack has standards skills for those stacks only. On another stack the roles work from your project's own code and conventions.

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

- **Roles that write code never review it.** E.D.I.T.H. checks each change against the ten OWASP Top 10:2025 categories, reports a finding with severity, file and line, and blocks a pass on any critical, high or medium finding.
- **Each role runs on a model level, not a named model.** Design and review roles run on JARVIS's own tier, never above Opus. Build roles run one tier lower, never below Sonnet. During a run the hook refuses a role started on any other tier.

## How it works

You talk only to JARVIS. Each role is a separate subagent with its own tools and write paths. The run script is a fixed program that JARVIS is told to run. The policy hook works without the model's cooperation.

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

### What a run looks like

JARVIS runs the stages in order:

1. VISION writes the project facts, on a first run only.
2. GRIOT writes requirements and acceptance criteria.
3. VISION designs, and JOCASTA assesses the database.
4. KAREN writes the test plan.
5. **You approve the plan.**
6. The developers build.
7. E.D.I.T.H. does the security review and code review.
8. KAREN runs the QA.
9. JARVIS commits, only after QA passes.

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

- **Optional stages.** JARVIS asks you before leaving one out.
- **Parallel stages.** `design` and `db-assessment` run at the same time, and so do `backend`, `frontend` and `infrastructure`. Everything else runs one after another.
- **Verdicts.** db-alignment, db-review, the security review and QA each give a verdict that blocks everything after it until it is `pass`.
- **Fix cycles.** A failed verdict sends the work back to the stage of the role that wrote it, at most 3 times for a stage. Then the run stops for you.
- **Database checks come back.** db-alignment and db-review return automatically when database files change.

## When to use it

Use the team when a change needs a second pair of eyes: a new feature, a bug fix or a change that touches several folders, a sign-in or permission change, a database change, or a new project.

JARVIS sizes each request first and shows its reason:

| Size | Example | What runs |
|---|---|---|
| Trivial | one file, nothing a user or another program can observe, no test to change, no sensitive area | the one role, E.D.I.T.H. and KAREN. JARVIS tells you a single session is cheaper and lets you choose |
| Light | one new route that repeats an existing pattern | the test plan, one developer, the security review and QA |
| Standard or complex | a feature, a change across folders, a database change | the planning stages you agree to, then build, security review and QA |

A change in a sensitive area is never trivial or light. Sensitive areas are sign-in, permissions, handling of user input, a query, a secret's name, a dependency, a pipeline or infrastructure file, and personal data.

**A single session is the better choice for a trivial change.** If you choose one, JARVIS stops and does no work, so you then work without the team. A single session has no independent security review and no QA verdict.

For scale: a one-route change used about 3.0 million tokens on Sonnet and did not reach its commit (see [Measured results](#measured-results)). A small change is cheaper in a single session.

## Security model

- **Separate subagents.** Each role has its own tool list. No role has the Agent tool, so none can start another subagent.
- **A policy hook on every tool call.** It works without the model's cooperation. It refuses file edits outside the role's write paths, secret files, `.claude/` folders and changes to `CLAUDE.md`. It asks you before a shell command in a gated category (network, package install, database, deploy, remote git). Where nobody can answer, it refuses.
- **The author never reviews its own work.** E.D.I.T.H. and KAREN cannot change the code they judge. The commit is refused until QA has passed, and on `main` or `master`.
- **Prompt injection is limited, not prevented.** Roles are told to treat files and tool output as data, which is an instruction. The hook and your host's permission prompt limit what an injected instruction can do.
- **The hook matches command text.** A command written to hide what it does can bypass it. Turn on the host's sandbox: it limits where a shell command can write. It does not protect files inside your project.

[GOVERNANCE.md](GOVERNANCE.md) labels every claim by the strongest control whose tests have a recorded pass, and maps the pack to the OWASP agentic and LLM lists. That mapping is not a certification. To report a vulnerability, see [SECURITY.md](SECURITY.md).

## What it never does

These hold for the team as the pack defines it. The hook holds each only as far as it can match command text. `GOVERNANCE.md` gives the label of each claim and says which are below their minimum.

| Action | Rule |
|---|---|
| **Push** | JARVIS is told never to push or open a remote pull request without your approval for that one action. The hook treats `git push`, `git pull`, `git fetch`, `git clone`, `gh` and similar as remote git and asks you. Where nobody can answer, it refuses |
| **Use git** | Only JARVIS uses local git, to make the task branch. Every other role is denied local git commands. During a run the commit is made by the run script, which refuses before QA has passed and on `main` or `master`. JARVIS never runs `git init` and never sets a git setting or identity |
| **Deploy** | No role applies or deploys anything. D.U.M.-E writes the files and the exact commands for you to run. Deploy tools such as `kubectl`, `terraform` and cloud command-line tools are gated: the hook asks you first |
| **Install** | No role installs a package, an Engram graph or a skill. Package managers are gated: the hook asks you first |
| **Use the network** | No role has a web tool, and the pack adds no MCP server. Shell network commands such as `curl` are gated. E.D.I.T.H. reports dependency scanning and dynamic testing as not run, with the command for you |
| **Touch a database** | No role runs a database client, a dump or restore, a migration or a seed. The role writes the exact command for you to run |

## Customise the policy

An organisation and a project can adjust what the team may do without regenerating the pack. The hook and the run script read the same files, so they always agree.

| Layer | File | What it may do |
|---|---|---|
| Pack | `hooks/policy.json` | the baseline |
| Organisation | `org.json` in your home folder | tighten anything; loosen within the fixed floor |
| Project | `agent-team.policy.json`, committed to the repository | tighten anything; request a loosening |
| Your approvals | written by the `approve` command, in your home folder | turn a project request on, for you, on this machine |

The fixed floor cannot be changed by any file: secret access stays forbidden, the gated categories stay gated, and no member of the team may change a policy file or approve a request. A broken file blocks the team and names the problem.

[POLICY-LAYERS.md](POLICY-LAYERS.md) has the file format, the commands, a manual test and the limits. The organisation and approval files are a guardrail, not prevention, unless the host's sandbox is on.

## Measured results

One run is an indication, not an average.

**Sonnet run, all roles on Sonnet** (2026-12-08, pack 0.3.0, Claude Code 2.1.337, a one-route change):

- It passed the security review and QA, with 3 of 3 acceptance criteria verified.
- It stopped before the commit. The hook refused three of JARVIS's own commands, each stop needed an answer, and the run's money cap was reached. The last refusal was the `git commit` itself: its message held quotes and braces, and the hook read that as a command that hides what it runs.
- The pack's behavioural test therefore records 0 of 1.
- Since then the commit is made by the run script, which reads its message from a file. That is checked by Agent Factory's regression tests, not yet by a test in this repository or by a live run.
- The deterministic checks of the generated pack (validator, reproducible build, hook and run-script tests) passed.

Tokens for that run, read by the run script from the host's records, up to the QA pass:

| Who | Stage | Out | Cache read | Cache write |
|---|---|---:|---:|---:|
| JARVIS | whole run | 17,422 | 1,994,414 | 59,931 |
| VISION | onboarding | 9,867 | 185,601 | 41,110 |
| KAREN | test plan | 4,126 | 65,787 | 21,492 |
| H.E.R.B.I.E. | backend | 3,769 | 113,514 | 30,199 |
| E.D.I.T.H. | security review | 5,422 | 67,535 | 30,868 |
| KAREN | QA | 7,641 | 207,031 | 26,776 |
| KAREN | QA, fix cycle 1 | 4,489 | 76,307 | 23,135 |
| **Total** | | **52,736** | **2,710,189** | **233,511** |

JARVIS used 69% of the tokens. An earlier run with JARVIS on Opus stopped at QA; its figures are in [PACK-README.md](PACK-README.md).

## Limitations

The ones most likely to affect you:

- **No run has reached a commit yet.** This is a preview.
- **Write paths are fixed in the pack.** Each role's folders are set when the pack is generated (for example `backend/**`, `frontend/**`). If your project uses a different layout, a role's work fails its path check. A policy file can add a folder to a role that already writes code.
- **Command matching can be bypassed.** Turn on your host's sandbox. It does not protect files inside your project, the run folder and its records included.
- **A pass is a model's judgement.** E.D.I.T.H. and KAREN are models. Read the diff yourself before you merge or deploy.
- **Approvals are recorded by JARVIS.** Nothing proves a person gave one.
- **Token use is reported, not capped.**

[LIMITATIONS.md](LIMITATIONS.md) has the full list, and [PACK-README.md](PACK-README.md) has the general limitations and the table of controls.

## Tests

The repository carries its own tests, and a workflow runs them on Node 22 for every push and pull request.

```sh
npm test
```

| Tests | Count | What they run |
|---|---:|---|
| `tests/policy-layers.test.mjs` | 22 | The organisation, project and approval files, against the real hook and run script |
| `tests/regression/hidden-commands.test.mjs` | 13 | Commands that hide what they run (`node -e`, `python3 -c`, `bash -c`, `eval`, `find -exec`): a role is asked first, and the main session is refused during a run |

The tests start the published `hooks/policy.mjs` and `scripts/run.mjs` as processes against a sample project in a temporary folder. They call no model and use no network.

What they do not cover yet: the larger regression suite for the hook and the run script (128 cases) is kept in Agent Factory and is not in this repository. It needs a file of made-up, credential-shaped samples for the secret scan, and GitHub's push protection refuses that file until the exception in `.github/secret_scanning.yml` is on the default branch. A passing test shows that a rule answers as written. It does not show how a live run behaves: see [Measured results](#measured-results).

## Documentation map

| Document | Covers |
|---|---|
| [PACK-README.md](PACK-README.md) | Install, use, the table of controls with their labels, request sizes, model levels, token use |
| [GOVERNANCE.md](GOVERNANCE.md) | The threat model, every claim with its label and test, the OWASP mapping, your responsibilities |
| [SECURITY.md](SECURITY.md) | How to report a vulnerability, and what to do before you run the team |
| [POLICY-LAYERS.md](POLICY-LAYERS.md) | Organisation, project and approval policy files |
| [LIMITATIONS.md](LIMITATIONS.md) | Everything the team does not do, check or prove |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each version |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to propose a change |

## Contributing

Anyone can contribute by forking the repository and opening a pull request against `main`. See [CONTRIBUTING.md](CONTRIBUTING.md). Report a security problem privately, as [SECURITY.md](SECURITY.md) describes, and not in an issue or a pull request.

## How this repository is built

The pack is generated by Agent Factory 0.1.0 from `pack.spec.json`. These files are written by hand: `README.md`, `SECURITY.md`, `LIMITATIONS.md`, `CONTRIBUTING.md`, `POLICY-LAYERS.md`, `package.json`, `.claude-plugin/marketplace.json`, `tests/` and `.github/`. The generated `README.md` is shipped as `PACK-README.md`, and `GOVERNANCE.md` has one added section, "OWASP agentic items, in detail". The policy layers were added directly to the pack (`hooks/policy.mjs`, `scripts/run.mjs`, `scripts/policy-layers.mjs`, `tests/`), so regenerating the pack from the spec removes them.

## Licence

[MIT](LICENSE).
