# Schemas

These files use a **fixed subset of JSON Schema**, read by the factory's own checker (no library). Allowed keywords: `type`, `properties`, `required`, `additionalProperties` (only `false`), `items`, `enum`, `const`, `pattern`, `minLength`, `maxLength`, `minItems`, `maxItems`, `minimum`, `maximum`, `$defs`, `$ref` (local `#/$defs/<name>` only), `description`. The checker rejects a schema that uses any other keyword, so a schema can never promise a check the checker does not run.

Rules that span several fields are not in the schemas. They are the validator rules listed in `docs/factory/02-design.md`, section 9.

Milestone M1 moves `schemas/` and `catalog/` into the factory skill folder (ADR-0001), because a skills.sh install copies only that folder.
