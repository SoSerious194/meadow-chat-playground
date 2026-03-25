"use client";

import { useState, useEffect, useCallback } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  SupabaseChatService,
  type ChatChannel,
  type MessageWithUser,
} from "@/lib/chat/supabaseChatService";

export function useChatChannel(
  supabase: SupabaseClient,
  memberIds: string[],
  channelType: "direct" | "group" = "direct",
  channelName?: string,
) {
  const [channel, setChannel] = useState<ChatChannel | null>(null);
  const [messages, setMessages] = useState<MessageWithUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);

  const memberKey = memberIds.join(",");

  useEffect(() => {
    void supabase.auth.getSession().then(({ data: { session } }) => {
      void supabase.realtime.setAuth(session?.access_token ?? null);
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      void supabase.realtime.setAuth(session?.access_token ?? null);
    });
    return () => subscription.unsubscribe();
  }, [supabase]);

  useEffect(() => {
    const initChannel = async () => {
      if (memberIds.length < 2) {
        setError("At least 2 members required for a channel");
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        const chatChannel = await SupabaseChatService.getOrCreateChannel(
          supabase,
          memberIds,
          channelType,
          channelName,
        );

        if (!chatChannel) throw new Error("Failed to create/fetch channel");

        setChannel(chatChannel);
        setError(null);

        const { messages: initialMessages, hasMore: more } =
          await SupabaseChatService.getMessages(
            supabase,
            chatChannel.id,
            50,
            0,
          );

        setMessages(initialMessages);
        setHasMore(more);
        setOffset(50);
      } catch (err) {
        console.error("Error initializing channel:", err);
        setError(err instanceof Error ? err.message : "Failed to load channel");
      } finally {
        setLoading(false);
      }
    };

    void initChannel();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stable channel identity via memberKey
  }, [supabase, memberKey, channelType, channelName]);

  useEffect(() => {
    if (!channel) return;

    const realtimeChannel = SupabaseChatService.subscribeToChannel(
      supabase,
      channel.id,
      {
        onMessage: (message) => {
          setMessages((prev) => {
            if (prev.some((m) => m.id === message.id)) return prev;
            return [message, ...prev];
          });
        },
        onUpdate: (message) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === message.id ? message : m)),
          );
        },
        onDelete: (messageId) => {
          setMessages((prev) => prev.filter((m) => m.id !== messageId));
        },
      },
    );

    return () => {
      void SupabaseChatService.unsubscribeFromChannel(
        supabase,
        realtimeChannel as RealtimeChannel,
      );
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only channel.id should resubscribe
  }, [supabase, channel?.id]);

  const mergeMessage = useCallback((message: MessageWithUser) => {
    setMessages((prev) => {
      if (prev.some((m) => m.id === message.id)) return prev;
      return [message, ...prev];
    });
  }, []);

  const loadMoreMessages = useCallback(async () => {
    if (!channel || !hasMore || loading) return;

    try {
      const { messages: olderMessages, hasMore: more } =
        await SupabaseChatService.getMessages(supabase, channel.id, 50, offset);

      setMessages((prev) => [...olderMessages, ...prev]);
      setHasMore(more);
      setOffset((prev) => prev + 50);
    } catch (err) {
      console.error("Error loading more messages:", err);
    }
  }, [supabase, channel, hasMore, loading, offset]);

  const refreshMessages = useCallback(async () => {
    if (!channel) return;

    try {
      const { messages: freshMessages, hasMore: more } =
        await SupabaseChatService.getMessages(supabase, channel.id, 50, 0);

      setMessages(freshMessages);
      setHasMore(more);
      setOffset(50);
    } catch (err) {
      console.error("Error refreshing messages:", err);
    }
  }, [supabase, channel]);

  return {
    channel,
    messages,
    loading,
    error,
    hasMore,
    loadMoreMessages,
    refreshMessages,
    mergeMessage,
  };
}
