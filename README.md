# Agent Factory

Agent Factory is a skill for Claude Code. You describe an agent in plain English, or fill in a short brief, and it builds an **agent pack**: a folder that you or anyone else can install and use.

A pack is one of three things. The factory picks the simplest that fits the job.

| Pack | What it is | Example |
|---|---|---|
| Workflow | One skill with fixed steps | Write release notes from git history |
| Agent | One role with its own tools and limits | A reviewer that can read code but not change it |
| Team | Several roles that hand work to each other, with approval stops | Analyst, two developers, tester |

Every pack comes with a README, a `GOVERNANCE.md` that maps it to the OWASP risk lists for agents and for LLM applications, and tests.

## What you need

- [Claude Code](https://claude.com/claude-code) 2.1.323 or later
- Node.js 22 or later
- `git`

Nothing else is installed. The factory's scripts use only what ships with Node.js and make no network calls.

## Install the factory

In Claude Code:

```
/plugin install agent-factory --marketplace shibinmariyan/agent_factory
```

Or as a plain skill:

```
npx skills add shibinmariyan/agent_factory --skill agent-factory
```

## Make an agent

Open your project in Claude Code and ask:

```
Use agent-factory to build an agent that writes release notes from my git history.
```

For a larger pack, ask the factory for its brief template, fill it in, and point the factory at it:

```
Use agent-factory to set up its templates.
Use agent-factory to build the pack in .agent-factory/requests/my-team.md
```

The factory asks at most three questions, shows you what it plans to build, and writes the pack to `.agent-factory/packs/<name>/`.

Try the pack before you share it:

```
claude --plugin-dir .agent-factory/packs/<name>
```

## Share your agents

Keep the packs you want to share in one git repository. From your project:

```
node <factory folder>/scripts/factory.mjs package .agent-factory/packs/<name> --into <your repository folder>
```

This copies the pack to `plugins/<name>/` in that repository, lists it in the repository's marketplace file, and prints the `git` commands and the install commands. It does not commit or push; you do that.

People then install your pack with one line, shown in the pack's own README.

## What a pack can and cannot enforce

Each pack's README has a table of its controls, each with one of three labels:

- **enforced**: works without the model's cooperation. Role agents get only the tools they are given, and a hook checks their tool calls.
- **scripted**: a fixed script does the check, but the model has to run it.
- **instruction-only**: text the model is asked to follow.

Things to know before you rely on a pack:

- A workflow pack has no hook. Its limits are a fixed script and instructions.
- The hook matches shell commands against patterns. A command written to hide what it does can get past it. Turn on your host's sandbox: it limits where a shell command can write. It does not protect files inside the project.
- A team pack installed as plain skills runs with one model playing every role, and nothing is enforced. Its README says what is lost.
- Sending, spending, deploying and publishing always need your approval. The factory will not build a pack that does them unattended.
- A pack is **not** a certification. `GOVERNANCE.md` shows which risks were considered and how; it makes no claim that the pack meets any standard or law.

## Known limits of this version

- Built and tested on Claude Code only. Not tested on other hosts or on local models.
- The standards catalog is a draft: item ids and titles are checked against the sources, and the notes on each item are this project's own reading of the titles.
- Reusing an existing skill from another repository ("pinned skills") is not built.
- See `docs/factory/` for the test results of each milestone.

## For contributors

| Path | Purpose |
|---|---|
| `plugins/agent-factory/skills/agent-factory/` | The factory: `SKILL.md`, scripts, templates, catalog, schema, examples |
| `tests/factory/` | Unit tests. Run `node --test tests/factory/*.test.mjs` |
| `tests/regression/` | The generated team pack's real hook and run script, run as processes against a sample project. `npm test` runs both sets. A case marked `todo` is a known defect that is not fixed yet |
| `packs/<name>/` | The versioned source of a pack this repository publishes: its spec, the hand-written files laid over the generated pack, and the script that lays them. The generated pack is not kept here |
| `docs/factory/`, `docs/adr/`, `docs/decisions.md` | Design, build reports and decisions |
| `CLAUDE.md` | Instructions for the AI engineer that maintains this repository |

Licence: MIT.
