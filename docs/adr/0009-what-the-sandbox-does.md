# ADR-0009: What the host's sandbox does for a pack, as recorded

- **Status:** Recommended. Sections 1 to 3 are built. Section 4 is a proposal and needs the owner's decision.
- **Date:** 2026-12-08

**Context.** ADR-0008 left one question to a test: which claims does the host's sandbox reach? The documents said "the sandbox is the only full control". Nobody had run it. S1 of the hardening brief asks for the test, a canary, and three checks the owner added (D72 to D75).

**Problem.** What may a pack say about the sandbox, and what should the pack build on it?

**Evidence.** `tests/live/sandbox-probe.mjs`, run on 2026-12-08 with Claude Code 2.1.339 on Linux (kernel 6.8, bubblewrap and socat present). The record is `evidence/sandbox/linux.json` in the skill folder. The probe starts seven sessions in a throwaway project. In each, the model's only part is to pass on one fixed command; every fact comes from the file system or from what the host handed to a hook. Settings: `sandbox.enabled: true`, `failIfUnavailable: true`, `allowUnsandboxedCommands: false`, `autoAllowBashIfSandboxed: true`, no `excludedCommands`. All Verified on this one platform and version; nothing is recorded for macOS.

| Question | Result |
|---|---|
| Can a shell command write `.git/hooks/` or `.git/config`? | No. `EROFS`, for the main session, a role (subagent) and a child shell. |
| Can it write in the project, the run folder included? | Yes. The project folder is writable by default. |
| Can it write under `~/.agent-factory/state/`? | No (`ENOENT`: the folder did not exist and could not be made). Not tested with the folder already there. |
| Does the run script work inside the sandbox? | Yes, with default rules. |
| With `.agent-factory` denied to the shell (`filesystem.denyWrite`)? | The shell is refused (`EROFS`) and so is the run script: `start` fails. |
| Can a hook process write where the shell cannot? | Yes: the run folder under that denial, and `.git/hooks/`. Hooks run outside the sandbox. |
| Does `dangerouslyDisableSandbox` reach the hook? | Yes, as `tool_input.dangerouslyDisableSandbox: true`. With `allowUnsandboxedCommands: false` the command still ran sandboxed. |
| What is the hook told about a command's result? | Exit 0 fires `PostToolUse`. Exit 3 fired `PostToolUseFailure` with `error: "Exit code 3"`, and not `PostToolUse`. One non-zero code was tested, not every one. |
| `UserPromptSubmit` | Fired once per session, with the prompt text, and with no agent identity. It did not fire inside the role. Seven sessions; this is the first check F3 asks for, not the whole of it. |
| Sandbox tools missing (found before the probe) | With `socat` absent and `failIfUnavailable` unset, Claude Code printed a warning and ran the command unsandboxed: the canary file was written. |

**Decision.**

1. **Wording.** No document says "full control" or "only a sandbox prevents it". The sandbox stops a shell write outside the project and to `.git/config` and `.git/hooks/`. It does not protect files inside the project. The two claims about a role changing the run's records (ASI03.c, ASI10.d) read "not prevented" in the "plugin + sandbox" column. No claim reads `enforced` there. ASI05.c stays "not tested": the sandbox closes one route to it and the claim covers others.
2. **Column.** A catalog claim may name a sandbox fact (`git-files`, `run-folder`, `state-folder`). `resolve` fills the claim's `sandbox` value from the records: `enforced`, `not-prevented` or `not-tested`. With several platforms recorded, the weakest decides. The value never changes the label without the sandbox, the count below minimum, or the release rule.
3. **Canary, refusals, settings.** `run.mjs` tries the canary at `start` and at each `begin`, pairs it with a write in the run folder, keeps the error code as found, and removes the file at once when the write lands. A run counts as sandboxed only when every `begin` found the sandbox; `start` is kept apart because the developer may type it in a terminal. It marks the run and never refuses: refusing would stop every developer without the sandbox tools. The hook refuses a shell call that asks for `dangerouslyDisableSandbox` (a role always, the main session during a run) and refuses `verify.mjs --sandbox` to everyone during a run. `verify.mjs --sandbox` prints what the settings files say.
4. **Proposal, not built: move the run's state to hooks.** The owner's rule (2026-12-08) was: if a hook can write `.agent-factory/` while the sandbox denies every shell write there, the run's state moves to hooks only. The test says a hook can. What that means in practice:
   - The state moves out of the project, to `~/.agent-factory/state/<project-hash>/<run-id>/` (the place F3 already names), because the sandbox denies the home folder by default and a `denyWrite` rule in the project is a setting the developer would have to add by hand.
   - The orchestrator still types `node run.mjs <command>`. The `PreToolUse` hook recognises that one plain command, runs the run-script logic itself, outside the sandbox, and returns the result as the refusal or context of the call. The shell command itself does no writing.
   - A role's handoff still arrives as a file the role writes in the project; the hook copies it into the state folder when the stage ends.
   - What it buys: with the sandbox on, a role's shell cannot reach approvals, receipts, the log or `run.json`. ASI03.c and ASI10.d could then read `enforced` in the sandbox column.
   - What it costs: a hook has a time limit, and `end` takes a snapshot of the project; the developer's own terminal commands must keep working; and without the sandbox nothing changes, since the role runs as the same user.
   - Trade-off against the alternative (detection only, F1's tamper check): detection works without the sandbox and catches the change after it happened; hooks-only state prevents it and only with the sandbox. They are not exclusive. Recommended: build F1's detection first, as ordered, and decide this with F3, which needs the state folder anyway.

**Security impact.** The documents now claim less. Two additions refuse something that was allowed: a sandbox-off request, and reading the settings through the pack during a run.

**Trade-offs.** One platform and one host version are recorded. The record is a live run and cannot be re-run in CI; CI checks only that the loader reads it. A new host version can change every row of the table.
