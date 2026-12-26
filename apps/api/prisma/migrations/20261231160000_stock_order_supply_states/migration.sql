-- Apart from what uses them: a new enum value cannot be used by the transaction
-- that adds it.
ALTER TYPE "StockOrderStatus" ADD VALUE 'DISPATCHED';
ALTER TYPE "StockOrderStatus" ADD VALUE 'PARTIALLY_DISPATCHED';
ALTER TYPE "StockOrderStatus" ADD VALUE 'REJECTED';
ALTER TYPE "StockOrderStatus" ADD VALUE 'RECEIVED';
