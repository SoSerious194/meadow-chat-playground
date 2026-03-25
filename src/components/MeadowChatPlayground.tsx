"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSupabaseBrowser } from "@/hooks/useSupabaseBrowser";
import { useChatChannel } from "@/hooks/useChatChannel";
import { useChatMessages } from "@/hooks/useChatMessages";
import {
  sendMeadowAiMessage,
  saveMeadowMessage,
} from "@/lib/meadow/meadowChatRag";
import {
  SupabaseChatService,
  type MessageWithUser,
} from "@/lib/chat/supabaseChatService";

function detectAIMention(text: string): string | null {
  const match = text.match(/@ai\s+(.+)/i);
  return match ? match[1].trim() : null;
}

/** True if the message already starts with @ai (word boundary), case-insensitive. */
function messageHasAiPrefix(text: string): boolean {
  return /^\s*@ai\b/i.test(text.trim());
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good Morning";
  if (hour < 17) return "Good Afternoon";
  return "Good Evening";
}

function sortMessagesAsc(messages: MessageWithUser[]) {
  return [...messages].sort((a, b) => {
    const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
    const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
    return ta - tb;
  });
}

export function MeadowChatPlayground() {
  const router = useRouter();
  const supabase = useSupabaseBrowser();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chatScrollInitializedRef = useRef(false);
  const prevLastMessageIdRef = useRef<string | null>(null);

  const [userId, setUserId] = useState<string | null>(null);
  const [coachId, setCoachId] = useState<string | null>(null);
  const [profileName, setProfileName] = useState<string>("User");
  const [authLoading, setAuthLoading] = useState(true);
  const [channelLoading, setChannelLoading] = useState(true);
  const [channelError, setChannelError] = useState<string | null>(null);

  const [textInput, setTextInput] = useState("");
  const [addAiPrefix, setAddAiPrefix] = useState(true);
  const [isAiResponding, setIsAiResponding] = useState(false);
  const [showAttachmentOptions, setShowAttachmentOptions] = useState(false);

  const [recording, setRecording] = useState<MediaRecorder | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedMime, setRecordedMime] = useState<string>("audio/webm");
  const chunksRef = useRef<Blob[]>([]);

  const memberIds = useMemo(
    () => (userId && coachId ? [userId, coachId] : []),
    [userId, coachId],
  );

  const {
    channel,
    messages,
    loading: channelLoadingFromHook,
    error: channelErrorFromHook,
    hasMore,
    loadMoreMessages,
    refreshMessages,
    mergeMessage,
  } = useChatChannel(supabase, memberIds, "direct");

  const { sendTextMessage, sendMessageWithAttachment, isSending } =
    useChatMessages(supabase, channel?.id ?? null, userId);

  const loading = channelLoading || channelLoadingFromHook;
  const error = channelError || channelErrorFromHook;

  useEffect(() => {
    const init = async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) {
          router.replace("/login");
          return;
        }
        setUserId(user.id);

        const { data: userData, error: userError } = await supabase
          .from("users")
          .select("coach, full_name")
          .eq("id", user.id)
          .single();

        if (userError || !userData) {
          setChannelError("Failed to fetch user data");
          setChannelLoading(false);
          return;
        }
        if (!userData.coach) {
          setChannelError("No coach assigned to user");
          setChannelLoading(false);
          return;
        }
        setCoachId(userData.coach as string);
        setProfileName(userData.full_name || "User");
        setChannelError(null);
      } catch (e) {
        console.error(e);
        setChannelError(e instanceof Error ? e.message : "Failed to load chat");
      } finally {
        setChannelLoading(false);
        setAuthLoading(false);
      }
    };
    void init();
  }, [supabase, router]);

  useEffect(() => {
    if (!channel?.id || !userId) return;
    void SupabaseChatService.markMessagesAsReadByClient(
      supabase,
      channel.id,
      userId,
    );
  }, [supabase, channel?.id, userId, messages.length]);

  useEffect(() => {
    chatScrollInitializedRef.current = false;
    prevLastMessageIdRef.current = null;
  }, [channel?.id]);

  const sortedMessages = useMemo(() => sortMessagesAsc(messages), [messages]);

  useEffect(() => {
    if (loading || !channel || sortedMessages.length === 0) return;

    const el = scrollContainerRef.current;
    if (!el) return;

    const lastId = sortedMessages[sortedMessages.length - 1]!.id;

    const scrollToBottom = (behavior: ScrollBehavior) => {
      requestAnimationFrame(() => {
        el.scrollTo({ top: el.scrollHeight, behavior });
      });
    };

    if (!chatScrollInitializedRef.current) {
      chatScrollInitializedRef.current = true;
      prevLastMessageIdRef.current = lastId;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          el.scrollTop = el.scrollHeight;
        });
      });
      return;
    }

    if (prevLastMessageIdRef.current === lastId) {
      return;
    }

    prevLastMessageIdRef.current = lastId;
    scrollToBottom("smooth");
  }, [loading, channel, sortedMessages]);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    router.replace("/login");
  };

  const handleSendUserMessage = async (content: string) => {
    if (!userId || !channel?.id) return;
    const trimmed = content.trim();
    if (!trimmed) return;
    const outgoing =
      addAiPrefix && !messageHasAiPrefix(trimmed) ? `@ai ${trimmed}` : trimmed;

    const sentMsg = await sendTextMessage(outgoing);
    if (!sentMsg) return;
    mergeMessage(sentMsg);

    const aiQuestion = detectAIMention(outgoing);
    if (aiQuestion) {
      setIsAiResponding(true);
      try {
        await saveMeadowMessage(supabase, userId, "user", aiQuestion);
        const aiResponse = await sendMeadowAiMessage(
          supabase,
          userId,
          aiQuestion,
          [],
          [],
        );
        if (aiResponse?.content) {
          const aiRow = await SupabaseChatService.sendMessage(
            supabase,
            channel.id,
            userId,
            aiResponse.content,
            "ai_response",
            [],
            { isAI: true, skipAIProcessing: true },
          );
          if (aiRow) mergeMessage(aiRow);
        }
      } catch (err) {
        console.error(err);
        alert("Failed to get AI response. Please try again.");
      } finally {
        setIsAiResponding(false);
      }
    }
  };

  const handleSendText = async () => {
    const t = textInput.trim();
    if (!t || !userId || !channel?.id) return;
    setTextInput("");
    await handleSendUserMessage(t);
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm";
      const mr = new MediaRecorder(stream, { mimeType: mime });
      chunksRef.current = [];
      mr.ondataavailable = (e) => {
        if (e.data.size) chunksRef.current.push(e.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: mr.mimeType });
        setRecordedBlob(blob);
        setRecordedMime(mr.mimeType || "audio/webm");
        setRecording(null);
        setIsRecording(false);
      };
      mr.start();
      setRecording(mr);
      setIsRecording(true);
      setRecordedBlob(null);
    } catch (e) {
      console.error(e);
      alert("Microphone permission is required for voice notes.");
    }
  };

  const stopRecording = () => {
    if (recording && recording.state !== "inactive") {
      recording.stop();
    }
  };

  const cancelRecording = () => {
    if (recording && recording.state !== "inactive") {
      recording.onstop = null;
      recording.stream.getTracks().forEach((t) => t.stop());
      recording.stop();
    }
    setRecording(null);
    setIsRecording(false);
    setRecordedBlob(null);
    chunksRef.current = [];
  };

  const sendVoiceNote = async () => {
    if (!recordedBlob || !channel?.id || !userId) return;
    const ext = recordedMime.includes("webm") ? "webm" : "m4a";
    const file = new File([recordedBlob], `voice_${Date.now()}.${ext}`, {
      type: recordedMime,
    });
    setRecordedBlob(null);
    const msg = await sendMessageWithAttachment(file, file.name);
    if (msg) mergeMessage(msg);
  };

  const onPickFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files?.length) return;
    setShowAttachmentOptions(false);
    for (const file of Array.from(files)) {
      const msg = await sendMessageWithAttachment(file, file.name);
      if (msg) mergeMessage(msg);
    }
    e.target.value = "";
  };

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-white">
        <p>Loading…</p>
      </div>
    );
  }

  return (
    <div className="flex h-screen h-[100dvh] flex-col overflow-hidden bg-gradient-to-br from-amber-700 via-emerald-800 to-emerald-950 text-white">
      <header className="shrink-0 border-b border-white/10 px-3 py-2 sm:px-4">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1" />
          <div className="min-w-0 shrink-0 text-center">
            <p className="text-[11px] font-light leading-tight text-white/80">
              {getGreeting()}
            </p>
            <p className="text-base font-semibold leading-tight">
              {profileName}
            </p>
          </div>
          <div className="min-w-0 flex-1 text-right">
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium hover:bg-white/20"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="flex min-h-0 flex-1 flex-col px-2 pb-2 pt-1 sm:px-3">
        {loading && (
          <div className="flex flex-1 flex-col items-center justify-center gap-3">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-white border-t-transparent" />
            <p className="text-white/90">Loading chat…</p>
          </div>
        )}

        {!loading && error && (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
            <p className="text-lg font-medium text-amber-200">{error}</p>
          </div>
        )}

        {!loading && !error && channel && (
          <>
            <div className="mb-1 flex shrink-0 justify-center gap-3">
              <button
                type="button"
                onClick={() => void refreshMessages()}
                className="text-[11px] text-white/70 underline hover:text-white"
              >
                Refresh
              </button>
              {hasMore && (
                <button
                  type="button"
                  onClick={() => void loadMoreMessages()}
                  className="text-[11px] text-white/70 underline hover:text-white"
                >
                  Load older
                </button>
              )}
            </div>

            <div
              ref={scrollContainerRef}
              className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto rounded-xl bg-black/20 p-2 backdrop-blur-sm sm:p-3"
            >
              {sortedMessages.map((m) => {
                const isAi = Boolean(
                  m.message_type === "ai_response" ||
                  (m.metadata &&
                    typeof m.metadata === "object" &&
                    Boolean((m.metadata as { isAI?: boolean }).isAI)),
                );
                const mine = !isAi && m.user_id === userId;
                return (
                  <div
                    key={m.id}
                    className={`flex ${mine ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`w-fit max-w-[85%] rounded-2xl px-3 py-2 text-sm ${
                        mine
                          ? "rounded-br-md bg-emerald-600/90 text-white"
                          : isAi
                            ? "rounded-bl-md bg-violet-900/80 text-violet-50"
                            : "rounded-bl-md bg-white/15 text-white"
                      }`}
                    >
                      <p className="text-[10px] font-semibold uppercase tracking-wide opacity-70">
                        {isAi
                          ? "Meadow AI"
                          : mine
                            ? "You"
                            : m.user?.full_name || "Coach"}
                      </p>
                      {m.message_type === "image" &&
                      m.attachments?.[0] &&
                      typeof m.attachments[0] === "object" &&
                      "url" in m.attachments[0] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={String(
                            (m.attachments[0] as { url: string }).url,
                          )}
                          alt=""
                          className="mt-1 max-h-48 rounded-lg object-cover"
                        />
                      ) : null}
                      {(m.message_type === "audio" ||
                        m.message_type === "video") &&
                      m.attachments?.[0] &&
                      typeof m.attachments[0] === "object" &&
                      "url" in m.attachments[0] ? (
                        <a
                          href={String(
                            (m.attachments[0] as { url: string }).url,
                          )}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1 block text-xs underline"
                        >
                          Open {m.message_type}
                        </a>
                      ) : null}
                      {m.content ? (
                        <p className="mt-1 whitespace-pre-wrap">{m.content}</p>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>

            {isAiResponding && (
              <p className="mt-1 shrink-0 text-center text-[11px] italic text-white/75">
                Meadow AI is thinking…
              </p>
            )}

            <div className="mt-2 shrink-0 rounded-xl border border-white/20 bg-white/10 p-2 backdrop-blur-md sm:rounded-t-2xl sm:p-2.5">
              {showAttachmentOptions && (
                <div className="mb-2 flex gap-3 border-b border-white/10 pb-2 text-xs">
                  <button
                    type="button"
                    className="text-white/90 underline"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Choose file…
                  </button>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*,audio/*"
                className="hidden"
                multiple
                onChange={(e) => void onPickFiles(e)}
              />

              <div className="mb-1.5 flex flex-col gap-0.5 sm:flex-row sm:items-start sm:gap-3">
                <label className="flex shrink-0 cursor-pointer select-none items-center gap-1.5 text-[11px] text-white/90">
                  <input
                    type="checkbox"
                    checked={addAiPrefix}
                    onChange={(e) => setAddAiPrefix(e.target.checked)}
                    className="h-3.5 w-3.5 shrink-0 rounded border-white/40 bg-white/10 accent-amber-500"
                  />
                  <span>Add @ai prefix</span>
                </label>
                <p className="min-w-0 flex-1 text-[10px] leading-snug text-white/65 sm:pt-0.5">
                  {addAiPrefix
                    ? "Sends as @ai … unless your text already starts with @ai."
                    : "Enable to send every message to Meadow AI, or type @ai yourself."}
                </p>
              </div>

              {isRecording ? (
                <div className="flex items-center gap-3 py-2">
                  <span className="flex items-center gap-2 text-sm">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
                    Recording…
                  </span>
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="rounded-full bg-blue-500 px-4 py-2 text-sm"
                  >
                    Stop
                  </button>
                  <button
                    type="button"
                    onClick={cancelRecording}
                    className="rounded-full bg-red-500/30 px-3 py-2 text-sm"
                  >
                    Cancel
                  </button>
                </div>
              ) : recordedBlob ? (
                <div className="flex items-center gap-3 py-2">
                  <span className="text-sm">Voice note ready</span>
                  <button
                    type="button"
                    onClick={() => void sendVoiceNote()}
                    className="rounded-full bg-blue-500 px-4 py-2 text-sm"
                  >
                    Send
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecordedBlob(null)}
                    className="text-sm text-red-200 underline"
                  >
                    Discard
                  </button>
                </div>
              ) : (
                <div className="flex items-end gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setShowAttachmentOptions(!showAttachmentOptions)
                    }
                    disabled={isAiResponding || isSending}
                    className="rounded-full p-2 hover:bg-white/10 disabled:opacity-40"
                    aria-label="Attachments"
                  >
                    📎
                  </button>
                  <textarea
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                    placeholder="Type a message..."
                    rows={1}
                    disabled={isAiResponding || isSending}
                    className="min-h-[40px] max-h-28 flex-1 resize-y rounded-2xl border border-white/20 bg-white/90 px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-500 disabled:opacity-50"
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendText();
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => void startRecording()}
                    disabled={isAiResponding || isSending}
                    className="rounded-full p-2 hover:bg-white/10 disabled:opacity-40"
                    aria-label="Record voice"
                  >
                    🎤
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSendText()}
                    disabled={!textInput.trim() || isAiResponding || isSending}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-500 text-sm font-semibold text-white disabled:bg-white/30"
                    aria-label="Send"
                  >
                    {isAiResponding || isSending ? "…" : "➤"}
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
