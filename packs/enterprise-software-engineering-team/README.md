# Source of the enterprise-software-engineering-team pack

This folder is the source the published pack is built from. The pack itself is generated output and is not kept here.

| File | What it is |
|---|---|
| `spec.json` | The pack's spec. The factory generates every pack file from it. |
| `overlay/README.md`, `overlay/SECURITY.md` | Hand-written. They replace the generated files of the same name in the published repository; the generated README is kept there as `PACK-README.md`. |
| `overlay/LIMITATIONS.md`, `overlay/CONTRIBUTING.md` | Hand-written. Copied into the published repository as they are. |
| `overlay/GOVERNANCE.owasp.md` | Hand-written. It is appended to the generated `GOVERNANCE.md`. |
| `apply-to-repo.sh` | Lays a generated pack and the overlay into a clone of the published repository. It does not commit or push. |

To build the published repository's files:

```sh
node plugins/agent-factory/skills/agent-factory/scripts/factory.mjs generate packs/enterprise-software-engineering-team/spec.json --out <dir>
packs/enterprise-software-engineering-team/apply-to-repo.sh <dir> <repository clone>
```

The overlay files are not generated and no validator rule reads them. A claim made in them is held to the same rule as a generated one: it may say a control is enforced only when a passing factory test proves it.

The regression suite in `tests/regression/` generates the pack from this `spec.json`.
