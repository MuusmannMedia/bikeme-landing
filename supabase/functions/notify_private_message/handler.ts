type Row = { id: string; claim: string; token: string; recipient: string; conversation: string; message: string; language: string };
type Client = { rpc(name: string, args?: Record<string, unknown> ): PromiseLike<{ data: any; error: unknown }> };
export type Dependencies = { env(name: string): string | undefined; client(url: string, key: string): Client; fetch: typeof fetch };
const object = (x: unknown): Record<string, any> => x && typeof x === "object" && !Array.isArray(x) ? x as Record<string, any> : {};
const reply = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const texts: Record<string, string> = {
 da: "Du har en ny privat besked.", en: "You have a new private message.", de: "Du hast eine neue private Nachricht.",
 es: "Tienes un nuevo mensaje privado.", it: "Hai un nuovo messaggio privato.", fr: "Vous avez un nouveau message privé.", nl: "Je hebt een nieuw privébericht."
};
const reactionTexts: Record<string, string> = {
 da: "Nogen har reageret på din besked.",
 en: "Someone reacted to your message.",
 de: "Jemand hat auf deine Nachricht reagiert.",
 es: "Alguien ha reaccionado a tu mensaje.",
 it: "Qualcuno ha reagito al tuo messaggio.",
 fr: "Quelqu’un a réagi à votre message.",
 nl: "Iemand heeft op je bericht gereageerd."
};
async function validWakeup(request: Request, secret: string) {
 const time = request.headers.get("x-dm-time") ?? "", nonce = request.headers.get("x-dm-nonce") ?? "", hex = request.headers.get("x-dm-signature") ?? "";
 if (!/^\d{10}$/.test(time) || Math.abs(Date.now()/1000-Number(time)) > 120 || !/^[0-9a-f-]{36}$/i.test(nonce) || !/^[0-9a-f]{64}$/i.test(hex)) return null;
 const encoder = new TextEncoder(), key = await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
 const signature = Uint8Array.from(hex.match(/../g)!,part=>parseInt(part,16));
 return await crypto.subtle.verify("HMAC",key,signature,encoder.encode(`dm-push-v1:${time}:${nonce}`)) ? {nonce,issued:Number(time)} : null;
}
const safeError = (x: unknown) => ["DeviceNotRegistered", "MessageRateExceeded", "InvalidCredentials", "MessageTooBig"].includes(String(x)) ? String(x) : "expo_rejected";
export async function handlePrivateMessagePush(request: Request, deps: Dependencies): Promise<Response> {
 if (request.method !== "POST") return reply(405, { code: "method_not_allowed" });
 const secret = deps.env("PRIVATE_MESSAGE_PUSH_WORKER_SECRET"), url = deps.env("SUPABASE_URL"), key = deps.env("SUPABASE_SERVICE_ROLE_KEY");
 if (!secret || secret.length < 32 || !url || !key) return reply(503, { code: "worker_not_configured" });
 const wakeup = await validWakeup(request,secret);
 if (!wakeup) return reply(401, { code: "worker_auth_required" });
 if (!/^https:\/\/zawilafvdwlnwsdeufts\.supabase\.co\/?$/.test(url)) return reply(503, { code: "wrong_project" });
 const admin = deps.client(url, key); let accepted = 0, failed = 0, unknown = 0, receiptsOk = 0, receiptsFailed = 0, noToken = 0;
 const expo = async (path: string, body: unknown) => {
  const authorization = deps.env("EXPO_ACCESS_TOKEN");
  const response = await deps.fetch("https://exp.host/--/api/v2/push/" + path, { method: "POST", headers: {
   "Content-Type": "application/json", ...(authorization ? { Authorization: `Bearer ${authorization}` } : {})
  }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  return { status: response.status, ok: response.ok, body: object(await response.json()) };
 };
 try {
  const consumed = await admin.rpc("dm_push_consume_wakeup",{p_nonce:wakeup.nonce,p_issued:wakeup.issued});
  if (consumed.error) return reply(502,{code:"wakeup_validation_failed"});
  if (consumed.data !== true) return reply(409,{code:"wakeup_expired_or_used"});
  // No request-supplied sender/recipient/message is ever used. Claim from committed DB data.
  const claimed = await admin.rpc("dm_push_claim"); if (claimed.error) return reply(502, { code: "claim_failed" });
  const data = object(claimed.data), claimedRows: Row[] = Array.isArray(data.deliveries) ? data.deliveries : []; noToken = Number(data.no_token) || 0;
  // Recheck each delivery immediately before sending, without requesting message text.
  for (let offset = 0; offset < claimedRows.length; offset += 10) {
   await Promise.all(claimedRows.slice(offset, offset + 10).map(async row => {
   // Keep the existing RPC name so the database can be updated before the worker.
   const check = await admin.rpc("dm_push_preview", { p_delivery: row.id, p_claim: row.claim });
   if (!check.error && check.data === null) return;
   const authorization = object(check.data);
   if (check.error || authorization.eligible !== true) {
    // Nothing reached the provider, so retrying the authorization check is safe.
    const saved = await admin.rpc("dm_push_finish", {
     p_delivery: row.id, p_claim: row.claim, p_state: "retry", p_ticket: null, p_error: "eligibility_unavailable"
    });
    if (saved.error) throw new Error("eligibility_persistence_failed");
    failed++; return;
   }
   const fallbackTexts = authorization.reaction === true ? reactionTexts : texts;
   const body = Object.hasOwn(fallbackTexts, row.language) ? fallbackTexts[row.language] : fallbackTexts.en;
   const rows = [row];
   let tickets: unknown[] | null = null, rejected = false, retryable = false;
   try {
    const response = await expo("send", rows.map(row => ({
     to: row.token,
     title: "Bike Me",
     body,
     priority: "high",
     sound: "default",
     channelId: "bike-me-alerts-v2",
     ttl: 3600,
     data: { type: "private_message", recipientUserId: row.recipient, conversationId: row.conversation, messageId: row.message }
    })));
    rejected = response.status >= 400 && response.status < 500; retryable = response.status === 429;
    if (response.ok && Array.isArray(response.body.data) && response.body.data.length === rows.length) tickets = response.body.data;
   } catch { /* Ambiguous timeout/response: never automatically resend a possibly accepted push. */ }
   const saved = await Promise.all(rows.map(async (row, i) => {
    const ticket = object(tickets?.[i]), detail = object(ticket.details); let state = "unknown", error = "unconfirmed_send", id: string | null = null;
    if (ticket.status === "ok" && typeof ticket.id === "string" && ticket.id.length > 0 && ticket.id.length <= 200) { state = "accepted"; id = ticket.id; error = ""; accepted++; }
    else if (ticket.status === "error" || rejected) { error = safeError(detail.error); state = retryable || error === "MessageRateExceeded" ? "retry" : "error"; failed++; }
    else unknown++;
    return admin.rpc("dm_push_finish", { p_delivery: row.id, p_claim: row.claim, p_state: state, p_ticket: id, p_error: error });
   })); if (saved.some(x => x.error)) throw new Error("ticket_persistence_failed");
   }));
  }
  const due = await admin.rpc("dm_push_receipts"); if (due.error) return reply(502, { code: "receipt_read_failed", accepted });
  if (Array.isArray(due.data) && due.data.length) {
   let values: Record<string, any>;
   try { const response = await expo("getReceipts", { ids: due.data.map(x => x.ticket_id) }); if (!response.ok || !response.body.data) throw Error(); values = object(response.body.data); }
   catch { return reply(502, { code: "receipt_lookup_failed", accepted }); }
   const saved = await Promise.all(due.data.map(async (row: {id: string; ticket_id: string}) => {
    const receipt = object(values[row.ticket_id]); const state = receipt.status === "ok" ? "ok" : receipt.status === "error" ? "error" : "pending";
    if (state === "ok") receiptsOk++; if (state === "error") receiptsFailed++;
    return admin.rpc("dm_push_receipt", { p_delivery: row.id, p_state: state, p_error: state === "error" ? safeError(object(receipt.details).error) : null });
   })); if (saved.some(x => x.error)) return reply(502, { code: "receipt_persistence_failed", accepted });
  }
  // Ticket/receipt acceptance is deliberately not called device delivery.
  return reply(failed || unknown || receiptsFailed ? 502 : noToken ? 422 : accepted ? 200 : 202,
   { code: "push_worker_status", acceptedTickets: accepted, rejectedTickets: failed, ambiguousSends: unknown, noToken, receiptsOk, receiptsFailed });
 } catch { return reply(502, { code: "push_worker_failed" }); }
}
