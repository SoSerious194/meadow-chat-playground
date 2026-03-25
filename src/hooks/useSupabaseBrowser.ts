"use client";

import { useMemo } from "react";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import type { SupabaseClient } from "@supabase/supabase-js";

export function useSupabaseBrowser(): SupabaseClient {
  return useMemo(() => createBrowserSupabase(), []);
}
