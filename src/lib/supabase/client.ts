"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabasePublicAnonKey, getSupabasePublicUrl } from "./config";

/**
 * Returns a cookie-backed Supabase browser client for Client Components.
 * Safely returns `null` if `NEXT_PUBLIC_SUPABASE_URL` or anon/publishable key is missing.
 */
export function createSupabaseBrowserClient(): SupabaseClient | null {
  const url = getSupabasePublicUrl();
  const anonKey = getSupabasePublicAnonKey();

  if (!url || !anonKey) {
    return null;
  }

  return createBrowserClient(url, anonKey);
}

export const createClient = createSupabaseBrowserClient;
