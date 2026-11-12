import { createHash, randomBytes } from "node:crypto";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { friendInvitations, follows, notifications, users } from "../../drizzle/schema.js";
import { getRequiredDb } from "../db.js";
import { protectedProcedure, router } from "../_core/trpc.js";

export const invitationTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/);
export const INVITE_POINTS_PER_JOIN = 10;
export function getInviteRewardProgress(joined: number) { const milestones = [1, 5, 10, 25, 50, 100]; const nextMilestone = milestones.find((milestone) => milestone > joined) ?? null; const previousMilestone = [...milestones].reverse().find((milestone) => milestone <= joined) ?? 0; return { joined, points: joined * INVITE_POINTS_PER_JOIN, nextMilestone, previousMilestone, percentToNext: nextMilestone ? Math.min(100, Math.round(((joined - previousMilestone) / (nextMilestone - previousMilestone)) * 100)) : 100 }; }
export function summarizeInvitationStatuses(rows: Array<{ status: "pending" | "accepted" | "expired" | "revoked"; total: number | string }>) {
  const totals = { total: 0, joined: 0, pending: 0, expired: 0, revoked: 0 };
  for (const row of rows) { const value = Number(row.total); totals.total += value; if (row.status === "accepted") totals.joined += value; else if (row.status === "pending") totals.pending += value; else if (row.status === "expired") totals.expired += value; else totals.revoked += value; }
  return totals;
}
export const invitationRouter = router({
  create: protectedProcedure.mutation(async ({ ctx }) => {
    const db = await getRequiredDb();
    const rawToken = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(rawToken).digest("hex");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await db.insert(friendInvitations).values({ inviterId: ctx.user.id, tokenHash, expiresAt });
    return { token: rawToken, expiresAt };
  }),

  mine: protectedProcedure.query(async ({ ctx }) => {
    const db = await getRequiredDb();
    const [summaryRows, invitations, accountRows] = await Promise.all([
      db.select({ status: friendInvitations.status, total: count(friendInvitations.id) }).from(friendInvitations).where(eq(friendInvitations.inviterId, ctx.user.id)).groupBy(friendInvitations.status),
      db.select({ id: friendInvitations.id, status: friendInvitations.status, expiresAt: friendInvitations.expiresAt, createdAt: friendInvitations.createdAt, acceptedAt: friendInvitations.acceptedAt, acceptedBy: friendInvitations.acceptedBy })
        .from(friendInvitations).where(eq(friendInvitations.inviterId, ctx.user.id)).orderBy(desc(friendInvitations.createdAt)).limit(20),
      db.select({ successfulInvites: users.successfulInvites, inviteRewardPoints: users.inviteRewardPoints }).from(users).where(eq(users.id, ctx.user.id)).limit(1),
    ]);
    const totals = summarizeInvitationStatuses(summaryRows);
    return { totals, invitations, reward: { ...getInviteRewardProgress(Number(accountRows[0]?.successfulInvites ?? totals.joined)), points: Number(accountRows[0]?.inviteRewardPoints ?? totals.joined * INVITE_POINTS_PER_JOIN) } };
  }),

  revoke: protectedProcedure.input(z.object({ invitationId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await getRequiredDb();
    const result = await db.update(friendInvitations).set({ status: "revoked", updatedAt: new Date() }).where(and(eq(friendInvitations.id, input.invitationId), eq(friendInvitations.inviterId, ctx.user.id), eq(friendInvitations.status, "pending")));
    return { success: Number(result[0].affectedRows ?? 0) > 0 };
  }),

  accept: protectedProcedure.input(z.object({ token: invitationTokenSchema })).mutation(async ({ ctx, input }) => {
    const db = await getRequiredDb();
    const tokenHash = createHash("sha256").update(input.token).digest("hex");
    const [invite] = await db.select().from(friendInvitations).where(eq(friendInvitations.tokenHash, tokenHash)).limit(1);
    if (!invite) throw new Error("Invitation not found or invalid.");
    if (invite.inviterId === ctx.user.id) throw new Error("You cannot accept your own invitation.");
    if (invite.status !== "pending") throw new Error("This invitation is no longer active.");
    if (invite.expiresAt.getTime() <= Date.now()) {
      await db.update(friendInvitations).set({ status: "expired", updatedAt: new Date() }).where(eq(friendInvitations.id, invite.id));
      throw new Error("This invitation has expired.");
    }
    const [existingFollow] = await db.select({ id: follows.id }).from(follows).where(and(eq(follows.followerId, ctx.user.id), eq(follows.followingId, invite.inviterId))).limit(1);
    if (!existingFollow) await db.insert(follows).values({ followerId: ctx.user.id, followingId: invite.inviterId });
    const accepted = await db.update(friendInvitations).set({ status: "accepted", acceptedBy: ctx.user.id, acceptedAt: new Date(), updatedAt: new Date() }).where(and(eq(friendInvitations.id, invite.id), eq(friendInvitations.status, "pending")));
    if (Number(accepted[0].affectedRows ?? 0) === 0) throw new Error("This invitation was accepted by someone else.");
    await db.update(users).set({ successfulInvites: sql`${users.successfulInvites} + 1`, inviteRewardPoints: sql`${users.inviteRewardPoints} + ${INVITE_POINTS_PER_JOIN}` }).where(eq(users.id, invite.inviterId));
    await db.insert(notifications).values({ userId: invite.inviterId, fromUserId: ctx.user.id, type: "follow", message: "accepted your invitation and is now following you. You earned 10 invite points." });
    const [inviter] = await db.select({ name: users.name, handle: users.handle }).from(users).where(eq(users.id, invite.inviterId)).limit(1);
    return { success: true, inviter: inviter ?? null };
  }),
});
