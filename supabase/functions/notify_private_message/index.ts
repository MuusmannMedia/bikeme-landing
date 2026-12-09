import { createClient } from "https://esm.sh/@supabase/supabase-js@2.53.0";
import { handlePrivateMessagePush } from "./handler.ts";
Deno.serve(request => handlePrivateMessagePush(request, {
 env: name => Deno.env.get(name),
 client: (url, key) => createClient(url, key, {auth: {persistSession:false,autoRefreshToken:false}}),
 fetch: (url, init) => fetch(url, init)
}));
