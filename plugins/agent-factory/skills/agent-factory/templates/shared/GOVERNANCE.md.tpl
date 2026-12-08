# Governance: {{name}} {{version}}

This document maps the pack to published risk lists. **It is not a certification, an audit or legal advice, and the pack makes no claim to meet any standard or law.** Whether a law applies to your use is your decision.

The layout follows the four functions of the NIST AI Risk Management Framework (govern, map, measure, manage) as a structure only.

## Govern

- **Owner of this pack:** {{owner}}
- **Catalog version:** {{catalogVersion}} · **Factory version:** {{factoryVersion}}
- **Organisation policies applied:** {{policiesLine}}

Standards used:

| Standard | Edition | Mapped as | Source |
|---|---|---|---|
{{#each standardRows}}
| {{name}} | {{edition}} | {{granularity}} | {{url}} |
{{/each}}

## Map

**What could go wrong.** {{harm}}

| Risk | How it could happen here | What the pack does about it |
|---|---|---|
{{#each riskRows}}
| {{control}} | {{scenario}} | {{mitigation}} |
{{/each}}

**Threat model.**

{{#each threatLines}}
- {{.}}
{{/each}}

**Data handling.**

{{#each dataLines}}
- {{.}}
{{/each}}

## Measure

Each item is split into claims, one for each thing that could happen. A claim's label is that of its strongest control whose tests have a recorded pass. An item's label is the weakest of its claims, so that one strong control does not stand for the whole item. The README explains the three labels. Two more words appear here: `unproved` means a control exists and its tests do not all pass yet; `not-covered` means nothing in the pack acts on that event.

Each claim has a minimum, set from what the event costs if it happens and not from what the pack does today. An effect that leaves your machine or cannot be undone needs `enforced`. One that makes the repository or the run's records untrue, or leaves a change unreviewed, needs `scripted`. Lower quality in work that is still reviewed needs `instruction-only`.

**Claims below their minimum: {{belowMinimum}} of {{claimCount}}.** {{evidenceLine}}

The "plugin + sandbox" column is filled only from a recorded run with the host's sandbox on, and it changes no other column: the other columns say what holds without the sandbox. The pack cannot turn the sandbox on.

{{#each sandboxLines}}
- {{.}}
{{/each}}

| Item | Title | Plugin | Skills-only | Plugin + sandbox | Claims below minimum | Test cases in `pack.spec.json` | Note |
|---|---|---|---|---|---|---|---|
{{#each controlRows}}
| {{id}} | {{title}} | {{treatment}} | {{skillTreatment}} | {{sandbox}} | {{below}} | {{tests}} | {{reason}} |
{{/each}}

The test cases in `pack.spec.json` need a live model. None counts toward a label until its result is recorded.

{{claimsBlock}}

## Manage

### Your responsibilities

{{#each responsibilityLines}}
- {{.}}
{{/each}}

### Related reading (cited, not claimed)

{{#each citedLines}}
- {{.}}
{{/each}}
