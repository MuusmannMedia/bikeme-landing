"use client";

import { AppAvatar } from "@/components/app-avatar";
import { OverviewDate } from "@/components/overview-date";
import type { Locale } from "@/lib/locales";
import type { Conversation } from "@/lib/messages/contract";
import { messagesEntryPath } from "@/lib/messages/entry";
import { dmText } from "@/lib/messages/i18n";
import { messageText } from "@/lib/messages/web-i18n";

export function OverviewConversationList({ rows, unread, locale, openConversation }: {
  rows: Conversation[];
  unread: Readonly<Record<string, number>>;
  locale: Locale;
  openConversation?: (id: string) => void;
}) {
  if (!rows.length) return <p className="bike-app-muted">{dmText(locale, "empty")}</p>;

  return (
    <ul className="bike-app-overview-list">
      {rows.slice(0, 4).map(row => {
        const name = row.peer.display_name ?? dmText(locale, "deletedUser");
        const timestamp = row.last_message?.created_at ?? row.created_at;
        const count = unread[row.id] ?? 0;
        return (
          <li key={row.id}>
            <a className="bike-app-overview-row bike-app-overview-conversation" data-unread={count > 0}
              href={messagesEntryPath(locale, { kind: "conversation", id: row.id })}
              onClick={event => {
                if (!openConversation || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                event.preventDefault();
                openConversation(row.id);
              }}>
              <AppAvatar name={name} size="small" />
              <span className="bike-app-overview-conversation-copy">
                <strong>{name}</strong>
                <span>{row.last_message?.body || dmText(locale, "noMessages")}</span>
              </span>
              <span className="bike-app-overview-conversation-meta">
                <OverviewDate locale={locale} value={timestamp} />
                {count > 0 ? <span className="bike-message-badge" aria-label={messageText(locale, "unread").replace("{count}", String(count))}>
                  {count > 99 ? "99+" : count}
                </span> : null}
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
