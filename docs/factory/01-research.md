# Phase 1 research report

**Date:** 2026-12-07 · **Status:** approved by the owner on 2026-12-07 (proceed on the recommended options). U1–U3 were later resolved by experiment: see `02-design.md` section 1. · **Writes made:** this file, `docs/decisions.md`, `docs/references.md`. No code.

This report stands on its own. A new session can continue from it together with `CLAUDE.md` and `docs/decisions.md`.

## 0. How to read the labels

| Label | Meaning in this report |
|---|---|
| `Verified` | The lead checked it directly: a command run on this machine, or a second independent fetch that returned the exact sentence from the primary page |
| `Assumed (reported)` | One research subagent read it on the cited primary page. The lead did not re-check it. Re-check before a design decision depends on it. |
| `Assumed` | Inferred, or from a non-primary source. What breaks if wrong is stated. |
| `Unresolved` | Could not be established. Listed in section 9. |

Limits of this research:
- The web fetch tool returns long pages partly as summaries. Sections of the hooks, subagents and skills pages were never seen word for word. Affected facts are labelled `Assumed (reported)`.
- No experiment was run. Every statement about host behaviour comes from documentation or from `--help` output, not from observing a pack run. Section 9 lists the four behaviours that need a real test.

## 1. This machine

All `Verified` by command output on 2026-12-07.

| Item | Value | Consequence |
|---|---|---|
| Claude Code | 2.1.337 | Above every version floor found in this report |
| Node.js | v20.15.1 | **Too old for the `skills` CLI**, which requires 22.20 or later (section 5.1). Blocks the skills.sh install test in milestone M1. |
| git | 2.34.1, no signing key configured | Release tags will be annotated, not signed |
| `bwrap` | present at `/usr/bin/bwrap` | The Linux sandbox mechanism is available. `socat` was not checked. |
| Ollama | not installed | No local-model test is possible here |
| VS Code CLI | present (`code`) | A VS Code install test is possible later |

## 2. Claude Code formats

Sources: `https://code.claude.com/docs/en/sub-agents.md`, `/skills.md`, `/hooks.md`, `/plugins/*.md`, `https://agentskills.io/specification`.

### 2.1 Subagent files

| Fact | Label |
|---|---|
| Markdown with YAML frontmatter, then the system prompt. Only `name` and `description` are required. | Assumed (reported) |
| Locations by priority: managed settings (1), `--agents` flag (2), `.claude/agents/` (3), `~/.claude/agents/` (4), a plugin's `agents/` folder (5, lowest) | Verified |
| `tools` omitted: the subagent "inherits every tool available to subagents" | Verified |
| A `disallowedTools` entry with a specifier, such as `Bash(git push *)`, removes the **whole tool**, not only matching commands. Blocking specific commands needs a `permissions.deny` rule in settings. | Verified |
| `isolation: worktree` runs the subagent in a temporary git worktree. By default it branches from the **default branch**, not the parent session's `HEAD`. | Verified |
| **Plugin subagents ignore `hooks`, `mcpServers` and `permissionMode`** (and `initialPrompt`). "These fields are ignored when loading agents from a plugin." | Verified |
| Plugin agents do support: `name`, `description`, `model`, `effort`, `maxTurns`, `tools`, `disallowedTools`, `skills`, `memory`, `background`, `isolation`, `color` | Assumed (reported) |
| **A subagent can start subagents.** A depth limit exists, and listing `Agent` in a subagent's `tools` lets it spawn. Omitting `Agent` stops it. | Verified (limit exists, `Agent` controls it; `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` is present in the installed binary) |
| The default depth is three layers below the main conversation | Assumed (reported) |
| At least 20 subagents can run at once by default | Assumed (reported) |
| The main session starts a subagent through the `Agent` tool: by automatic delegation, by name in natural language, by @-mention, or session-wide with `claude --agent <name>` | Assumed (reported) |
| A skill body can instruct the main session to start several named subagents | **Assumed.** Not stated on the pages read. If wrong, the orchestrator cannot be a skill and must be a main-session agent (decision 1). |

### 2.2 Skills

