# Design references

This is a record, not a set of rules. The rules are in CLAUDE.md. Phase 1 must verify every claim below against the source document. Correct or delete any claim that can't be found there. Summaries here were made from a web-fetch summary on 2026-12-07, not a full reading.

## Used

| Reference | Ideas taken (to verify in Phase 1) | Where used |
|---|---|---|
| OpenAI, *A Practical Guide to Building Agents*: https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf (undated) | When an agent is justified (judgment, brittle rules, unstructured data). Model + tools + instructions. Data / action / orchestration tool types. Instructions from existing procedures, in small steps with edge-case branches. Strong-model baseline first. Single vs manager vs decentralized patterns. Split when instructions branch heavily or tools overlap. Layered guardrails. Human intervention on failure thresholds and high-risk actions. | 5.3, 5.5, 5.7, role templates |
| Anthropic, *Building Effective AI Agents: Architecture Patterns and Implementation Frameworks*: https://resources.anthropic.com/hubfs/Building%20Effective%20AI%20Agents-%20Architecture%20Patterns%20and%20Implementation%20Frameworks.pdf (undated) | Workflows vs agents. Supervisor, collaborative (blackboard), sequential, parallel and evaluator-optimizer patterns. Tool output pagination, filtering and truncation (the summary mentioned a cap of about 25,000 tokens; **unverified**). Human review checkpoints. Audit trails. The frameworks it names are not adopted (no dependencies). | 5.3, 5.5 |
| ElevenLabs Agents docs: https://elevenlabs.io/docs/eleven-agents/overview | Ideas only. It's a hosted voice platform, which conflicts with D3. Taken: automated tests and simulations before publishing, a flag-for-review action, configuration as versioned code with reviewed changes, explicit retention and redaction defaults. Voice packs are out of scope for v1. | 5.4, 5.5, 5.7 |
| OWASP GenAI Security Project: https://genai.owasp.org | Security baseline, threat models, adversarial tests, governance structure. See `catalog/standards-seed.md`. | 5.9 |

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
