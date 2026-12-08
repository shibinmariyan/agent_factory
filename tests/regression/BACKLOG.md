# Regression tests still to write

These are not tests yet. Each needs something that does not exist today, so it is written in the change that builds that thing. Until then the regression suite does not cover it.

| Finding | Test to write | Needs |
|---|---|---|
| F9 | A reason with commas, slashes and brackets reaches the run record through a file in the run folder | the file route for run-script free text |
| F7 | After onboarding and an approved override, herbie may write `apps/expense-api/src/**` and is still denied `apps/web/**` and `.git/config` | `run.mjs paths` and the override |
| F7 | An override written by hand, or one proposing `.git/**` or `**`, is refused | the override's hash check |
