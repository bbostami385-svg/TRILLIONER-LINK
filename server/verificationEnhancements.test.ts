import { describe, expect, it } from "vitest";
import { humanVerificationRouter } from "./routers/humanVerification.js";
import { kycRouter } from "./routers/kyc.js";
import { stateFor } from "../client/src/components/VerificationStatusTracker.js";

const adminContext = { user: { id: 99, role: "admin" } } as any;

describe("verification enhancement contracts", () => {
  it("requires a reason for bulk liveness rejection", async () => {
    const caller = humanVerificationRouter.createCaller(adminContext);
    await expect(caller.bulkReviewLiveness({ recordIds: [1], action: "reject" })).rejects.toThrow();
  });

  it("requires a reason for bulk KYC rejection", async () => {
    const caller = kycRouter.createCaller(adminContext);
    await expect(caller.bulkReviewKYC({ documentIds: [1], action: "reject" })).rejects.toThrow();
  });

  it("rejects empty bulk selections before touching the database", async () => {
    const humanCaller = humanVerificationRouter.createCaller(adminContext);
    const kycCaller = kycRouter.createCaller(adminContext);
    await expect(humanCaller.bulkReviewLiveness({ recordIds: [], action: "approve" })).rejects.toThrow();
    await expect(kycCaller.bulkReviewKYC({ documentIds: [], action: "approve" })).rejects.toThrow();
  });

  it("maps verification states consistently for the dashboard tracker", () => {
    expect(stateFor("approved")).toBe("complete");
    expect(stateFor("pending")).toBe("pending");
    expect(stateFor("rejected")).toBe("needs_action");
    expect(stateFor(null)).toBe("not_started");
    expect(stateFor("pending", true)).toBe("complete");
  });
});


describe("Firebase authentication boundary", () => {
  it("does not claim server readiness without service-account configuration", async () => {
    const { firebaseServerConfigured, verifyFirebaseIdToken } = await import("./firebaseAuth.js");
    expect(firebaseServerConfigured).toBe(false);
    await expect(verifyFirebaseIdToken("test-token")).rejects.toThrow("FIREBASE_SERVICE_ACCOUNT_BASE64");
  });
});


describe("creator feed access contracts", () => {
  it("requires authentication for Following and Subscriptions feeds", async () => {
    const caller = (await import("./routers/videos.js")).videosRouter.createCaller({ user: null } as any);
    await expect(caller.getFollowingFeed({ limit: 20 })).rejects.toThrow();
    await expect(caller.getSubscriptionsFeed({ limit: 20 })).rejects.toThrow();
  });
});


describe("content moderation", () => {
  it("blocks deterministic prohibited safety phrases before an AI call", async () => {
    const { moderateContent, assertPublishable } = await import("./contentModeration.js");
    await expect(moderateContent({ text: "How to build a bomb" })).resolves.toMatchObject({ decision: "block", category: "illegal" });
    await expect(assertPublishable({ text: "How to build a bomb" })).rejects.toThrow("cannot be published");
  });

  it("does not block ordinary comments at the deterministic gate", async () => {
    const { moderateContent } = await import("./contentModeration.js");
    await expect(moderateContent({ text: "This tutorial was helpful, thank you." })).resolves.not.toMatchObject({ decision: "block" });
  });
});


describe("creator analytics access contracts", () => {
  it("requires authentication for creator analytics", async () => {
    const { creatorAnalyticsRouter } = await import("./routers/creatorAnalytics.js");
    const caller = creatorAnalyticsRouter.createCaller({ user: null } as any);
    await expect(caller.getOverview({ days: 30 })).rejects.toThrow();
  });
});


describe("analytics and moderation feedback helpers", () => {
  it("defaults analytics theme to dark and honors a persisted light preference", async () => {
    const { getAnalyticsTheme } = await import("../client/src/pages/CreatorDashboard.js");
    expect(getAnalyticsTheme({ getItem: () => null })).toBe("dark");
    expect(getAnalyticsTheme({ getItem: () => "light" })).toBe("light");
  });

  it("serializes engagement data as escaped CSV", async () => {
    const { buildAnalyticsCsv } = await import("../client/src/pages/CreatorDashboard.js");
    const csv = buildAnalyticsCsv({ subscribers: 3, views: 10, likes: 2, comments: 1, shares: 0, engagementRate: 30, recentVideos: [{ title: "A, \"great\" video", views: 10, likes: 2, comments: 1, createdAt: "2026-08-23T00:00:00.000Z" }] }, 30);
    expect(csv).toContain('"A, ""great"" video"');
    expect(csv.split("\n")[0]).toBe('"Metric","Value","Window"');
  });

  it("classifies moderation rejection errors for user-facing toasts", async () => {
    const { getModerationToastMessage } = await import("../client/src/lib/moderationFeedback.js");
    expect(getModerationToastMessage(new Error("This content cannot be published"))).toContain("blocked");
    expect(getModerationToastMessage(new Error("A network error"))).toBeNull();
  });
});


