# Target data model

This is the whole design. The tenancy and support tables exist as of Phase 4, except `ConversationSummary`, `SLAPolicy`, `SLATracking` and `Notification`. Each phase adds its own tables and may refine this diagram; `packages/database/prisma/schema.prisma` is the truth for what is built.

Conventions: UUID primary keys, `createdAt` and `updatedAt`, and `organizationId` on every tenant-owned table, including children, so isolation never depends on a join. `organizationId` is shown once below for readability.

## Tenancy and support

```mermaid
erDiagram
  Organization ||--o{ OrganizationMember : has
  User ||--o{ OrganizationMember : joins
  Organization ||--o{ SupportTeam : has
  SupportTeam ||--o{ TeamMember : has
  OrganizationMember ||--o{ TeamMember : fills
  Organization ||--o{ Customer : serves
  Customer ||--|| CustomerProfile : has
  Customer ||--o{ CustomerSession : chats_with
  Customer ||--o{ Conversation : starts
  Conversation ||--o{ Message : contains
  Message ||--o{ MessageAttachment : has
  Conversation ||--o{ ConversationSummary : has
  Conversation |o--o{ Ticket : produces
  Customer ||--o{ Ticket : raises
  Ticket ||--o{ TicketAssignment : has
  Ticket ||--o{ TicketEvent : records
  Ticket ||--o{ InternalNote : has
  Ticket ||--o{ TicketTag : tagged
  Ticket |o--o{ Ticket : merged_into
  Organization ||--o{ SLAPolicy : defines
  SLAPolicy ||--o{ SLATracking : governs
  Ticket ||--o{ SLATracking : measured_by
  User ||--o{ Notification : receives
  Organization ||--o{ AuditLog : records
```

Two more tables carry messages between processes: `OutboxEvent` and `ProcessedEvent` ([how they work](../architecture/tickets.md#reliable-messaging)).

## Knowledge and AI

```mermaid
erDiagram
  Organization ||--o{ KnowledgeBase : owns
  KnowledgeBase ||--o{ KnowledgeDocument : contains
  KnowledgeDocument ||--o{ DocumentChunk : split_into
  DocumentChunk ||--o{ EmbeddingRecord : embedded_as
  Organization ||--o{ AIAgent : configures
  AIAgent }o--o{ AgentTool : may_use
  AIAgent ||--o{ AgentExecution : runs
  AgentExecution ||--o{ AgentApproval : requests
  AgentExecution ||--o{ AgentEvaluation : scored_by
  Organization ||--o{ UsageRecord : consumes
```

`EmbeddingRecord` is separate from `DocumentChunk` so documents can be re-embedded with a new model while the old vectors keep serving searches.
