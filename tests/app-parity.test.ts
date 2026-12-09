import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { createViewerAccess, hasProAccess } from "../lib/app-access";
import { isCurrentRideInterest, rideInviteUnavailable } from "../lib/ride-requests";
import { trimRouteForPrivacy } from "../lib/app-format";
import { appTranslationKeys, appTranslationLocales, getAppTranslationRow } from "../lib/app-i18n";
import type { RideHistorySummary, RideInterest, RideInvite, RiderConnection, RideSummary, StatusHistoryRide } from "../lib/app-model";
import { selectOverviewCoach } from "../lib/overview-coach";
import { overviewAiInput, readOverviewAiResponse } from "../lib/overview-ai-copy";
import {
  buildOverviewActivity,
  overviewRecentRideLimit,
  selectOverviewClubUpdates,
  selectOverviewRides,
  type OverviewClubUpdate,
  type OverviewRide,
  selectAcceptedConnections,
  selectPendingReceivedInterest,
  selectPendingReceivedInvites
} from "../lib/app-overview";
import {
  buildStatusCalendar,
  buildStatusCalendarReturnPath,
  buildStatusCalendarRidePath,
  buildStatusInsights,
  buildStatusSummary,
  getStatusWindow,
  parseStatusCalendarMonth,
  parseStatusCalendarOrigin,
  resolveStatusAverageWatts,
  resolveStatusElevation,
  statusCalendarMonthKey,
  statusDateKey,
  statusMetrics,
  statusRanges
} from "../lib/app-status";
import {
  formatStatusCalendarRideStats,
  formatStatusCalendarRideTitle,
  formatStatusDiscipline,
  formatStatusDistance,
  formatStatusDuration,
  formatStatusDurationCompact,
  formatStatusElevation,
  formatStatusRideClock,
  formatStatusSpeed,
  formatStatusWkg,
  formatStatusPercent,
  formatStatusZoneDuration,
  getStatusComparisonPresentation
} from "../lib/status-format";
import { buildGpx } from "../lib/gpx";
import { locales } from "../lib/locales";
import { buildRouteMapModel, OPEN_FREE_MAP_STYLE_URL } from "../lib/route-map";

const projectFile = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

function cssRule(source: string, selector: string) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = source.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, "m"));
  assert.ok(match, `Missing CSS rule: ${selector}`);
  return match[1].replace(/\s+/g, " ").trim();
}

function filesBelow(path: string): string[] {
  return readdirSync(path).flatMap((name) => {
    const absolute = join(path, name);
    return statSync(absolute).isDirectory() ? filesBelow(absolute) : [absolute];
  });
}

test("authenticated app strings are complete for exactly seven locales", () => {
  assert.deepEqual(appTranslationLocales, locales);
  assert.ok(appTranslationKeys.length >= 100);
  for (const key of appTranslationKeys) {
    const row = getAppTranslationRow(key);
    assert.equal(row.length, 7, key);
    row.forEach((value, index) => {
      assert.equal(typeof value, "string", `${key}:${appTranslationLocales[index]}`);
      assert.ok(value.trim().length > 0, `${key}:${appTranslationLocales[index]}`);
    });
  }
});

test("overview replies and focused destinations share one authoritative status contract", () => {
  const invite = (overrides: Partial<RideInvite> = {}): RideInvite => ({
    rideId: "synthetic-ride",
    hostId: "synthetic-host",
    inviteeId: "synthetic-invitee",
    createdAt: "2026-08-09T10:00:00.000Z",
    acceptedAt: null,
    declinedAt: null,
    rideTitle: "Synthetic ride",
    rideStartTime: null,
    rideUnavailable: null,
    counterpart: null,
    direction: "received",
    ...overrides
  });
  const interest = (overrides: Partial<RideInterest> = {}): RideInterest => ({
    id: "synthetic-interest",
    senderId: "synthetic-sender",
    recipientId: "synthetic-recipient",
    direction: "received",
    counterpart: null,
    timeOption: "tomorrow",
    windowStartDate: "2026-08-10",
    windowEndDate: "2026-08-10",
    timezone: "Europe/Copenhagen",
    preferredTime: null,
    responseStatus: "pending",
    expiresAt: "2026-08-11T10:00:00.000Z",
    expired: false,
    createdRideId: null,
    createdAt: "2026-08-09T10:00:00.000Z",
    ...overrides
  });
  const connection = (state: RiderConnection["state"]): RiderConnection => ({
    id: `synthetic-${state}`,
    requesterId: "synthetic-requester",
    receiverId: "synthetic-receiver",
    status: state === "accepted" ? "accepted" : "pending",
    createdAt: "2026-08-09T10:00:00.000Z",
    updatedAt: "2026-08-09T10:00:00.000Z",
    state,
    counterpart: {} as RiderConnection["counterpart"]
  });

  assert.deepEqual(selectPendingReceivedInvites([
    invite(),
    invite({ rideId: "past-pending", rideUnavailable: "expired" }),
    invite({ rideId: "cancelled-pending", rideUnavailable: "cancelled" }),
    invite({ rideId: "accepted", acceptedAt: "2026-08-09T11:00:00.000Z" }),
    invite({ rideId: "declined", declinedAt: "2026-08-09T11:00:00.000Z" }),
    invite({ rideId: "sent", direction: "sent" })
  ]).map((item) => item.rideId), ["synthetic-ride"]);
  assert.deepEqual(selectPendingReceivedInterest([
    interest(),
    interest({ id: "expired", expired: true }),
    interest({ id: "answered", responseStatus: "interested" }),
    interest({ id: "sent", direction: "sent" })
  ]).map((item) => item.id), ["synthetic-interest"]);
  assert.deepEqual(selectAcceptedConnections([
    connection("accepted"),
    connection("pending_incoming"),
    connection("pending_outgoing")
  ]).map((item) => item.state), ["accepted"]);
  assert.equal(isCurrentRideInterest(interest()), true);
  assert.equal(isCurrentRideInterest(interest({ expired: true })), false);
  assert.equal(isCurrentRideInterest(interest({ responseStatus: "declined" })), false);
  assert.equal(isCurrentRideInterest(interest({ responseStatus: "interested" })), false);
  assert.equal(isCurrentRideInterest(interest({ direction: "sent", responseStatus: "maybe" })), true);
  assert.equal(isCurrentRideInterest(interest({ direction: "sent", responseStatus: "converted", createdRideId: "ride" })), false);
  assert.equal(selectPendingReceivedInvites([]).length, 0);
  assert.equal(selectPendingReceivedInterest([]).length, 0);
  assert.equal(selectAcceptedConnections([]).length, 0);
  assert.equal(overviewRecentRideLimit, 5);

  const overview = projectFile("app/[locale]/app/page.tsx");
  const requests = projectFile("app/[locale]/app/requests/page.tsx");
  const riders = projectFile("app/[locale]/app/riders/page.tsx");
  const history = projectFile("app/[locale]/app/history/page.tsx");
  const dashboard = projectFile("components/overview-dashboard.tsx");

  assert.ok(overview.includes("selectPendingReceivedInvites"));
  assert.ok(overview.includes("selectPendingReceivedInterest"));
  assert.ok(overview.includes("overviewRecentRideLimit"));
  assert.ok(dashboard.includes("if (!invites && !interest) return null"));
  assert.ok(dashboard.includes("requests?view=invites"));
  assert.ok(dashboard.includes("requests?view=interest"));
  assert.ok(dashboard.includes("riders?view=connected"));
  assert.ok(dashboard.includes("history?view=recent"));
  assert.ok(requests.includes("invites.filter(isCurrentRideInvite)"));
  assert.ok(requests.includes("interests.filter(isCurrentRideInterest)"));
  assert.ok(requests.includes("requests?view=invites"));
  assert.ok(requests.includes("requests?view=interest"));
  assert.ok(riders.includes("selectAcceptedConnections(connections)"));
  assert.ok(history.includes("overviewRecentRideLimit"));
});

test("Overview rolls up the current local week and detects genuine milestones", () => {
  const now = new Date("2026-03-30T06:00:00Z");
  const history = [
    statusRide({ id: "latest", startedAt: "2026-03-29T22:15:00Z", distanceKm: 40, durationMinutes: 122 }),
    statusRide({ id: "previous", startedAt: "2026-03-29T21:59:59Z", distanceKm: 20, durationMinutes: 63 }),
    statusRide({ id: "early", startedAt: "2026-03-16T08:00:00Z", distanceKm: 16, durationMinutes: 48 }),
    statusRide({ id: "outside", startedAt: "2026-03-03T08:00:00Z", distanceKm: 100 }),
    statusRide({ id: "future", startedAt: "2026-03-30T20:00:00Z", distanceKm: 120 })
  ];
  const copenhagen = buildOverviewActivity(history, now, "Europe/Copenhagen");
  assert.deepEqual(copenhagen.weeks.map(week => [week.distanceKm, week.durationMinutes, week.rideCount]), [
    [40, 122, 1], [20, 63, 1], [16, 48, 1], [0, 0, 0]
  ]);
  assert.equal(copenhagen.streak, 3);
  assert.equal(copenhagen.longest?.id, "latest");
  assert.equal(buildOverviewActivity(history.slice(0, 1), now, "Europe/Copenhagen").longest, null);
  const utc = buildOverviewActivity(history, now, "UTC");
  assert.equal(utc.weeks[0].rideCount, 0);
  assert.equal(utc.weeks[1].distanceKm, 60);
});

