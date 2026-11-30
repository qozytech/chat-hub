# CHATTORA by BIBATECH

A responsive private messaging website built with Next.js and Supabase.

## Implemented in the current code
- CHATTORA branding and responsive messaging interface.
- Phone-number OTP sign-in UI using Supabase Auth (requires a configured SMS provider).
- Private one-to-one conversation creation by exact phone number through a server-side SQL function.
- Member-only message reads and sends using Supabase row-level security.
- Real-time private text message updates.
- Private voice-note upload to the `chat-media` bucket and time-limited signed playback URLs.
- Read/delivery receipt records and blue double ticks when a recipient opens the conversation.
- Delete for me and delete for everyone (15-minute sender window).
- Online and last-seen profile heartbeat.
- Authenticated server-side Groq assistant endpoint at `POST /api/assistant`.

## Required setup
1. Create a Supabase project and enable Phone authentication.
2. Configure an SMS provider in Supabase Authentication.
3. Run `supabase/schema_v2.sql` in the Supabase SQL Editor. The current frontend expects this schema; it no longer uses the old public shared-room `messages` table.
4. Copy `.env.example` to `.env.local` and set the Supabase project URL, anon key, and Groq API key.
5. Install dependencies with `npm install` and start locally with `npm run dev`.

## Environment variables
- `NEXT_PUBLIC_SUPABASE_URL`: Supabase project URL.
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: Supabase public anon key.
- `GROQ_API_KEY`: Secret Groq key. Keep it server-side; never prefix it with `NEXT_PUBLIC_` or commit a real key.

## Not yet complete
Group creation and group administration, image/video/document sharing, browser/mobile push delivery, voice/video calls, end-to-end encryption, contact discovery, profile editing, blocking/reporting screens, ad network integration, and production abuse controls are not yet complete. Database tables for some planned capabilities are foundations only. A push-subscription table is not a push notification service. Calls require WebRTC signaling plus TURN or a managed provider. End-to-end encryption needs a vetted protocol and key management; it must not be improvised.

Before public launch, run the schema on the actual Supabase project, test with at least two separate phone accounts, verify RLS and private media access, configure SMS and Groq secrets, and test the production build. Do not claim the application is a complete or production-ready WhatsApp replacement until remaining features and security tests are complete.
