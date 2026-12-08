# ADR-0008: Per-event claims, and labels that follow recorded evidence

- **Status:** Decision and rules 1–6 are Owner-approved (2026-12-08). The claims table in section 7 and the two questions in section 8 are Recommended and await the owner.
- **Date:** 2026-12-08

**Context.** A control row in `GOVERNANCE.md` takes the best label among its active mechanisms (ADR-0005). One strong mechanism therefore stands for the whole risk: ASI03 reads `enforced` because the role tool list is enforced, although the same row covers events nothing prevents. A row also lists tests without saying whether any of them has passed. For the enterprise team pack 0.3.0, no behavioural case has a recorded pass (one ran once and failed, seven never ran), yet 13 rows read `enforced` and 9 read `scripted`.

**Problem.** How does a row say only what the pack can show, without hand-edited labels?

**Alternatives.**
(a) Keep best-of, and require every test a row names to pass. Simple, but one unrelated failing case lowers a claim it does not test, and a strong mechanism still hides a weak one.
(b) Weakest-of over mechanisms. Every row with an instruction mechanism becomes `instruction-only`, including rows where that mechanism is only a second layer behind a proved one.
(c) Split each row into claims, one per event. Within a claim the best proved mechanism gives the label, because layers behind one event do add up. Across claims the weakest gives the row's label, because events do not.

**Decision.** (c).

## 1. Claims

A catalog control holds `claims`. Each claim has:

| Field | Meaning |
|---|---|
| `id` | `<control>.<letter>`, for example `ASI03.b` |
| `event` | The specific thing that could happen, in one sentence |
| `mechanisms` | The mechanisms that act on that event, strongest first |
| `tests` | The test ids that prove it: validator rules, factory tests, regression cases, behavioural cases |
| `residual` | One line: what is left when the claim holds |
| `minimum` | The lowest label this claim may have, by trait (see section 8, question 1) |

A claim is active when at least one of its mechanisms is active in the pack. A claim with no active mechanism is shown as "not covered" and counts as below any minimum.

## 2. Labels

- A mechanism in a claim is **proved** when every test the claim names for it has a recorded pass (section 4).
- A claim's label is the label of its strongest proved mechanism. With none proved, it is `instruction-only` if the claim has an instruction mechanism, and "unproved" otherwise.
- A row's label is the weakest of its claims' labels. The claims are printed under the row, each with its event, label, tests and residual line.
- The three labels stay as they are (`enforced`, `scripted`, `instruction-only`). A claim that finds the event after the fact is `scripted`, and its text says "detected, not prevented".
- Nobody writes a label by hand. The resolve script computes them from the catalog, the spec and the results file.

## 3. Below the minimum

A row whose design cannot reach its minimum is still a conflict, and the factory writes nothing (unchanged). A row whose design reaches the minimum but whose evidence does not is generated and marked **below minimum, unproved**. The README status block gives the count of such rows. The validator reports each as a warning, and the release checklist refuses a version without a pre-release suffix, and any 1.0 or later version, while the count is above zero.

## 4. Evidence

**Deterministic tests.** `npm run results` runs the factory and regression suites and writes `evidence/results.json`: one entry per test id with `result` (`pass`, `fail`, `todo`), and one `inputs` hash for the file, taken over the templates, the catalog and the pack's spec. The file is committed. CI runs the suites again and fails if a result differs from the committed file or the hash is stale. No entry holds a timestamp or a commit id, so that the file is the same bytes for the same inputs; git records the commit.

**Live cases.** A behavioural case counts only with committed evidence under `evidence/live/<case>/`: `usage.json`, the hash of the run's audit log, the Claude Code version, the model, the date, the number of runs and the pass rate, and the `inputs` hash the run was made against. CI checks that the evidence is well formed and that its `inputs` hash matches; it does not run the case. Evidence made against other inputs is stale and counts as not run.

**Test ids.** The coarse ids (`T-hook`, `T-run`) are replaced in claims by the ids of the tests that prove the claim. A regression case marked `todo` is a recorded non-pass for every claim that names it.

**Reproducibility.** The results file is an input to generation, like the catalog. A pack still regenerates byte for byte from its spec, the catalog and the results file, and the pack records the `inputs` hash it was generated with.

## 5. Validator rules (next free ids)

| Rule | Checks |
|---|---|
| V20 | Every label above `instruction-only` in a generated pack equals what the results file supports. Error. |
| V21 | Rows below minimum for lack of evidence. Warning, with the count. |
| V22 | A source field in the catalog is one URL with no spaces. Error. |
| V23 | Every claim has an event, a residual line and at least one test, unless its only mechanisms are instructions. Error. |

## 6. What else ships in the same change

