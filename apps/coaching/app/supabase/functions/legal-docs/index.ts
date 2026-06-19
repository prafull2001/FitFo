// Edge function: legal-docs (public, no auth)
//
// Serves the current legal documents for the in-app viewer and the consent
// gate. Two modes:
//   - { slug } or ?slug=  -> one current document WITH body (for the viewer)
//   - no slug             -> list of current documents (metadata only, no body)
//                            plus which slugs are required at signup / intake,
//                            so the client app knows what to make the user accept.
//
// Read-only. Uses the anon-safe service client (documents are public content).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CORS, json } from "../_shared/security.js";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const url = new URL(req.url);
  let slug = url.searchParams.get("slug") ?? "";
  if (!slug) { try { const b = await req.json(); slug = b?.slug ?? ""; } catch { /* no body */ } }

  if (slug) {
    const { data, error } = await supabase
      .from("legal_documents")
      .select("slug, title, version, effective_date, body")
      .eq("slug", slug).eq("is_current", true).maybeSingle();
    if (error) { console.error("legal_docs_query_failed", error.message); return json({ error: "query_failed" }, 500); }
    if (!data) return json({ error: "not_found", slug }, 404);
    return json({ doc: data }, 200);
  }

  const { data, error } = await supabase
    .from("legal_documents")
    .select("slug, title, version, effective_date, required_at_signup, required_at_intake, sort_order")
    .eq("is_current", true)
    .order("sort_order", { ascending: true });
  if (error) { console.error("legal_docs_list_failed", error.message); return json({ error: "query_failed" }, 500); }
  const docs = data ?? [];
  return json({
    docs,
    required_at_signup: docs.filter((d: any) => d.required_at_signup).map((d: any) => ({ slug: d.slug, version: d.version })),
    required_at_intake: docs.filter((d: any) => d.required_at_intake).map((d: any) => ({ slug: d.slug, version: d.version })),
  }, 200);
});
