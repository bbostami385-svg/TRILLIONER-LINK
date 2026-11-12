import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { protectedProcedure, router } from "../_core/trpc.js";
import { getRequiredDb } from "../db.js";
import { follows, notifications, subscriptions, userLevels, userModePreferences, users } from "../../drizzle/schema.js";
import { calculateLevel } from "./levels.js";

const modeSchema = z.enum(["social", "creator"]);
const idSchema = z.number().int().positive();
const pageSchema = z.object({
  limit: z.number().int().min(1).max(100).default(20),
  offset: z.number().int().nonnegative().default(0),
});

export async function syncLevelForAudience(db: Awaited<ReturnType<typeof getRequiredDb>>, userId: number, audienceCount: number) {
  const selectQuery = db.select();
  if (!selectQuery || typeof selectQuery.from !== "function") return;
  const userLevelQuery = selectQuery.from(userLevels);
  if (!userLevelQuery || typeof userLevelQuery.where !== "function") return;
  const filtered = userLevelQuery.where(eq(userLevels.userId, userId));
  const records = filtered && typeof filtered.limit === "function" ? await filtered.limit(1) : await filtered;
  if (!Array.isArray(records) || typeof db.insert !== "function") return;
  const [record] = records;
  const newLevel = calculateLevel(audienceCount);
  if (!record) {
    await db.insert(userLevels).values({ userId, currentLevel: newLevel, totalFollowers: audienceCount, levelUpCount: newLevel > 1 ? 1 : 0, lastLevelUpAt: newLevel > 1 ? new Date() : null });
    if (newLevel > 1) await db.insert(notifications).values({ userId, type: "level_up", message: `You reached level ${newLevel}.`, isRead: false });
    return;
  }
  const leveledUp = newLevel > record.currentLevel;
  await db.update(userLevels).set({ currentLevel: newLevel, totalFollowers: audienceCount, levelUpCount: record.levelUpCount + (leveledUp ? 1 : 0), lastLevelUpAt: leveledUp ? new Date() : record.lastLevelUpAt, updatedAt: new Date() }).where(eq(userLevels.userId, userId));
  if (leveledUp) await db.insert(notifications).values({ userId, type: "level_up", message: `You reached level ${newLevel}.`, isRead: false });
}

async function ensureModePreferences(db: Awaited<ReturnType<typeof getRequiredDb>>, userId: number) {
  const existing = await db.select({ mode: userModePreferences.mode })
    .from(userModePreferences)
    .where(eq(userModePreferences.userId, userId));
  const existingModes = new Set(existing.map((row) => row.mode));
  for (const mode of ["social", "creator"] as const) {
    if (!existingModes.has(mode)) {
      await db.insert(userModePreferences).values({ userId, mode });
    }
  }
}