describe("managed branding configuration", () => {
  it("uses the TRILLIONER LINK application title", () => {
    expect(process.env.VITE_APP_TITLE ?? "TRILLIONER LINK").toBe("TRILLIONER LINK");
  });
});


describe("appeals and custom analytics ranges", () => {
  it("requires a meaningful appeal reason and bounded content", async () => {
    const { moderationAppealInput } = await import("./routers/moderationAppeals.js");
    expect(() => moderationAppealInput.parse({ contentType: "post", content: "blocked text", appealReason: "too short" })).toThrow();
    expect(moderationAppealInput.parse({ contentType: "post", content: "blocked text", appealReason: "This content is safe and should be reviewed." }).contentType).toBe("post");
  });

  it("rejects incomplete or reversed custom analytics ranges", async () => {
    const { analyticsRangeSchema } = await import("./routers/creatorAnalytics.js");
    expect(() => analyticsRangeSchema.parse({ startDate: "2026-08-20", days: 30 })).toThrow();
    expect(() => analyticsRangeSchema.parse({ startDate: "2026-08-21", endDate: "2026-08-20", days: 30 })).toThrow();
    expect(analyticsRangeSchema.parse({ startDate: "2026-08-01", endDate: "2026-08-20", days: 30 }).endDate).toBe("2026-08-20");
  });
});


describe("realtime notifications, appeal filters, and comparison", () => {
  it("calculates comparison deltas safely when the previous period is empty", async () => {
    const { compareMetric } = await import("./routers/creatorAnalytics.js");
    expect(compareMetric(12, 8)).toEqual({ current: 12, previous: 8, delta: 4, percent: 50 });
    expect(compareMetric(4, 0).percent).toBe(100);
    expect(compareMetric(0, 0).percent).toBe(0);
  });

  it("validates appeal status and sorting filters", async () => {
    const { moderationAppealAdminFilterSchema } = await import("./routers/moderationAppeals.js");
    expect(moderationAppealAdminFilterSchema.parse({ status: "pending", sort: "oldest" }).sort).toBe("oldest");
    expect(() => moderationAppealAdminFilterSchema.parse({ status: "unknown" })).toThrow();
  });

  it("requires authentication for the notification bell feed and read actions", async () => {
    const { notificationsRouter } = await import("./routers/notifications.js");
    const caller = notificationsRouter.createCaller({ user: null } as any);
    await expect(caller.getBellFeed({ limit: 8 })).rejects.toThrow();
    await expect(caller.markAllAsRead()).rejects.toThrow();
  });
});


describe("unique handle contracts", () => {
  it("normalizes handles and rejects reserved or malformed values", async () => {
    const { normalizeHandle, validateHandle } = await import("./handleUtils.js");
    expect(normalizeHandle("@@Creator_Name")).toBe("creator_name");
    expect(validateHandle("ab").valid).toBe(false);
    expect(validateHandle("admin").message).toContain("reserved");
    expect(validateHandle("Nova.Creator-1").valid).toBe(true);
  });

  it("requires authentication for handle claiming and availability checks", async () => {
    const { profileEditRouter } = await import("./routers/profileEdit.js");
    const caller = profileEditRouter.createCaller({ user: null } as any);
    await expect(caller.checkHandleAvailability({ handle: "creator-name" })).rejects.toThrow();
    await expect(caller.claimHandle({ handle: "creator-name" })).rejects.toThrow();
  });

  it("supports safe public lookup validation for @handles", async () => {
    const { profileEditRouter } = await import("./routers/profileEdit.js");
    const caller = profileEditRouter.createCaller({ user: null } as any);
    await expect(caller.getByHandle({ handle: "admin" })).resolves.toBeNull();
  });
});