| Fact | Label |
|---|---|
| `allowed-tools` is a **pre-approval, not a restriction**: "Claude can still call tools that aren't listed, under your permission settings." | Verified |
| `disallowed-tools` removes tools "from Claude's available pool while this skill is active" | Verified |
| `${CLAUDE_SKILL_DIR}` is the folder containing `SKILL.md`. It is substituted in the skill body and in Bash rules inside `allowed-tools`. | Verified |
| `context: fork` runs the skill in a subagent, and `agent` picks the type | Verified (field descriptions only) |
| Open spec (agentskills.io): `name` is required, 1–64 characters, lowercase letters, digits and hyphens, and must match the folder name. `description` is required, 1–1024 characters. Optional: `license`, `compatibility`, `metadata`, `allowed-tools`. | Assumed (reported) |
| Claude Code adds fields beyond the spec and ignores unknown fields. claude.ai uploads and the Skills API reject fields outside the spec. | Assumed (reported) |
| Claude Code advises keeping `SKILL.md` under 500 lines | Assumed (reported) |
| Malformed frontmatter loads the body with empty metadata, so the skill stops triggering without an error | Assumed (reported) |

### 2.3 Hooks

| Fact | Label |
|---|---|
| **Hooks identify the calling subagent.** "When a subagent calls a tool, tool events such as `PreToolUse` and `PostToolUse` fire the same configured hooks as in the main conversation, and the input carries the `agent_id` and `agent_type` ... that identify the subagent." This applies to hooks from settings files, managed settings and plugins. | Verified |
| For a plugin subagent, `agent_type` is the plugin-scoped name, such as `my-plugin:reviewer` | Assumed (reported) |
| Exit code 2 from a `PreToolUse` hook blocks the tool call | Verified |
| JSON output: `permissionDecision` is `allow`, `deny`, `ask` or `defer`. Across several hooks the precedence is `deny` > `defer` > `ask` > `allow`. Deny and ask rules are still evaluated whatever a hook returns. | Verified |
| `updatedInput` replaces the entire tool input | Verified |
| **Hooks fail open.** `onFailure` takes `"continue"` or `"block"` and "requires Claude Code v2.1.295 or later". "Without `"onFailure": "block"`, the call can go ahead when the program fails, is missing, or times out." | Verified |
| The handler `if` filter is "best-effort". The docs say to "use the permission system rather than a hook to enforce a hard allow or deny." | Verified |
| `SubagentStop` with exit code 2 "prevents the subagent from stopping". It cannot reject a result. | Verified |
| Plugin hooks live in `hooks/hooks.json` with a top-level `"hooks"` key and fire in every session where the plugin is enabled | Assumed (reported) |
| A `PostToolUse` hook on the `Agent` tool is the way to act on a subagent's result in the parent | Assumed (reported) |
| Command hooks run with the user's full permissions and outside the sandbox | Assumed (reported) |
| 34 hook events exist, including `PreToolUse`, `PostToolUse`, `SubagentStart`, `SubagentStop`, `SessionStart`, `PostToolBatch` | Assumed (reported); the names checked are present in the installed binary |

### 2.4 Permission rules and sandbox

All `Assumed (reported)` from `/permissions` and `/sandboxing`, except where noted.

| Fact |
|---|
| Rule order is deny, then ask, then allow. The docs warn that "Bash permission patterns that try to constrain command arguments are fragile" and that deny rules are "not a security boundary". |
| The built-in sandbox covers **Bash commands only**. It uses bubblewrap on Linux and Seatbelt on macOS. Native Windows runs unsandboxed. |
| The sandbox is **off by default** (`sandbox.enabled`). With `sandbox.failIfUnavailable` at its default of false, it silently runs unsandboxed if it cannot start. |
| It limits writes to the working directory and limits network to `sandbox.network.allowedDomains`. It does **not** cover the Read, Edit, Write and WebFetch tools, command hooks, or local MCP servers. |
| Claude can retry a command outside the sandbox unless `sandbox.allowUnsandboxedCommands` is false. |
| **No documented way for a plugin to ship permission rules or to require the sandbox.** A plugin manifest's `network.hosts` field is informational only. (`NOT FOUND` in the pages read; the settings reference was not checked.) |

### 2.5 Plugins and marketplaces

