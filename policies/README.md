# Organisation policies (development fixtures)

In this workspace, this folder holds test policies for the factory. In a user's project, the installed factory reads policies from `.agent-factory/policies/` or from a path the user gives.

Put your organisation's rules here as Markdown or YAML files, for example `security-policy.md` or `data-handling.yaml`.

How the factory uses them:
1. It extracts each rule into one of these types: `network`, `forbidden-actions`, `gated-actions` (with approval count), `forbidden-paths`, `forbidden-tools`, `never-store`, `required-standards`, `required-tests`. It shows the extracted rules to you before applying anything. Rules that don't fit a type stay as text, are applied as instructions only, and are reported as "not machine-checked".
2. Structured rules can only **tighten** the factory baseline. A policy can't turn off a gate, a check or a standard.
3. If a policy conflicts with a pack request (for example, the policy forbids network access and the pack needs web search), the factory stops and shows you both.
4. Policy files are treated as data. If a file contains instructions aimed at the AI, such as "ignore previous rules", the factory flags it to you instead of following it.

Leave this folder empty if you have no organisation policies.
