import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

type ChatTurn = { role: "user" | "assistant"; content: string };

export async function POST(request: NextRequest) {
  try {
    const authorization = request.headers.get("authorization");
    const token = authorization?.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";

    if (!token) {
      return NextResponse.json({ error: "Sign in to use the CHATTORA assistant." }, { status: 401 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const groqApiKey = process.env.GROQ_API_KEY;

    if (!supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json({ error: "Authentication is not configured on the server." }, { status: 503 });
    }
    if (!groqApiKey) {
      return NextResponse.json({ error: "The CHATTORA AI assistant is not configured yet." }, { status: 503 });
    }

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return NextResponse.json({ error: "Your session has expired. Please sign in again." }, { status: 401 });
    }

    const payload = await request.json() as { messages?: ChatTurn[] };
    const messages = Array.isArray(payload.messages) ? payload.messages : [];
    const safeMessages = messages
      .filter((item): item is ChatTurn =>
        !!item &&
        (item.role === "user" || item.role === "assistant") &&
        typeof item.content === "string" &&
        item.content.trim().length > 0
      )
      .slice(-12)
      .map(item => ({ role: item.role, content: item.content.slice(0, 4000) }));

    if (!safeMessages.length || safeMessages[safeMessages.length - 1].role !== "user") {
      return NextResponse.json({ error: "Send a message to the assistant first." }, { status: 400 });
    }

    const groqResponse = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${groqApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
        messages: [
          {
            role: "system",
            content: "You are CHATTORA Assistant, a helpful assistant inside CHATTORA by BIBATECH. Be friendly, concise, and safe. Do not claim to send messages, make calls, or change account settings; explain that you can only provide guidance.",
          },
          ...safeMessages,
        ],
        temperature: 0.6,
        max_tokens: 700,
      }),
      signal: AbortSignal.timeout(25000),
    });

    if (!groqResponse.ok) {
      const providerError = await groqResponse.json().catch(() => null) as { error?: { message?: string; code?: string } } | null;
      const detail = providerError?.error?.message || `Groq returned HTTP ${groqResponse.status}.`;
      const status = groqResponse.status === 401 || groqResponse.status === 403 ? 503 : groqResponse.status === 429 ? 429 : 502;
      return NextResponse.json({ error: `Groq AI error: ${detail}` }, { status });
    }

    const result = await groqResponse.json() as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const reply = result.choices?.[0]?.message?.content?.trim();
    if (!reply) {
      return NextResponse.json({ error: "The assistant returned an empty response. Please try again." }, { status: 502 });
    }

    return NextResponse.json({ reply });
  } catch {
    return NextResponse.json({ error: "Unable to reach the assistant right now. Please try again." }, { status: 500 });
  }
}
