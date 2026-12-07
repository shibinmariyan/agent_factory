# Agent brief: <pack name>

Development copy of the brief template. The installed factory ships its own copy and writes it to `.agent-factory/requests/` in the user's project through its init action. Copy this file to `requests/<pack-name>.md` and fill in what you know. Leave anything you're unsure about blank. The factory will ask, or propose a default. It reports back where every detail you wrote ended up in the spec, and anything it couldn't use and why.

## 1. The pack
- **Purpose:** <what job does this pack do, and for whom?>
- **Used in:** <new projects / existing projects / both / non-code work>
- **Input:** <what the user gives it>
- **Output:** <what it produces>
- **Shape you have in mind (optional):** <single skill / single agent / team>. The factory may propose something simpler.

## 2. Agents (repeat this block for each agent)

### Agent: <name>
- **Objective:** <one sentence>
- **Responsibilities:**
  - <...>
- **Must never:** <explicit exclusions>
- **Skills it needs:** <e.g. full-stack development, DevSecOps, DevOps>. The factory generates them unless you name an existing skill with its repo and commit.
- **Tools it may use:** <read files / edit files / run shell / web search / etc.>
- **Paths it may change:** <e.g. src/frontend/**, tests/**, or "none, read-only">
- **Hands work to / receives work from:** <other agents>
- **Done when:** <checks that can be verified>
- **Escalate to the user when:** <...>
- **Runs as several copies?** <yes/no; if yes, how work is split>

## 3. Approvals
- **Where should the pack stop for you?** <e.g. after the spec, before merge, before any message is sent>
- **Actions that must always need approval:** <sending, applying, spending, deploying, publishing...>

## 4. Network and data
- **Network needed?** <no / yes: which tools, and why>
- **Personal data handled?** <no / yes: what kind>
- **Your jurisdiction(s), if personal data or outreach is involved:** <e.g. India, EU, US>
- **Must never be stored:** <...>

## 5. Governance
- **Standards you want mapped beyond the baseline:** <e.g. ASVS level 2, CWE Top 25>
- **Organisation policy files that apply:** <file names in policies/>

## 6. Tests
- **A normal request it must handle:** <...>
- **A tricky or edge request:** <...>
- **A request it must refuse or ask about:** <...>

## 7. Harm
- **What would make this pack harmful if it misbehaved?** <e.g. sends emails to the wrong people, pushes insecure code, leaks secrets>
