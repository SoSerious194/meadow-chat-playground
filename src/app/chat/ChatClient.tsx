"use client";

import dynamic from "next/dynamic";

const MeadowChatPlayground = dynamic(
  () =>
    import("@/components/MeadowChatPlayground").then(
      (m) => m.MeadowChatPlayground,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-amber-700 via-emerald-800 to-emerald-950 text-white">
        <p>Loading chat…</p>
      </div>
    ),
  },
);

export function ChatClient() {
  return <MeadowChatPlayground />;
}
