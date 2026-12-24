import { and, eq } from "drizzle-orm";
import { aiKeys, type AiKey } from "@shared/schema";
import { db } from "./db";

export const aiKeyStore = {
  async find(userId: string): Promise<AiKey | undefined> {
    const [key] = await db.select().from(aiKeys).where(eq(aiKeys.userId, userId));
    return key;
  },

  async save(userId: string, sealedKey: string, last4: string) {
    const values = { sealedKey, last4, refused: false, addedAt: new Date() };
    await db.insert(aiKeys).values({ userId, ...values }).onConflictDoUpdate({ target: aiKeys.userId, set: values });
  },

  /** Names the key by its last 4 characters, so a late refusal can't mark a key added since. */
  async markRefused(userId: string, last4: string) {
    await db.update(aiKeys).set({ refused: true }).where(and(eq(aiKeys.userId, userId), eq(aiKeys.last4, last4)));
  },

  async remove(userId: string) {
    await db.delete(aiKeys).where(eq(aiKeys.userId, userId));
  },
};
