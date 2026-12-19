import { createClient } from "@supabase/supabase-js";

// Public client (publishable key, respects RLS). Safe for server and browser.
export function createPublicClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
}
