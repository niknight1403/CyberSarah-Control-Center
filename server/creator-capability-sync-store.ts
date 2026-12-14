import { and, eq, sql } from "drizzle-orm";
import { modelRouterSettings } from "../drizzle/schema";
import { getDb } from "./db";
import {
  createCreatorCapabilitySync,
  checkCreatorCapabilityRuntime,
  type CreatorCapabilitySyncStore,
} from "./creator-capability-sync";

const KEY = "creator-capability-sync.v1";

const store: CreatorCapabilitySyncStore = {
  async read() {
    const db = await getDb();
    if (!db) throw new Error("Missing capability storage");
    return db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '4s'`);
      const [row] = await tx.select({ value: modelRouterSettings.value })
        .from(modelRouterSettings)
        .where(eq(modelRouterSettings.key, KEY))
        .limit(1);
      return row ? row.value : null;
    });
  },
  async compareAndSet(previous, next) {
    const db = await getDb();
    if (!db) throw new Error("Missing capability storage");
    return db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '4s'`);
      if (previous === null) {
        const rows = await tx.insert(modelRouterSettings)
          .values({ key: KEY, value: next })
          .onConflictDoNothing({ target: modelRouterSettings.key })
          .returning({ key: modelRouterSettings.key });
        return rows.length === 1;
      }
      const rows = await tx.update(modelRouterSettings)
        .set({ value: next, updatedAt: new Date() })
        .where(and(
          eq(modelRouterSettings.key, KEY),
          sql`${modelRouterSettings.value} = ${JSON.stringify(previous)}::jsonb`,
        ))
        .returning({ key: modelRouterSettings.key });
      return rows.length === 1;
    });
  },
};

export const creatorCapabilitySync = createCreatorCapabilitySync({
  store,
  probe: checkCreatorCapabilityRuntime,
});
