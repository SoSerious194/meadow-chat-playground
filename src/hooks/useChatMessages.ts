"use client";

import { useState, useCallback } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SupabaseChatService,
  type ChatMessage,
  type Attachment,
  type MessageWithUser,
} from "@/lib/chat/supabaseChatService";

export function useChatMessages(
  supabase: SupabaseClient,
  channelId: string | null,
  userId: string | null,
) {
  const [isSending, setIsSending] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  const sendTextMessage = useCallback(
    async (content: string): Promise<MessageWithUser | null> => {
      if (!channelId || !userId) return null;
      if (!content.trim()) return null;

      try {
        setIsSending(true);
        return await SupabaseChatService.sendMessage(
          supabase,
          channelId,
          userId,
          content.trim(),
          "text",
          [],
          {},
        );
      } catch (error) {
        console.error("Error sending text message:", error);
        return null;
      } finally {
        setIsSending(false);
      }
    },
    [supabase, channelId, userId],
  );

  const sendMessageWithAttachment = useCallback(
    async (
      file: File,
      fileName: string,
      content?: string,
    ): Promise<MessageWithUser | null> => {
      if (!channelId || !userId) return null;

      try {
        setIsSending(true);
        setUploadProgress(30);

        const { url, error } = await SupabaseChatService.uploadAttachment(
          supabase,
          file,
          channelId,
          fileName,
        );

        if (error || !url) throw new Error(error || "Upload failed");

        setUploadProgress(70);

        const fileExtension = fileName.split(".").pop()?.toLowerCase();
        let messageType: ChatMessage["message_type"] = "document";

        if (fileExtension === "m4a" || fileExtension === "webm") {
          messageType = "audio";
        } else if (
          ["jpg", "jpeg", "png", "gif", "webp"].includes(fileExtension || "")
        ) {
          messageType = "image";
        } else if (
          ["mp4", "mov", "avi", "m3u8"].includes(fileExtension || "")
        ) {
          messageType = "video";
        }

        const attachment: Attachment = {
          url,
          name: fileName,
          type: fileExtension || "file",
        };

        const message = await SupabaseChatService.sendMessage(
          supabase,
          channelId,
          userId,
          content ?? null,
          messageType,
          [attachment],
          {},
        );

        setUploadProgress(100);
        return message;
      } catch (error) {
        console.error("Error sending message with attachment:", error);
        return null;
      } finally {
        setIsSending(false);
        setUploadProgress(0);
      }
    },
    [supabase, channelId, userId],
  );

  return {
    sendTextMessage,
    sendMessageWithAttachment,
    isSending,
    uploadProgress,
  };
}
