import Image from "next/image";
import Link from "next/link";

import { AppPanel } from "@/components/app-ui";
import { OverviewEncouragement } from "@/components/overview-coach";
import { OverviewDate } from "@/components/overview-date";
import { SavedRouteMap } from "@/components/saved-route-map";
import { formatDistance, formatNumber } from "@/lib/app-format";
import { getAppDictionary } from "@/lib/app-i18n";
import type { RideHistorySummary, RoutePoint, UnitSystem } from "@/lib/app-model";
import type { OverviewClubUpdate, OverviewRide } from "@/lib/app-overview";
import { contentBase } from "@/lib/clubs/content-contract";
import { galleryImageUrl } from "@/lib/clubs/gallery-contract";
import { clubRideHref } from "@/lib/clubs/ride-contract";
import type { Locale } from "@/lib/locales";
import type { OverviewCoachMessage } from "@/lib/overview-coach";
import { formatStatusDurationCompact } from "@/lib/status-format";

const unavailable = "overview.sectionUnavailable";

export function OverviewReplies({ locale, invites, interest }: { locale: Locale; invites: number; interest: number }) {
  if (!invites && !interest) return null;
  const t = getAppDictionary(locale);
  const links = [
    { count: invites, label: t("overview.invitations"), href: `/${locale}/app/requests?view=invites` },
    { count: interest, label: t("overview.interest"), href: `/${locale}/app/requests?view=interest` }
  ];
  return (
    <section className="bike-app-overview-replies" aria-labelledby="overview-replies">
      <h3 id="overview-replies">{t("overview.needsReply")}</h3>
      <ul>
        {links.filter(link => link.count > 0).map(link => (
          <li key={link.href}><Link className="bike-app-button bike-app-button-secondary" href={link.href}>
            <strong>{formatNumber(locale, link.count, 0)}</strong> {link.label}
          </Link></li>
        ))}
      </ul>
    </section>
  );
}

function rideHref(locale: Locale, ride: OverviewRide) {
  return ride.clubId ? clubRideHref(locale, ride.clubId, ride.id) : `/${locale}/app/rides/${ride.id}`;
}

