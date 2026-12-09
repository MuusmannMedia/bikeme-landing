import { localeNames, type Locale } from "./locales";
import type { CoachSituation } from "./overview-coach";

const situations: Record<CoachSituation, string> = {
  planned: "The rider has an upcoming ride already planned. Suggest checking the ride details or getting ready in a low-key way.",
  long: "The last ride was longer than usual for this rider. Acknowledge it and suggest leaving time for recovery, without training or medical advice.",
  break: "The rider has taken a break from cycling. Make a short, easy ride sound inviting and socially welcoming.",
  ready: "Invite the rider to plan an enjoyable ride, optionally with someone else."
};

export function overviewAiInput(locale: Locale, situation: CoachSituation): string {
  return `Write one warm, natural cycling app sentence in ${localeNames[locale]}, at most 180 characters. The app supplies the heading, facts and button. Add encouragement, without concrete claims, numbers, names, dates, places, advice about health, markdown, quotes or links. Avoid pressure. ${situations[situation]}`;
}

export function overviewAiText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > 220 || !/\p{L}/u.test(text)) return null;
  if (/[\p{N}\p{C}<>\\/{}\[\]#*@`\r\n]/u.test(text) || /\b(?:https?:|www\.)/i.test(text)) return null;
  return text;
}

export function readOverviewAiResponse(value: unknown): string | null {
  const response = value as { status?: string; output?: {type: string; content?: {type: string; text?: string}[]}[] } | null;
  if (response?.status !== "completed" || !Array.isArray(response.output)) return null;
  const message = response.output.find(item => item?.type === "message");
  if (!Array.isArray(message?.content)) return null;
  return overviewAiText(message.content.find(item => item?.type === "output_text")?.text);
}
