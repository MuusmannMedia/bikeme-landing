import { Suspense, type ReactNode } from "react";
import Link from "next/link";

import { OverviewDate } from "@/components/overview-date";
import type { Locale } from "@/lib/locales";
import { overviewAiEncouragement } from "@/lib/overview-ai";
import type { OverviewCoachMessage } from "@/lib/overview-coach";

async function Encouragement({ locale, situation, fallback }: {
  locale: Locale;
  situation: OverviewCoachMessage["situation"];
  fallback: string;
}) {
  return <p>{await overviewAiEncouragement(locale, situation) ?? fallback}</p>;
}

export function OverviewEncouragement({ locale, message }: { locale: Locale; message: OverviewCoachMessage }) {
  return (
    <Suspense fallback={<p>{message.encouragement}</p>}>
      <Encouragement locale={locale} situation={message.situation} fallback={message.encouragement} />
    </Suspense>
  );
}

export function OverviewCoach({ locale, message, children }: {
  locale: Locale;
  message: OverviewCoachMessage;
  children?: ReactNode;
}) {
  return (
    <section className="bike-app-panel bike-app-overview-coach" aria-labelledby="overview-coach-title">
      <div className="bike-app-overview-coach-copy">
        <h2 id="overview-coach-title">{message.title}</h2>
        {message.detail ? <p className="bike-app-overview-coach-detail">
          {message.detail}{message.plannedStart ? <> · <OverviewDate locale={locale} value={message.plannedStart} showTime /></> : null}
        </p> : null}
        <OverviewEncouragement locale={locale} message={message} />
      </div>
      <Link className="bike-app-button bike-app-overview-coach-action" href={message.href}>
        {message.situation === "break" || message.situation === "ready" ? <span aria-hidden="true">+</span> : null}
        {message.action}
      </Link>
      {children}
    </section>
  );
}