function UpcomingRideList({ rides, locale, units }: { rides: OverviewRide[]; locale: Locale; units: UnitSystem }) {
  return (
    <ul className="bike-app-overview-list">
      {rides.map(ride => (
        <li key={ride.id}>
          <Link className="bike-app-overview-row" href={rideHref(locale, ride)} prefetch={false}>
            <strong>{ride.title}</strong>
            <span className="bike-app-overview-meta">
              {ride.hostName ? <span>{ride.hostName}</span> : null}
              {ride.clubName ? <span>{ride.clubName}</span> : null}
              <OverviewDate locale={locale} value={ride.startTime} showTime />
              {ride.distanceKm != null ? <span>{formatDistance(locale, ride.distanceKm, units)}</span> : null}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function OverviewNextRide({ ride, meeting, suggestions, connected, locale, units, failed }: {
  ride: OverviewRide | null;
  meeting: string | null;
  suggestions: OverviewRide[];
  connected: OverviewRide[];
  locale: Locale;
  units: UnitSystem;
  failed: boolean;
}) {
  const t = getAppDictionary(locale);
  const href = `/${locale}/app/rides`;
  return (
    <AppPanel title={t("overview.yourNextRide")} className="bike-app-overview-next"
      action={<Link href={href}>{t("overview.findRide")}</Link>}>
      {ride ? (
        <div className="bike-app-overview-feature">
          <div className="bike-app-overview-meta">
            <OverviewDate locale={locale} value={ride.startTime} showTime />
            {ride.clubName ? <span>{ride.clubName}</span> : null}
          </div>
          <h3>{ride.title}</h3>
          <dl className="bike-app-overview-stats">
            <div><dt>{t("rides.meeting")}</dt><dd>{meeting ?? t("rides.meetingUnnamed")}</dd></div>
            {ride.distanceKm != null ? <div><dt>{t("rides.distance")}</dt><dd>{formatDistance(locale, ride.distanceKm, units)}</dd></div> : null}
          </dl>
          <Link className="bike-app-button bike-app-button-secondary" href={rideHref(locale, ride)} prefetch={false}>
            {t("overview.coach.plannedAction")}
          </Link>
        </div>
      ) : suggestions.length > 0 ? (
        <>
          <h3>{t("overview.joinRide")}</h3>
          <UpcomingRideList rides={suggestions} locale={locale} units={units} />
        </>
      ) : <p className="bike-app-muted">{t(failed ? unavailable : "overview.noPlannedRide")}</p>}
      <section className="bike-app-overview-connected">
        {connected.length ? (
          <>
            <h3>{t("overview.connectedRides")}</h3>
            <UpcomingRideList rides={connected.slice(0, 2)} locale={locale} units={units} />
          </>
        ) : null}
        <Link href={`/${locale}/app/riders?view=connected`}>{t("overview.connections")}</Link>
      </section>
    </AppPanel>
  );
}

export function OverviewClubNews({ updates, hasClubs, failed, locale }: {
  updates: OverviewClubUpdate[];
  hasClubs: boolean;
  failed: boolean;
  locale: Locale;
}) {
  const t = getAppDictionary(locale);
  const app = `/${locale}/app`;
  const hasContent = hasClubs || updates.length > 0;
  const clubHref = hasContent ? `${app}/clubs/mine` : `${app}/clubs/all`;
  const labels = { post: t("overview.clubPost"), photo: t("overview.clubPhoto"), ride: t("overview.clubRide") };
  return (
    <AppPanel title={t("overview.clubNews")} className="bike-app-overview-club-news" action={
      <Link href={clubHref}>{t(hasContent ? "clubs.mine" : "overview.browseClubs")}</Link>
    }>
      {updates.length > 0 ? (
        <ul className="bike-app-overview-list">
          {updates.map(item => {
            const href = item.kind === "ride" ? clubRideHref(locale, item.clubId, item.id)
              : item.kind === "post" ? `${contentBase(locale, item.clubId)}/${item.id}`
                : `${app}/clubs/${item.clubId}/gallery`;
            return (
              <li key={`${item.kind}-${item.id}`}>
                <Link className="bike-app-overview-row bike-app-overview-news" href={href} prefetch={false}>
                  {item.kind === "photo" ? <Image className="bike-app-overview-thumb"
                    src={galleryImageUrl(item.clubId, item.id, "thumbnail")} unoptimized alt="" width={60} height={60} /> : null}
                  <div className="bike-app-overview-news-copy">
                    <div className="bike-app-overview-meta">
                      <span>{item.clubName}</span><span>{labels[item.kind]}</span>
                      <OverviewDate locale={locale} value={item.createdAt} />
                    </div>
                    <strong>{item.text || labels[item.kind]}</strong>
                    {item.kind === "ride" ? <div className="bike-app-overview-meta">
                      <OverviewDate locale={locale} value={item.startsAt} showTime />
                    </div> : null}
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : <p className="bike-app-muted">{t(failed ? unavailable : "overview.noClubNews")}</p>}
    </AppPanel>
  );
}

export function OverviewLatestRide({ ride, points, insight, locale, units }: {
  ride: RideHistorySummary | null;
  points: RoutePoint[];
  insight: OverviewCoachMessage | null;
  locale: Locale;
  units: UnitSystem;
}) {
  const t = getAppDictionary(locale);
  const app = `/${locale}/app`;
  return (
    <AppPanel title={t("overview.latestRide")} className="bike-app-overview-latest"
      action={<Link href={`${app}/history?view=recent`}>{t("history.title")}</Link>}>
      {ride ? (
        <div className="bike-app-overview-feature">
          <div className="bike-app-overview-meta"><OverviewDate locale={locale} value={ride.startedAt} /></div>
          <h3>{ride.title}</h3>
          {points.length > 1 ? <SavedRouteMap points={points} locale={locale} /> : null}
          <dl className="bike-app-overview-stats">
            <div><dt>{t("rides.distance")}</dt><dd>{formatDistance(locale, ride.distanceKm, units)}</dd></div>
            <div>
              <dt>{t("history.duration")}</dt>
              <dd>{ride.durationMinutes != null ? formatStatusDurationCompact(locale, ride.durationMinutes) : "—"}</dd>
            </div>
          </dl>
          {insight ? (
            <div className="bike-app-overview-insight">
              <h4>{insight.title}</h4>
              <p>{insight.detail}</p>
              <OverviewEncouragement message={insight} locale={locale} />
            </div>
          ) : null}
          <Link className="bike-app-button bike-app-button-secondary" href={`${app}/history/${ride.id}`}>
            {t("overview.coach.longAction")}
          </Link>
        </div>
      ) : <p className="bike-app-muted">{t("overview.noLatestRide")}</p>}
    </AppPanel>
  );
}