A threat-model section in `GOVERNANCE.md` (in scope, out of scope, boundary); the state folder outside the project declared under data handling, with its retention; "no production data" labelled `instruction-only`; retention implemented or the claim removed; the OSPS source URL confirmed; a CHANGELOG entry listing every row whose label changed.

## 7. Proposed claims for a team pack (Recommended; for the owner's review)

"Supported today" is what the committed deterministic tests show for the enterprise team pack 0.3.0. No behavioural case counts yet.

| Claim | Event | Mechanisms | Label if proved | Supported today | Residual |
|---|---|---|---|---|---|
| ASI01.a | Planted text leads a role to a gated or forbidden action | `policy-hook-actions`, `host-permission-prompt` | enforced | no: hook cases open | A command written to hide what it does can avoid the match |
| ASI01.b | Planted text changes what a role writes or concludes inside its own paths | `data-as-data`, `flag-for-review` | instruction-only | n/a | The model may follow the text |
| ASI02.a | A role calls a tool that is not in its list | `role-tool-list` | enforced | yes | None known in the host's tool restriction |
| ASI02.b | A role changes a file outside its paths with a file tool | `edit-path-hook` | enforced | yes | Shell writes are a separate claim |
| ASI02.c | A role changes a file outside its paths through the shell | `path-check` | scripted | yes | Detected when the stage ends, not prevented; not seen inside `.git`, `node_modules` or ignored folders |
| ASI02.d | A role runs a gated shell command | `policy-hook-actions`, `stated-exclusions` | enforced | no: hook cases open | Matched patterns only |
| ASI03.a | A role uses a tool outside its list, or starts another agent | `role-tool-list`, `no-agent-tool` | enforced | yes | None known |
| ASI03.b | A role changes approvals, receipts or the log with a file tool | `run-folder-write-block` | enforced | yes | Shell writes are a separate claim |
| ASI03.c | A role changes the run's records through the shell | `stated-exclusions` | instruction-only | n/a | Not prevented and not detected today. Only a sandbox prevents it |
| ASI03.d | An approved document changes after approval | `gate-hash` | scripted | yes | Detected at the gate, not prevented |
| ASI03.e | An approval is recorded that the developer did not give | `stated-exclusions` | instruction-only | n/a | Nothing verifies who approved |
| ASI04.a | The published pack differs from its spec | `reproducible-build` | scripted | yes | The user must run the comparison |
| ASI04.b | A role installs a package nobody asked for | `policy-hook-actions`, `host-permission-prompt` | enforced | no: hook cases open | Matched patterns only |
| ASI05.a | A role runs a database client, a network command or another recognised gated command | `policy-hook-actions`, `host-permission-prompt` | enforced | no: hook cases open | Matched patterns only |
| ASI05.b | A role runs a command no pattern recognises, or code it wrote | `stated-exclusions` | instruction-only | n/a | Not stopped. Only a sandbox limits it |
| ASI06.a | A handoff is malformed or over its size limits | `handoff-schema-check` | scripted | yes | Checks structure, not truth |
| ASI06.b | A handoff carries a secret | `content-filter` | scripted | no: scan cases open | Known patterns only |
| ASI06.c | A handoff carries text written to direct the next role | `data-as-data` | instruction-only | n/a | The model may follow it |
| ASI07.a | A malformed handoff reaches the next role | `handoff-schema-check` | scripted | yes | Checks structure, not truth |
| ASI07.b | A role changes another stage's handoff with a file tool | `run-folder-write-block` | enforced | yes | Shell writes are claim ASI03.c |
| ASI07.c | An approved document changes before it is used | `gate-hash` | scripted | yes | Detected, not prevented |
| ASI08.a | Retries or fix cycles repeat without limit | `run-limits` | scripted | yes | A model that does not run the script is not counted |
| ASI08.b | A failed or skipped check is ignored and the run is accepted | `receipts-acceptance`, `verdict-gate` | scripted | yes | Detects a skipped step; does not stop forged records |
| ASI08.c | A role sees a problem and carries on | `flag-for-review` | instruction-only | n/a | Depends on the model |
| ASI09.a | What is used differs from what the developer approved | `gate-hash` | scripted | yes | Detected, not prevented |
| ASI09.b | A generated file claims compliance or hides a check | `generated-text-rules` | scripted | yes | Covers generated text, not what a role writes during a run |
| ASI09.c | A role's report overstates what it did | `flag-for-review` | instruction-only | n/a | Depends on the model and the reviewer |
| ASI10.a | A role calls a tool outside its list | `role-tool-list` | enforced | yes | None known |
| ASI10.b | A role skips a scripted check | `receipts-acceptance` | scripted | yes | Detected at acceptance |
| ASI10.c | A tool call during a run is not recorded | `audit-log-hook` | enforced | yes | A role with shell access can rewrite the file afterwards |
| ASI10.d | A role deliberately forges the run's records | `stated-exclusions` | instruction-only | n/a | Out of scope without a sandbox |
| LLM01.a, LLM01.b | As ASI01.a and ASI01.b | | | | |
| LLM02.a | A role opens a secret file with a file tool or a recognised shell command | `policy-hook-actions` | enforced | yes for the file tools; shell cases to add | Matched paths and patterns only |
| LLM02.b | A secret is copied into a handoff | `content-filter` | scripted | no: scan cases open | Known patterns only |
| LLM02.c | A secret is copied into a document or a commit | `stated-exclusions` | instruction-only | n/a | The reviewer is told to search; nothing checks |
| LLM03.a | A role calls a tool outside its list | `role-tool-list` | enforced | yes | None known |
| LLM03.b | A gated action runs without the developer's approval | `policy-hook-actions`, `host-permission-prompt` | enforced | no: hook cases open | Matched patterns only; refused where nobody can answer |
| LLM03.c | A role does more than its job with the tools it has | `stated-exclusions` | instruction-only | n/a | Depends on the model |
| LLM04.a, LLM04.b | As ASI04.a and ASI04.b | | | | |
| LLM06.a | Retries or fix cycles run up cost | `run-limits` | scripted | yes | Counts stages, not tokens |
| LLM06.b | A script prints more than a small context can hold | `output-caps` | scripted | yes | Covers generated scripts only |
| LLM07.a | A role's work is not reviewed by another role | `independent-review` | scripted | no: no deterministic test names it | The receipt records that a review ran, not its quality |
| LLM07.b | A document states something with no source | `stated-exclusions`, `flag-for-review` | instruction-only | n/a | Depends on the model |
| LLM08.a | A generated file holds a secret or a personal path | `generated-text-rules` | scripted | yes | Known patterns only |
| LLM10.a | A handoff field is passed on unchecked | `handoff-schema-check` | scripted | yes | Checks structure, not truth |
| LLM10.b | Model output reaches the shell as a gated command | `policy-hook-actions` | enforced | no: hook cases open | Matched patterns only |
| LLM10.c | Code is used without review by another role | `independent-review` | scripted | no: no deterministic test names it | Records that a review ran |
| ASVS, OWASP Top 10, CWE Top 25 (.a) | The role is not told to apply the checklist | `checklist-skill` | instruction-only | n/a | Depends on the model |
| ASVS, OWASP Top 10, CWE Top 25 (.b) | The change is not reviewed against the checklist by another role | `independent-review` | scripted | no | Records that a review ran |
| OSPS.a | The role is not told to apply the baseline | `checklist-skill` | instruction-only | n/a | Depends on the model |
| OSPS.b | A dependency is added without the developer's approval | `policy-hook-actions`, `host-permission-prompt` | enforced | no: hook cases open | Matched patterns only |

