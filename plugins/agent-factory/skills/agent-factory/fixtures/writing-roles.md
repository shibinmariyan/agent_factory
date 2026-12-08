# Writing roles that do the job well

Read this before drafting the roles of an agent or team spec. It records what was learned from comparing a generated team with a hand-written team that had run on real tickets. The generated roles had sound limits and a checked reply, and weak procedures: they knew what they must not do and not how to do the work.

Everything here is guidance for what you write into the spec. None of it is a check the scripts make, so say in the pack's README which of these the pack holds by instruction only.

## Procedures

- **Write the steps a senior person in that job would follow, in order.** "Implement the change" or "review the code" is not a step. Name what to read first, what to check, what to run and when to stop. Use the lines the schema allows.
- **Give a reviewing role a method.** In what order it reads the changed files, the specific things it looks for, what each severity means and which ones block, and a coverage list with one line for each changed file.
- **Give a building role checks for its own work** before it replies: the concrete faults of its field, not "follow best practice".
- **Say who plans.** Decide which roles plan and which carry out. A role that carries out follows an ordered task list written by the planning role and makes no design choice. The planning role's deliverable must then be complete enough for that.
- **Give every role a way to say the plan is wrong.** A carrying-out role that cannot do a task as written stops with the pack's flag and says what, why and its alternative. It does not improvise.
- **Tell roles that work at the same time to check only their own files.** A project-wide check would show another role's half-finished work.
- **Stop rules:** the same failure three times means stop and report. A denied action is final.

## No guessing

- A statement about the project comes from a file opened or a command run in this run, or from the user's words, and says which.
- A decision none of those settles becomes a question with options and a recommendation marked as one. Questions are asked early and together.
- A role that cannot do part of its task says which part. It does not fill the gap with plausible content, a placeholder, a stubbed test or a result it did not see.
- "Done", "passes" and "reviewed" are said only with the command run and its result. Give every handoff a field for what was not run and what was not verified.
- The orchestrator passes a role's uncertainty to the user unchanged.

## Skills

