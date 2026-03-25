import type { SupabaseClient } from "@supabase/supabase-js";
import type { RealtimeChannel } from "@supabase/supabase-js";

export const getSupabasePublicUrl = () =>
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";

export interface ChatChannel {
  id: string;
  created_at: string | null;
  updated_at: string | null;
  member_ids: string[];
  channel_name: string | null;
  channel_type: "direct" | "group" | string | null;
  last_message_at: string | null;
  metadata: unknown;
}

export interface ChatMessage {
  id: string;
  channel_id: string;
  user_id: string;
  content: string | null;
  message_type:
    | "text"
    | "image"
    | "video"
    | "audio"
    | "document"
    | "ai_response"
    | string;
  attachments: unknown[] | null;
  created_at: string | null;
  updated_at: string | null;
  metadata: unknown;
  is_deleted: boolean | null;
  is_edited: boolean | null;
  read_by_client_at?: string | null;
}

export interface Attachment {
  url: string;
  name: string;
  type: string;
  size?: number;
}

export interface MessageWithUser extends ChatMessage {
  user?: {
    id: string;
    full_name: string | null;
  };
}

export class SupabaseChatService {
  static async getOrCreateChannel(
    supabase: SupabaseClient,
    memberIds: string[],
    channelType: "direct" | "group" = "direct",
    channelName?: string,
  ): Promise<ChatChannel | null> {
    try {
      const sortedMemberIds = [...memberIds].sort();

      const { data: existingChannels, error: searchError } = await supabase
        .from("chat_channels")
        .select("*")
        .contains("member_ids", sortedMemberIds)
        .eq("channel_type", channelType);

      if (searchError) throw searchError;

      const exactMatch = existingChannels?.find(
        (channel) =>
          channel.member_ids.length === sortedMemberIds.length &&
          [...channel.member_ids]
            .sort()
            .every((id, idx) => id === sortedMemberIds[idx]),
      );

      if (exactMatch) return exactMatch;

      const { data: newChannel, error: createError } = await supabase
        .from("chat_channels")
        .insert({
          member_ids: sortedMemberIds,
          channel_type: channelType,
          channel_name: channelName,
          metadata: {},
        })
        .select()
        .single();

      if (createError) {
        if (createError.code === "23505") {
          const { data: retryChannels } = await supabase
            .from("chat_channels")
            .select("*")
            .contains("member_ids", sortedMemberIds)
            .eq("channel_type", channelType);

          const match = retryChannels?.find(
            (channel) =>
              channel.member_ids.length === sortedMemberIds.length &&
              [...channel.member_ids]
                .sort()
                .every((id, idx) => id === sortedMemberIds[idx]),
          );
          if (match) return match;
        }
        throw createError;
      }

      return newChannel;
    } catch (error) {
      console.error("Error in getOrCreateChannel:", error);
      return null;
    }
  }

  static async sendMessage(
    supabase: SupabaseClient,
    channelId: string,
    userId: string,
    content: string | null,
    messageType: ChatMessage["message_type"] = "text",
    attachments: Attachment[] = [],
    metadata: Record<string, unknown> = {},
  ): Promise<MessageWithUser | null> {
    try {
      const { data: message, error } = await supabase
        .from("chat_messages")
        .insert({
          channel_id: channelId,
          user_id: userId,
          content,
          message_type: messageType,
          attachments: attachments as never,
          metadata,
        })
        .select(
          `
          *,
          user:users (
            id,
            full_name
          )
        `,
        )
        .single();

      if (error) throw error;
      if (!message) return null;

      await supabase
        .from("chat_channels")
        .update({ last_message_at: new Date().toISOString() })
        .eq("id", channelId);

      let withAttachments: MessageWithUser = message as MessageWithUser;
      if (message.attachments && message.attachments.length > 0) {
        const processedAttachments = await Promise.all(
          (message.attachments as Attachment[]).map(async (attachment) => {
            if (
              attachment &&
              typeof attachment === "object" &&
              attachment.url
            ) {
              return {
                ...attachment,
                url:
                  (await SupabaseChatService.getSignedUrl(
                    supabase,
                    attachment.url,
                  )) || attachment.url,
              };
            }
            return attachment;
          }),
        );
        withAttachments = {
          ...(message as MessageWithUser),
          attachments: processedAttachments,
        };
      }

      return withAttachments;
    } catch (error) {
      console.error("Error in sendMessage:", error);
      return null;
    }
  }