`Assumed (reported)` from `/plugins/manifest-reference.md`, `/marketplace-reference.md`, `/publish.md`, `/security.md`, except where noted.

| Fact |
|---|
| A plugin's manifest is `.claude-plugin/plugin.json`. `name` is the only required key. Components sit at the plugin root: `skills/<name>/SKILL.md`, `agents/*.md`, `hooks/hooks.json`. |
| `${CLAUDE_PLUGIN_ROOT}` is the install path and changes on every update. `${CLAUDE_PLUGIN_DATA}` persists. Both are substituted in hook configs and in skill and agent bodies, but are **not** set in the Bash tool's environment. |
| Names are namespaced: skills as `/<plugin>:<skill>`, agents as `<plugin>:<name>`. |
| Plugin names starting `claude-`, `anthropic-` or `cc-plugin-` are rejected by validation. `agent-factory` (D9) is allowed. |
| A marketplace is `.claude-plugin/marketplace.json` at a repo root. **One repo can hold many plugins**, each with a relative `source` such as `./plugins/<name>`. No submission is needed. |
| Install: `claude plugin marketplace add owner/repo`, then `claude plugin install <plugin>@<marketplace>`. Pin with `owner/repo#ref`. |
| If `version` is set in `plugin.json`, users stay on that version until it changes. |
| The docs state that an installed plugin "can execute arbitrary code on your machine with your user privileges". |
| Anthropic runs a community marketplace (`anthropics/claude-plugins-community`) that takes author submissions. The review process was not read. |

### 2.6 Tooling the host already ships

`Verified` from `claude --help` and `claude plugin --help` on this machine (v2.1.337).

| Command | Use for the factory |
|---|---|
| `claude plugin validate <path> [--strict] [--json]` | Checks a plugin or marketplace manifest and the skills, agents and commands in a folder. `--profile directory` also checks what the plugin directory would refuse. |
| `claude plugin eval [target]` | Runs eval cases (`evals/**/case.yaml` or `prompt.md` with graders) against a plugin and reports scored results |
| `claude plugin tag [path]` | Creates a `{name}--v{version}` git tag after checking the manifest and marketplace entry agree |
| `claude --plugin-dir <path>` | Loads an unpublished plugin for one session |
| `claude -p` with `--output-format json`, `--max-budget-usd`, `--permission-prompts none`, `--model`, `--settings` | Non-interactive runs for tests, with a spend cap |

Two cautions, both `Verified` from the help text:
- `-p` skips the workspace trust dialog, so tests must run only in scratch folders the factory created.
- `--bare` skips hooks from settings and from installed plugins, so a hook test must not use it.

## 3. What this means for the design

| # | Finding | Effect on `CLAUDE.md` |
|---|---|---|
| 1 | Plugin agents ignore `hooks` and `permissionMode`, but plugin hooks see `agent_type` | Per-role limits go in **one plugin-level hook script** that looks up the calling role. Role files carry only `tools` and `disallowedTools`. Fits 5.5. |
| 2 | Hooks fail open unless `onFailure: "block"` | Every generated policy hook sets it, and packs state a minimum Claude Code version of 2.1.295 (decision 4). Without this, a hook labelled `enforced` is not. |
| 3 | A plugin cannot ship permission rules or require the sandbox | The network limit and command-level denies cannot be `enforced` by the pack alone. They depend on settings the user applies. 5.5 already says network is `enforced` only with a sandbox; the same now holds for permission rules. |
| 4 | Subagents can nest | Every generated role omits `Agent` from `tools`, which stops recursive delegation with an `enforced` control. |
| 5 | `disallowedTools` specifiers remove the whole tool | The generator must never emit a specifier there. The validator needs a rule for it. |
| 6 | Skill `allowed-tools` only pre-approves | It must not be labelled as a restriction. Use `disallowed-tools` in skill variants. |
| 7 | Worktree isolation branches from the default branch | A role would not see uncommitted or feature-branch work. The path check in 5.5 needs a defined base, or the snapshot approach instead of worktrees. Phase 2 must decide. |
| 8 | The host has `plugin validate`, `plugin eval` and `plugin tag` | The factory's validator should call `claude plugin validate --strict` when the CLI is present and keep its own rules for governance. Phase 2 evaluates `plugin eval` before designing a harness (decision 3). |
| 9 | The open spec is stricter than Claude Code | Skill variants for skills.sh should use only open-spec fields, so they also load on hosts that reject extras. |

