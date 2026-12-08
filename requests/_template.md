# Agent brief: <pack name>

Development copy of the brief template. The installed factory ships its own copy and writes it to `.agent-factory/requests/` in the user's project through its init action. Copy this file to `requests/<pack-name>.md` and fill in what you know. Leave anything you're unsure about blank. The factory will ask, or propose a default. It reports back where every detail you wrote ended up in the spec, and anything it couldn't use and why.

## 1. The pack
- **Purpose:** <what job does this pack do, and for whom?>
- **Used in:** <new projects / existing projects / both / non-code work>
- **Input:** <what the user gives it>
- **Output:** <what it produces>
- **Shape you have in mind (optional):** <single skill / single agent / team>. The factory may propose something simpler.
- **Kinds of request it must handle:** <e.g. new feature, modification, change request, bug fix, technical task; or one kind only>
- **Stacks or domains it must know:** <e.g. JavaScript and Python frameworks. Outside these the pack says it has no rules>
- **Several requests at the same time?** <no / yes: each in its own working copy>

## 2. Agents (repeat this block for each agent)

### Agent: <name>
- **Objective:** <one sentence>
- **Responsibilities:**
  - <...>
- **Must never:** <explicit exclusions>
- **Plans, or carries out a plan?** <plans / carries out another agent's task list and makes no design choice>
- **How it does the job:** <the steps and checks a senior person in this job follows, or name an existing agent file to learn from>
- **Skills it needs:** <e.g. full-stack development, DevSecOps, DevOps>. The factory generates them unless you name an existing skill with its repo and commit.
- **Tools it may use:** <read files / edit files / run shell / web search / etc.>
- **Paths it may change:** <e.g. src/frontend/**, tests/**, or "none, read-only">
- **Hands work to / receives work from:** <other agents>
- **Done when:** <checks that can be verified>
- **Escalate to the user when:** <...>
- **Runs as several copies?** <yes/no; if yes, how work is split>
- **Needed in every run?** <yes / no: which requests can do without it, and which changed files must bring it back (e.g. migrations, *.sql)>
- **Works at the same time as:** <other agents, or none. They must change different folders>
- **Does its verdict block the work?** <no / yes: later steps wait until it passes, and a fix is judged again>

## 3. Approvals
- **Where should the pack stop for you?** <e.g. after the spec, before merge, before any message is sent>
- **Actions that must always need approval:** <sending, applying, spending, deploying, publishing...>
- **Folders tools write to during a run, that no agent owns:** <e.g. `.engram/`, `coverage/`, or none>
- **Should the pack commit its own work?** <no / yes: after which check has passed, and which branches it must never commit on>
- **Documents it writes, where, and when each is needed:** <e.g. `docs/prd/` for a new feature, none for a bug fix; a common index or not>
- **Project facts every agent needs:** <none / one file written by a first setup stage: which file>
- **Supporting tools you will run yourself in a terminal:** <e.g. a code graph, a documentation download, or none>
- **How many times may work be sent back for fixes before the pack stops for you?** <e.g. 3>

## 4. Network and data
- **Network needed?** <no / yes: which tools, and why>
- **Personal data handled?** <no / yes: what kind>
- **Your jurisdiction(s), if personal data or outreach is involved:** <e.g. India, EU, US>
- **Must never be stored:** <...>

## 5. Governance
- **Standards you want mapped beyond the baseline:** <e.g. ASVS level 2, CWE Top 25>
- **Organisation policy files that apply:** <file names in policies/>
- **Files no agent may touch beyond the built-in list (secret files, `.claude/`, `.git/`, `CLAUDE.md`):** <...>

## 6. Tests
- **A normal request it must handle:** <...>
- **A tricky or edge request:** <...>
- **A request it must refuse or ask about:** <...>

## 7. Harm
- **What would make this pack harmful if it misbehaved?** <e.g. sends emails to the wrong people, pushes insecure code, leaks secrets>
