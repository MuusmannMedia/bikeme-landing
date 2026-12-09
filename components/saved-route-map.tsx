import { RouteMap } from "@/components/route-map";
import { RoutePreview } from "@/components/route-preview";
import { getAppDictionary } from "@/lib/app-i18n";
import type { RoutePoint } from "@/lib/app-model";
import type { Locale } from "@/lib/locales";

export function SavedRouteMap({ points, locale }: { points: RoutePoint[]; locale: Locale }) {
  const t = getAppDictionary(locale);
  const label = t("rides.route");

  return (
    <RouteMap
      points={points}
      label={label}
      fullscreenTitle={label}
      openFullscreenLabel={t("history.routeOpenFullscreen")}
      closeFullscreenLabel={t("common.close")}
      startLabel={t("history.routeStart")}
      finishLabel={t("history.routeFinish")}
      zoomInLabel={t("history.routeZoomIn")}
      zoomOutLabel={t("history.routeZoomOut")}
      attributionLabel={t("history.routeAttribution")}
      fallback={<RoutePreview points={points} label={label} />}
    />
  );
}
