# Porting changes between playground, mobile, and production app

This playground is standalone, but it keeps the same Meadow API route names as the production app so server-side changes can be copied over with minimal diff.

## Matching route names

- `src/app/api/meadow-ai-chat/route.ts`
- `src/app/api/meadow-ai-corrections/route.ts`
- `src/app/api/meadow-ai-reorder/route.ts`
- `src/app/api/search-exercises/route.ts`
- `src/app/api/update-embedding/route.ts`

## Recommended workflow

1. Prototype UI and API behavior in the playground.
2. If the request/response contract changes, port the same route file into the production app first.
3. Then port the matching mobile caller in `DragonMobile`.
4. Re-sync `meadowSystemPrompt.ts` from mobile if you change the prompt there.

## Shared parity areas

- `src/lib/chat/supabaseChatService.ts` mirrors the mobile chat storage/realtime layer.
- `src/lib/meadow/loadClientData.ts` mirrors the mobile client context loader.
- `src/lib/meadow/meadowChatRag.ts` now calls the local playground routes, not an external deployment.

## Environment notes

- This project needs Supabase anon + service role keys and `OPENAI_API_KEY`.
- `NEXT_PUBLIC_APP_URL` is optional locally, but helpful when you deploy the playground somewhere other than localhost.
