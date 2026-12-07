# Design references

This is a record, not a set of rules. The rules are in CLAUDE.md. Phase 1 checked every claim below against the source document on 2026-12-07 (see `docs/factory/01-research.md`, section 7). A research subagent read both PDFs in full as extracted text; the lead did not re-read them, so the results are labelled `Assumed (reported)`. Claims that were not found have been removed or reworded.

## Used

| Reference | Ideas taken (checked in Phase 1) | Where used |
|---|---|---|
| OpenAI, *A Practical Guide to Building Agents*: https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf (34 pages; no printed date; PDF metadata 7 April 2025) | When an agent is justified (judgment, brittle rules, unstructured data). Model + tools + instructions. Data / action / orchestration tool types. Instructions from existing procedures, in small steps with edge-case branches. Strong-model baseline first. Single vs manager vs decentralized patterns. Split when instructions branch heavily or tools overlap. Layered guardrails. Human intervention on failure thresholds and high-risk actions. Tool risk ratings by read/write access, reversibility, permissions and financial impact. **All ten claims found.** | 5.3, 5.5, 5.7, role templates |
| Anthropic, *Building Effective AI Agents: Architecture Patterns and Implementation Frameworks*: https://resources.anthropic.com/hubfs/Building%20Effective%20AI%20Agents-%20Architecture%20Patterns%20and%20Implementation%20Frameworks.pdf (30 pages; no printed date; metadata 2 December 2025) | **Found:** predefined code paths versus dynamic control, chosen by level of control, problem complexity and resource constraints; single agent, hierarchical, collaborative (including blackboard), sequential, parallel and evaluator-optimizer patterns; tool output pagination, filtering and truncation, with "something like 25,000 tokens" as a default; structured logging and tracing. **Not found:** a general recommendation of human review checkpoints (only a stop condition and one example). The frameworks it names (LangGraph, Mastra, AutoGen, Semantic Kernel) are not adopted. | 5.3, 5.5 |
| ElevenLabs Agents docs: https://elevenlabs.io/docs/eleven-agents/overview | Ideas only. It's a hosted voice platform, which conflicts with D3. **Found:** automated tests and simulated conversations before deployment, with repeat runs giving a pass rate; a CLI that keeps agent configuration as code in the user's own version control; configurable retention and redaction. **Not found:** a flag-for-review feature, and platform-side versioning or reviewed changes. Voice packs are out of scope for v1. | 5.4, 5.7 |
| OWASP GenAI Security Project: https://genai.owasp.org | Security baseline, threat models, adversarial tests, governance structure. See `catalog/standards-seed.md`. | 5.9 |

**Project requirements with no external source.** The flag-for-review action and the approval gates in CLAUDE.md 5.5 are this project's own requirements. They were previously attributed to the ElevenLabs and Anthropic documents, and Phase 1 did not find them there.

Rules: take concepts, not code or vendor SDKs. Where a reference assumes hosted features, use the nearest deterministic equivalent or label it `instruction-only`. Paraphrase and cite. CLAUDE.md wins any conflict.

## Reviewed: minor input only
- **NVIDIA, "How to Build an AI Agent" (Agentic AI learning path):** https://developer.nvidia.com/topics/ai/agentic-ai-learning-path/how-to-build-an-ai-agent. The page body loads with JavaScript and couldn't be fetched (2026-12-07). Only its metadata and related NVIDIA pages were read. It's vendor education built on Nemotron, run through Launchables, NIM/NeMo, LangGraph and OpenRouter, and all of those conflict with D3 and the no-dependencies rule. Two things are worth taking:
  1. Its evaluation track measures task success, agent behaviour, accuracy, cost and latency. That's already covered by 5.7 (pass rate, cost, time), so nothing new.
  2. Nemotron is an open-weight model family. Phase 1 may check whether a small Nemotron model runs locally (for example through Ollama) and add it to the local test models. That's a test candidate, not a dependency.
  If the owner wants the full page reviewed, they can paste its text or approve a rendered-browser read.

## Reviewed and not used
Don't bring these back without the owner's approval.
- **AWS SageMaker AI:** cloud ML training and hosting, not agent design. Conflicts with D3.
- **Coursera "Building Agentic AI Systems" (Packt):** paywalled, so it can't be cited. Its topics are covered above.
- **IBM Think "AI agents":** a hub of overview links with no actionable design guidance.
- **PromptBase "Advanced Agent Architecture Protocol":** a paid, hidden prompt. It can't be verified or reused in an MIT repo.
- **Reddit r/PromptEngineering post:** couldn't be fetched, and it isn't authoritative. The owner may paste its content for review.
