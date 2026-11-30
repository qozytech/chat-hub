# QOZY CHAT

A responsive WhatsApp-inspired chat starter built with Next.js and Supabase.

## Included
- Phone-number OTP sign-in (requires a configured Supabase SMS provider)
- Realtime message updates
- Text messaging stored in Supabase Postgres
- Voice-note recording in the browser and audio upload to Supabase Storage
- Responsive mobile-first interface

## Setup
1. Create a Supabase project.
2. In Supabase Authentication, enable Phone and configure an SMS provider.
3. Run `supabase/schema.sql` in the Supabase SQL Editor.
4. Copy `.env.example` to `.env.local` and set the Supabase project URL and anon key.
5. Install dependencies with `npm install`, then run `npm run dev`.
6. In Vercel, add the same environment variables before production use.

## Important production work
This starter does not yet provide device push notifications, end-to-end encryption, contact discovery, group chats, or production moderation/abuse controls. Browser notification permission alone is not equivalent to reliable phone push notifications. Configure a push provider (for example Firebase Cloud Messaging) and a service worker before advertising push support. Review storage access and message visibility policies for your intended privacy model before public launch.
