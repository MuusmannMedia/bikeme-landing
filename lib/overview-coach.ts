import { formatDistance, formatNumber } from "./app-format";
import { getAppDictionary } from "./app-i18n";
import type { RideHistorySummary, RideSummary, UnitSystem } from "./app-model";
import type { Locale } from "./locales";
import { clubRideHref } from "./clubs/ride-contract";
import { isUpcomingOverviewRide } from "./app-overview";

export type CoachSituation = "planned" | "long" | "break" | "ready";

export type OverviewCoachMessage = {
  situation: CoachSituation;
  title: string;
  detail?: string;
  plannedStart?: string;
  encouragement: string;
  href: string;
  action: string;
};

const dayMs = 86_400_000;

export function selectOverviewCoach({
  locale, userId, rides, history, units, now = Date.now()
}: {
  locale: Locale;
  userId: string;
  rides: readonly RideSummary[];
  history: readonly RideHistorySummary[];
  units: UnitSystem;
  now?: number;
}): OverviewCoachMessage {
  const t = getAppDictionary(locale);
  const app = `/${locale}/app`;
  const planned = rides.find(ride => isUpcomingOverviewRide(ride, now)
    && (ride.joined || ride.hostId === userId));

  if (planned) return {
    situation: "planned",
    title: t("overview.coach.plannedTitle"),
    detail: planned.title,
    plannedStart: planned.startTime,
    encouragement: t("overview.coach.plannedBody"),
    href: planned.clubId ? clubRideHref(locale, planned.clubId, planned.id) : `${app}/rides/${planned.id}`,
    action: t("overview.coach.plannedAction")
  };

  const latest = history[0];
  const elapsedDays = latest ? Math.floor((now - Date.parse(latest.startedAt)) / dayMs) : NaN;
  const priorDistances = history.slice(1).flatMap(ride => {
    const distance = ride.distanceKm;
    return distance != null && Number.isFinite(distance) && distance > 0 ? [distance] : [];
  }).sort((a, b) => a - b);
  const median = priorDistances.length >= 3
    ? (priorDistances[Math.floor((priorDistances.length - 1) / 2)] + priorDistances[Math.floor(priorDistances.length / 2)]) / 2
    : null;
  const distance = latest?.distanceKm;

  if (latest && elapsedDays >= 0 && elapsedDays < 4 && distance != null && Number.isFinite(distance)
    && median != null && distance >= median * 1.4 && distance >= median + 5) return {
    situation: "long",
    title: t("overview.coach.longTitle"),
    detail: t("overview.coach.longDetail").replace("{distance}", formatDistance(locale, distance, units))
      .replace("{typical}", formatDistance(locale, median, units)),
    encouragement: t("overview.coach.longBody"),
    href: `${app}/history/${latest.id}`,
    action: t("overview.coach.longAction")
  };

  if (elapsedDays >= 10) return {
    situation: "break",
    title: t("overview.coach.readyTitle"),
    detail: t("overview.coach.breakDetail").replace("{days}", formatNumber(locale, elapsedDays, 0)),
    encouragement: t("overview.coach.breakBody"),
    href: `${app}/rides/new`,
    action: t("rides.create")
  };

  return {
    situation: "ready",
    title: t("overview.coach.readyTitle"),
    encouragement: t("overview.coach.readyBody"),
    href: `${app}/rides/new`,
    action: t("rides.create")
  };
}
