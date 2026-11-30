# CHATTORA by BIBATECH

A responsive messaging website built with Next.js and Supabase.

## Current code
- CHATTORA branding and responsive chat interface.
- Phone-number OTP authentication UI using Supabase Auth (requires an SMS provider).
- Existing shared-room text and voice-note prototype (`messages` table).
- New private-chat database design in `supabase/schema_v2.sql`.
- Authenticated server-side Groq assistant endpoint at `POST /api/assistant`. The Groq key is read only on the server.

## Setup
1. Create a Supabase project and enable Phone authentication.
2. Configure an SMS provider in Supabase Authentication.
3. For the new private-chat architecture, run `supabase/schema_v2.sql` in the Supabase SQL Editor. This creates profiles, direct/group conversations, memberships, messages, read/delivery receipt records, blocks, reports, push-subscription records, and a private media bucket with row-level security.
4. Copy `.env.example` to `.env.local` and add your Supabase URL, anon key, and Groq API key.
5. Install packages with `npm install`; start locally with `npm run dev`.

## Environment variables
- `NEXT_PUBLIC_SUPABASE_URL`: Supabase project URL.
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: Supabase public anon key.
- `GROQ_API_KEY`: Secret Groq key. Keep this server-side; never prefix it with `NEXT_PUBLIC_` or commit a real key.

## Important implementation status
The existing chat screen still uses the original shared `messages` prototype. The new `chat_messages` schema and AI route are backend foundations and are not yet wired into the chat UI.

Not yet implemented end-to-end: private/group chat screens and workflows, actual delivery/read receipt updates, message deletion UI and server enforcement, online presence, browser/mobile push delivery, media upload UI using private signed URLs, voice/video calls, end-to-end encryption, contact discovery, and production moderation/rate limiting. A database table for push subscriptions is not a push notification service. Calls require WebRTC signaling plus TURN or a managed calling provider. End-to-end encryption requires a vetted protocol and key management; it must not be improvised.

Do not describe this starter as a complete or production-ready WhatsApp replacement until these features are implemented and tested. Before launch, test Supabase RLS with separate user accounts and review SMS, storage, abuse prevention, backups, and privacy settings.
