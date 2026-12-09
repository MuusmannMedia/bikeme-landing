"use client";

import { useSyncExternalStore } from "react";

import { getLocaleTag } from "@/lib/app-format";
import { statusFallbackTimeZone } from "@/lib/app-status";
import type { Locale } from "@/lib/locales";

const subscribe = () => () => {};

export function OverviewDate({ locale, value, showTime = false }: { locale: Locale; value: string; showTime?: boolean }) {
  const timeZone = useSyncExternalStore(subscribe,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || statusFallbackTimeZone,
    () => statusFallbackTimeZone
  );
  if (!Number.isFinite(Date.parse(value))) return null;
  const formatted = new Intl.DateTimeFormat(getLocaleTag(locale), {
    dateStyle: "medium", timeStyle: showTime ? "short" : undefined, timeZone
  }).format(new Date(value));
  return <time dateTime={value}>{formatted}</time>;
}
