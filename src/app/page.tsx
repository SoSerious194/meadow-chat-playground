import Link from "next/link";

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-zinc-950 px-6 text-center text-white">
      <div>
        <h1 className="text-2xl font-semibold">Meadow Chat Playground</h1>
        <p className="mt-2 max-w-md text-sm text-white/65">
          Web sandbox for the same coach chat +{" "}
          <code className="rounded bg-white/10 px-1">@ai</code> Meadow flow as
          DragonMobile&apos;s Meadow AI screen.
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-3">
        <Link
          href="/login?next=/chat"
          className="rounded-full bg-amber-500 px-6 py-2.5 text-sm font-semibold text-white hover:bg-amber-400"
        >
          Sign in to open chat
        </Link>
      </div>
    </div>
  );
}
