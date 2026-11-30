"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

type ChatMessage = { id: string; user_id: string; phone: string; body: string | null; audio_url: string | null; created_at: string };
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
let supabase: SupabaseClient | null = null;
if (supabaseUrl && supabaseAnon) supabase = createClient(supabaseUrl, supabaseAnon);

const initials = (value: string) => value.replace(/\D/g, "").slice(-2) || "Q";

export default function Home() {
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [user, setUser] = useState<any>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [search, setSearch] = useState("");
  const [mobileInfo, setMobileInfo] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantDraft, setAssistantDraft] = useState("");
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [assistantMessages, setAssistantMessages] = useState<{ role: "user" | "assistant"; content: string }[]>([]);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const endRef = useRef<HTMLDivElement | null>(null);
  const configured = !!supabase;

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => setUser(session?.user ?? null));
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!supabase || !user) return;
    loadMessages();
    const channel = supabase.channel("qozy-community-room")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, payload => {
        setMessages(old => old.some(m => m.id === payload.new.id) ? old : [...old, payload.new as ChatMessage]);
      }).subscribe();
    return () => { void supabase?.removeChannel(channel); };
  }, [user]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages.length]);

  async function loadMessages() {
    if (!supabase) return;
    const { data, error } = await supabase.from("messages").select("*").order("created_at", { ascending: true }).limit(150);
    if (error) setStatus(error.message); else setMessages(data ?? []);
  }

  async function sendOtp() {
    if (!supabase) { setStatus("Connect your Supabase project to activate phone sign-in."); return; }
    setBusy(true);
    const { error } = await supabase.auth.signInWithOtp({ phone });
    setBusy(false);
    if (error) setStatus(error.message);
    else { setOtpSent(true); setStatus("Your verification code has been sent by SMS."); }
  }

  async function verifyOtp() {
    if (!supabase) return;
    setBusy(true);
    const { data, error } = await supabase.auth.verifyOtp({ phone, token: otp, type: "sms" });
    setBusy(false);
    if (error) setStatus(error.message); else setUser(data.user);
  }

  async function sendMessage(body: string | null, audioUrl: string | null = null) {
    if (!supabase || !user || (!body?.trim() && !audioUrl)) return;
    const { error } = await supabase.from("messages").insert({ user_id: user.id, phone: user.phone ?? "", body: body?.trim() || null, audio_url: audioUrl });
    if (error) setStatus(error.message); else setDraft("");
  }

  async function toggleRecording() {
    if (recording) { recorder.current?.stop(); setRecording(false); setStatus("Saving your voice note…"); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const media = new MediaRecorder(stream);
      recorder.current = media;
      chunks.current = [];
      media.ondataavailable = event => { if (event.data.size) chunks.current.push(event.data); };
      media.onstop = async () => {
        const blob = new Blob(chunks.current, { type: media.mimeType || "audio/webm" });
        stream.getTracks().forEach(track => track.stop());
        if (!supabase || !user) return;
        const path = user.id + "/" + Date.now() + ".webm";
        const { error } = await supabase.storage.from("voice-notes").upload(path, blob, { contentType: blob.type });
        if (error) { setStatus("Voice note could not be uploaded: " + error.message); return; }
        const { data } = supabase.storage.from("voice-notes").getPublicUrl(path);
        await sendMessage(null, data.publicUrl);
        setStatus("Voice note sent.");
      };
      media.start();
      setRecording(true);
      setStatus("Recording. Tap the microphone again to finish.");
    } catch {
      setStatus("Please allow microphone access to record a voice note.");
    }
  }

  async function askAssistant() {
    const question = assistantDraft.trim();
    if (!question || !supabase || assistantBusy) return;
    const nextMessages = [...assistantMessages, { role: "user" as const, content: question }];
    setAssistantMessages(nextMessages);
    setAssistantDraft("");
    setAssistantBusy(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Please sign in again to use the assistant.");
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ messages: nextMessages }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The assistant is unavailable.");
      setAssistantMessages(old => [...old, { role: "assistant", content: result.reply }]);
    } catch (error) {
      setAssistantMessages(old => [...old, { role: "assistant", content: error instanceof Error ? error.message : "Something went wrong." }]);
    } finally {
      setAssistantBusy(false);
    }
  }

  async function signOut() {
    await supabase?.auth.signOut();
    setUser(null);
    setMessages([]);
  }

  const visibleMessages = useMemo(() => messages.filter(message =>
    !search || (message.body ?? "").toLowerCase().includes(search.toLowerCase()) || message.phone.includes(search)
  ), [messages, search]);

  if (!user) return (
    <main className="login-screen">
      <div className="login-decoration decoration-one" /><div className="login-decoration decoration-two" />
      <section className="login-card">
        <div className="brand-lockup"><div className="brand-symbol">c</div><span>CHATTO<span className="brand-light">RA</span></span></div>
        <div className="login-art"><div className="art-bubble bubble-a">Hey there! <span>✦</span></div><div className="art-bubble bubble-b">Good to see you 👋</div><div className="art-orbit">C</div></div>
        <p className="overline">YOUR PEOPLE. YOUR CONVERSATIONS.</p>
        <h1>Make every<br /><em>hello</em> count.</h1>
        <p className="login-copy">A little closer, wherever life takes you. Sign in to continue to CHATTORA.</p>
        <div className="login-form">
          <label htmlFor="phone">PHONE NUMBER</label>
          <input id="phone" type="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="+234 800 000 0000" autoComplete="tel" />
          {otpSent && <><label htmlFor="otp">VERIFICATION CODE</label><input id="otp" value={otp} onChange={e => setOtp(e.target.value)} placeholder="Enter SMS code" inputMode="numeric" autoComplete="one-time-code" /></>}
          <button className="button-primary" disabled={busy || !phone.trim()} onClick={otpSent ? verifyOtp : sendOtp}>{busy ? "PLEASE WAIT…" : otpSent ? "VERIFY & SIGN IN  →" : "CONTINUE WITH PHONE  →"}</button>
          {otpSent && <button className="link-button" onClick={() => { setOtpSent(false); setOtp(""); }}>Use a different number</button>}
          <div className="login-footnote"><span className="lock-icon">♧</span>{configured ? "Your sign-in code will arrive by SMS." : "Preview setup · connect Supabase to activate sign-in."}</div>
          {status && <p className="login-status">{status}</p>}
        </div>
        <p className="legal-note">CHATTORA · BUILT WITH CARE BY BIBATECH</p>
      </section>
      <div className="login-side-note">GOOD CONVERSATIONS<br /><b>START HERE.</b></div>
    </main>
  );

  return (
    <main className="app-frame">
      <aside className="left-rail">
        <div className="rail-logo">c</div>
        <button className="rail-button selected" title="Chats">▤</button>
        <button className="rail-button" title="Status" onClick={() => setStatus("Status updates are coming in a future upgrade.")}>◉</button>
        <button className="rail-button" title="Calls" onClick={() => setStatus("Voice and video calls are on the roadmap.")}>⌕</button>
        <div className="rail-spacer" />
        <button className="rail-button" title="Help" onClick={() => setStatus("CHATTORA help: messaging and voice notes are available in this preview.")}>?</button>
        <button className="rail-user" title="Sign out" onClick={signOut}>{initials(user.phone ?? "")}</button>
      </aside>

      <aside className="inbox-panel">
        <div className="inbox-heading"><div><p className="overline">YOUR SPACE</p><h2>Messages<span className="heading-period">.</span></h2></div><button className="round-action" title="New chat" onClick={() => setStatus("Private one-to-one chats are being added next.")}>＋</button></div>
        <div className="inbox-search"><span>⌕</span><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search messages" /><kbd>⌘ K</kbd></div>
        <div className="inbox-tabs"><span className="tab-active">All chats</span><button onClick={() => setStatus("Unread filtering will be available with private inboxes.")}>Unread</button><button onClick={() => setStatus("Groups are coming in a future upgrade.")}>Groups</button></div>
        <div className="inbox-section-label">YOUR CONVERSATION</div>
        <button className="conversation-item active-item">
          <div className="conversation-avatar">Q<span className="avatar-presence" /></div>
          <div className="conversation-details"><div className="conversation-title"><b>CHATTORA Community</b><time>Live room</time></div><p>{messages.length ? (messages[messages.length - 1].body || "🎙 Voice message") : "Start the conversation…"}</p></div>
          <span className="active-indicator" />
        </button>
        <div className="empty-inbox"><div className="empty-icon">✳</div><b>Your chats, all in one place.</b><p>Private conversations and group chats are next on the roadmap.</p></div>
        <div className="inbox-bottom"><div className="mini-user">{initials(user.phone ?? "")}</div><div><b>{user.phone ?? "My account"}</b><small>Signed in to CHATTORA</small></div><button onClick={signOut} title="Sign out">↗</button></div>
      </aside>

      <section className="chat-panel">
        <header className="chat-topbar">
          <div className="chat-person"><div className="conversation-avatar top-avatar">Q<span className="avatar-presence" /></div><div><b>CHATTORA Community</b><p><span className="live-dot" /> {configured ? "Live room · Real-time sync" : "Preview mode"}</p></div></div>
          <div className="topbar-actions"><button title="Ask CHATTORA AI" onClick={() => setAssistantOpen(v => !v)}>✦ AI</button><button title="Search in conversation" onClick={() => document.querySelector<HTMLInputElement>(".inbox-search input")?.focus()}>⌕</button><button title="Conversation details" onClick={() => setMobileInfo(v => !v)}>ⓘ</button></div>
        </header>
        {mobileInfo && <div className="info-strip">This is the current shared community room. Private one-to-one conversations are not enabled yet.</div>}
        <div className="chat-canvas">
          <div className="date-divider"><span>WELCOME TO CHATTORA</span></div>
          <div className="intro-card"><div className="intro-spark">✳</div><p className="overline">A FRESH WAY TO CONNECT</p><h3>Good to have<br />you <em>here.</em></h3><p>Say hello, share a thought, or send a voice note. This is your community room.</p><div className="intro-tags"><span>✦ Be kind</span><span>◉ Stay safe</span><span>♡ Keep in touch</span></div></div>
          {visibleMessages.map(message => {
            const mine = message.user_id === user.id;
            return <div className={mine ? "message-row mine-row" : "message-row"} key={message.id}>
              {!mine && <div className="sender-avatar">{initials(message.phone)}</div>}
              <div className="message-content">{!mine && <span className="sender-name">{message.phone || "CHATTORA member"}</span>}<div className="message-bubble">{message.body && <p>{message.body}</p>}{message.audio_url && <audio controls src={message.audio_url} />}<div className="message-meta"><time>{new Date(message.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>{mine && <span>✓</span>}</div></div></div>
              {mine && <div className="sender-avatar own-avatar">{initials(user.phone ?? "")}</div>}
            </div>;
          })}
          <div ref={endRef} />
          {!visibleMessages.length && search && <div className="no-results">No messages match “{search}”.</div>}
        </div>
        {assistantOpen && <section className="assistant-panel">
          <div className="assistant-heading"><div><b>✦ CHATTORA AI</b><small>Powered by Groq</small></div><button onClick={() => setAssistantOpen(false)} aria-label="Close assistant">×</button></div>
          <div className="assistant-thread">
            {!assistantMessages.length && <p className="assistant-welcome">Hello! I'm your CHATTORA assistant. Ask me a question, get ideas, or ask for help.</p>}
            {assistantMessages.map((item, index) => <div className={item.role === "user" ? "assistant-user" : "assistant-reply"} key={index}>{item.content}</div>)}
            {assistantBusy && <p className="assistant-loading">Thinking…</p>}
          </div>
          <form className="assistant-compose" onSubmit={event => { event.preventDefault(); void askAssistant(); }}>
            <input value={assistantDraft} onChange={event => setAssistantDraft(event.target.value)} placeholder="Ask anything…" />
            <button type="submit" disabled={!assistantDraft.trim() || assistantBusy}>Send</button>
          </form>
        </section>}
        <footer className="composer-area">
          <div className="composer-box">
            <button className={recording ? "composer-tool recording-tool" : "composer-tool"} onClick={toggleRecording} title={recording ? "Stop recording" : "Record a voice note"}>{recording ? "■" : "🎙"}</button>
            <input value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void sendMessage(draft); } }} placeholder="Write something nice…" disabled={!configured} />
            <span className="composer-hint">Enter ↵</span>
            <button className="send-button" onClick={() => void sendMessage(draft)} disabled={!draft.trim() || !configured}>Send <span>↗</span></button>
          </div>
          <p className="composer-caption">A little kindness goes a long way. <span>{status}</span></p>
        </footer>
      </section>
    </main>
  );
}