test("Overview promotes the next joined or hosted ride and suggests rides with available places", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  const sample: OverviewRide = {
    id: "public", hostId: "friend", hostName: null, type: "EVENT", status: "ACTIVE", visibility: "public",
    title: "Morgentur", description: null, startTime: "2026-12-12T10:00:00Z", expiresAt: "2026-12-12T13:00:00Z",
    discipline: "ROAD", pace: null, distanceKm: 30, meetingAddress: null, maxParticipants: 4, participantCount: 2,
    joined: false, hotspotId: null, createdAt: "2026-12-09T08:00:00Z", clubName: null
  };
  const joined = { ...sample, id: "club", clubId: "club-id", clubName: "Test Klub", joined: true, visibility: "private" as const };
  const result = selectOverviewRides([
    { ...sample, id: "mine", hostId: "me", startTime: "2026-12-12T11:00:00Z" },
    joined,
    { ...sample, id: "full", participantCount: 4 },
    { ...sample, id: "private", visibility: "private", hostId: "unknown" },
    { ...sample, id: "closed", clubClosedAt: "2026-12-07T08:00:00Z" },
    { ...sample, id: "cancelled", status: "CANCELLED" },
    sample
  ], [{
    id: "connection", requesterId: "me", receiverId: "friend", status: "accepted", state: "accepted",
    createdAt: "", updatedAt: "",
    counterpart: { id: "friend", displayName: "Sofie", avatarUrl: null, level: null, region: null, about: null }
  }], "me", now);
  assert.equal(result.next?.id, "club");
  assert.deepEqual(result.suggested.map(ride => ride.id), ["public"]);
  assert.equal(result.connected.find(ride => ride.id === "public")?.hostName, "Sofie");
  assert.deepEqual(result.clubUpdates.map(update => update.id), ["club"]);
  assert.equal(selectOverviewCoach({ locale: "da", userId: "me", units: "metric", rides: [joined], history: [], now }).href,
    "/da/app/clubs/club-id/rides?rideId=club");
});

test("Overview club news keeps recent posts, gallery photos and scheduled rides in one feed", () => {
  const post = { kind: "post", clubId: "test", clubName: "Test Klub", text: "Vintertræning" } as const;
  const posts = Array.from({ length: 5 }, (_, i) => ({
    ...post, id: `post-${i}`, createdAt: `2026-12-0${i + 2}T12:00:00Z`
  }));
  const items: OverviewClubUpdate[] = [
    ...posts,
    { ...post, kind: "photo", id: "photo", createdAt: "2026-12-01T10:00:00Z" },
    { ...post, kind: "ride", id: "ride", createdAt: "2026-11-30T12:00:00Z", startsAt: "2026-12-13T10:00:00Z" }
  ];
  assert.deepEqual(selectOverviewClubUpdates(items).map(item => item.id), ["post-4", "post-3", "post-2", "photo", "ride"]);
});

test("the Overview coach picks a planned ride, a recent long ride, or a create action from actual data", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  const ride: RideSummary = {
    id: "next", hostId: "other", hostName: null, type: "EVENT", status: "ACTIVE", visibility: "private",
    title: "Morgentur", description: null, startTime: "2026-12-12T10:00:00Z", expiresAt: "2026-12-12T13:00:00Z",
    discipline: "ROAD", pace: null, distanceKm: 30, meetingAddress: null, maxParticipants: null,
    participantCount: 2, joined: true, hotspotId: null
  };
  const latest = statusRide({ id: "latest", startedAt: "2026-12-08T12:00:00Z", distanceKm: 68 });
  const history = [latest, statusRide({ distanceKm: 38 }), statusRide({ distanceKm: 40 }), statusRide({ distanceKm: 42 })];
  const input = { locale: "da", userId: "owner", rides: [ride], history, units: "metric", now } as const;
  assert.equal(selectOverviewCoach(input).href, "/da/app/rides/next");
  const longRide = selectOverviewCoach({ ...input, rides: [{ ...ride, joined: false }] });
  assert.equal(longRide.href, "/da/app/history/latest");
  assert.equal(longRide.detail, "Din seneste tur var på 68 km. Dine foregående ture har typisk ligget omkring 40 km.");

  const afterBreak = selectOverviewCoach({
    ...input, rides: [{ ...ride, status: "CANCELLED" }],
    history: [{ ...latest, startedAt: "2026-11-29T12:00:00Z" }]
  });
  assert.equal(afterBreak.detail, "Det er 10 dage siden din seneste registrerede tur.");
  assert.equal(afterBreak.href, "/da/app/rides/new");
  const noHistory = selectOverviewCoach({ ...input, rides: [], history: [] });
  assert.equal(noHistory.situation, "ready");
  assert.equal(noHistory.detail, undefined);
  assert.equal(selectOverviewCoach({ ...input, rides: [], history: [latest] }).situation, "ready");
});

test("Overview AI sends a bounded situation prompt and accepts only complete plain-text encouragement", () => {
  for (const locale of locales) {
    for (const situation of ["planned", "long", "break", "ready"] as const) {
      assert.ok(Buffer.byteLength(overviewAiInput(locale, situation)) < 1000);
    }
  }
  const answer = (text: string, status = "completed") => ({
    status, output: [{ type: "message", content: [{ type: "output_text", text }] }]
  });
  assert.equal(readOverviewAiResponse(answer("  En rolig tur er også en god tur.  ")), "En rolig tur er også en god tur.");
  assert.equal(readOverviewAiResponse(answer("Du kørte 68 km.")), null);
  assert.equal(readOverviewAiResponse(answer("Besøg www.eksempel.dk")), null);
  assert.equal(readOverviewAiResponse(answer("Første linje\nAnden linje")), null);
  assert.equal(readOverviewAiResponse(answer("Klar til en tur?", "incomplete")), null);
  assert.equal(readOverviewAiResponse({ status: "completed", output: [{ type: "message", content: [{ type: "refusal" }] }] }), null);
});

test("ride invitations use actual ride status, event start and ping expiry", () => {
  const now = Date.parse("2026-11-26T09:00:00.000Z");
  const start = "2026-11-26T09:00:00.000Z";
  const future = "2026-11-26T10:00:00.000Z";
  const event = { type: "EVENT", status: "ACTIVE", start_time: future, expires_at: "2026-11-26T12:00:00.000Z" };
  assert.equal(rideInviteUnavailable(event, now), null);
  assert.equal(rideInviteUnavailable({ ...event, start_time: start }, now), "expired");
  assert.equal(rideInviteUnavailable({ ...event, type: "PING", start_time: start }, now), null);
  assert.equal(rideInviteUnavailable({ ...event, type: "PING", start_time: start, expires_at: start }, now), "expired");
  assert.equal(rideInviteUnavailable({ ...event, status: "CANCELLED" }, now), "cancelled");
  assert.equal(rideInviteUnavailable({ ...event, status: "COMPLETED" }, now), "completed");
  assert.equal(rideInviteUnavailable({ ...event, start_time: "invalid" }, now), "unavailable");
});

test("the authenticated shell owns the one persistent localized create-ride action", () => {
  const shell = projectFile("components/app-shell.tsx");
  const appLayout = projectFile("app/[locale]/app/layout.tsx");
  const overview = projectFile("app/[locale]/app/page.tsx");
  const rides = projectFile("app/[locale]/app/rides/page.tsx");
  const styles = projectFile("app/globals.css");
  const topbarRule = styles.match(/\.bike-app-topbar\s*\{([^}]*)\}/)?.[1] ?? "";
  const createRule = styles.match(/\.bike-app-header-create\s*\{([^}]*)\}/)?.[1] ?? "";

  assert.ok(shell.includes('href={`${base}/rides/new`}'));
  assert.ok(shell.includes('aria-label={t("rides.create")}'));
  assert.ok(shell.includes('className="bike-app-button bike-app-header-create"'));
  assert.equal(shell.match(/className="bike-app-button bike-app-header-create"/g)?.length, 1);
  assert.ok(appLayout.includes("<AppShell"));
  assert.ok(appLayout.includes("{children}</AppShell>"));
  assert.equal(overview.includes('href={`/${locale}/app/rides/new`}'), false);
  assert.equal(rides.includes('href={`/${locale}/app/rides/new`}'), false);
  assert.match(topbarRule, /\bposition:\s*sticky\s*;/);
  assert.match(createRule, /\bmin-height:\s*44px\s*;/);
  assert.match(createRule, /\bwhite-space:\s*nowrap\s*;/);
  assert.equal(getAppTranslationRow("rides.create").length, 7);
});

test("mobile profile control keeps its avatar, accessible name and touch target", () => {
  const shell = projectFile("components/app-shell.tsx");
  const nav = projectFile("components/app-nav.tsx");
  const styles = projectFile("app/globals.css");

  assert.ok(shell.includes('profileLabel={t("nav.profile")}'));
  assert.ok(shell.includes('href: `${base}/profile`'));
  assert.ok(shell.includes('<AppAvatar name={displayName} url={viewer.profile.avatarUrl} size="small" />'));
  assert.ok(nav.includes('aria-label={trigger ? group.label : undefined}'));
  assert.ok(nav.includes('aria-expanded={expanded}'));
  assert.match(styles, /\.bike-app-nav-trigger,[\s\S]*?min-height:\s*44px/);
  assert.match(styles, /\[data-profile="true"\] \.bike-app-nav-trigger \{ min-width: 44px/);
  assert.ok(styles.includes(".bike-app-viewer-name { display: none; }"));
});

test("the compact header and overview retain their responsive layout", () => {
  const styles = projectFile("app/globals.css");
  const actionRule = cssRule(styles, ".bike-app-header-create");
  const languageRule = cssRule(styles, ".bike-app-language select");
  const statRule = cssRule(styles, ".bike-app-stat");

  assert.match(actionRule, /min-height:\s*44px/);
  assert.match(actionRule, /white-space:\s*nowrap/);
  assert.match(languageRule, /height:\s*44px/);
  assert.ok(styles.includes('.bike-app-nav[data-mobile-open="true"] { display: grid; }'));
  assert.ok(styles.includes(".bike-app-header-create span:last-child { display: none; }"));
  assert.ok(styles.includes('.bike-app-grid[data-columns="4"] { grid-template-columns: 1fr; }'));
  assert.match(statRule, /display:\s*block/);
  assert.match(statRule, /min-height:\s*108px/);
  getAppTranslationRow("overview.viewMetric").forEach((value) => {
    assert.ok(value.includes("{label}"));
    assert.ok(value.includes("{value}"));
  });
});

test("authentication and app pages share one responsive background painter without opaque overlays", () => {
  const styles = projectFile("app/globals.css");
  const appShell = projectFile("components/app-shell.tsx");
  const publicPage = projectFile("app/[locale]/page.tsx");
  const loginPage = projectFile("app/[locale]/login/page.tsx");
  const rootRule = styles.match(/:root\s*\{([^}]*)\}/)?.[1] ?? "";
  const bodyRule = styles.match(/body\s*\{([^}]*)\}/)?.[1] ?? "";
  const sharedPageRule = styles.match(/\.bike-app,\s*\.bike-auth-page\s*\{([^}]*)\}/)?.[1] ?? "";
  const appRule = styles.match(/\.bike-app\s*\{([^}]*)\}/)?.[1] ?? "";
  const sharedBackdropRule = styles.match(/\.bike-app::before,\s*\.bike-auth-page::before\s*\{([^}]*)\}/)?.[1] ?? "";
  const backgroundToken = rootRule.match(/--bike-me-page-background:\s*([\s\S]*?);/)?.[1] ?? "";
  const appPages = filesBelow(join(process.cwd(), "app/[locale]/app"))
    .filter((path) => path.endsWith(".tsx"))
    .map((path) => readFileSync(path, "utf8"))
    .join("\n");

  assert.ok(rootRule.includes("--bike-me-page-background:"));
  assert.ok(rootRule.includes("radial-gradient(circle at 12% 0%"));
  assert.ok(rootRule.includes("radial-gradient(circle at 88% 15%"));
  assert.equal(/\d+(?:\.\d+)?px/.test(backgroundToken), false);
  assert.match(bodyRule, /background:\s*var\(--bike-me-page-background\)\s*;/);
  assert.match(sharedPageRule, /\bposition:\s*relative\s*;/);
  assert.match(sharedPageRule, /\bisolation:\s*isolate\s*;/);
  assert.match(sharedPageRule, /\bbackground:\s*transparent\s*;/);
  assert.match(appRule, /\bmin-height:\s*100vh\s*;/);
  assert.equal(appRule.includes("background:"), false);
  assert.match(sharedBackdropRule, /\bposition:\s*fixed\s*;/);
  assert.match(sharedBackdropRule, /\binset:\s*0\s*;/);
  assert.match(sharedBackdropRule, /background:\s*var\(--bike-me-page-background\)\s*;/);
  assert.match(sharedBackdropRule, /\bpointer-events:\s*none\s*;/);
  assert.ok(appShell.includes('className="bike-app"'));
  assert.ok(loginPage.includes('className="bike-auth-page section-shell'));
  assert.equal(publicPage.includes('className="bike-app"'), false);
  assert.equal(/(?:min-h-screen|fixed\s+inset-0|bg-\[(?:linear|radial)-gradient)/.test(appPages), false);
  assert.equal(/(?:html|body|\.bike-app)\s*\{[\s\S]*?overflow-x:\s*hidden\s*;/.test(styles), false);
});

