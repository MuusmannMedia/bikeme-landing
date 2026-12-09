"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";

import { AppPanel } from "@/components/app-ui";
import { formatNumber } from "@/lib/app-format";
import { getAppDictionary } from "@/lib/app-i18n";
import type { UnitSystem } from "@/lib/app-model";
import { buildOverviewActivity, type OverviewActivity as Activity } from "@/lib/app-overview";
import { statusFallbackTimeZone } from "@/lib/app-status";
import type { Locale } from "@/lib/locales";
import { formatStatusDistance, formatStatusDurationCompact, statusText } from "@/lib/status-format";

const subscribe = () => () => {};

export function OverviewActivity({ rides, now, locale, units }: {
  rides: Activity[] | null;
  now: string;
  locale: Locale;
  units: UnitSystem;
}) {
  const timeZone = useSyncExternalStore(subscribe,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || statusFallbackTimeZone,
    () => statusFallbackTimeZone
  );
  const t = getAppDictionary(locale);
  const app = `/${locale}/app`;
  const panel = {
    title: t("overview.week"),
    className: "bike-app-overview-activity",
    action: <Link href={`${app}/status`}>{t("overview.viewStatus")}</Link>
  };

  if (!rides) return <AppPanel {...panel}><p className="bike-app-muted">{t("overview.weekPro")}</p></AppPanel>;

  const { weeks, streak, longest } = buildOverviewActivity(rides, new Date(now), timeZone);
  const [current] = weeks;
  const max = Math.max(...weeks.map(week => week.distanceKm));
  const distance = (km: number) => formatStatusDistance(locale, km, units, "weekly");
  return (
    <AppPanel {...panel}>
      <dl className="bike-app-overview-stats">
        <div><dt>{t("status.metricDistance")}</dt><dd>{distance(current.distanceKm)}</dd></div>
        <div><dt>{t("status.duration")}</dt><dd>{formatStatusDurationCompact(locale, current.durationMinutes)}</dd></div>
        <div><dt>{t("status.rides")}</dt><dd>{formatNumber(locale, current.rideCount, 0)}</dd></div>
      </dl>
      {weeks.some(week => week.rideCount > 0) ? (
        <figure className="bike-app-overview-trend">
          <figcaption>{t("overview.weekTrend")}</figcaption>
          <ol className="bike-app-overview-bars">
            {[...weeks].reverse().map(week => (
              <li key={week.id} data-current={week === current}>
                <span className="bike-app-overview-bar" aria-hidden="true">
                  <span style={{ height: max > 0 ? `${week.distanceKm / max * 100}%` : 0 }} />
                </span>
                <span className="bike-app-overview-bar-value">{distance(week.distanceKm)}</span>
                <span>{statusText(locale, "status.weekNumber", { number: week.weekNumber })}</span>
              </li>
            ))}
          </ol>
        </figure>
      ) : <p className="bike-app-muted">{t("overview.noActivity")}</p>}
      {streak > 1 || longest ? (
        <section className="bike-app-overview-milestones">
          <h3>{t("overview.milestones")}</h3>
          <ul>
            {streak > 1 ? <li>{statusText(locale, "overview.activeWeeks", { count: streak })}</li> : null}
            {longest ? <li><Link href={`${app}/history/${longest.id}`}>
              {t("overview.oneMonthLongest")} · <strong>{distance(longest.distanceKm)}</strong>
            </Link></li> : null}
          </ul>
        </section>
      ) : null}
    </AppPanel>
  );
}
