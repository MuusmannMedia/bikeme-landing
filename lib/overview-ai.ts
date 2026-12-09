import "server-only";

import type { Locale } from "./locales";
import type { CoachSituation } from "./overview-coach";
import { overviewAiInput, overviewAiText, readOverviewAiResponse } from "./overview-ai-copy";

export async function overviewAiEncouragement(locale: Locale, situation: CoachSituation): Promise<string | null> {
  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  const supabaseKey = process.env.BIKE_ME_OVERVIEW_AI_SUPABASE_SERVICE_ROLE_KEY?.trim();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (process.env.BIKE_ME_OVERVIEW_AI_ENABLED !== "true" || !openAiKey || !supabaseKey || !supabaseUrl) return null;

  const input = overviewAiInput(locale, situation);
  // Only short, fixed prompts are allowed. The five-øre reservation also
  // covers generous margins for token overhead, currency conversion and tax.
  if (Buffer.byteLength(input, "utf8") > 1000) return null;

  const databaseHeaders = new Headers({ apikey: supabaseKey, "content-type": "application/json" });
  // Legacy service-role keys double as JWTs. Supabase exchanges newer secret keys at the gateway.
  if (!supabaseKey.startsWith("sb_secret_")) databaseHeaders.set("authorization", `Bearer ${supabaseKey}`);

  const callSupabase = (name: "overview_ai_claim" | "overview_ai_finish", values: Record<string, string>) =>
    fetch(new URL(`/rest/v1/rpc/${name}`, supabaseUrl), {
      method: "POST",
      headers: databaseHeaders,
      body: JSON.stringify(values),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(1500)
    });

  try {
    const claimResponse = await callSupabase("overview_ai_claim", { p_locale: locale, p_situation: situation });
    if (!claimResponse.ok) return null;
    const claim = await claimResponse.json() as { claimId?: unknown; body?: unknown } | null;
    if (!claim) return null;
    if (typeof claim.claimId !== "string") return overviewAiText(claim.body);

    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { authorization: `Bearer ${openAiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: "gpt-6-luna",
        service_tier: "default",
        store: false,
        reasoning: { effort: "none" },
        max_output_tokens: 160,
        input
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(3000)
    });
    if (!response.ok) return null;
    const text = readOverviewAiResponse(await response.json());
    if (!text) return null;

    const saved = await callSupabase("overview_ai_finish", { p_claim_id: claim.claimId, p_body: text });
    return saved.ok ? text : null;
  } catch {
    return null;
  }
}
