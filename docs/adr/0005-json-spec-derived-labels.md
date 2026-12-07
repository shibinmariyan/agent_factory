# ADR-0005: JSON spec with derived enforcement labels

- **Status:** Recommended (awaiting gate 2)
- **Date:** 2026-12-07

**Context.** The spec is the single input to the generator. Node has no built-in YAML parser or schema library. CLAUDE.md 5.4 lists a label and mechanism on every limit.

**Problem.** What format, and who writes the labels?

**Alternatives.** (a) YAML with a hand-written parser: a large surface for subtle bugs. (b) JSON with full JSON Schema: needs a library. (c) JSON with a small fixed subset of JSON Schema, checked by our own code. For labels: written by the model, or derived by script.

**Decision.** (c), with labels derived. The model writes the draft; `resolve` adds a `resolved` block (action levels, active mechanisms and their labels per variant, control treatments) from the catalog; the validator recomputes it.

**Justification.** A label the author cannot write is a label the author cannot get wrong. Fewer fields for the model also lowers the model class the factory needs.

**Trade-offs.** JSON is less pleasant to hand-edit than YAML. The schema subset cannot express cross-field rules, which become validator rules. Differs from the wording of CLAUDE.md 5.4.

**Security impact.** Removes the main route to a false `enforced` label.

**Evidence.** schemas/pack-spec.schema.json; catalog/mechanisms.json.
