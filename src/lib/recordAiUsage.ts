import type { NextRequest } from "next/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { createClient as createServerClient } from "@/utils/supabase/server";

export type AiUsageSource = "coach_web" | "client_mobile";

export type RecordAiUsageInput = {
  source: AiUsageSource;
  module: string;
  coachUserId?: string | null;
  endUserId?: string | null;
  model?: string | null;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  metadata?: Record<string, unknown>;
};

/** Fire-and-forget insert; never throws to callers. */
export function recordAiUsage(input: RecordAiUsageInput): void {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return;

  const prompt = Math.max(0, Math.floor(input.promptTokens ?? 0));
  const completion = Math.max(0, Math.floor(input.completionTokens ?? 0));
  const totalRaw = input.totalTokens;
  const total =
    totalRaw != null && totalRaw > 0
      ? Math.max(0, Math.floor(totalRaw))
      : prompt + completion;

  void (async () => {
    try {
      const sb = createServiceClient(url, key);
      const { error } = await sb.from("ai_usage_events").insert({
        source: input.source,
        module: input.module,
        coach_user_id: input.coachUserId ?? null,
        end_user_id: input.endUserId ?? null,
        prompt_tokens: prompt,
        completion_tokens: completion,
        total_tokens: total,
        model: input.model ?? null,
        metadata: input.metadata ?? {},
      });
      if (error) console.error("recordAiUsage insert error:", error.message);
    } catch (e) {
      console.error("recordAiUsage failed:", e);
    }
  })();
}

export function usageFromOpenAICompletion(
  usage:
    | {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      }
    | null
    | undefined,
): {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
} {
  const p = usage?.prompt_tokens ?? 0;
  const c = usage?.completion_tokens ?? 0;
  const t = usage?.total_tokens ?? p + c;
  return { promptTokens: p, completionTokens: c, totalTokens: t };
}

export async function fetchCoachIdForUserId(
  userId: string,
): Promise<string | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  try {
    const sb = createServiceClient(url, key);
    const { data } = await sb
      .from("users")
      .select("coach")
      .eq("id", userId)
      .maybeSingle();
    return data?.coach ?? null;
  } catch {
    return null;
  }
}

export async function resolveUsageContextForUserId(userId: string): Promise<{
  source: AiUsageSource;
  coachUserId: string | null;
  endUserId: string | null;
}> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return {
      source: "coach_web",
      coachUserId: userId,
      endUserId: userId,
    };
  }

  try {
    const sb = createServiceClient(url, key);
    const { data } = await sb
      .from("users")
      .select("coach")
      .eq("id", userId)
      .maybeSingle();

    if (data?.coach) {
      return {
        source: "client_mobile",
        coachUserId: data.coach,
        endUserId: userId,
      };
    }

    return {
      source: "coach_web",
      coachUserId: userId,
      endUserId: userId,
    };
  } catch {
    return {
      source: "coach_web",
      coachUserId: userId,
      endUserId: userId,
    };
  }
}

/**
 * Cookie session (web) or Bearer JWT (mobile), same pattern as subscription/status.
 */
export async function resolveAuthUserIdFromRequest(
  request: NextRequest,
): Promise<string | null> {
  try {
    const supabase = await createServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user?.id) return user.id;
  } catch {
    // continue to header
  }

  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (!url || !anon) return null;

  const sb = createServiceClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const {
    data: { user },
  } = await sb.auth.getUser();
  return user?.id ?? null;
}
