# 0003: The AI worker has no database access

**Status:** accepted

**Context.** The AI worker runs code steered by a language model, which reads untrusted customer messages and documents. A prompt cannot be relied on as an access control.

**Decision.** The AI worker receives no `DATABASE_URL`. Its tools will call the API, which validates input and checks organization and execution permissions as it does for a person.

**Alternatives.** Sharing the domain services as a library avoids a network hop, but puts full database credentials in the riskiest process. A restricted database role is weaker because it cannot express rules such as "only while the AI controls this conversation".

**Consequences.** Each tool call costs one internal request, which is small beside an LLM call. Phase 9 must decide where LangGraph checkpoints live; a separate database role limited to its own schema is the likely answer.
