# Standards catalog: seed list

> **Moved.** This file was `catalog/standards-seed.md` until 2026-12-07; earlier phase reports cite it by that path. The catalog itself is in `plugins/agent-factory/skills/agent-factory/catalog/`, and every `catalog/` path below means that folder.

> **Superseded for baseline entries.** Phase 1 checked this list (`docs/factory/01-research.md`, section 6) and Phase 2 wrote the draft catalog in `catalog/catalog.json` and `catalog/standards/`. The corrections below were applied on 2026-12-07. This file stays as the record of sections B, C and E.

These are candidates, not verified entries. Granularity: the two Top 10s are mapped **one row per item**. Large standards (ASVS, CWE Top 25, web Top 10, supply chain) are mapped as **one checklist control each**, so a pack never carries hundreds of rows. Phase 1 confirms each one's current edition, its item or control IDs and titles, and its reuse licence. Phase 2 turns them into catalog files.

## Primary source for AI-specific guidance: genai.owasp.org

The OWASP GenAI Security Project (https://genai.owasp.org) is the **primary source** for every AI- and agent-specific entry. Use its official resource pages and downloads, not third-party summaries.

**Licence: unless a page says otherwise, site content is CC BY-SA 4.0.** That affects this repo, which is MIT:
- You may use item **IDs and titles** with attribution and a link.
- Write control **summaries in your own words**. If any catalog text is adapted from OWASP wording, that file must be licensed CC BY-SA 4.0 and attributed. Keep such files in `catalog/` with their own LICENSE note, separate from the MIT code.
- Every catalog entry records: source URL, edition, date verified, licence.

Status as of 2026-12-07 (checked while preparing this workspace; re-verify in Phase 1):

### A. Baseline for every pack
| Standard | Edition seen | Source | Use |
|---|---|---|---|
| OWASP Top 10 for Agentic Applications | 2026 edition, released 9 Dec 2025, items ASI01–ASI10 | https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026/ | Baseline risk list. Threat model per applicable item. |
| OWASP Top 10 for LLM Applications | 2026 edition, published 3 Aug 2026 | https://genai.owasp.org/resource/owasp-genai-llm-top-10-2026/ | Baseline risk list |

### B. Design and test guidance (shapes templates and tests; not mapped as controls)
| Resource | Source | Use in the factory |
|---|---|---|
| Securing Agentic Applications v2 (builder and defender guide) | https://genai.owasp.org/resource/securing-agentic-applications-v2/ | Design guidance for role templates, permissions, handoffs and gates |
| Agentic AI Threats and Mitigations (resource page dated 17 Feb 2025; version not confirmed) | Agentic Security Initiative: https://genai.owasp.org/initiatives/agentic-security-initiative/ | Threat-model structure for generated packs |
| AI Red Teaming initiative / GenAI Red Teaming Manual v1.0 | https://genai.owasp.org/initiatives/ai-red-teaming-initiative/ | Source for generated adversarial test cases |
| GenAI Data Security Best Practices v2 (parts 1–3) | https://genai.owasp.org (resources) | Data-handling section of the spec and GOVERNANCE.md |
| AI Security Governance and Adoption initiative | https://genai.owasp.org/initiatives/ai-security-governance-and-adoption/ | Structure for GOVERNANCE.md |
| AI Bill of Materials initiative | https://genai.owasp.org/initiatives/ai-sbom-initiative/ | Candidate format for a pack's component manifest. Verify maturity. |

### C. Watch list: use as reference, not as a baseline
| Resource | Status seen | Why not a baseline yet |
|---|---|---|
| Agent Control Standard (ACS) | Release 0.1.6 implementing spec v0.1.0 (seen 2026-12-07). A runtime spec: hooks pause an agent's next action, a separate guardian checks it against policy (allow/deny/modify), plus an Agent Bill of Materials. Repo: https://github.com/GenAI-Security-Project/agent-control-standard | Pre-1.0. Its reference implementation needs extra tooling, which breaks this factory's no-dependencies rule. Its README reports open issues, including a fail-open default. **Use its concepts** (enforcement at hook points, declarative policy, a component manifest) to inform CLAUDE.md 5.5 only. It does not appear in GOVERNANCE.md. Do not claim ACS support. Re-check at each release. |
| GenAI Security Industry Framework Crosswalk | Sept 2026 | Maps OWASP GenAI risks to other frameworks. Its review status is not stated on the page. Use it to *find* related controls, then verify each against the primary source. |

### D. Conditional standards (applied by pack traits)
| Standard | Source to verify | Applies to |
|---|---|---|
| OWASP ASVS (current version) | https://owasp.org/www-project-application-security-verification-standard/ | Packs that write or review code |
| OWASP Top 10 (web, current edition) | https://owasp.org/www-project-top-ten/ | Packs that write or review code |
| CWE Top 25 (current year) | https://cwe.mitre.org/top25/ | Packs that write or review code |
| OpenSSF OSPS Baseline, Level 1 (selected in Phase 1; SLSA v1.2 not used) | https://baseline.openssf.org/versions/2026-08-28 | Packs that add dependencies or build artefacts |
| Privacy and anti-spam law (e.g. GDPR, India DPDP Act 2023, CAN-SPAM) | Official government sources | Only when the user names their jurisdiction |

### E. Governance frameworks (structure GOVERNANCE.md; never claimed)
| Framework | Source | Note |
|---|---|---|
| NIST AI RMF 1.0 (AI 100-1) + Generative AI Profile (AI 600-1, July 2024) | https://www.nist.gov/itl/ai-risk-management-framework | Voluntary guidance, not law |
| ISO/IEC 42001 | https://www.iso.org/standard/81230.html | Paywalled. Reference the clause structure only, don't reproduce it. |