  static async getMessages(
    supabase: SupabaseClient,
    channelId: string,
    limit = 50,
    offset = 0,
  ): Promise<{ messages: MessageWithUser[]; hasMore: boolean }> {
    try {
      const {
        data: messages,
        error,
        count,
      } = await supabase
        .from("chat_messages")
        .select(
          `
          *,
          user:users (
            id,
            full_name
          )
        `,
          { count: "exact" },
        )
        .eq("channel_id", channelId)
        .order("created_at", { ascending: false })
        .range(offset, offset + limit - 1);

      if (error) throw error;

      const hasMore = count ? offset + limit < count : false;

      const messagesWithUsers: MessageWithUser[] = await Promise.all(
        (messages || []).map(async (message) => {
          if (message.attachments && message.attachments.length > 0) {
            const processedAttachments = await Promise.all(
              (message.attachments as Attachment[]).map(async (attachment) => {
                if (
                  attachment &&
                  typeof attachment === "object" &&
                  attachment.url
                ) {
                  return {
                    ...attachment,
                    url:
                      (await SupabaseChatService.getSignedUrl(
                        supabase,
                        attachment.url,
                      )) || attachment.url,
                  };
                }
                return attachment;
              }),
            );
            return {
              ...message,
              user: message.user,
              attachments: processedAttachments,
            };
          }
          return { ...message, user: message.user };
        }),
      );

      return { messages: messagesWithUsers, hasMore };
    } catch (error) {
      console.error("Error in getMessages:", error);
      return { messages: [], hasMore: false };
    }
  }

