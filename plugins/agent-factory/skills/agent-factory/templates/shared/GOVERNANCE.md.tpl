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

**Data handling.**

{{#each dataLines}}
- {{.}}
{{/each}}

## Measure

Treatment is the strongest kind of control the pack has for that item in a plugin install. The README explains the labels. Test ids starting with `V` or `T-` are checks run by Agent Factory; the others are test cases in `pack.spec.json`.

| Item | Title | Treatment (plugin) | Treatment (skills-only) | Controls | Tests | Note |
|---|---|---|---|---|---|---|
{{#each controlRows}}
| {{id}} | {{title}} | {{treatment}} | {{skillTreatment}} | {{mechanisms}} | {{tests}} | {{reason}} |
{{/each}}

## Manage

### Your responsibilities

{{#each responsibilityLines}}
- {{.}}
{{/each}}

### Related reading (cited, not claimed)

{{#each citedLines}}
- {{.}}
{{/each}}
