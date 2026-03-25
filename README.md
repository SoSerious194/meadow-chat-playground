# Meadow Chat Playground

Standalone Next.js app to edit, test, and extend the Meadow coach-chat + `@ai` experience as a self-contained project. The playground now owns the same local API route names as the production app so porting changes later is mostly copy/paste.

## Setup

1. Copy `.env.local.example` to `.env.local`.
2. Fill in Supabase + OpenAI env vars.
3. Optional: add Cloudflare env vars for image/video uploads.

```bash
cd meadow-chat-playground
npm install
npm run dev
```

Open `http://localhost:3000` -> sign in -> chat.

## Local API routes

- `/api/meadow-ai-chat`
- `/api/meadow-ai-corrections`
- `/api/meadow-ai-reorder`
- `/api/search-exercises`
- `/api/update-embedding`

## Porting

See `docs/PORTING.md`.