## 4. Host support matrix

| Feature | Claude Code plugin | Skills-only install (skills.sh) | VS Code |
|---|---|---|---|
| Skills | Yes | Yes | Yes: reads `.github/skills`, `.claude/skills`, `.agents/skills` |
| Role agent files | Yes | No | Yes: reads `.claude/agents` in Claude format |
| Tool restriction per role | Yes (`tools`, `disallowedTools`) | No | Fields accepted; behaviour untested |
| Hooks that block a call | Yes | No | Hooks are Preview. The docs warn that sharing a file location "does not establish runtime compatibility". |
| Hook knows the calling role | Yes (`agent_type`) | No | Unknown |
| Separate context per role | Yes (subagents) | Only if the host has subagents | Yes (custom agents as subagents) |
| Sandbox for shell and network | Yes, if the user enables it | Depends on host | Not researched |

Claude Code rows follow section 2. VS Code and skills.sh rows are `Assumed (reported)`.

## 5. Distribution channels

### 5.1 skills.sh and the `skills` CLI

Source: `github.com/vercel-labs/skills` (README and `docs/`), `skills.sh/docs`.

| Fact | Label |
|---|---|
| The CLI is open source, run by Vercel Labs. It **requires Node.js 22.20 or later**. | Verified |
| It searches the repo root, `skills/`, and each agent's folder such as `.claude/skills/` and `.agents/skills/`, walking up to three levels deep | Verified |
| **It also discovers skills declared in `.claude-plugin/marketplace.json` or `.claude-plugin/plugin.json`** | Verified |
| Required frontmatter is `name` and `description` | Verified |
| It installs every file in the skill folder except `metadata.json`, `.git`, `__pycache__` and `__pypackages__` | Verified (stated in the lock-file section, so bundled `scripts/` are copied by implication) |
| It collects anonymous telemetry. `DISABLE_TELEMETRY=1` or `DO_NOT_TRACK=1` turns it off. | Verified |
| A skill is listed on skills.sh automatically from install telemetry. There is no submission step. | Assumed (reported) |
| Install forms include `owner/repo`, `owner/repo@tag`, `--skill <name>`, `-a <agent>`, `-y`, `--copy` | Assumed (reported) |
| It installs skills only. Agent files and hooks are not installed. | Assumed. If wrong, a skills.sh install could carry more than the skill variant expects. |

### 5.2 Channel matrix

| Channel | Skills | Agent files | Hooks | Install | Listing | Status |
|---|---|---|---|---|---|---|
| Claude Code plugin, own marketplace | Yes | Yes | Yes | `claude plugin marketplace add owner/repo`, then `claude plugin install name@market` | None needed | Stable |
| skills.sh | Yes | No | No | `npx skills add owner/repo` | Automatic | Active |
| Anthropic community marketplace | Yes | Yes | Yes | Through `claude-community` | Author submits; process not read | Stable |
| VS Code agent plugins | Yes | Yes | Yes | `chat.plugins.marketplaces` setting with `owner/repo` | Git repo | Experimental and Preview |
| Gemini CLI extensions, Codex | Yes | Varies | Varies | Host-specific | Not found | Out of scope for v1 |

**One layout serves the first four rows.** A repo with `.claude-plugin/marketplace.json` and `plugins/<pack>/` is read by Claude Code, by the `skills` CLI and by VS Code. `Assumed (reported)` for VS Code; the other two are `Verified` as far as discovery goes. Install tests are still required before any channel is called supported.

## 6. Standards

### 6.1 Baseline lists

Both lists were read twice, on separate fetches of genai.owasp.org. `Verified`.

**OWASP Top 10 for Agentic Applications 2026.** Published 9 December 2025 (`Assumed (reported)` for the date).