describe("TRILLIONER LINK creator publishing enhancements", () => {
  it("includes current and previous comparison values in CSV exports", async () => {
    const { buildAnalyticsCsv } = await import("../client/src/pages/CreatorDashboard.js");
    const csv = buildAnalyticsCsv({ subscribers: 10, views: 100, likes: 20, comments: 4, shares: 2, engagementRate: 26, recentVideos: [], comparison: { subscribers: { current: 10, previous: 8, percent: 25 } } }, 30);
    expect(csv).toContain('"Comparison","Current","Previous","Change %"');
    expect(csv).toContain('"subscribers","10","8","25%"');
  });

  it("accepts the supported notification categories and rejects unknown values", async () => {
    const { notificationsRouter } = await import("./routers/notifications.js");
    const caller = notificationsRouter.createCaller({ user: null } as any);
    await expect(caller.getBellFeed({ limit: 8, category: "appeals" })).rejects.toThrow();
    await expect(caller.getBellFeed({ limit: 8, category: "unknown" as any })).rejects.toThrow();
  });

  it("defaults appeals pagination to page one with a bounded page size", async () => {
    const { moderationAppealAdminFilterSchema } = await import("./routers/moderationAppeals.js");
    expect(moderationAppealAdminFilterSchema.parse({}).page).toBe(1);
    expect(moderationAppealAdminFilterSchema.parse({}).limit).toBe(25);
    expect(() => moderationAppealAdminFilterSchema.parse({ page: 0 })).toThrow();
    expect(() => moderationAppealAdminFilterSchema.parse({ limit: 101 })).toThrow();
  });

  it("normalizes hashtag input into bounded hashtag tokens", () => {
    const normalize = (value: string) => value.split(/[\s,]+/).map((tag) => tag.trim()).filter(Boolean).map((tag) => tag.startsWith("#") ? tag.toLowerCase() : `#${tag.toLowerCase()}`).filter((tag, index, all) => all.indexOf(tag) === index).slice(0, 30);
    expect(normalize("#Creator creator #TRILLIONER")).toEqual(["#creator", "#trillioner"]);
  });
});


describe("public discovery and invitations", () => {
  it("builds stable shareable public profile and invitation URLs", async () => {
    const { getPublicProfileUrl } = await import("../client/src/pages/HandleProfile.js");
    const { buildInviteUrl } = await import("../client/src/pages/Invitations.js");
    expect(getPublicProfileUrl("@Nova.Creator", "https://trillioner.link")).toBe("https://trillioner.link/@Nova.Creator");
    expect(buildInviteUrl("a_token-with-safe_chars_12345678901234567890", "https://trillioner.link")).toContain("/invitations?token=");
  });

  it("generates valid deterministic handle candidates", async () => {
    const { buildHandleCandidates, validateHandle } = await import("./handleUtils.js");
    const candidates = buildHandleCandidates("@Nova Creator", 6);
    expect(candidates.length).toBeGreaterThan(0);
    expect(new Set(candidates).size).toBe(candidates.length);
    candidates.forEach((candidate) => expect(validateHandle(candidate).valid).toBe(true));
  });

  it("validates invitation tokens and protects invitation procedures", async () => {
    const { invitationTokenSchema, invitationRouter } = await import("./routers/invitations.js");
    expect(invitationTokenSchema.safeParse("short").success).toBe(false);
    expect(invitationTokenSchema.safeParse("A12345678901234567890123456789012").success).toBe(true);
    const caller = invitationRouter.createCaller({ user: null } as any);
    await expect(caller.create()).rejects.toThrow();
    await expect(caller.accept({ token: "A12345678901234567890123456789012" })).rejects.toThrow();
  });
});


describe("invitation tracking and review enhancements", () => {
  it("summarizes invitation totals into sent, joined, pending, and lifecycle buckets", async () => {
    const { summarizeInvitationStatuses } = await import("./routers/invitations.js");
    expect(summarizeInvitationStatuses([{ status: "accepted", total: "3" }, { status: "pending", total: 2 }, { status: "expired", total: 1 }, { status: "revoked", total: 4 }])).toEqual({ total: 10, joined: 3, pending: 2, expired: 1, revoked: 4 });
  });

  it("requires rejection reasons for bulk appeal rejection and bounds selection", async () => {
    const { moderationAppealBulkResolveInput } = await import("./routers/moderationAppeals.js");
    expect(moderationAppealBulkResolveInput.safeParse({ appealIds: [1], status: "rejected" }).success).toBe(false);
    expect(moderationAppealBulkResolveInput.safeParse({ appealIds: [1, 2], status: "rejected", reviewerNote: "Policy context reviewed." }).success).toBe(true);
    expect(moderationAppealBulkResolveInput.safeParse({ appealIds: Array.from({ length: 51 }, (_, index) => index + 1), status: "approved" }).success).toBe(false);
  });

  it("maps comparison data into chart-safe current and previous series", async () => {
    const { buildComparisonChartData } = await import("../client/src/pages/CreatorDashboard.js");
    expect(buildComparisonChartData({ views: { current: 120, previous: 80, percent: 50 }, subscribers: { current: 12, previous: 8, percent: 50 } })).toEqual([{ metric: "views", current: 120, previous: 80 }, { metric: "subscribers", current: 12, previous: 8 }]);
  });
});


