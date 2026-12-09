"use client";

import { AppPanel } from "@/components/app-ui";
import { LazyMessagesBoundary, useFloatingMessages } from "@/components/messages/floating-messages";
import { getAppDictionary } from "@/lib/app-i18n";
import type { Locale } from "@/lib/locales";
import { messagesEntryPath } from "@/lib/messages/entry";

export function OverviewMessages({ userId, locale }: { userId: string; locale: Locale }) {
  const t = getAppDictionary(locale);
  const openConversation = useFloatingMessages();
  return (
    <AppPanel title={t("overview.recentConversations")} className="bike-app-overview-messages"
      action={<a href={messagesEntryPath(locale, { kind: "inbox" })}>{t("overview.allMessages")}</a>}>
      <LazyMessagesBoundary userId={userId} locale={locale} view={{ kind: "overview", openConversation }} />
    </AppPanel>
  );
}