| ID | Title |
|---|---|
| ASI01 | Agent Goal Hijack |
| ASI02 | Tool Misuse and Exploitation |
| ASI03 | Identity and Privilege Abuse |
| ASI04 | Agentic Supply Chain Vulnerabilities |
| ASI05 | Unexpected Code Execution (RCE) |
| ASI06 | Memory & Context Poisoning |
| ASI07 | Insecure Inter-Agent Communication |
| ASI08 | Cascading Failures |
| ASI09 | Human-Agent Trust Exploitation |
| ASI10 | Rogue Agents |

**OWASP Top 10 for LLM Applications 2026.**

| ID | Title |
|---|---|
| LLM01:2026 | Prompt Injection |
| LLM02:2026 | Sensitive Information Disclosure |
| LLM03:2026 | Excessive Agency |
| LLM04:2026 | Supply Chain |
| LLM05:2026 | Data and Model Poisoning |
| LLM06:2026 | Unbounded Consumption |
| LLM07:2026 | Misinformation |
| LLM08:2026 | Hidden Context Exposure |
| LLM09:2026 | Vector and Embedding Weaknesses |
| LLM10:2026 | Improper Output Handling |

Two inconsistencies on the OWASP site, recorded and not resolved:
- The resource page is dated 3 August 2026, while the launch post is dated 1 September 2026.
- The 2026 list page's download button links to the 2025 document.

Licence: the site footer says content is CC BY-SA 4.0 unless otherwise specified. `Assumed (reported)`.

### 6.2 Corrections to `catalog/standards-seed.md`

To be applied in Phase 2, when `catalog/` may be written.

| Seed entry | Finding | Label |
|---|---|---|
| Agentic AI Threats and Mitigations "v1.1" | The resource page is dated 17 February 2025 and shows no v1.1. No threat IDs were found. Treat the version as unknown. | Assumed (reported) |
| Agent Control Standard "v0.1 public preview" | The repo is at release 0.1.6 implementing spec v0.1.0. "Public preview" wording was not found. The README does state that the TypeScript reference implementation proceeds on failure. Licence: Apache-2.0 for code, CC BY-SA 4.0 for docs. | Assumed (reported) |
| Crosswalk "unreviewed until a named reviewer signs" | Not stated on the page. Remove the claim. | Assumed (reported) |
| Red Teaming Manual v1.0 | Exists. An older Red Teaming Guide from January 2025 also exists. | Assumed (reported) |
| Governance initiative | Its documents are COMPASS 1.0, the COMPASS RunBook, a Center of Excellence guide, and the Governance Checklist v1.1. | Assumed (reported) |
| AI Bill of Materials | A generator tool and a charter. No specification was seen. | Assumed (reported) |
| Securing Agentic Applications V2; Data Security Best Practices v2 parts 1–3 | Exist, dated November 2026 | Assumed (reported) |

### 6.3 Conditional standards

All `Assumed (reported)`.

| Standard | Current edition | Structure | Licence |
|---|---|---|---|
| OWASP ASVS | 5.0.0, May 2025 | 17 chapters (V1–V17), levels L1–L3, about 350 requirements, IDs such as `v5.0.0-1.2.5` | CC BY-SA 4.0 |
| OWASP Top 10 (web) | 2025 | A01:2025 to A10:2025 | CC BY 3.0 on one page; not stated on the other |
| CWE Top 25 | 2025 | 25 ranked CWE IDs | MITRE terms: free use with its copyright notice reproduced |
| SLSA | v1.2 (Approved) | Build track L0–L3, Source track L1–L4 | Community Specification License 1.0 |
| OpenSSF OSPS Baseline | v2026.08.28 | 64 controls in 3 levels (24 at Level 1), 8 families | Repo is Apache-2.0; content licence not confirmed |
| NIST AI RMF | 1.0 (AI 100-1), January 2023; Generative AI Profile (AI 600-1), July 2024 | Govern, Map, Measure, Manage | Not confirmed. NIST says 1.0 "is being revised". |

Item lists for the web Top 10 (2025), the CWE Top 25 (2025) and the ASVS chapters were returned by the research subagent. They are not repeated here because those standards are mapped at checklist level (CLAUDE.md 5.9), and they must be re-read from the source when Phase 2 writes the catalog.

**Supply-chain checklist.** `CLAUDE.md` 5.9 asks Phase 1 to select one. Recommended: OSPS Baseline Level 1, because it is a short numbered list with IDs. SLSA suits build pipelines more than script repos (decision 6).