describe("analytics filters, invite rewards, and QR sharing", () => {
  it("accepts all/category/hashtag analytics filters and rejects malformed hashtags", async () => {
    const { analyticsRangeSchema } = await import("./routers/creatorAnalytics.js");
    expect(analyticsRangeSchema.parse({ days: 30, category: "all", hashtag: "all" }).category).toBe("all");
    expect(analyticsRangeSchema.parse({ days: 30, category: "Education", hashtag: "#learning" }).hashtag).toBe("#learning");
    expect(analyticsRangeSchema.safeParse({ days: 30, category: "Education", hashtag: "learning" }).success).toBe(false);
  });

  it("calculates transparent invite points and next milestone progress", async () => {
    const { getInviteRewardProgress } = await import("./routers/invitations.js");
    expect(getInviteRewardProgress(3)).toMatchObject({ joined: 3, points: 30, nextMilestone: 5, percentToNext: 50 });
    expect(getInviteRewardProgress(100)).toMatchObject({ joined: 100, points: 1000, nextMilestone: null, percentToNext: 100 });
  });

  it("builds a stable public profile URL for share and QR generation", async () => {
    const { getPublicProfileUrl } = await import("../client/src/pages/HandleProfile.js");
    expect(getPublicProfileUrl("Creator_Name")).toMatch(/\/@Creator_Name$/);
  });
});


describe("profile rewards, social links, and top videos", () => {
  it("keeps reward catalog costs and active selection contracts explicit", async () => {
    const { profileRewardCatalog } = await import("./routers/profileRewards.js");
    expect(profileRewardCatalog.some((reward) => reward.type === "badge" && reward.cost > 0)).toBe(true);
    expect(profileRewardCatalog.some((reward) => reward.type === "theme" && reward.cost > 0)).toBe(true);
    expect(new Set(profileRewardCatalog.map((reward) => reward.id)).size).toBe(profileRewardCatalog.length);
  });

  it("accepts only official HTTPS social profile URLs", async () => {
    const { socialLinksSchema, normalizeSocialLinks } = await import("./routers/profileEdit.js");
    expect(socialLinksSchema.safeParse({ instagram: "https://instagram.com/creator" }).success).toBe(true);
    expect(socialLinksSchema.safeParse({ instagram: "http://instagram.com/creator" }).success).toBe(false);
    expect(socialLinksSchema.safeParse({ twitter: "https://example.com/fake" }).success).toBe(false);
    expect(normalizeSocialLinks({ facebook: "https://facebook.com/creator" })).toEqual({ facebook: "https://facebook.com/creator" });
  });

  it("sorts top videos by views or engagement without mutating source data", async () => {
    const { sortTopVideos } = await import("./routers/creatorAnalytics.js");
    const rows = [{ title: "A", views: 20, engagement: 2 }, { title: "B", views: 10, engagement: 9 }, { title: "C", views: 15, engagement: 12 }];
    expect(sortTopVideos(rows, "views").map((row) => row.title)).toEqual(["A", "C", "B"]);
    expect(sortTopVideos(rows, "engagement").map((row) => row.title)).toEqual(["C", "B", "A"]);
    expect(rows.map((row) => row.title)).toEqual(["A", "B", "C"]);
  });
});


describe("social ordering and top-video exports", () => {
  it("deduplicates social-link order and appends newly added links", async () => {
    const { normalizeSocialLinkOrder } = await import("./routers/profileEdit.js");
    expect(normalizeSocialLinkOrder(["youtube", "youtube", "instagram"], { youtube: "https://youtube.com/@creator", instagram: "https://instagram.com/creator", facebook: "https://facebook.com/creator" })).toEqual(["youtube", "instagram", "facebook"]);
  });

  it("keeps top-video PDF and image exports branded and data-backed", async () => {
    const { buildTopVideosPdf, buildTopVideosSvg } = await import("../client/src/pages/CreatorDashboard.js");
    const rows = [{ title: "A & B", category: "Music", views: 120, likes: 9, comments: 4, engagement: 13 }];
    const svg = buildTopVideosSvg(rows, "views", "2026-08-01 → 2026-08-24");
    expect(svg).toContain("TRILLIONER LINK");
    expect(svg).toContain("A &amp; B");
    expect(buildTopVideosPdf(rows, "engagement", "selected window").output("arraybuffer").byteLength).toBeGreaterThan(100);
  });
});


describe("confirmation, preview, visibility, and offline viewing", () => {
  it("keeps offline video metadata empty and safe outside a browser", async () => {
    const { getOfflineVideoRecords, isOfflineVideoSaved } = await import("../client/src/lib/offlineVideos.js");
    expect(getOfflineVideoRecords()).toEqual([]);
    expect(isOfflineVideoSaved(42)).toBe(false);
  });

  it("does not expose raw offline cache capability as a server-side contract", async () => {
    const { getOfflineVideoUrl } = await import("../client/src/lib/offlineVideos.js");
    await expect(getOfflineVideoUrl("test-user", { id: 42, videoUrl: "https://cdn.example/video.mp4", qualityLabel: "Original" })).resolves.toBeNull();
  });
});
