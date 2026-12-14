import { index, jsonb, pgTable, serial, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

export const creatorCommercialDrafts = pgTable("creator_commercial_drafts", {
  id: serial("id").primaryKey(),
  ownerOpenId: varchar("owner_open_id", { length: 64 }).notNull(),
  requestId: uuid("request_id").notNull(),
  inputHash: varchar("input_hash", { length: 64 }).notNull(),
  kind: varchar("kind", { length: 32 }).notNull(),
  status: varchar("status", { length: 24 }).notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("creator_commercial_drafts_request_idx").on(table.ownerOpenId, table.requestId),
  index("creator_commercial_drafts_owner_idx").on(table.ownerOpenId, table.id),
]);