## 7. Design references

A research subagent read both PDFs in full as extracted text. `Assumed (reported)`. `docs/references.md` has been corrected to match.

| Reference | Result |
|---|---|
| OpenAI, *A Practical Guide to Building Agents* (34 pages; PDF metadata dated 7 April 2025) | All ten attributed ideas were found |
| Anthropic, *Building Effective AI Agents* (30 pages; metadata dated 2 December 2025) | Patterns, tool-output limits and tracing were found. The 25,000-token figure appears as "something like 25,000 tokens". **Not found:** a general recommendation of human review checkpoints. Only a stop condition and one example mention it. |
| ElevenLabs Agents docs | Testing, the CLI and retention settings were found. **Not found:** a flag-for-review feature, and reviewed or versioned changes on the platform. |

Effect on `CLAUDE.md`: the flag-for-review action in 5.5 and the human-review gates stay as this project's own requirements. They are no longer attributed to those two sources.

## 8. Conflicts with `CLAUDE.md` to resolve at this gate

| # | Where | Conflict |
|---|---|---|
| C1 | Phase 4, M1: "S3 through skills.sh" | The `skills` CLI needs Node 22.20 or later, and this machine has 20.15.1 |
| C2 | 5.5: path limits by worktree | Worktrees branch from the default branch, so a role may not see the work it should build on |
| C3 | 5.5: hooks labelled `enforced` | True only with `onFailure: "block"`, which needs Claude Code 2.1.295 or later |
| C4 | 5.3: orchestrator "runs in the main session and calls roles as subagents" | Workable, but the docs do not state that a skill can direct several subagent calls. A documented alternative exists: run the orchestrator as the main-session agent with `claude --agent`. |
| C5 | Phase 1 scope: "others found" channels | Gemini CLI and Codex were found but need their own formats. Proposed as out of scope for v1. |

## 9. Unresolved

| # | Item | What it blocks | How to resolve |
|---|---|---|---|
| U1 | Does a plugin hook really receive `agent_type` as `plugin:role` for a plugin subagent? | The per-role hook design | A small experiment (decision 7) |
| U2 | Can a skill in the main session reliably start several named subagents? | Orchestrator placement | Same experiment |
| U3 | Does `onFailure: "block"` stop the call when the hook script is missing or crashes? | The `enforced` label on hooks | Same experiment |
| U4 | Does `npx skills add` copy a skill's `scripts/` folder, and ignore agents and hooks? | The skill variant | Run it once Node is upgraded |
| U5 | ISO/IEC 42001 edition and status | Nothing in v1; it is cited for layout only | iso.org returned 403. Owner may confirm by hand. |
| U6 | Official texts of GDPR and India's DPDP Act and Rules | Only packs that handle personal data (milestone M4) | EUR-Lex returned empty content; MeitY and IndiaCode returned 403. Retry in M4. |
| U7 | Licence of the OSPS Baseline content and of the web Top 10 | What the catalog may quote | Read the licence files in Phase 2. Until then, link and summarise only. |
| U8 | Date and download-link inconsistencies for the LLM Top 10 2026 | Catalog metadata only | Record both dates. Re-check at release. |
| U9 | VS Code behaviour with Claude-format plugins and hooks | VS Code as a supported channel | Install test, after M5 |
| U10 | Whether settings can be shipped by a plugin (the settings reference was not read) | Finding 3 in section 3 | Read the settings reference in Phase 2 |

## 10. Parallel work

- Seven read-only research subagents ran at once: subagents and skills; hooks, headless and sandbox; plugins and marketplaces; distribution channels; OWASP GenAI entries; AppSec and governance standards; design references. All seven completed. None was redone.
- The lead then made three independent fetches asking for exact sentences from the subagents, skills and hooks pages, the `skills` CLI docs, and the two OWASP lists, and ran the CLI help commands on this machine. Those are the facts labelled `Verified`.
- Two subagent reports disagreed with a prior assumption in this workspace (that subagents cannot start subagents). The second fetch and the installed binary both support the subagent's finding.
- Not reached: iso.org, EUR-Lex, MeitY, IndiaCode, and Cursor's own docs.