  static async uploadAttachment(
    supabase: SupabaseClient,
    file: File,
    channelId: string,
    fileName: string,
  ): Promise<{ url: string | null; error: string | null }> {
    try {
      const fileExtension = fileName.split(".").pop()?.toLowerCase();
      const supabaseUrl = getSupabasePublicUrl();

      if (
        fileExtension === "m4a" ||
        fileExtension === "webm" ||
        fileExtension === "mp3" ||
        fileExtension === "wav"
      ) {
        const timestampedName = `${Date.now()}_${fileName}`;
        const path = `${channelId}/${timestampedName}`;
        const buf = await file.arrayBuffer();

        let contentType = `audio/${fileExtension}`;
        if (fileExtension === "m4a") contentType = "audio/x-m4a";
        if (fileExtension === "mp3") contentType = "audio/mpeg";

        const { error } = await supabase.storage
          .from("voice-notes")
          .upload(path, new Uint8Array(buf), {
            contentType: file.type || contentType,
            upsert: false,
          });

        if (error) throw error;

        const encodedPath = `${channelId}/${encodeURIComponent(timestampedName)}`;
        const fullUrl = `${supabaseUrl}/storage/v1/object/authenticated/voice-notes/${encodedPath}`;
        return { url: fullUrl, error: null };
      }

      const accountId = process.env.NEXT_PUBLIC_CLOUDFLARE_ACCOUNT_ID;
      const token = process.env.NEXT_PUBLIC_CLOUDFLARE_API_TOKEN;
      if (!accountId || !token) {
        return {
          url: null,
          error:
            "Missing NEXT_PUBLIC_CLOUDFLARE_ACCOUNT_ID or NEXT_PUBLIC_CLOUDFLARE_API_TOKEN for image/video upload",
        };
      }

      let contentType = file.type || "application/octet-stream";
      if (["jpg", "jpeg", "png", "gif", "webp"].includes(fileExtension || "")) {
        contentType = `image/${fileExtension}`;
      } else if (["mp4", "mov", "avi", "m3u8"].includes(fileExtension || "")) {
        contentType = `video/${fileExtension}`;
      }

      const formData = new FormData();
      const uploadName = `chat_${channelId}_${Date.now()}_${fileName}`;
      const fileForUpload =
        file.type === contentType
          ? file
          : new File([file], uploadName, { type: contentType });
      formData.append("file", fileForUpload, uploadName);

      const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${accountId}/images/v1`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
        },
      );

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(
          `Cloudflare upload failed: ${response.status} ${errorText}`,
        );
      }

      const result = await response.json();
      if (result.success && result.result?.variants?.length > 0) {
        return { url: result.result.variants[0], error: null };
      }
      throw new Error("Upload response missing URL");
    } catch (error) {
      console.error("Error in uploadAttachment:", error);
      return {
        url: null,
        error: error instanceof Error ? error.message : "Upload failed",
      };
    }
  }

  static async getSignedUrl(
    supabase: SupabaseClient,
    fileUrl: string,
  ): Promise<string | null> {
    if (!fileUrl || typeof fileUrl !== "string") return null;
    if (
      fileUrl.includes("?token=") ||
      fileUrl.includes("/storage/v1/object/sign/")
    ) {
      return fileUrl;
    }

    const supabaseStorageMatch = fileUrl.match(
      /\/storage\/v1\/object\/(?:public|authenticated)\/([^/]+)\/([^?#]+)/,
    );
    if (supabaseStorageMatch) {
      const bucket = supabaseStorageMatch[1];
      const path = decodeURIComponent(supabaseStorageMatch[2]);
      try {
        const { data, error } = await supabase.storage
          .from(bucket)
          .createSignedUrl(path, 3600);
        if (error) return fileUrl;
        return data?.signedUrl ?? fileUrl;
      } catch {
        return fileUrl;
      }
    }

    return fileUrl;
  }

  static subscribeToChannel(
    supabase: SupabaseClient,
    channelId: string,
    callbacks: {
      onMessage?: (message: MessageWithUser) => void;
      onUpdate?: (message: MessageWithUser) => void;
      onDelete?: (messageId: string) => void;
    },
  ): RealtimeChannel {
    return supabase
      .channel(`chat_messages:${channelId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "chat_messages",
          filter: `channel_id=eq.${channelId}`,
        },
        async (payload) => {
          if (callbacks.onMessage) {
            const row = payload.new as ChatMessage;
            const { data: userData } = await supabase
              .from("users")
              .select("id, full_name")
              .eq("id", row.user_id)
              .single();

            let messageWithUser: MessageWithUser = {
              ...row,
              user: userData || {
                id: row.user_id,
                full_name: "Unknown",
              },
            };

            if (row.attachments && row.attachments.length > 0) {
              const processedAttachments = await Promise.all(
                (row.attachments as Attachment[]).map(async (attachment) => {
                  if (
                    attachment &&
                    typeof attachment === "object" &&
                    attachment.url
                  ) {
                    return {
                      ...attachment,
                      url:
                        (await SupabaseChatService.getSignedUrl(
                          supabase,
                          attachment.url,
                        )) || attachment.url,
                    };
                  }
                  return attachment;
                }),
              );
              messageWithUser = {
                ...messageWithUser,
                attachments: processedAttachments,
              };
            }

            callbacks.onMessage(messageWithUser);
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "chat_messages",
          filter: `channel_id=eq.${channelId}`,
        },
        async (payload) => {
          if (callbacks.onUpdate) {
            const { data: userData } = await supabase
              .from("users")
              .select("id, full_name")
              .eq("id", (payload.new as ChatMessage).user_id)
              .single();

            callbacks.onUpdate({
              ...(payload.new as ChatMessage),
              user: userData || {
                id: (payload.new as ChatMessage).user_id,
                full_name: "Unknown",
              },
            });
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "chat_messages",
          filter: `channel_id=eq.${channelId}`,
        },
        (payload) => {
          callbacks.onDelete?.((payload.old as ChatMessage).id);
        },
      )
      .subscribe((status, err) => {
        if (status === "SUBSCRIBED") return;
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.warn(
            "[chat realtime]",
            status,
            err?.message ??
              err ??
              "check Supabase Realtime + RLS for chat_messages",
          );
        }
      });
  }

  static async unsubscribeFromChannel(
    supabase: SupabaseClient,
    channel: RealtimeChannel,
  ): Promise<void> {
    await supabase.removeChannel(channel);
  }

  static async markMessagesAsReadByClient(
    supabase: SupabaseClient,
    channelId: string,
    clientId: string,
  ): Promise<void> {
    try {
      await supabase
        .from("chat_messages")
        .update({ read_by_client_at: new Date().toISOString() })
        .eq("channel_id", channelId)
        .neq("user_id", clientId)
        .is("read_by_client_at", null);
    } catch (error) {
      console.error("Error marking messages read:", error);
    }
  }
}
