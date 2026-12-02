import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getSupabasePublicAnonKey, getSupabasePublicUrl } from "./config";

/**
 * Creates a cookie-backed Supabase server client for Server Components,
 * Server Actions, and Route Handlers.
 *
 * Safely returns `null` if public Supabase env vars are not configured.
 */
export async function createSupabaseServerClient(): Promise<SupabaseClient | null> {
  const url = getSupabasePublicUrl();
  const anonKey = getSupabasePublicAnonKey();

  if (!url || !anonKey) {
    return null;
  }

  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // `setAll` can be invoked inside a read-only Server Component render.
          // Session refresh cookies are written by `src/proxy.ts` instead.
        }
      },
    },
  });
}

export const createClient = createSupabaseServerClient;
