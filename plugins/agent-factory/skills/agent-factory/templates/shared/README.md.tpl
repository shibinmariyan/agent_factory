# {{name}}

{{description}}

- **For:** {{users}}
- **Input:** {{input}}
- **Output:** {{output}}
- **Shape:** {{shapeLine}}
- **Version:** {{version}} · **Licence:** {{licence}} · **Owner:** {{owner}}

## Before you install

Read the files in this pack first, above all anything under `scripts/` and `hooks/`. An installed pack runs on your machine with your own permissions.

## Install

{{installBlock}}

## Use

Ask your agent for the job in plain words, for example: "{{examplePrompt}}"

## Requirements

{{#each requirementLines}}
- {{.}}
{{/each}}

## What is enforced, and what is not

`enforced` works without the model's cooperation. `scripted` is a fixed script the model is told to run; nothing stops the model from skipping it. `instruction-only` is text the model is asked to follow. `absent` means the control does not exist in that install.

| Control | Plugin install | Skills-only install | What it does |
|---|---|---|---|
{{#each mechanismRows}}
| `{{id}}` | {{full}} | {{skill}} | {{what}} |
{{/each}}

{{enforcementNote}}

{{releaseLine}}

## Tested with

{{testedBlock}}

## Limitations

{{#each limitationLines}}
- {{.}}
{{/each}}

{{extraBlock}}## More

`GOVERNANCE.md` maps this pack to the standards it was checked against and lists your responsibilities. `SECURITY.md` says how to report a problem. To check that these files match the spec, regenerate the pack from `pack.spec.json` with Agent Factory {{factoryVersion}} and compare.
