import "server-only";

import { createClient } from "@supabase/supabase-js";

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

  try {
    const client = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: claim, error } = await client.rpc("overview_ai_claim", { p_locale: locale, p_situation: situation })
      .abortSignal(AbortSignal.timeout(1500));
    if (error || !claim) return null;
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

    const { error: saveError } = await client.rpc("overview_ai_finish", { p_claim_id: claim.claimId, p_body: text })
      .abortSignal(AbortSignal.timeout(1500));
    return saveError ? null : text;
  } catch {
    return null;
  }
}
