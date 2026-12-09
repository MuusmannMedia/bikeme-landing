import { notFound } from "next/navigation";

import { AppNotice, AppPageHeader, AppPanel } from "@/components/app-ui";
import { OverviewActivity } from "@/components/overview-activity";
import { OverviewCoach } from "@/components/overview-coach";
import {
  OverviewClubNews, OverviewConnectedRides, OverviewLatestRide, OverviewNextRide, OverviewReplies
} from "@/components/overview-dashboard";
import { listConnections, listRideHistory, listRideInterest, listRideInvites, loadRideHistoryDetail, loadViewer } from "@/lib/app-data";
import { trimRouteForPrivacy } from "@/lib/app-format";
import { getAppDictionary } from "@/lib/app-i18n";
import {
  overviewRecentRideLimit,
  selectOverviewClubUpdates,
  selectOverviewRides,
  selectPendingReceivedInterest,
  selectPendingReceivedInvites
} from "@/lib/app-overview";
import { isLocale } from "@/lib/locales";
import { selectOverviewCoach } from "@/lib/overview-coach";
import { getOverviewMeetingPlace, listOverviewActivity, listOverviewRides, loadOverviewClubNews } from "@/lib/overview-data";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type ProtectedPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ notice?: string }>;
};

export default async function ProtectedPage({ params, searchParams }: ProtectedPageProps) {
  const { locale: localeParam } = await params;
  if (!isLocale(localeParam)) notFound();
  const locale = localeParam;
  const t = getAppDictionary(locale);
  const client = await createClient();
  const viewer = await loadViewer(client);
  const { userId } = viewer;
  const { unitSystem: units, hideStartEnd } = viewer.profile;
  const now = new Date();
  const [rides, connections, invites, interest, recent, activity, clubs] = await Promise.allSettled([
    listOverviewRides(client, userId, now),
    listConnections(client, userId),
    listRideInvites(client, userId),
    listRideInterest(client, userId),
    viewer.access.hasPro ? listRideHistory(client, userId, overviewRecentRideLimit) : Promise.resolve([]),
    viewer.access.hasPro ? listOverviewActivity(client, userId, now) : Promise.resolve(null),
    loadOverviewClubNews(client)
  ]);
  const upcoming = rides.status === "fulfilled" ? rides.value : [];
  const history = recent.status === "fulfilled"
    ? recent.value.filter(ride => Date.parse(ride.startedAt) <= now.getTime()) : [];
  const latest = history[0];
  const { next, suggested, connected, clubUpdates } = selectOverviewRides(
    upcoming, connections.status === "fulfilled" ? connections.value : [], userId, now.getTime()
  );
  const [meeting, details] = await Promise.all([
    next ? getOverviewMeetingPlace(client, next).catch(() => null) : null,
    latest ? loadRideHistoryDetail(client, userId, latest.id).catch(() => null) : null
  ]);
  const latestPoints = trimRouteForPrivacy(details?.route ?? [], hideStartEnd);
  const coachInput = { locale, userId, history, units, now: now.getTime() };
  const coach = selectOverviewCoach({ ...coachInput, rides: next ? [next] : [] });
  const activityInsight = next ? selectOverviewCoach({ ...coachInput, rides: [] }) : null;
  const updates = selectOverviewClubUpdates([
    ...(clubs.status === "fulfilled" ? clubs.value.updates : []), ...clubUpdates
  ]);
  const clubLoadFailed = clubs.status === "rejected" || clubs.value.failed;
  const pendingInvites = selectPendingReceivedInvites(invites.status === "fulfilled" ? invites.value : []);
  const pendingInterest = selectPendingReceivedInterest(interest.status === "fulfilled" ? interest.value : []);
  const replyDataFailed = invites.status === "rejected" || interest.status === "rejected";
  const { notice } = await searchParams;

  return (
    <>
      <AppPageHeader title={t("overview.title")} intro={t("overview.intro")} />
      <AppNotice locale={locale} code={notice ?? (replyDataFailed || recent.status === "rejected" ? "data" : null)} />
      <OverviewCoach locale={locale} message={coach} />
      <OverviewReplies locale={locale} invites={pendingInvites.length} interest={pendingInterest.length} />
      <div className="bike-app-grid bike-app-overview-grid" data-columns="2">
        {activity.status === "fulfilled"
          ? <OverviewActivity rides={activity.value} now={now.toISOString()} locale={locale} units={units} />
          : <AppPanel title={t("overview.week")}><p className="bike-app-muted">{t("overview.sectionUnavailable")}</p></AppPanel>}
        <OverviewNextRide ride={next} meeting={meeting} suggestions={suggested} locale={locale} units={units}
          failed={rides.status === "rejected"} />
        <OverviewClubNews updates={updates} hasClubs={clubs.status === "fulfilled" && clubs.value.count > 0}
          failed={clubLoadFailed || rides.status === "rejected"} locale={locale} />
        {latest ? <OverviewLatestRide ride={latest} points={latestPoints} locale={locale} units={units}
          insight={activityInsight?.situation === "long" ? activityInsight : null} /> : null}
        <OverviewConnectedRides rides={connected} locale={locale} units={units}
          failed={rides.status === "rejected" || connections.status === "rejected"} />
      </div>
    </>
  );
}