export const dualModeRouter = router({
  initializeModePreferences: protectedProcedure
    .input(z.object({ selectedMode: modeSchema }))
    .mutation(async ({ ctx, input }) => {
      const db = await getRequiredDb();
      await db.update(users).set({ accountMode: input.selectedMode, modeSelected: true, updatedAt: new Date() })
        .where(eq(users.id, ctx.user.id));
      await ensureModePreferences(db, ctx.user.id);
      return { success: true, mode: input.selectedMode, message: `Successfully selected ${input.selectedMode} mode.` };
    }),

  switchMode: protectedProcedure
    .input(z.object({ newMode: modeSchema }))
    .mutation(async ({ ctx, input }) => {
      const db = await getRequiredDb();
      await db.update(users).set({ accountMode: input.newMode, modeSelected: true, updatedAt: new Date() })
        .where(eq(users.id, ctx.user.id));
      await ensureModePreferences(db, ctx.user.id);
      return { success: true, newMode: input.newMode, message: `Successfully switched to ${input.newMode} mode.` };
    }),

  getCurrentMode: protectedProcedure.query(async ({ ctx }) => {
    const db = await getRequiredDb();
    const [user] = await db.select().from(users).where(eq(users.id, ctx.user.id)).limit(1);
    if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "User not found." });
    const [statistics] = await db.select().from(userModePreferences)
      .where(and(eq(userModePreferences.userId, ctx.user.id), eq(userModePreferences.mode, user.accountMode)))
      .limit(1);
    return { userId: ctx.user.id, currentMode: user.accountMode, modeSelected: user.modeSelected, statistics: statistics ?? null };
  }),

  getModeStatistics: protectedProcedure.query(async ({ ctx }) => {
    const db = await getRequiredDb();
    const preferences = await db.select().from(userModePreferences).where(eq(userModePreferences.userId, ctx.user.id));
    return {
      social: preferences.find((preference) => preference.mode === "social") ?? null,
      creator: preferences.find((preference) => preference.mode === "creator") ?? null,
    };
  }),

  followUser: protectedProcedure
    .input(z.object({ targetUserId: idSchema }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.id === input.targetUserId) throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot follow yourself." });
      const db = await getRequiredDb();
      const [target] = await db.select({ id: users.id }).from(users).where(eq(users.id, input.targetUserId)).limit(1);
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "User not found." });
      const [existing] = await db.select({ id: follows.id }).from(follows).where(and(
        eq(follows.followerId, ctx.user.id), eq(follows.followingId, input.targetUserId)
      )).limit(1);
      if (existing) throw new TRPCError({ code: "CONFLICT", message: "Already following this user." });
      await db.insert(follows).values({ followerId: ctx.user.id, followingId: input.targetUserId });
      await ensureModePreferences(db, ctx.user.id);
      await ensureModePreferences(db, input.targetUserId);
      const following = await db.select({ id: follows.id }).from(follows).where(eq(follows.followerId, ctx.user.id));
      const followers = await db.select({ id: follows.id }).from(follows).where(eq(follows.followingId, input.targetUserId));
      await db.update(userModePreferences).set({ following: following.length, updatedAt: new Date() }).where(and(
        eq(userModePreferences.userId, ctx.user.id), eq(userModePreferences.mode, "social")
      ));
      await db.update(userModePreferences).set({ followers: followers.length, updatedAt: new Date() }).where(and(
        eq(userModePreferences.userId, input.targetUserId), eq(userModePreferences.mode, "social")
      ));
      await syncLevelForAudience(db, input.targetUserId, followers.length);
      return { success: true, message: "Successfully followed user." };
    }),

  unfollowUser: protectedProcedure
    .input(z.object({ targetUserId: idSchema }))
    .mutation(async ({ ctx, input }) => {
      const db = await getRequiredDb();
      await db.delete(follows).where(and(eq(follows.followerId, ctx.user.id), eq(follows.followingId, input.targetUserId)));
      const following = await db.select({ id: follows.id }).from(follows).where(eq(follows.followerId, ctx.user.id));
      const followers = await db.select({ id: follows.id }).from(follows).where(eq(follows.followingId, input.targetUserId));
      await db.update(userModePreferences).set({ following: following.length, updatedAt: new Date() }).where(and(
        eq(userModePreferences.userId, ctx.user.id), eq(userModePreferences.mode, "social")
      ));
      await db.update(userModePreferences).set({ followers: followers.length, updatedAt: new Date() }).where(and(
        eq(userModePreferences.userId, input.targetUserId), eq(userModePreferences.mode, "social")
      ));
      await syncLevelForAudience(db, input.targetUserId, followers.length);
      return { success: true, message: "Successfully unfollowed user." };
    }),

  getFollowers: protectedProcedure
    .input(z.object({ userId: idSchema }).merge(pageSchema))
    .query(async ({ input }) => {
      const db = await getRequiredDb();
      const followers = await db.select({ id: users.id, name: users.name, profileImage: users.profileImage, bio: users.bio })
        .from(follows).innerJoin(users, eq(follows.followerId, users.id))
        .where(eq(follows.followingId, input.userId)).limit(input.limit).offset(input.offset);
      const total = await db.select({ id: follows.id }).from(follows).where(eq(follows.followingId, input.userId));
      return { followers, total: total.length, limit: input.limit, offset: input.offset };
    }),

  getFollowing: protectedProcedure
    .input(z.object({ userId: idSchema }).merge(pageSchema))
    .query(async ({ input }) => {
      const db = await getRequiredDb();
      const following = await db.select({ id: users.id, name: users.name, profileImage: users.profileImage, bio: users.bio })
        .from(follows).innerJoin(users, eq(follows.followingId, users.id))
        .where(eq(follows.followerId, input.userId)).limit(input.limit).offset(input.offset);
      const total = await db.select({ id: follows.id }).from(follows).where(eq(follows.followerId, input.userId));
      return { following, total: total.length, limit: input.limit, offset: input.offset };
    }),

  isFollowing: protectedProcedure
    .input(z.object({ targetUserId: idSchema }))
    .query(async ({ ctx, input }) => {
      const db = await getRequiredDb();
      const [follow] = await db.select({ id: follows.id }).from(follows).where(and(
        eq(follows.followerId, ctx.user.id), eq(follows.followingId, input.targetUserId)
      )).limit(1);
      return { isFollowing: Boolean(follow) };
    }),

  subscribeToCreator: protectedProcedure
    .input(z.object({ creatorId: idSchema, tier: z.enum(["free", "basic", "premium"]).default("free") }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.id === input.creatorId) throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot subscribe to yourself." });
      const db = await getRequiredDb();
      const [creator] = await db.select({ id: users.id }).from(users).where(eq(users.id, input.creatorId)).limit(1);
      if (!creator) throw new TRPCError({ code: "NOT_FOUND", message: "Creator not found." });
      const [existing] = await db.select({ id: subscriptions.id }).from(subscriptions).where(and(
        eq(subscriptions.subscriberId, ctx.user.id), eq(subscriptions.creatorId, input.creatorId)
      )).limit(1);
      if (existing) throw new TRPCError({ code: "CONFLICT", message: "Already subscribed to this creator." });
      await db.insert(subscriptions).values({ subscriberId: ctx.user.id, creatorId: input.creatorId, subscriptionTier: input.tier });
      await ensureModePreferences(db, input.creatorId);
      const count = await db.select({ id: subscriptions.id }).from(subscriptions).where(eq(subscriptions.creatorId, input.creatorId));
      await db.update(userModePreferences).set({ subscribers: count.length, updatedAt: new Date() }).where(and(
        eq(userModePreferences.userId, input.creatorId), eq(userModePreferences.mode, "creator")
      ));
      await syncLevelForAudience(db, input.creatorId, count.length);
      await db.insert(notifications).values({
        userId: input.creatorId,
        fromUserId: ctx.user.id,
        type: "subscribe",
        message: `subscribed to your Creator channel (${input.tier} tier).`,
        isRead: false,
      });
      return { success: true, message: `Successfully subscribed to creator (${input.tier} tier).` };
    }),

  unsubscribeFromCreator: protectedProcedure
    .input(z.object({ creatorId: idSchema }))
    .mutation(async ({ ctx, input }) => {
      const db = await getRequiredDb();
      await db.delete(subscriptions).where(and(
        eq(subscriptions.subscriberId, ctx.user.id), eq(subscriptions.creatorId, input.creatorId)
      ));
      const count = await db.select({ id: subscriptions.id }).from(subscriptions).where(eq(subscriptions.creatorId, input.creatorId));
      await db.update(userModePreferences).set({ subscribers: count.length, updatedAt: new Date() }).where(and(
        eq(userModePreferences.userId, input.creatorId), eq(userModePreferences.mode, "creator")
      ));
      await syncLevelForAudience(db, input.creatorId, count.length);
      return { success: true, message: "Successfully unsubscribed from creator." };
    }),

  getSubscribers: protectedProcedure
    .input(z.object({ creatorId: idSchema }).merge(pageSchema))
    .query(async ({ input }) => {
      const db = await getRequiredDb();
      const subscribers = await db.select({
        id: users.id, name: users.name, profileImage: users.profileImage, bio: users.bio, tier: subscriptions.subscriptionTier,
      }).from(subscriptions).innerJoin(users, eq(subscriptions.subscriberId, users.id))
        .where(eq(subscriptions.creatorId, input.creatorId)).limit(input.limit).offset(input.offset);
      const total = await db.select({ id: subscriptions.id }).from(subscriptions).where(eq(subscriptions.creatorId, input.creatorId));
      return { subscribers, total: total.length, limit: input.limit, offset: input.offset };
    }),

  isSubscribed: protectedProcedure
    .input(z.object({ creatorId: idSchema }))
    .query(async ({ ctx, input }) => {
      const db = await getRequiredDb();
      const [subscription] = await db.select({ tier: subscriptions.subscriptionTier }).from(subscriptions).where(and(
        eq(subscriptions.subscriberId, ctx.user.id), eq(subscriptions.creatorId, input.creatorId)
      )).limit(1);
      return { isSubscribed: Boolean(subscription), tier: subscription?.tier ?? null };
    }),

  getSubscriptions: protectedProcedure
    .input(z.object({ userId: idSchema }).merge(pageSchema))
    .query(async ({ input }) => {
      const db = await getRequiredDb();
      const subscriptionsList = await db.select({
        id: users.id, name: users.name, profileImage: users.profileImage, bio: users.bio, tier: subscriptions.subscriptionTier,
      }).from(subscriptions).innerJoin(users, eq(subscriptions.creatorId, users.id))
        .where(eq(subscriptions.subscriberId, input.userId)).limit(input.limit).offset(input.offset);
      const total = await db.select({ id: subscriptions.id }).from(subscriptions).where(eq(subscriptions.subscriberId, input.userId));
      return { subscriptions: subscriptionsList, total: total.length, limit: input.limit, offset: input.offset };
    }),
});
