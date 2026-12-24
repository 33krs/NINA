-- One annulment of a movement: what it moved goes back. Append-only, like it.
CREATE TABLE "StockMovementAnnulment" (
    "movementId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "annulledById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovementAnnulment_pkey" PRIMARY KEY ("movementId"),
    -- Prisma does not model checks.
    CONSTRAINT "StockMovementAnnulment_reason_check" CHECK (btrim("reason") <> '')
);

ALTER TABLE "StockMovementAnnulment" ADD CONSTRAINT "StockMovementAnnulment_movementId_fkey"
    FOREIGN KEY ("movementId") REFERENCES "StockMovement"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "StockMovementAnnulment" ADD CONSTRAINT "StockMovementAnnulment_annulledById_fkey"
    FOREIGN KEY ("annulledById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TRIGGER "StockMovementAnnulment_append_only"
BEFORE UPDATE OR DELETE ON "StockMovementAnnulment"
FOR EACH ROW EXECUTE FUNCTION "reject_stock_movement_mutation"();
