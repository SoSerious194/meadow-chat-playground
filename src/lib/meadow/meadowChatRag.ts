import type { SupabaseClient } from "@supabase/supabase-js";
import { loadClientData } from "@/lib/meadow/loadClientData";
import { getMeadowSystemPrompt } from "@/lib/meadow/meadowSystemPrompt";

function calculateSimilarity(text1: string, text2: string): number {
  const words1 = text1.toLowerCase().split(/\s+/);
  const words2 = text2.toLowerCase().split(/\s+/);
  const intersection = words1.filter((word) => words2.includes(word));
  const union = [...new Set([...words1, ...words2])];
  return intersection.length / union.length;
}

function findRelevantConversations(
  currentMessage: string,
  savedConversations: unknown[],
  limit = 3,
): unknown[] {
  if (savedConversations.length === 0) return [];

  const scored = savedConversations.map((raw) => {
    const conv = raw as Record<string, unknown>;
    let maxSimilarity = 0;
    const msgs = (conv.messages as Array<Record<string, unknown>>) || [];
    msgs.forEach((msg) => {
      if (msg.type === "user" || (msg.type === "ai" && msg.wasCorrected)) {
        const similarity = calculateSimilarity(
          currentMessage,
          String(msg.content ?? ""),
        );
        maxSimilarity = Math.max(maxSimilarity, similarity);
      }
    });
    return { conversation: conv, similarity: maxSimilarity };
  });

  return scored
    .filter((item) => item.similarity > 0.1)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit)
    .map((item) => ({
      ...item.conversation,
      relevanceScore: item.similarity,
    }));
}

export async function saveMeadowMessage(
  supabase: SupabaseClient,
  userId: string,
  role: "user" | "assistant",
  content: string,
  metadata?: Record<string, unknown>,
): Promise<void> {
  const { error } = await supabase.from("meadow_chat_messages").insert({
    user_id: userId,
    role,
    content,
    metadata,
  });
  if (error) throw error;
}

export type MeadowAiSendResult = {
  content: string;
  ragContext?: unknown;
  toolsUsed?: unknown[];
  toolResults?: unknown[];
  ragExamplesUsed?: number;
  ragExamples?: unknown[];
  error?: unknown;
};

export async function sendMeadowAiMessage(
  supabase: SupabaseClient,
  userId: string,
  userMessage: string,
  conversationHistory: unknown[] = [],
  ragExamples: unknown[] = [],
): Promise<MeadowAiSendResult> {
  const relevantConversations = findRelevantConversations(
    userMessage,
    ragExamples,
    3,
  );

  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();

  if (sessionError || !session?.access_token) {
    return {
      content: "Authentication error. Please try logging in again.",
      error: sessionError,
    };
  }

  const clientData = await loadClientData(supabase, userId);

  const response = await fetch(`/api/meadow-ai-chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({
      message: userMessage,
      systemPrompt: getMeadowSystemPrompt(),
      conversationHistory: conversationHistory.slice(-10),
      clientData,
      ragExamples: relevantConversations,
    }),
  });

  const data = await response.json().catch(() => ({}));

  return {
    content: data.content || "Sorry, I couldn't process that request.",
    ragContext: data.ragContext ?? null,
    toolsUsed: data.toolsUsed || [],
    toolResults: data.toolResults || [],
    ragExamplesUsed: data.ragExamplesUsed || 0,
    ragExamples: data.ragExamples || [],
  };
}

export async function submitMeadowCorrection(
  messageId: string,
  originalText: string,
  correctedText: string,
  reason: string,
  conversationContext: unknown[],
): Promise<void> {
  await fetch(`/api/meadow-ai-corrections`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messageId,
      originalText,
      correctedText,
      reason,
      timestamp: new Date().toISOString(),
      conversationContext: conversationContext.slice(-5),
    }),
  });
}