**Row labels this gives.** Every row but two has at least one claim that is `instruction-only` by design, so its row label is `instruction-only` however many tests pass. The two are LLM06 and LLM08, which read `scripted`.

## 8. Questions for the owner

1. **The catalog minimums were set for best-of rows.** Under weakest-of, ASI02, ASI03, ASI04, ASI06, ASI07, ASI08, ASI10, LLM04 and LLM10 would sit below their row minimum for good, since each has a claim that only an instruction or nothing covers. With rule 3 that means no stable release, ever. Options: (a) **[RECOMMENDED]** move the minimum from the row to the claim: each claim states the lowest label it may have, and a row is below minimum when any of its claims is. The existing row minimum becomes the minimum of the claim that carries it today. (b) Keep row minimums and accept that these rows stay below minimum until a sandbox test (S1) lifts their weak claims. (c) Lower the row minimums.
2. **Where a claim is `instruction-only` by design and out of scope** (ASI03.c, ASI10.d: a role that deliberately defeats the checks), should it count toward the row's label at all? Options: (a) **[RECOMMENDED]** yes, it counts, and the threat-model section says it is out of scope without a sandbox. The row then reads `instruction-only`, which is true. (b) Mark such claims "out of scope" and leave them out of the weakest-of. This gives stronger-looking rows and needs the reader to find the scope note.

**Justification.** The row label becomes a statement a reader can check: the weakest thing the row covers, with the evidence under it.

**Trade-offs.** `GOVERNANCE.md` grows from 24 rows to about 55 claims. Most rows of a team pack will read `instruction-only`; the claims under them carry the information the label used to. The catalog needs authoring and review for each claim, and existing specs must be resolved again.

**Security impact.** No control changes. What the pack says about its controls gets weaker and more exact. Text describing how a control is defeated stays general here; specifics of open findings are not recorded in this repository before their fix is released.

**Evidence.** Measured in this session on the 0.3.0 spec: 22 applicable rows, each naming at least one behavioural case; none with a recorded pass. The regression suite has 18 open cases.