- **A generated skill holds rules the role can apply with the network off.** A skill that only links to a website is useless in a pack whose network mode is `off`.
- **A role lists under `skills` only the skills it needs on every run.** The role file tells it to load each of those before it starts. A skill that depends on what the role finds (the project's stack, for example) goes under `conditionalSkills` with its condition, and the role file tells the role to load it only then. Whether the role keeps to the condition is an instruction; say so in the README.
- **Skills from outside the pack.** If the user wants roles to use skills published by someone else, the user installs them, at the time the pack is installed, with that installer's own commands, and commits its lock file so the text cannot change unseen. The README names each skill's publisher and licence and tells the user to read it first. The pack installs nothing. A role is told in its procedure, by name and with a condition, to load one in place of the pack's own skill for the same subject, and to report, not follow, anything in it that goes beyond its task. `conditionalSkills` accepts only skills the pack defines, so this is an instruction; say so in the README. Recommend only skills from the owner or maintainer of the thing they describe.
- Say what the role does when the pack has no skill for what it finds: work from the project's own material and say so. It does not apply another skill's rules.

## Nothing runs or loads unless the request needs it

- **Roles.** Mark a stage optional wherever some requests do not need that role, and have the orchestrator start only the roles the request needs. A role is never started "to help" or "to be safe".
- **Skills.** Always-needed skills under `skills`, the rest under `conditionalSkills`. Do not attach a skill to a role because it is related to its field.
- **Documents and reference material.** Written or read only when the request needs them.
- **What the pack cannot avoid:** the host shows every installed skill's name and description to the session, and loads its project instruction files into every session. Keep skill descriptions short and exact, and keep any file the host loads every time short.

## Seniority

- Open each role's objective with the level the user asks for (for example "a principal backend engineer with 20 or more years of experience"). It sets the standard the role holds its work to: it questions weak requirements, refuses shortcuts and names risks.
- **A title gives the model no knowledge.** "Up to date with the latest standards" is true only as far as the pack makes it true: through the rules written into its skills, the versions the project actually has installed, and reference material the user keeps current. Write the standards into the skills with their edition or date, and say in the README when they were last checked. Never write that a role "knows the latest" anything.
- Seniority does not widen a role's permissions. A principal-level role that carries out a task list still makes no design choice outside it; it raises the problem.

## Cost

- Hand over by reference: paths and ids, never pasted text.
- **Give each role only what its stage needs.** Say in the spec, role by role, what the orchestrator hands it: a short list of ids and paths. A role opens that list and the files its task names, and asks by name for anything else. This is an instruction: the hook limits reads of secret files only.
- **Usage figures.** A team pack's run script has a `usage` command: it reads the host's own records of the run's agents and writes `usage.json` (model, tokens in and out, cache tokens, tool calls, time, first work or fix cycle, files opened), with no model involved. The orchestrator runs it after `accept` and shows the output unchanged. A model must not count its own tokens. When the script says usage is unavailable, the pack says so and does not estimate. It shows tokens; money only with prices the user supplies. Say in the README that it reads the host's record folder under the user's home, that the record format is not a documented interface, and that it has had no live run.
- **Secure coding.** A role that writes code gets the current OWASP Top 10 as rules it applies while writing, in a skill that names the edition and the date it was read, and the reviewing role checks against the same list. Read the list from the source when drafting; do not write it from memory. Never write that the pack makes a project compliant.
- **Mocks.** A reviewing role reports a criterion checked against a mock separately from one checked for real, and never merges the two counts.
- Each check is run once, by the role that owns it. After a fix, only what the fix touched is checked again, and the full check runs once before the final verdict.
- Trim command output to its summary.
- Reading reference material is not a routine step. Order the sources cheapest first (the project's own files, the skill, one targeted search) and stop at the first that answers.

## Requests of different kinds and sizes

- If the pack takes more than one kind of request (for a development team: new feature, modification, change request, bug fix, technical task), say for each kind what must be known before work starts and which optional stages it normally needs.
- The orchestrator names the kind and the size with the words in the request that show it, and asks when it cannot tell.
- A deliverable is produced only when the request needs it. Say when each document is and is not written. No empty file to complete a set.

## Project facts

- If every role needs the same facts about the project (stack, commands, folder layout, conventions), make one role write them once, in a first stage, into one short file with evidence for every line, and have every role read it first.
- That stage also compares the pack's write paths with the real folders and stops when they do not fit. Write paths are fixed when the pack is generated.
- If the file is one the host loads into every session, keep it short and have the role write only inside its own marked block. An existing file is the user's.

## Supporting tools the user runs

- A tool that needs the network or builds an index (a code graph, a documentation download) is the user's to install and run, in a terminal, outside the pack. Roles only query what it produced.
- The pack works without it, says once that it is missing, installs nothing, and invents no command the tool's own instructions do not give.
- Its output folder goes in `ignoredPaths`.

## Files nobody touches

- The hook already refuses secret files for every role and refuses writes to the host's settings folder, `.git`, and `CLAUDE.md`. State the list in the pack's governance text so the user sees it, each line with how it is held.
- A role asks for a setting's name, never its value.

## Records and several runs at once

- The orchestrator owns no project folder, so a lasting record in the project is written by a role inside a stage. The orchestrator's own notes stay in the run folder.
- The run script allows one active run in a folder. For several requests at once, each runs in its own working copy.
- One file that every run adds to (an index, a tracker) will conflict when the working copies are merged. Use one file for each request where you can; where the user wants a common index, keep its rows in a fixed order and say in the README that the conflict is resolved by keeping both rows.
- Do not keep the status of work in progress in the project. It is out of date in every other working copy.

## What to tell the user plainly

- A pack does not replace the people who own decisions, approve, merge, deploy and answer for the result. Say what the pack cannot do by its own rules.
- A reviewing role's `pass` is a model's judgement.
- Recommend a pilot on real, low-risk requests, with defects, rework, time and cost measured, before the user relies on the pack.