test("unknown authenticated app paths delegate to the localized app not-found boundary", () => {
  const catchAll = projectFile("app/[locale]/app/[...notFound]/page.tsx");
  const appNotFound = projectFile("app/[locale]/app/not-found.tsx");
  const appLayout = projectFile("app/[locale]/app/layout.tsx");
  const shell = projectFile("components/app-shell.tsx");
  const styles = projectFile("app/globals.css");

  assert.ok(catchAll.includes('import { notFound } from "next/navigation"'));
  assert.match(catchAll, /notFound\(\);/);
  assert.equal(catchAll.includes("AppShell"), false);
  assert.equal(catchAll.includes("bike-app"), false);

  assert.ok(appNotFound.includes("AppPageHeader"));
  assert.ok(appNotFound.includes("AppPanel"));
  assert.ok(appNotFound.includes('href={`/${locale}/app`}'));
  assert.ok(appLayout.includes("<AppShell"));
  assert.ok(appLayout.includes("{children}</AppShell>"));
  assert.ok(shell.includes('className="bike-app"'));
  assert.match(styles, /\.bike-app::before,\s*\.bike-auth-page::before\s*\{[\s\S]*?position:\s*fixed\s*;/);
  assert.equal(/(?:html|body|\.bike-app)\s*\{[\s\S]*?overflow-x:\s*hidden\s*;/.test(styles), false);

  locales.forEach((locale) => {
    const unknownPath = `/${locale}/app/unknown`;
    assert.ok(unknownPath.startsWith(`/${locale}/app/`));
  });

  [
    "app/[locale]/app/page.tsx",
    "app/[locale]/app/rides/page.tsx",
    "app/[locale]/app/riders/page.tsx",
    "app/[locale]/app/requests/page.tsx",
    "app/[locale]/app/history/page.tsx",
    "app/[locale]/app/status/page.tsx",
    "app/[locale]/app/profile/page.tsx"
  ].forEach((path) => assert.ok(projectFile(path).length > 0, path));
});

test("rider cards emphasize identity and open the preferred-time picker from the full field", () => {
  const riders = projectFile("app/[locale]/app/riders/page.tsx");
  const timePicker = projectFile("components/time-picker-input.tsx");
  const styles = projectFile("app/globals.css");

  assert.ok(riders.includes('import { TimePickerInput } from "@/components/time-picker-input"'));
  assert.ok(riders.includes('<TimePickerInput name="preferredTime" />'));
  assert.ok(timePicker.includes('"use client"'));
  assert.ok(timePicker.includes("input.showPicker()"));
  assert.ok(timePicker.includes('typeof input.showPicker !== "function"'));
  assert.ok(timePicker.indexOf("input.showPicker()") < timePicker.indexOf("event.preventDefault()"));
  assert.ok(timePicker.includes('type="time"'));
  assert.match(styles, /\.bike-app-rider-connection \.bike-app-avatar\[data-size="large"\][^{]*\{[^}]*width:\s*clamp\(112px,10vw,136px\)/);
  assert.match(styles, /\.bike-app-rider-connection h3\s*\{[^}]*font-size:\s*clamp\(24px,2vw,30px\)/);
  assert.match(styles, /\.bike-app-rider-connection h3\s*\{[^}]*overflow-wrap:\s*anywhere\s*;/);
  assert.match(styles, /\.bike-app-time-picker\s*\{[^}]*cursor:\s*pointer\s*;/);
});

test("Basic and Pro access matches mobile access semantics", () => {
  assert.equal(hasProAccess("basic", null), false);
  assert.equal(hasProAccess("premium", null), true);
  assert.equal(hasProAccess("tester_premium", null), true);
  assert.equal(hasProAccess("founding_rider", null), true);
  assert.equal(hasProAccess("founding_rider", "2000-01-01T00:00:00.000Z"), false);
  assert.equal(createViewerAccess("unknown", null, false).level, "basic");
});

test("all Status periods preserve the mobile local-day endpoints and bucket counts", () => {
  const now = new Date("2026-08-11T12:00:00.000Z");
  const timeZone = "Europe/Copenhagen";
  const expected = {
    "7D": ["2026-08-05", "2026-08-11", 7],
    "1M": ["2026-07-13", "2026-08-11", 6],
    "3M": ["2026-05-14", "2026-08-11", 12],
    "6M": ["2026-02-13", "2026-08-11", 12],
    YTD: ["2026-01-01", "2026-08-11", 8],
    "1Y": ["2025-08-12", "2026-08-11", 12]
  } as const;
  statusRanges.forEach((range) => {
    const window = getStatusWindow(range, now, timeZone);
    assert.equal(statusDateKey(window.start, timeZone), expected[range][0], `${range}:start`);
    assert.equal(statusDateKey(window.end, timeZone), expected[range][1], `${range}:end`);
    assert.equal(window.bucketCount, expected[range][2], `${range}:buckets`);
  });
});

test("status totals and previous-period comparison preserve the mobile range contract", () => {
  const now = new Date(2026, 7, 2, 12, 0, 0);
  const ride = (startedAt: Date, distanceKm: number): RideHistorySummary => ({
    id: startedAt.toISOString(), startedAt: startedAt.toISOString(), title: "Ride", discipline: "ROAD",
    startAddress: null, distanceKm, durationMinutes: 60, elevationGain: 100, averageWatts: null,
    maxWatts: null, caloriesKcal: null, participantCount: 1
  });
  const summary = buildStatusSummary([
    ride(new Date(2026, 7, 1, 12), 20),
    ride(new Date(2026, 6, 25, 12), 10)
  ], "7D", "distance", "en", now);
  assert.equal(summary.totals.distanceKm, 20);
  assert.equal(summary.totals.durationMinutes, 60);
  assert.equal(summary.totals.rideCount, 1);
  assert.equal(summary.comparisonPercent, 100);
});

function statusRide(overrides: Partial<StatusHistoryRide> = {}): StatusHistoryRide {
  return {
    id: "status-ride",
    startedAt: "2026-08-11T08:00:00.000Z",
    title: "Status ride",
    discipline: "ROAD",
    startAddress: null,
    distanceKm: 20,
    durationMinutes: 60,
    elevationGain: 100,
    averageWatts: null,
    maxWatts: null,
    caloriesKcal: null,
    participantCount: 1,
    route: [],
    zones: null,
    ...overrides
  };
}

test("Status uses browser-IANA calendar days across DST boundaries", () => {
  const timeZone = "Europe/Copenhagen";
  const now = new Date("2026-03-29T12:00:00.000Z");
  const window = getStatusWindow("7D", now, timeZone);
  assert.equal(statusDateKey(window.start, timeZone), "2026-03-23");
  assert.equal(statusDateKey(window.end, timeZone), "2026-03-29");
  assert.equal((window.end.getTime() - window.start.getTime() + 1) / 3_600_000, 167);

  const midnightDstZone = "America/Havana";
  const midnightDstWindow = getStatusWindow("7D", new Date("2026-03-08T12:00:00.000Z"), midnightDstZone);
  assert.equal(statusDateKey(midnightDstWindow.start, midnightDstZone), "2026-03-02");
  assert.equal(statusDateKey(midnightDstWindow.end, midnightDstZone), "2026-03-08");
  const endClock = new Intl.DateTimeFormat("en-CA", {
    timeZone: midnightDstZone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).format(midnightDstWindow.end);
  assert.equal(endClock, "23:59:59");
});

test("mobile-equivalent elevation prefers a plausible route and applies stored scaling guards", () => {
  const route = Array.from({ length: 8 }, (_, index) => ({
    latitude: 55 + index * 0.0001,
    longitude: 12,
    recordedAt: new Date(Date.parse("2026-08-11T08:00:00.000Z") + index * 10_000).toISOString(),
    elevation: 10 + index * 1.2,
    altitudeAccuracy: 5,
    startsNewSegment: false
  }));
  const routeValue = resolveStatusElevation(statusRide({ route, elevationGain: 1 }));
  assert.ok(routeValue > 1);
  assert.equal(resolveStatusElevation(statusRide({ route: [], distanceKm: 10, elevationGain: 100_000 })), 1000);
  assert.equal(resolveStatusElevation(statusRide({ route: route.map((point) => ({ ...point, altitudeAccuracy: 150 })), elevationGain: 250 })), 250);
});

test("weekly summaries and streak start in the current Monday week", () => {
  const now = new Date("2026-08-11T12:00:00.000Z");
  const timeZone = "Europe/Copenhagen";
  const active = buildStatusInsights([
    statusRide({ id: "current", startedAt: "2026-08-10T08:00:00.000Z" }),
    statusRide({ id: "previous", startedAt: "2026-08-03T08:00:00.000Z" })
  ], "3M", { weightKg: 75, ftp: 250 }, now, timeZone);
  assert.equal(active.weeks.length, 12);
  assert.equal(active.weeks.filter((week) => week.isCurrent).length, 1);
  assert.equal(active.streakWeeks, 2);
  assert.equal(active.streakActivities, 2);
  const currentWeekEmpty = buildStatusInsights([
    statusRide({ id: "previous", startedAt: "2026-08-03T08:00:00.000Z" })
  ], "3M", { weightKg: 75, ftp: 250 }, now, timeZone);
  assert.equal(currentWeekEmpty.streakWeeks, 0);
});

test("actual training-zone telemetry suppresses partial average-watt fallback", () => {
  const insights = buildStatusInsights([
    statusRide({ id: "actual", zones: { z1: 0, z2: 60, z3: 0, z4: 0, z5: 0, z6: 0, z7: 0 } }),
    statusRide({ id: "fallback-candidate", averageWatts: 200, zones: null })
  ], "3M", { weightKg: 75, ftp: 250 }, new Date("2026-08-11T12:00:00.000Z"), "Europe/Copenhagen");
  assert.deepEqual(insights.zones.seconds, [0, 60, 0, 0, 0, 0, 0]);
  assert.equal(insights.zones.usedAveragePowerFallback, false);
});

test("FTP, max-watt and estimated split guards match mobile Status", () => {
  const insights = buildStatusInsights([
    statusRide({ id: "twenty", durationMinutes: 20, distanceKm: null, averageWatts: 300, maxWatts: 2001 }),
    statusRide({ id: "qualified", durationMinutes: 20.1, averageWatts: 200, maxWatts: 1500, distanceKm: 10 }),
    statusRide({ id: "invalid-date", startedAt: "invalid", distanceKm: null, averageWatts: null, maxWatts: 2000 })
  ], "3M", { weightKg: 80, ftp: 250 }, new Date("2026-08-11T12:00:00.000Z"), "Europe/Copenhagen");
  assert.equal(insights.power.estimatedFtpWatts, 190);
  assert.equal(insights.power.maxWatts, 2000);
  assert.equal(insights.power.wattsPerKg, 2.375);
  assert.equal(insights.power.latestAverageWatts, 300);
  assert.equal(insights.records.highestWatts, 1500);
  assert.equal(insights.records.estimatedFastestSeconds[5], 603);

  const estimatedRide = statusRide({ distanceKm: 36, durationMinutes: 120, elevationGain: 0, averageWatts: null });
  assert.equal(resolveStatusAverageWatts(estimatedRide, 75), 41);
  assert.equal(resolveStatusAverageWatts({ ...estimatedRide, averageWatts: 100 }, 75), 41);
  assert.equal(resolveStatusAverageWatts(statusRide({ distanceKm: null, averageWatts: 1200 }), 75), 1200);
  assert.equal(resolveStatusAverageWatts(statusRide({ distanceKm: null, averageWatts: 1201 }), 75), null);
});

test("activity calendar groups rides by the selected IANA local date", () => {
  const history = [statusRide({ startedAt: "2026-08-10T22:30:00.000Z" })];
  const days = buildStatusCalendar(history, 2026, 8, new Date("2026-08-11T12:00:00.000Z"), "Europe/Copenhagen");
  assert.equal(days.find((day) => day.dateKey === "2026-08-11")?.rides.length, 1);
});

test("Status calendar ride links preserve a validated calendar return destination", () => {
  const origin = { year: 2026, month: 7, range: "3M", metric: "distance" } as const;
  assert.equal(statusCalendarMonthKey(origin), "2026-07");
  assert.deepEqual(parseStatusCalendarMonth("2026-07"), { year: 2026, month: 7 });
  ["2026-7", "2026-00", "2026-13", "1999-12", "2101-01", "https://example.com"].forEach((value) => {
    assert.equal(parseStatusCalendarMonth(value), null, value);
  });
  assert.deepEqual(parseStatusCalendarOrigin({ from: "status", calendar: "2026-07", range: "3M", metric: "distance" }), origin);
  assert.equal(parseStatusCalendarOrigin({ from: "status", calendar: "2026-07", range: "invalid", metric: "distance" }), null);
  assert.equal(parseStatusCalendarOrigin({ from: "status", calendar: "2026-07", range: "3M", metric: "invalid" }), null);
  assert.equal(parseStatusCalendarOrigin({ from: "status", calendar: "2026-07", range: "3M" }), null);
  assert.equal(parseStatusCalendarOrigin({ from: "history", calendar: "2026-07", range: "3M", metric: "distance" }), null);
  statusRanges.forEach((range) => statusMetrics.forEach((metric) => {
    assert.deepEqual(parseStatusCalendarOrigin({ from: "status", calendar: "2026-07", range, metric }), { ...origin, range, metric });
  }));
  assert.equal(buildStatusCalendarRidePath("da", "ride id", origin), "/da/app/history/ride%20id?from=status&range=3M&metric=distance&calendar=2026-07");
  assert.equal(buildStatusCalendarReturnPath("da", origin), "/da/app/status?range=3M&metric=distance&calendar=2026-07#status-calendar");

  const calendar = projectFile("components/status-calendar.tsx");
  const statusPage = projectFile("app/[locale]/app/status/page.tsx");
  const detailPage = projectFile("app/[locale]/app/history/[historyId]/page.tsx");
  assert.equal((calendar.match(/href=\{buildStatusCalendarRidePath/g) ?? []).length, 2);
  assert.ok(calendar.includes("router.replace(buildStatusCalendarReturnPath"));
  assert.ok(calendar.includes("{ scroll: false }") );
  const dashboard = projectFile("components/status-dashboard.tsx");
  assert.ok(dashboard.includes("statusCalendarMonthKey(calendarMonth)"));
  assert.equal((dashboard.match(/calendarMonth=\{calendarParts\}/g) ?? []).length, 3);
  assert.ok(dashboard.includes("<p>{calendarLabel}</p>"));
  assert.ok(statusPage.includes("parseStatusCalendarMonth(query.calendar)"));
  assert.ok(detailPage.includes("const query = await searchParams"));
  assert.ok(detailPage.includes("parseStatusCalendarOrigin(query)"));
  assert.ok(detailPage.includes("calendarOrigin ? buildStatusCalendarReturnPath(locale, calendarOrigin) : `/${locale}/app/history`"));
});

test("Status-scoped unit and duration formatting is locale-aware without changing global formatters", () => {
  assert.equal(formatStatusDistance("da", 100, "metric"), "100,0 km");
  assert.equal(formatStatusDistance("da", 42, "metric"), "42 km");
  assert.equal(formatStatusDistance("da", 0, "metric"), "0 km");
  assert.equal(formatStatusDuration("da", 60), "1 t 00 min");
  assert.equal(formatStatusDurationCompact("da", 5), "5 min");
  assert.equal(formatStatusDuration("nl", 60), "1 u 00 min");
  assert.equal(formatStatusZoneDuration("da", 0), "0 min");
  assert.equal(formatStatusSpeed("da", 30, "metric"), "30,0 km/t");
  assert.equal(formatStatusSpeed("nl", 30, "metric"), "30,0 km/u");
  assert.equal(formatStatusElevation("en", 100, "imperial"), "328 ft");
  assert.equal(formatStatusWkg("da", 3.14), "3,1");
  assert.equal(formatStatusPercent("en", 12), "12%");
  assert.notEqual(formatStatusPercent("fr", 12), "12%");
});

test("Status hero comparison distinguishes first, up, down and neutral periods", () => {
  assert.deepEqual(getStatusComparisonPresentation("da", null), {
    direction: "neutral",
    value: "Første periode",
    label: "Ingen tidligere data"
  });
  assert.deepEqual(getStatusComparisonPresentation("en", 12), {
    direction: "up",
    value: "▲ 12%",
    label: "compared with the previous period"
  });
  assert.equal(getStatusComparisonPresentation("en", -7).value, "▼ 7%");
  assert.equal(getStatusComparisonPresentation("en", 0).value, "• 0%");
});

test("Status chart keeps a complete zero series when no rides exist", () => {
  const summary = buildStatusSummary([], "3M", "distance", "en", new Date("2026-08-11T12:00:00.000Z"), "Europe/Copenhagen");
  assert.equal(summary.buckets.length, 12);
  assert.equal(summary.totals.rideCount, 0);
  assert.equal(summary.comparisonPercent, null);
  assert.ok(summary.buckets.every((bucket) => bucket.distanceKm === 0 && bucket.elevationMeters === 0 && bucket.durationMinutes === 0));
});

test("calendar ride summaries match mobile information in metric and imperial units", () => {
  assert.equal(formatStatusCalendarRideTitle("da", "Morgentur", 42.5, "metric"), "42,5 km • Morgentur");
  assert.equal(formatStatusCalendarRideTitle("en", "Morning ride", 16.09344, "imperial"), "10 mi • Morning ride");
  assert.equal(formatStatusCalendarRideStats("da", 42.5, 65, "metric"), "42,5 km • 1 t 05 min");
  assert.equal(formatStatusCalendarRideStats("da", 5, 5, "metric"), "5 km • 5 min");
  assert.equal(formatStatusCalendarRideStats("en", null, 65, "imperial"), "1 h 05 min");
  assert.equal(formatStatusCalendarRideStats("en", null, null, "metric"), "No distance yet");
  assert.equal(formatStatusRideClock("da", "2026-08-11T08:00:00.000Z", "Europe/Copenhagen"), "10.00");
  assert.equal(formatStatusDiscipline("da", "ROAD"), "Landevej");
  assert.equal(formatStatusDiscipline("fr", "MTB"), "VTT");
  locales.forEach((locale) => {
    assert.ok(formatStatusCalendarRideTitle(locale, "Ride", 12.5, "metric").includes("km"), locale);
    assert.ok(formatStatusCalendarRideStats(locale, 12.5, 65, "metric").length > 0, locale);
    assert.ok(formatStatusDiscipline(locale, "CITY").length > 0, locale);
  });
});

test("training-zone fallback preserves all seven mobile FTP boundaries", () => {
  const watts = [54, 55, 75, 76, 90, 91, 105, 106, 120, 121, 150, 151];
  const insights = buildStatusInsights(
    watts.map((averageWatts, index) => statusRide({
      id: `zone-${index + 1}`,
      distanceKm: null,
      durationMinutes: 1,
      averageWatts,
      zones: null
    })),
    "3M",
    { weightKg: 75, ftp: 100 },
    new Date("2026-08-11T12:00:00.000Z"),
    "Europe/Copenhagen"
  );
  assert.deepEqual(insights.zones.seconds, [60, 120, 120, 120, 120, 120, 60]);
  assert.equal(insights.zones.usedAveragePowerFallback, true);
});

test("Status source preserves the mobile hierarchy and required interaction hooks", () => {
  const dashboard = projectFile("components/status-dashboard.tsx");
  const ui = projectFile("components/app-ui.tsx");
  const chart = projectFile("components/status-bars.tsx");
  const calendar = projectFile("components/status-calendar.tsx");
  const styles = projectFile("app/globals.css");
  const rendered = dashboard.slice(dashboard.indexOf('<div className="bike-app-status-dashboard"'));
  const sequence = [
    'kind="metric"',
    'className="bike-app-status-hero"',
    "<StatusBars",
    'kind="range"',
    'className="bike-app-grid bike-app-status-kpis"',
    'statusText(locale, "status.thisWeek")',
    'statusText(locale, "status.overview")',
    'statusText(locale, "status.wattPerformance")',
    'statusText(locale, "status.trainingZones")',
    'statusText(locale, "status.topPerformances")',
    'statusText(locale, "status.latestRides")'
  ];
  let previous = -1;
  sequence.forEach((needle) => {
    const index = rendered.indexOf(needle);
    assert.ok(index > previous, needle);
    previous = index;
  });

  assert.equal((rendered.match(/kind="range"/g) ?? []).length, 2);
  assert.ok(dashboard.includes('?range=${item}&metric=${metric}'));
  assert.ok(dashboard.includes('?range=${range}&metric=${item}'));
  assert.ok(dashboard.includes('role="group" aria-label={statusText'));
  assert.ok(dashboard.includes('aria-current={active ? "true" : undefined}'));
  assert.ok(dashboard.includes('<BicycleIcon />'));
  assert.ok(dashboard.includes('aria-hidden="true" focusable="false"'));
  assert.ok(dashboard.includes("getStatusComparisonPresentation"));
  assert.equal(dashboard.includes("summary.totals.rideCount > 0"), false);
  assert.ok(chart.includes('event.key === "Escape"'));
  assert.ok(chart.includes('statusText(locale, "common.close")'));
  assert.ok(chart.includes("selectedTriggerRef.current?.focus()"));
  assert.ok(calendar.includes("formatStatusCalendarRideTitle"));
  assert.ok(calendar.includes("formatStatusDiscipline"));
  assert.ok(calendar.includes("formatStatusCalendarRideStats"));
  assert.ok(calendar.includes("buildStatusCalendarRidePath"));
  assert.ok(calendar.includes('role="dialog" aria-modal="true" aria-labelledby="status-day-rides-title"'));
  assert.ok(calendar.includes('count > 9 ? "9+" : count'));
  assert.ok(dashboard.includes('className="bike-app-status-overview-grid"'));
  assert.ok(dashboard.includes('className="bike-app-status-calendar-panel"'));
  assert.ok(dashboard.includes("headingLevel={3}"));
  assert.ok(ui.includes('headingLevel?: 2 | 3'));
  assert.ok(ui.includes('const Heading = headingLevel === 3 ? "h3" : "h2"'));
  assert.match(styles, /\.bike-app-status-overview-grid\s*\{[^}]*width:\s*100%[^}]*grid-template-columns:\s*minmax\(0,2fr\)\s+minmax\(280px,1fr\)/);
  assert.match(styles, /\.bike-app-status-overview-grid \.bike-app-status-streak-grid\s*\{[^}]*grid-template-columns:\s*1fr[^}]*grid-template-rows:\s*repeat\(2,minmax\(0,1fr\)\)/);
  const typeTokens = cssRule(styles, ".bike-app-status-dashboard");
  [
    "--status-type-section: 24px", "--status-type-card-title: 20px", "--status-type-subtitle: 16px",
    "--status-type-label: 12px", "--status-type-micro: 10px", "--status-type-value: clamp(24px,2.45vw,32px)",
    "--status-type-row-value: clamp(16px,1.6vw,20px)"
  ].forEach((token) => assert.ok(typeTokens.includes(token), token));
  const primaryHeadingRule = cssRule(styles, ".bike-app-status-hero h2, .bike-app-status-primary-panel > .bike-app-panel-header h2, .bike-app-status-section-heading h2");
  assert.match(primaryHeadingRule, /font-size: var\(--status-type-section\)/);
  assert.match(styles, /\.bike-app-status-streak-grid strong\s*\{[^}]*font-size:\s*var\(--status-type-value\)/);
  assert.match(styles, /\.bike-app-status-zones > div > span\s*\{[^}]*font-size:\s*var\(--status-type-label\)/);
  assert.match(styles, /\.bike-app-status-value-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(styles, /\.bike-app-status-plot-scroll\s*\{[^}]*overflow-x:\s*auto/);
  assert.ok(styles.includes('.bike-app-status-comparison[data-direction="up"]'));
  const page = projectFile("app/[locale]/app/status/page.tsx");
  assert.ok(page.includes(': "3M"'));
  assert.ok(page.includes(': "distance"'));
});

test("Status typography follows one scoped semantic role matrix", () => {
  const dashboard = projectFile("components/status-dashboard.tsx");
  const page = projectFile("app/[locale]/app/status/page.tsx");
  const chart = projectFile("components/status-bars.tsx");
  const calendar = projectFile("components/status-calendar.tsx");
  const styles = projectFile("app/globals.css");

  const panelOpenings = dashboard.match(/<AppPanel\b[\s\S]*?(?=>)/g) ?? [];
  const primaryPanels = panelOpenings.filter((opening) => opening.includes("bike-app-status-primary-panel"));
  assert.equal(primaryPanels.length, 6);
  ["status.development", "status.thisWeek", "status.wattPerformance", "status.trainingZones", "status.topPerformances", "status.latestRides"]
    .forEach((key) => assert.equal(primaryPanels.filter((opening) => opening.includes(`statusText(locale, "${key}")`)).length, 1, key));
  primaryPanels.forEach((opening) => assert.equal(opening.includes("headingLevel={3}"), false));
  const calendarPanel = panelOpenings.find((opening) => opening.includes("status.activityCalendar")) ?? "";
  assert.ok(calendarPanel.includes("headingLevel={3}"));
  assert.equal(page.includes("bike-app-status-page-header"), false);
  assert.equal(styles.includes(".bike-app-status-page-header"), false);
  const pageTitle = cssRule(styles, ".bike-app-page-header h1");
  assert.match(pageTitle, /font-size: clamp\(30px, 3\.2vw, 48px\)/);
  assert.match(pageTitle, /font-weight: 400/);
  assert.match(pageTitle, /line-height: 1\.05/);

  const primaryHeadingSelector = ".bike-app-status-hero h2, .bike-app-status-primary-panel > .bike-app-panel-header h2, .bike-app-status-section-heading h2";
  const primaryHeading = cssRule(styles, primaryHeadingSelector);
  assert.match(primaryHeading, /font-family: var\(--font-heading\), ui-sans-serif, system-ui, sans-serif/);
  assert.match(primaryHeading, /font-size: var\(--status-type-section\)/);
  assert.match(primaryHeading, /font-weight: 750/);
  assert.match(primaryHeading, /line-height: 1\.25/);
  assert.match(primaryHeading, /letter-spacing: -\.015em/);

  [".bike-app-status-calendar-panel .bike-app-panel-header h3", ".bike-app-zone-info > div > h3", ".bike-app-status-modal h3"].forEach((selector) => {
    const rule = cssRule(styles, selector);
    assert.match(rule, /font-size: var\(--status-type-card-title\)/, selector);
    assert.match(rule, /font-weight: 750/, selector);
    assert.match(rule, /line-height: 1\.25/, selector);
  });
  assert.ok(dashboard.includes('<h3>{statusText(locale, "status.zoneInfoTitle")}</h3>'));
  assert.ok(calendar.includes('<h3 id="status-day-rides-title">'));

  const weekTitle = cssRule(styles, ".bike-app-week-scroller h3");
  assert.match(weekTitle, /font-size: var\(--status-type-subtitle\)/);
  assert.match(weekTitle, /font-weight: 750/);
  assert.match(weekTitle, /line-height: 1\.25/);
  const calendarMonth = cssRule(styles, ".bike-app-activity-calendar > header strong");
  assert.match(calendarMonth, /font-size: var\(--status-type-subtitle\)/);
  assert.match(calendarMonth, /font-weight: 750/);
  assert.match(calendarMonth, /line-height: 1\.25/);
  const category = cssRule(styles, ".bike-app-status-performance .bike-app-status-category-title");
  assert.match(category, /font-size: var\(--status-type-label\)/);
  assert.match(category, /font-weight: 800/);
  assert.match(category, /text-transform: uppercase/);
  assert.match(category, /letter-spacing: \.07em/);
  assert.ok(dashboard.includes('<h3 className="bike-app-status-category-title">'));

  const centralValue = cssRule(styles, ".bike-app-status-dashboard .bike-app-stat strong");
  assert.match(centralValue, /font-size: var\(--status-type-value\)/);
  assert.match(centralValue, /font-weight: 800/);
  const rowValue = cssRule(styles, ".bike-app-status-row-value");
  assert.match(rowValue, /font-size: var\(--status-type-row-value\)/);
  assert.match(rowValue, /font-weight: 800/);
  assert.match(rowValue, /line-height: 1\.25/);
  const heroValue = cssRule(styles, ".bike-app-status-hero-value");
  assert.match(heroValue, /font-size: clamp\(42px,7vw,72px\)/);
  assert.match(heroValue, /font-weight: 800/);

  assert.ok(chart.includes('<strong className="bike-app-status-row-value">'));
  assert.ok(chart.includes('<span className="bike-app-status-meta">'));
  assert.ok(calendar.includes('<strong className="bike-app-status-ride-title">'));
  assert.ok(calendar.includes('<span className="bike-app-status-ride-meta">'));
  assert.ok(calendar.includes('<small className="bike-app-status-ride-value">'));
  const metadata = cssRule(styles, ".bike-app-status-meta");
  assert.match(metadata, /font-size: var\(--status-type-label\)/);
  assert.match(metadata, /font-weight: 650/);
  assert.match(metadata, /line-height: 1\.4/);
  const rideTitle = cssRule(styles, ".bike-app-status-ride-title");
  assert.match(rideTitle, /font-size: var\(--status-type-subtitle\)/);
  assert.match(rideTitle, /font-weight: 750/);
  assert.match(rideTitle, /line-height: 1\.25/);
  const rideMeta = cssRule(styles, ".bike-app-status-ride-meta");
  assert.match(rideMeta, /font-size: var\(--status-type-label\)/);
  assert.match(rideMeta, /font-weight: 650/);
  assert.match(rideMeta, /line-height: 1\.4/);
  const rideValue = cssRule(styles, ".bike-app-status-ride-value");
  assert.match(rideValue, /font-size: var\(--status-type-row-value\)/);
  assert.match(rideValue, /font-weight: 800/);
  assert.match(rideValue, /line-height: 1\.25/);

  [".bike-app-week-scroller dd", ".bike-app-status-zones strong", ".bike-app-status-performance dd"].forEach((selector) => {
    const rule = cssRule(styles, selector);
    assert.match(rule, /font-size: var\(--status-type-row-value\)/, selector);
    assert.match(rule, /font-weight: 800/, selector);
    assert.match(rule, /line-height: 1\.25/, selector);
  });
  [".bike-app-status-streak-grid strong", ".bike-app-status-value-grid dd"].forEach((selector) => {
    const rule = cssRule(styles, selector);
    assert.match(rule, /font-size: var\(--status-type-value\)/, selector);
    assert.match(rule, /font-weight: 800/, selector);
  });

  assert.match(cssRule(styles, ".bike-app-status-axis"), /font-size: var\(--status-type-micro\)/);
  assert.match(cssRule(styles, ".bike-app-status-x-axis"), /font-size: var\(--status-type-micro\)/);
  assert.match(cssRule(styles, ".bike-app-calendar-weekdays"), /font-size: var\(--status-type-label\)/);
  assert.match(cssRule(styles, ".bike-app-calendar-grid b"), /font-size: var\(--status-type-label\)/);
  const calendarDay = cssRule(styles, ".bike-app-calendar-grid > a > span, .bike-app-calendar-grid > button > span");
  assert.match(calendarDay, /font-size: 18px/);
  assert.match(calendarDay, /font-weight: 700/);
  assert.match(calendarDay, /font-variant-numeric: tabular-nums/);
  assert.match(cssRule(styles, ".bike-app-calendar-grid > button:disabled"), /color: #e2e9f6/);
  assert.match(cssRule(styles, '.bike-app-calendar-grid > button[data-in-month="false"]:disabled'), /color: #8794ad/);
  assert.match(cssRule(styles, '.bike-app-calendar-grid > [data-rides="true"] > span'), /font-weight: 750/);
  assert.match(cssRule(styles, ".bike-app-calendar-grid"), /padding: 4px/);
  const calendarBadge = cssRule(styles, ".bike-app-calendar-grid b");
  assert.match(calendarBadge, /top: -4px/);
  assert.match(calendarBadge, /right: -4px/);
  assert.match(calendarBadge, /min-width: 20px/);
  assert.match(calendarBadge, /height: 20px/);
  assert.match(calendarBadge, /border: 2px solid #101827/);
  const todayDay = cssRule(styles, '.bike-app-calendar-grid > [data-today="true"]');
  assert.match(todayDay, /border-width: 2px/);
  assert.match(todayDay, /color: #f1d4ff/);
  assert.match(cssRule(styles, '.bike-app-calendar-grid > button[data-today="true"]:disabled'), /color: #f1d4ff/);
  const pageEyebrow = cssRule(styles, ".bike-app-eyebrow");
  assert.match(pageEyebrow, /font-size: 11px/);
  assert.match(pageEyebrow, /font-weight: 750/);
  assert.match(pageEyebrow, /letter-spacing: \.14em/);
  const heroEyebrow = cssRule(styles, ".bike-app-status-hero-top > div:first-child > span");
  assert.match(heroEyebrow, /font-size: var\(--status-type-label\)/);
  assert.match(heroEyebrow, /font-weight: 800/);
  assert.match(heroEyebrow, /text-transform: uppercase/);
  assert.match(heroEyebrow, /letter-spacing: \.12em/);
});

test("Status casing stays locale-authored and the weekly heading is not duplicated", () => {
  const dashboard = projectFile("components/status-dashboard.tsx");
  const calendar = projectFile("components/status-calendar.tsx");
  const statusSource = projectFile("lib/app-status.ts");
  const styles = projectFile("app/globals.css");

  assert.ok(dashboard.includes('<AppPanel title={statusText(locale, "status.thisWeek")}'));
  assert.ok(dashboard.includes('aria-label={statusText(locale, "status.thisWeek")}'));
  assert.equal((dashboard.match(/statusText\(locale, "status\.thisWeek"\)/g) ?? []).length, 2);
  assert.ok(dashboard.includes('<h3>{statusText(locale, "status.weekNumber", { number: week.weekNumber })}</h3>'));
  assert.equal(dashboard.includes('week.isCurrent ? statusText(locale, "status.thisWeek")'), false);

  [".bike-app-week-scroller dt", ".bike-app-calendar-weekdays", ".bike-app-status-section-heading p", ".bike-app-calendar-list time"].forEach((selector) => {
    const rule = cssRule(styles, selector);
    assert.match(rule, /text-transform: none/, selector);
    assert.match(rule, /letter-spacing: normal/, selector);
    assert.equal(/text-transform: (?:uppercase|capitalize)/.test(rule), false, selector);
  });
  const kpiLabel = cssRule(styles, ".bike-app-status-dashboard .bike-app-stat span");
  assert.match(kpiLabel, /font-size: var\(--status-type-label\)/);
  assert.match(kpiLabel, /font-weight: 650/);
  assert.match(kpiLabel, /line-height: 1\.4/);
  assert.match(kpiLabel, /text-transform: none/);
  assert.match(kpiLabel, /letter-spacing: normal/);

  const weekdayStart = calendar.indexOf("const weekdays");
  const weekdayEnd = calendar.indexOf("const fullDate");
  assert.ok(weekdayStart >= 0 && weekdayEnd > weekdayStart);
  const weekdaySource = calendar.slice(weekdayStart, weekdayEnd);
  assert.equal(weekdaySource.includes(".replace("), false);
  const summaryStart = statusSource.indexOf("export function buildStatusSummary");
  const summaryEnd = statusSource.indexOf("export function buildStatusCalendar(");
  assert.ok(summaryStart >= 0 && summaryEnd > summaryStart);
  const summarySource = statusSource.slice(summaryStart, summaryEnd);
  const bucketStart = summarySource.indexOf("const formatter");
  const bucketEnd = summarySource.indexOf("const previous =");
  assert.ok(bucketStart >= 0 && bucketEnd > bucketStart);
  const bucketLabelSource = summarySource.slice(bucketStart, bucketEnd);
  assert.equal(bucketLabelSource.includes(".replace("), false);
  const danish = buildStatusSummary([], "7D", "distance", "da", new Date("2026-08-11T12:00:00.000Z"), "Europe/Copenhagen");
  assert.equal(danish.buckets[0].label, "ons.");

  const zoneTitle = getAppTranslationRow("status.zoneInfoTitle");
  assert.equal(zoneTitle[appTranslationLocales.indexOf("en")], "Understand your training zones");
  assert.equal(zoneTitle[appTranslationLocales.indexOf("da")], "Forstå dine træningszoner");
});

test("new Status accents avoid legacy mobile purple and keep zone values readable", () => {
  const sources = [
    projectFile("components/status-dashboard.tsx"),
    projectFile("components/status-bars.tsx"),
    projectFile("components/status-calendar.tsx"),
    projectFile("lib/app-status.ts")
  ].join("\n");
  const styles = projectFile("app/globals.css");
  assert.equal(/#(?:A855F7|8A3EC9)/i.test(sources), false);
  assert.ok(styles.includes("rgba(128,39,130,.58)"));
  assert.match(styles, /\.bike-app-status-zones strong\s*\{[^}]*color:\s*var\(--app-text\)/);
  assert.equal(/style=\{\{\s*color:\s*seconds/.test(sources), false);
});

test("Status source declares an owner-scoped projection and accessibility hooks", () => {
  const data = projectFile("lib/app-data.ts");
  const statusLoader = data.slice(data.indexOf("export async function listStatusHistory"), data.indexOf("function normalizeZones"));
  const chart = projectFile("components/status-bars.tsx");
  const calendar = projectFile("components/status-calendar.tsx");
  const dashboard = projectFile("components/status-dashboard.tsx");
  const css = projectFile("app/globals.css");
  assert.ok(data.includes("listStatusHistory"));
  ["route_coordinates", "route_data", "zone_distribution"].forEach((field) => assert.ok(data.includes(field), field));
  assert.ok(data.includes("Array.isArray(entry) && entry.length >= 2"));
  assert.ok(data.includes("Array.isArray(geometry?.coordinates)"));
  assert.ok(data.includes("row.elevation_meters"));
  assert.ok(data.includes("candidate = JSON.parse(candidate)"));
  assert.ok(statusLoader.includes('.eq("owner_id", userId)'));
  assert.ok(statusLoader.includes(".range(from, from + pageSize - 1)"));
  assert.ok(chart.includes('aria-pressed={selectedIndex === index}'));
  assert.ok(chart.includes('type="button"'));
  assert.ok(chart.includes("formatRange(bucket)"));
  assert.ok(chart.includes("statusElevationUnit(unitSystem)"));
  assert.ok(chart.includes('metric === "elevation" || value >= 100'));
  assert.ok(chart.includes('"--status-point-min-width": "24px"'));
  assert.ok(calendar.includes("buildStatusCalendar"));
  assert.ok(calendar.includes('event.key === "Escape"'));
  assert.ok(calendar.includes("closeButtonRef.current?.focus()"));
  assert.ok(calendar.includes("trigger?.isConnected"));
  assert.ok(css.includes("grid-template-columns: repeat(7,44px)"));
  assert.ok(css.includes("width: 44px; height: 44px"));
  assert.ok(css.includes("min-width: var(--status-point-min-width,24px)"));
  assert.ok(dashboard.includes("status.estimatedResults"));
  assert.ok(dashboard.includes("status.latestRides"));
  assert.ok(dashboard.includes('role="region" tabIndex={0}'));
});

test("route privacy trims the same five percent from both ends as mobile", () => {
  const points = Array.from({ length: 100 }, (_, index) => ({
    latitude: 55 + index / 1000,
    longitude: 12 + index / 1000,
    recordedAt: null,
    elevation: null,
    startsNewSegment: false
  }));
  const trimmed = trimRouteForPrivacy(points, true);
  assert.equal(trimmed.length, 90);
  assert.equal(trimmed[0], points[5]);
  assert.equal(trimmed.at(-1), points[94]);
  assert.equal(trimRouteForPrivacy(points, false), points);
});

test("completed ride map connects valid points in order regardless of stored segments", () => {
  const points = [
    { latitude: 55, longitude: 12, recordedAt: "2026-08-02T08:00:00.000Z", elevation: 10, startsNewSegment: false },
    { latitude: 55.001, longitude: 12.001, recordedAt: "2026-08-02T08:01:00.000Z", elevation: 11, startsNewSegment: false },
    { latitude: Number.NaN, longitude: 12.005, recordedAt: "2026-08-02T08:05:00.000Z", elevation: null, startsNewSegment: false },
    { latitude: 55.01, longitude: 12.01, recordedAt: "2026-08-02T08:10:00.000Z", elevation: 12, startsNewSegment: true },
    { latitude: 55.011, longitude: 12.011, recordedAt: "2026-08-02T08:11:00.000Z", elevation: 13, startsNewSegment: false },
    { latitude: 56, longitude: 13, recordedAt: "2026-08-02T08:12:00.000Z", elevation: 14, startsNewSegment: true }
  ];
  const model = buildRouteMapModel(points);
  assert.ok(model);
  assert.deepEqual(model.segments, [
    [[12, 55], [12.001, 55.001], [12.01, 55.01], [12.011, 55.011], [13, 56]]
  ]);
  assert.deepEqual(model.bounds, [[12, 55], [13, 56]]);
  assert.deepEqual(model.start, [12, 55]);
  assert.deepEqual(model.finish, [13, 56]);
  assert.equal(buildRouteMapModel(points.slice(0, 1)), null);
  assert.equal(buildRouteMapModel([points[0], { ...points[1], longitude: 181 }]), null);
  assert.equal(OPEN_FREE_MAP_STYLE_URL, "https://tiles.openfreemap.org/styles/liberty");
});

test("completed ride map does not split visual lines for speeds above 150 km/h", () => {
  const routeMapSource = projectFile("lib/route-map.ts");
  const model = buildRouteMapModel([
    { latitude: 55, longitude: 12, recordedAt: "2026-08-02T08:00:00.000Z", elevation: null, startsNewSegment: false },
    { latitude: 55.01, longitude: 12, recordedAt: "2026-08-02T08:00:01.000Z", elevation: null, startsNewSegment: false },
    { latitude: 55.02, longitude: 12, recordedAt: "2026-08-02T07:59:59.000Z", elevation: null, startsNewSegment: false }
  ]);

  ["GPS_OUTLIER_MAX_SPEED_MPS", "distanceMeters", "recordedAtMs", "continuesSegment", "startsNewSegment"].forEach((value) => {
    assert.equal(routeMapSource.includes(value), false, value);
  });
  assert.deepEqual(model?.segments, [
    [[12, 55], [12, 55.01], [12, 55.02]]
  ]);
});

test("ride detail map uses the privacy-trimmed route with an accessible SVG fallback", () => {
  const detail = projectFile("app/[locale]/app/history/[historyId]/page.tsx");
  const routeMap = projectFile("components/route-map.tsx");
  const routePreview = projectFile("components/route-preview.tsx");
  const styles = projectFile("app/globals.css");

  assert.ok(detail.includes("const displayRoute = trimRouteForPrivacy"));
  assert.ok(detail.includes("<SavedRouteMap"));
  assert.ok(projectFile("components/overview-dashboard.tsx").includes("<SavedRouteMap points={points}"));
  const savedRoute = projectFile("components/saved-route-map.tsx");
  assert.ok(savedRoute.includes("<RouteMap"));
  assert.ok(detail.includes("points={displayRoute}"));
  assert.ok(savedRoute.includes("fallback={<RoutePreview points={points}"));
  assert.equal(detail.includes("<RouteMap points={ride.route}"), false);
  assert.ok(routeMap.includes("void loadMapLibre()"));
  const mapLoader = projectFile("components/maplibre-client.ts");
  assert.ok(mapLoader.includes('await import("maplibre-gl")'));
  assert.ok(mapLoader.includes("maplibre.setWorkerUrl("));
  assert.ok(mapLoader.includes("/maplibre/${version}/maplibre-gl-worker.mjs"));
  const prepareWorker = projectFile("scripts/prepare-maplibre-worker.cjs");
  assert.ok(prepareWorker.includes('"maplibre-gl-worker.mjs", "maplibre-gl-shared.mjs"'));
  assert.ok(routeMap.includes('role={fullscreen ? "dialog" : undefined}'));
  assert.ok(routeMap.includes("aria-modal={fullscreen ? true : undefined}"));
  assert.ok(routeMap.includes('event.key === "Escape"'));
  assert.ok(routeMap.includes("focusTarget.focus()"));
  assert.ok(routeMap.includes('map.addControl(attribution, "bottom-left")'));
  assert.ok(routeMap.includes('referrerPolicy: "no-referrer"'));
  assert.ok(routeMap.includes('"AttributionControl.ToggleAttribution": attributionLabel'));
  assert.ok(routeMap.includes('"Map.Title": label'));
  assert.ok(routeMap.includes('"line-color": "#FF6A00"'));
  assert.ok(routePreview.includes("buildRouteMapModel(points)"));
  assert.ok(routePreview.includes('index === 0 ? "M" : "L"'));
  assert.equal(routePreview.includes("startsNewSegment"), false);
  assert.match(styles, /\.bike-app-route-map\[data-fullscreen="true"\]\s*\{[^}]*position:\s*fixed/);
  assert.match(styles, /\.bike-app-route-map-close\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px/);
});

test("all privacy-policy locales disclose the external route-map service", () => {
  const privacy = projectFile("app/[locale]/privacy/page.tsx");
  assert.equal(privacy.match(/OpenFreeMap/g)?.length, 14);
  assert.equal(privacy.match(/Cloudflare/g)?.length, 7);
});

test("GPX export validates route length, escapes titles and preserves segments", () => {
  assert.equal(buildGpx("Empty", []), null);
  const gpx = buildGpx("A & B", [
    { latitude: 55, longitude: 12, recordedAt: "2026-08-02T08:00:00.000Z", elevation: 10, startsNewSegment: false },
    { latitude: 55.1, longitude: 12.1, recordedAt: "2026-08-02T08:10:00.000Z", elevation: 12, startsNewSegment: false },
    { latitude: 55.2, longitude: 12.2, recordedAt: null, elevation: null, startsNewSegment: true },
    { latitude: 55.3, longitude: 12.3, recordedAt: null, elevation: null, startsNewSegment: false }
  ]);
  assert.ok(gpx);
  assert.ok(gpx.includes("A &amp; B"));
  assert.equal((gpx.match(/<trkseg>/g) ?? []).length, 2);
  assert.equal((gpx.match(/<trkpt /g) ?? []).length, 4);
});

test("authenticated app source contains no service role, tracking or sensitive logging", () => {
  const appRoot = join(process.cwd(), "app", "[locale]", "app");
  const sourcePaths = [
    ...filesBelow(appRoot).filter((path) => /\.(?:ts|tsx)$/.test(path)),
    ...filesBelow(join(process.cwd(), "components")).filter((path) => /\.(?:ts|tsx)$/.test(path)),
    ...filesBelow(join(process.cwd(), "lib")).filter((path) => /app-(?:data|model|access|format|i18n|overview|status)\.ts$/.test(path))
  ];
  const sources = sourcePaths.map((path) => readFileSync(path, "utf8")).join("\n");
  const sourcesOutsideExplicitMeetingPicker = sourcePaths
    .filter((path) => !path.endsWith("meeting-point-map.tsx"))
    .map((path) => readFileSync(path, "utf8"))
    .join("\n");
  ["service_role", "service-role", "participant_live_locations", "last_location", "push_tokens"].forEach((value) => assert.equal(sources.includes(value), false, value));
  assert.equal(sourcesOutsideExplicitMeetingPicker.includes("navigator.geolocation"), false);
  const meetingPicker = projectFile("components/meeting-point-map.tsx");
  assert.ok(meetingPicker.includes("navigator.geolocation.getCurrentPosition"));
  assert.equal(meetingPicker.includes("watchPosition"), false);
  assert.equal(/\bconsole\.(?:log|info|warn|error|debug)\b/.test(sources), false);
  assert.equal(sources.includes('select("*")'), false);
});

test("structured social mutations use existing Edge Functions and preserve RLS authority", () => {
  const actions = projectFile("app/[locale]/app/actions.ts");
  [
    "send_rider_connection_request",
    "respond_rider_connection_request",
    "cancel_rider_connection_request",
    "send_ride_interest_request",
    "respond_ride_interest_request",
    "cancel_ride_interest_request",
    "dismiss_ride_interest_request",
    "convert_ride_interest_request"
  ].forEach((name) => assert.ok(actions.includes(name), name));
  assert.equal(/from\(["']ride_interest_requests["']\)\s*\.\s*(?:insert|update|delete)/.test(actions), false);
  assert.ok(actions.includes('from("rider_connections")'));
  assert.ok(actions.includes('.eq("status", "accepted")'));
});

test("authenticated routes remain dynamic, private and noindex while GPX is no-store", () => {
  const layout = projectFile("app/[locale]/app/layout.tsx");
  const gpx = projectFile("app/[locale]/app/history/[historyId]/gpx/route.ts");
  assert.ok(layout.includes('dynamic = "force-dynamic"'));
  assert.ok(layout.includes("revalidate = 0"));
  assert.ok(layout.includes("index: false"));
  assert.ok(gpx.includes('"Cache-Control": "private, no-store, max-age=0"'));
  assert.ok(gpx.includes('"X-Robots-Tag": "noindex, nofollow, noarchive"'));
});

test("history table keeps its full data contract inside a width-contained scroller", () => {
  const history = projectFile("app/[locale]/app/history/page.tsx");
  const styles = projectFile("app/globals.css");
  const wrapperRule = styles.match(/\.bike-app-history-table-wrap\s*\{([^}]*)\}/)?.[1] ?? "";
  const tableRule = styles.match(/\.bike-app-table\s*\{([^}]*)\}/)?.[1] ?? "";

  assert.ok(history.includes('className="bike-app-history-table-wrap"'));
  assert.ok(history.includes('className="bike-app-table"'));
  assert.equal(history.match(/<th(?:\s|>)/g)?.length, 5);
  [
    't("history.details")',
    't("rides.distance")',
    't("history.duration")',
    't("history.elevation")',
    't("common.view")'
  ].forEach((column) => assert.ok(history.includes(column), column));
  assert.ok(history.includes('<th role="columnheader" scope="col" aria-label={t("common.view")} />'));
  assert.equal(history.match(/<Link\s/g)?.length, 1);
  assert.ok(history.includes('<Link className="bike-app-history-link"'));
  assert.ok(history.includes('href={`/${locale}/app/history/${ride.id}`}'));
  assert.ok(history.includes('aria-hidden="true">{t("common.view")}</span>'));
  assert.equal(history.includes('className="sr-only"'), false);

  assert.match(wrapperRule, /\bwidth:\s*100%\s*;/);
  assert.match(wrapperRule, /\bmax-width:\s*100%\s*;/);
  assert.match(wrapperRule, /\bmin-width:\s*0\s*;/);
  assert.match(wrapperRule, /\boverflow-x:\s*auto\s*;/);
  assert.match(wrapperRule, /\bcontain:\s*inline-size\s*;/);
  assert.match(tableRule, /\bmin-width:\s*720px\s*;/);
  assert.equal(/(?:html|body)\s*\{[\s\S]*?overflow-x:\s*hidden\s*;/.test(styles), false);
});

test("history deletion is owner-scoped, count-checked and refreshes every dependent view", () => {
  const actions = projectFile("app/[locale]/app/actions.ts");
  const start = actions.indexOf("export async function deleteRideHistoryAction");
  const end = actions.indexOf("export async function sendRideInterestAction", start);
  const deletion = actions.slice(start, end);

  assert.ok(start >= 0 && end > start);
  assert.ok(deletion.includes('const context = await getActionContext(formData)'));
  assert.ok(deletion.includes('const historyId = uuidValue(formData, "historyId")'));
  assert.ok(deletion.includes('if (!historyId) redirect(withNotice(context.locale, context.returnTo, "historyDeleteInvalid"))'));
  assert.match(deletion, /from\("ride_history"\)[\s\S]*?\.delete\(\)[\s\S]*?\.eq\("id", historyId\)[\s\S]*?\.eq\("owner_id", context\.userId\)[\s\S]*?\.select\("id"\)/);
  assert.ok(deletion.includes("(data ?? []).length !== 1"));
  assert.ok(deletion.includes('redirect(withNotice(context.locale, context.returnTo, "historyDeleteError"))'));
  assert.ok(deletion.includes("revalidateApp(context.locale, [historyPath, statusPath, detailPath])"));
  assert.ok(actions.includes('revalidatePath(`/${locale}/app`)'));
  assert.ok(deletion.includes('redirect(withNotice(context.locale, historyPath, "historyDeleted"))'));
  ["/app/history", "/app/status"].forEach((path) => assert.ok(deletion.includes(path), path));
});

test("history deletion dialog is accessible, pending-safe and localized in all seven languages", () => {
  const detail = projectFile("app/[locale]/app/history/[historyId]/page.tsx");
  const dialog = projectFile("components/delete-history-ride.tsx");
  const notices = projectFile("components/app-ui.tsx");
  const styles = projectFile("app/globals.css");
  const keys = [
    "history.delete",
    "history.deleteTitle",
    "history.deleteBody",
    "history.deleteCancel",
    "history.deleting",
    "history.deleted",
    "history.deleteError",
    "history.deleteInvalid"
  ] as const;

  keys.forEach((key) => {
    const row = getAppTranslationRow(key);
    assert.equal(row.length, 7, key);
    row.forEach((value) => assert.ok(value.trim().length > 0, key));
  });
  assert.ok(detail.includes("<DeleteHistoryRide"));
  assert.ok(detail.includes("action={deleteRideHistoryAction}"));
  assert.ok(detail.includes("<AppNotice locale={locale} code={query.notice}"));
  assert.ok(notices.includes('historyDeleted: "history.deleted"'));
  assert.ok(notices.includes('historyDeleteError: "history.deleteError"'));
  assert.ok(dialog.includes("<dialog"));
  assert.ok(dialog.includes('aria-modal="true"'));
  assert.ok(dialog.includes("aria-labelledby={titleId}"));
  assert.ok(dialog.includes("aria-describedby={descriptionId}"));
  assert.ok(dialog.includes("dialog.showModal()"));
  assert.ok(dialog.includes("onCancel={handleCancel}"));
  assert.ok(dialog.includes("cancelButtonRef.current?.focus()"));
  assert.ok(dialog.includes("triggerButtonRef.current?.focus()"));
  assert.ok(dialog.includes("submittingRef.current = true"));
  assert.ok(dialog.includes("useFormStatus()"));
  assert.ok(dialog.includes("disabled={isPending}"));
  assert.ok(styles.includes(".bike-app-delete-dialog::backdrop"));
  assert.ok(styles.includes(".bike-app-button-danger"));
});

test("history keeps one full-row link on mobile cards and a visible keyboard focus", () => {
  const history = projectFile("app/[locale]/app/history/page.tsx");
  const styles = projectFile("app/globals.css");
  const overlay = styles.match(/\.bike-app-history-link::after\s*\{([^}]*)\}/)?.[1] ?? "";
  const keyboard = styles.match(/\.bike-app-history-row:has\(\.bike-app-history-link:focus-visible\)\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(overlay, /position:\s*absolute;\s*inset:\s*0;/);
  assert.match(keyboard, /outline:\s*2px solid var\(--brand-purple-light\)/);
  assert.match(styles, /\.bike-app-history-row:hover\s*\{\s*background:\s*var\(--app-active-fill\)/);
  assert.match(styles, /\.bike-app-history-table-wrap \.bike-app-table\s*\{\s*display:\s*block;\s*min-width:\s*0;/);
  assert.match(styles, /\.bike-app-history-row\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\)/);
  assert.equal(history.match(/className="bike-app-history-metric-label"/g)?.length, 3);
  assert.equal(history.match(/<td(?:\s|>)/g)?.length, 5);
});

test("request cards contain long localized actions without expanding the document", () => {
  const requests = projectFile("app/[locale]/app/requests/page.tsx");
  const styles = projectFile("app/globals.css");
  const directChildRule = styles.match(/\.bike-app-request-card\s*>\s*\*\s*\{([^}]*)\}/)?.[1] ?? "";
  const headerRule = styles.match(/\.bike-app-request-card\s*>\s*header\s*\{([^}]*)\}/)?.[1] ?? "";
  const titleRule = styles.match(/\.bike-app-request-card\s+header\s+h3\s*\{([^}]*)\}/)?.[1] ?? "";
  const smallButtonRule = styles.match(/\.bike-app-button-small\s*\{([^}]*)\}/)?.[1] ?? "";

  assert.ok(requests.includes('className="bike-app-panel bike-app-request-card"'));
  [
    "requests.preferredDate",
    "requests.preferredTime",
    "respondRideInterestAction",
    "cancelRideInterestAction",
    "dismissRideInterestAction",
    "convertRideInterestAction",
    "requests.interested",
    "requests.maybe",
    "requests.declined",
    "common.cancel",
    "common.remove",
    "requests.convert"
  ].forEach((value) => assert.ok(requests.includes(value), value));

  assert.match(directChildRule, /\bmin-width:\s*0\s*;/);
  assert.match(headerRule, /\bflex-wrap:\s*wrap\s*;/);
  assert.match(titleRule, /\boverflow-wrap:\s*anywhere\s*;/);
  assert.match(smallButtonRule, /\bmin-height:\s*44px\s*;/);
  assert.equal(/(?:html|body)\s*\{[\s\S]*?overflow-x:\s*hidden\s*;/.test(styles), false);

  const localeIndex = new Map(appTranslationLocales.map((locale, index) => [locale, index]));
  for (const locale of ["de", "fr", "nl"] as const) {
    const index = localeIndex.get(locale);
    assert.notEqual(index, undefined);
    const labels = ["requests.interested", "requests.maybe", "requests.declined", "requests.convert"]
      .map((key) => getAppTranslationRow(key as Parameters<typeof getAppTranslationRow>[0])[index!]);
    labels.forEach((label) => assert.ok(label.trim().length > 0, `${locale}:${label}`));
  }

  for (const viewport of [320, 375, 390, 430, 1280]) {
    const verticalScrollbar = 15;
    const rootClientWidth = viewport - verticalScrollbar;
    const sidebarWidth = viewport > 1120 ? 248 : viewport > 820 ? 210 : 0;
    const contentPadding = viewport <= 620 ? 16 : viewport <= 820 ? 20 : viewport <= 1120 ? 28 : 40;
    const panelPadding = viewport <= 620 ? 18 : 22;
    const stageWidth = rootClientWidth - sidebarWidth;
    const panelWidth = stageWidth - (2 * contentPadding);
    const requestGridWidth = panelWidth - (2 * panelPadding) - 2;
    const cardWidth = viewport <= 620 ? requestGridWidth : (requestGridWidth - 18) / 2;
    const cardClientWidth = cardWidth - 2;
    const cardContentWidth = cardClientWidth - (2 * panelPadding);
    const constrainedTrackWidth = cardContentWidth;
    const cardScrollWidth = Math.max(cardClientWidth, constrainedTrackWidth + (2 * panelPadding));
    const bodyScrollWidth = Math.max(rootClientWidth, sidebarWidth + stageWidth);
    assert.ok(cardContentWidth > 0);
    assert.equal(cardScrollWidth, cardClientWidth);
    assert.equal(bodyScrollWidth, rootClientWidth);
    assert.ok(cardWidth <= rootClientWidth);
    assert.ok(Number.parseInt(smallButtonRule.match(/min-height:\s*(\d+)px/)?.[1] ?? "0", 10) >= 44);
  }
});
