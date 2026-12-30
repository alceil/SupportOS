-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "agent_read_sequence" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "assignee_id" UUID,
ADD COLUMN     "customer_read_sequence" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "organization_members" ADD COLUMN     "accepts_chats" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "chat_enabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "customer_sessions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_attachments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "message_id" UUID,
    "uploaded_by_user_id" UUID,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customer_sessions_token_hash_key" ON "customer_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "customer_sessions_organization_id_customer_id_idx" ON "customer_sessions"("organization_id", "customer_id");

-- CreateIndex
CREATE INDEX "message_attachments_organization_id_message_id_idx" ON "message_attachments"("organization_id", "message_id");

-- CreateIndex
CREATE INDEX "message_attachments_organization_id_conversation_id_idx" ON "message_attachments"("organization_id", "conversation_id");

-- CreateIndex
CREATE INDEX "conversations_organization_id_assignee_id_last_message_at_i_idx" ON "conversations"("organization_id", "assignee_id", "last_message_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "messages_organization_id_id_key" ON "messages"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "customer_sessions" ADD CONSTRAINT "customer_sessions_organization_id_customer_id_fkey" FOREIGN KEY ("organization_id", "customer_id") REFERENCES "customers"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_organization_id_conversation_id_fkey" FOREIGN KEY ("organization_id", "conversation_id") REFERENCES "conversations"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_organization_id_message_id_fkey" FOREIGN KEY ("organization_id", "message_id") REFERENCES "messages"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Written by hand from here: rules Prisma's schema language cannot express.
-- ---------------------------------------------------------------------------

-- The cleanup query. Stays tiny, because files leave it when their message is sent.
CREATE INDEX "message_attachments_unsent" ON "message_attachments" ("created_at")
  WHERE "message_id" IS NULL;

GRANT SELECT, INSERT, UPDATE ON "customer_sessions" TO supportos_app;
-- Sending a message links its files. Nothing else about a file ever changes.
GRANT SELECT, INSERT, UPDATE ("message_id"), DELETE ON "message_attachments" TO supportos_app;

ALTER TABLE "customer_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "message_attachments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "customer_sessions" USING (organization_id = current_organization_id());

CREATE POLICY tenant_read ON "message_attachments" FOR SELECT
  USING (organization_id = current_organization_id());
CREATE POLICY tenant_upload ON "message_attachments" FOR INSERT
  WITH CHECK (organization_id = current_organization_id());
-- Once sent, a file stays with its message, which cannot be edited either.
CREATE POLICY tenant_send ON "message_attachments" FOR UPDATE
  USING (organization_id = current_organization_id() AND message_id IS NULL)
  WITH CHECK (organization_id = current_organization_id());

-- The cleanup job works across tenants, but can only see files that were never sent.
CREATE FUNCTION is_attachment_cleanup() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT current_setting('app.attachment_cleanup', true) = 'on' $$;
CREATE POLICY cleanup_read ON "message_attachments" FOR SELECT
  USING (is_attachment_cleanup() AND message_id IS NULL);
-- PostgreSQL also applies this one to SELECT ... FOR UPDATE.
CREATE POLICY cleanup_lock ON "message_attachments" FOR UPDATE
  USING (is_attachment_cleanup() AND message_id IS NULL);
CREATE POLICY cleanup_delete ON "message_attachments" FOR DELETE
  USING (is_attachment_cleanup() AND message_id IS NULL);
