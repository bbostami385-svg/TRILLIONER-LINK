import { COOKIE_NAME, ONE_YEAR_MS } from "../shared/const.js";
import { getSessionCookieOptions } from "./_core/cookies.js";
import { z } from "zod";
import { sdk } from "./_core/sdk.js";
import { upsertUser } from "./db.js";
import { firebaseServerConfigured, verifyFirebaseIdToken } from "./firebaseAuth.js";
import { systemRouter } from "./_core/systemRouter.js";
import { publicProcedure, router } from "./_core/trpc.js";
import { feedRouter } from "./routers/feed.js";
import { messagesRouter } from "./routers/messages.js";
import { usersRouter } from "./routers/users.js";
import { videosRouter } from "./routers/videos.js";
import { storiesRouter } from "./routers/stories.js";
import { commentsRouter } from "./routers/comments.js";
import { searchRouter } from "./routers/search.js";
import { notificationsRouter } from "./routers/notifications.js";
import { paymentRouter } from "./routers/payment.js";
import { marketplaceRouter } from "./routers/marketplace.js";
import { liveStreamRouter } from "./routers/liveStream.js";
import { moderationRouter } from "./routers/moderation.js";
import { recommendationsRouter } from "./routers/recommendations.js";
import { profileEditRouter } from "./routers/profileEdit.js";
import { groupsRouter } from "./routers/groups.js";
import { eventsRouter } from "./routers/events.js";
import { reelsRouter } from "./routers/reels.js";
import { pollsRouter } from "./routers/polls.js";
import { reactionsRouter } from "./routers/reactions.js";
import { collectionsRouter } from "./routers/collections.js";
import { verificationRouter } from "./routers/verification.js";
import { mentionsRouter } from "./routers/mentions.js";
import { duetsRouter } from "./routers/duets.js";
import { challengesRouter } from "./routers/challenges.js";
import { adsRouter } from "./routers/ads.js";
import { arFiltersRouter } from "./routers/arFilters.js";
import { soundsRouter } from "./routers/sounds.js";
import { historyRouter } from "./routers/history.js";
import { pagesRouter } from "./routers/pages.js";
import { dualModeRouter } from "./routers/dualMode.js";
import { levelsRouter } from "./routers/levels.js";
import { ageVerificationRouter } from "./routers/ageVerification.js";
import { humanVerificationRouter } from "./routers/humanVerification.js";
import { kycRouter } from "./routers/kyc.js";
import { socialLinkingRouter } from "./routers/socialLinking.js";
import { creatorAnalyticsRouter } from "./routers/creatorAnalytics.js";
import { moderationAppealsRouter } from "./routers/moderationAppeals.js";
import { invitationRouter } from "./routers/invitations.js";
import { profileRewardsRouter } from "./routers/profileRewards.js";
import { creatorPlaylistsRouter } from "./routers/creatorPlaylists.js";
import { subscriptionCollectionsRouter } from "./routers/subscriptionCollections.js";
import { adminMediaRouter } from "./routers/adminMedia.js";
import { familyRouter } from "./routers/family.js";
import { copyrightRouter } from "./routers/copyright.js";

export const appRouter = router({
    // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    exchangeFirebaseToken: publicProcedure
      .input(z.object({ idToken: z.string().min(1) }))
      .mutation(async ({ input, ctx }) => {
        if (!firebaseServerConfigured) {
          throw new Error("Firebase server auth is not configured. Add FIREBASE_SERVICE_ACCOUNT_BASE64 before enabling Firebase sign-in.");
        }
        const decoded = await verifyFirebaseIdToken(input.idToken);
        const openId = `firebase:${decoded.uid}`;
        const name = decoded.name ?? decoded.email?.split("@")[0] ?? "TRILLIONER LINK member";
        await upsertUser({ openId, name, email: decoded.email ?? null, loginMethod: decoded.firebase?.sign_in_provider ?? "firebase", lastSignedIn: new Date() });
        const sessionToken = await sdk.signSession({ openId, appId: "firebase", name });
        ctx.res.cookie(COOKIE_NAME, sessionToken, { ...getSessionCookieOptions(ctx.req), maxAge: ONE_YEAR_MS });
        return { success: true } as const;
      }),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
  }),
  feed: feedRouter,
  messages: messagesRouter,
  users: usersRouter,
  videos: videosRouter,
  stories: storiesRouter,
  comments: commentsRouter,
  search: searchRouter,
  notifications: notificationsRouter,
  payment: paymentRouter,
  marketplace: marketplaceRouter,
  liveStream: liveStreamRouter,
  moderation: moderationRouter,
  recommendations: recommendationsRouter,
  profileEdit: profileEditRouter,
  groups: groupsRouter,
  events: eventsRouter,
  reels: reelsRouter,
  polls: pollsRouter,
  reactions: reactionsRouter,
  collections: collectionsRouter,
  verification: verificationRouter,
  mentions: mentionsRouter,
  duets: duetsRouter,
  challenges: challengesRouter,
  ads: adsRouter,
  arFilters: arFiltersRouter,
  sounds: soundsRouter,
  history: historyRouter,
  pages: pagesRouter,
  dualMode: dualModeRouter,
  levels: levelsRouter,
  ageVerification: ageVerificationRouter,
  humanVerification: humanVerificationRouter,
  kyc: kycRouter,
  socialLinking: socialLinkingRouter,
  creatorAnalytics: creatorAnalyticsRouter,
  moderationAppeals: moderationAppealsRouter,
  invitations: invitationRouter,
  profileRewards: profileRewardsRouter,
  creatorPlaylists: creatorPlaylistsRouter,
  subscriptionCollections: subscriptionCollectionsRouter,
  adminMedia: adminMediaRouter,
  family: familyRouter,
  copyright: copyrightRouter,
});

export type AppRouter = typeof appRouter;
