"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

type ChatMessage = {
  id: string;
  conversation_id: string;
  sender_id: string;
  message_type: "text" | "voice" | "image" | "video" | "file" | "system";
  body: string | null;
  media_path: string | null;
  created_at: string;
  deleted_for_everyone_at: string | null;
};
type ChatItem = { id: string; kind: "direct" | "group"; title: string | null; otherUserId: string | null; displayName: string; lastMessage: string; updatedAt: string; isOnline: boolean; lastSeenAt: string | null };
type Receipt = { message_id: string; user_id: string; delivered_at: string | null; read_at: string | null };

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
let supabase: SupabaseClient | null = null;
if (supabaseUrl && supabaseAnon) supabase = createClient(supabaseUrl, supabaseAnon);

const initials = (value: string) => value.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || "C";

export default function Home() {
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [user, setUser] = useState<any>(null);
  const [chats, setChats] = useState<ChatItem[]>([]);
  const [activeConversationId, setActiveConversationId] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [search, setSearch] = useState("");
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newChatPhone, setNewChatPhone] = useState("");
  const [mobileInfo, setMobileInfo] = useState(false);
  const [mobileInboxOpen, setMobileInboxOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantDraft, setAssistantDraft] = useState("");
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [assistantMessages, setAssistantMessages] = useState<{ role: "user" | "assistant"; content: string }[]>([]);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const endRef = useRef<HTMLDivElement | null>(null);
  const configured = !!supabase;
  const activeChat = chats.find(chat => chat.id === activeConversationId) ?? null;

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => setUser(session?.user ?? null));
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!supabase || !user) return;
    void loadChats();
    const channel = supabase.channel("chattora-user-" + user.id)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_messages" }, payload => {
        const row = payload.new as ChatMessage;
        if (row?.conversation_id === activeConversationId) void loadMessages(activeConversationId);
        void loadChats();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "message_receipts" }, () => {
        if (activeConversationId) void loadReceipts(activeConversationId);
      })
      .subscribe();
    return () => { void supabase?.removeChannel(channel); };
  }, [user, activeConversationId]);

  useEffect(() => {
    if (supabase && user && activeConversationId) void loadMessages(activeConversationId);
  }, [user, activeConversationId]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages.length]);

  async function loadChats() {
    if (!supabase || !user) return;
    const { data: memberships, error: membershipError } = await supabase.from("conversation_members").select("conversation_id").eq("user_id", user.id);
    if (membershipError) { setStatus(membershipError.message); return; }
    const ids = (memberships ?? []).map(item => item.conversation_id);
    if (!ids.length) { setChats([]); setActiveConversationId(""); return; }
    const [{ data: conversations, error }, { data: members }, { data: profiles }] = await Promise.all([
      supabase.from("conversations").select("id,kind,title,updated_at").in("id", ids).order("updated_at", { ascending: false }),
      supabase.from("conversation_members").select("conversation_id,user_id").in("conversation_id", ids),
      supabase.from("profiles").select("id,display_name,about,is_online,last_seen_at").limit(500),
    ]);
    if (error) { setStatus(error.message); return; }
    const profileMap = new Map((profiles ?? []).map(profile => [profile.id, profile] as const));
    const list: ChatItem[] = [];
    for (const conversation of conversations ?? []) {
      const other = (members ?? []).find(member => member.conversation_id === conversation.id && member.user_id !== user.id);
      const profile = other ? profileMap.get(other.user_id) : null;
      const { data: latest } = await supabase.from("chat_messages").select("body,message_type,created_at").eq("conversation_id", conversation.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
      list.push({
        id: conversation.id,
        kind: conversation.kind,
        title: conversation.title,
        otherUserId: other?.user_id ?? null,
        displayName: conversation.kind === "group" ? (conversation.title || "Group chat") : (profile?.display_name || "CHATTORA member"),
        lastMessage: latest?.body || (latest?.message_type === "voice" ? "🎙 Voice message" : "Start a conversation"),
        updatedAt: latest?.created_at || conversation.updated_at,
        isOnline: !!profile?.is_online,
        lastSeenAt: profile?.last_seen_at ?? null,
      });
    }
    list.sort((a,b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    setChats(list);
    if (!activeConversationId && list.length) setActiveConversationId(list[0].id);
  }

  async function loadMessages(conversationId: string) {
    if (!supabase || !user) return;
    const { data, error } = await supabase.from("chat_messages").select("*").eq("conversation_id", conversationId).order("created_at", { ascending: true }).limit(200);
    if (error) { setStatus(error.message); return; }
    const messageIds = (data ?? []).map(message => message.id);
    const [{ data: hidden }, { data: allReceipts }] = await Promise.all([
      messageIds.length ? supabase.from("message_hidden_for").select("message_id").eq("user_id", user.id).in("message_id", messageIds) : Promise.resolve({ data: [] as any[] }),
      messageIds.length ? supabase.from("message_receipts").select("*").in("message_id", messageIds) : Promise.resolve({ data: [] as any[] }),
    ]);
    const hiddenIds = new Set((hidden ?? []).map(item => item.message_id));
    const visible = (data ?? []).filter(message => !hiddenIds.has(message.id));
    setMessages(visible);
    setReceipts(allReceipts ?? []);
    const incoming = visible.filter(message => message.sender_id !== user.id);
    if (incoming.length) {
      const now = new Date().toISOString();
      await supabase.from("message_receipts").upsert(
        incoming.map(message => ({ message_id: message.id, user_id: user.id, delivered_at: now, read_at: now })),
        { onConflict: "message_id,user_id" }
      );
      void loadReceipts(conversationId);
    }
  }

  async function loadReceipts(conversationId: string) {
    if (!supabase) return;
    const { data: ownMessages } = await supabase.from("chat_messages").select("id").eq("conversation_id", conversationId).limit(200);
    const ids = (ownMessages ?? []).map(item => item.id);
    if (!ids.length) { setReceipts([]); return; }
    const { data } = await supabase.from("message_receipts").select("*").in("message_id", ids);
    setReceipts(data ?? []);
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

  async function startDirectChat() {
    if (!supabase || !newChatPhone.trim()) return;
    setBusy(true);
    const { data, error } = await supabase.rpc("create_direct_conversation_by_phone", { p_phone: newChatPhone.trim() });
    setBusy(false);
    if (error) { setStatus(error.message); return; }
    const id = data as string;
    setNewChatOpen(false);
    setNewChatPhone("");
    await loadChats();
    setActiveConversationId(id);
    setStatus("Private conversation opened.");
  }

  async function sendMessage(body: string | null, mediaPath: string | null = null, type: "text" | "voice" = "text") {
    if (!supabase || !user || !activeConversationId || (!body?.trim() && !mediaPath)) {
      if (!activeConversationId) setStatus("Start a private chat before sending a message.");
      return;
    }
    const { error } = await supabase.from("chat_messages").insert({
      conversation_id: activeConversationId,
      sender_id: user.id,
      message_type: type,
      body: body?.trim() || null,
      media_path: mediaPath,
    });
    if (error) setStatus(error.message);
    else { setDraft(""); await loadMessages(activeConversationId); await loadChats(); }
  }

  async function toggleRecording() {
    if (recording) { recorder.current?.stop(); setRecording(false); setStatus("Saving your voice note…"); return; }
    if (!activeConversationId) { setStatus("Open a private chat before recording a voice note."); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const media = new MediaRecorder(stream);
      recorder.current = media;
      chunks.current = [];
      media.ondataavailable = event => { if (event.data.size) chunks.current.push(event.data); };
      media.onstop = async () => {
        const blob = new Blob(chunks.current, { type: media.mimeType || "audio/webm" });
        stream.getTracks().forEach(track => track.stop());
        if (!supabase || !user || !activeConversationId) return;
        const path = user.id + "/" + activeConversationId + "/" + Date.now() + ".webm";
        const { error } = await supabase.storage.from("chat-media").upload(path, blob, { contentType: blob.type });
        if (error) { setStatus("Voice note could not be uploaded: " + error.message); return; }
        await sendMessage(null, path, "voice");
        setStatus("Voice note sent.");
      };
      media.start();
      setRecording(true);
      setStatus("Recording. Tap the microphone again to finish.");
    } catch {
      setStatus("Please allow microphone access to record a voice note.");
    }
  }

  async function deleteMessage(message: ChatMessage, everyone: boolean) {
    if (!supabase) return;
    const { error } = everyone
      ? await supabase.rpc("delete_message_for_everyone", { p_message_id: message.id })
      : await supabase.rpc("delete_message_for_me", { p_message_id: message.id });
    if (error) setStatus(error.message);
    else { setStatus(everyone ? "Message deleted for everyone." : "Message deleted for you."); if (activeConversationId) await loadMessages(activeConversationId); }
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
    } finally { setAssistantBusy(false); }
  }

  async function signOut() {
    if (supabase && user) await supabase.from("profiles").update({ is_online: false, last_seen_at: new Date().toISOString() }).eq("id", user.id);
    await supabase?.auth.signOut();
    setUser(null); setChats([]); setMessages([]); setActiveConversationId("");
  }

  useEffect(() => {
    if (!supabase || !user) return;
    const updatePresence = () => { void supabase?.from("profiles").update({ is_online: document.visibilityState === "visible", last_seen_at: new Date().toISOString() }).eq("id", user.id); };
    updatePresence();
    const interval = window.setInterval(updatePresence, 60000);
    document.addEventListener("visibilitychange", updatePresence);
    return () => { window.clearInterval(interval); document.removeEventListener("visibilitychange", updatePresence); };
  }, [user]);

  const visibleChats = useMemo(() => chats.filter(chat => chat.displayName.toLowerCase().includes(search.toLowerCase()) || chat.lastMessage.toLowerCase().includes(search.toLowerCase())), [chats, search]);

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
        <button className="rail-button" title="Status" onClick={() => setStatus("Status updates are planned for a later release.")}>◉</button>
        <button className="rail-button" title="Calls" onClick={() => setStatus("Voice and video calls are planned for a later release.")}>⌕</button>
        <div className="rail-spacer" />
        <button className="rail-button" title="Help" onClick={() => setStatus("CHATTORA by BIBATECH")}>?</button>
        <button className="rail-user" title="Sign out" onClick={signOut}>{initials(user.phone ?? "")}</button>
      </aside>

      <aside className={mobileInboxOpen ? "inbox-panel mobile-inbox-open" : "inbox-panel"}>
        <div className="inbox-heading"><div><p className="overline">YOUR SPACE</p><h2>Messages<span className="heading-period">.</span></h2></div><button className="round-action" title="New private chat" onClick={() => setNewChatOpen(true)}>＋</button></div>
        <div className="inbox-search"><span>⌕</span><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search chats" /></div>
        <div className="inbox-tabs"><span className="tab-active">All chats</span><span>Private</span><span>Groups</span></div>
        <div className="inbox-section-label">YOUR CONVERSATIONS</div>
        <div className="conversation-list">
          {visibleChats.map(chat => <button className={activeConversationId === chat.id ? "conversation-item active-item" : "conversation-item"} key={chat.id} onClick={() => { setActiveConversationId(chat.id); setMobileInboxOpen(false); }}>
            <div className="conversation-avatar">{initials(chat.displayName)}{chat.isOnline && <span className="avatar-presence" />}</div>
            <div className="conversation-details"><div className="conversation-title"><b>{chat.displayName}</b><time>{new Date(chat.updatedAt).toLocaleDateString()}</time></div><p>{chat.lastMessage}</p></div>
            {activeConversationId === chat.id && <span className="active-indicator" />}
          </button>)}
          {!visibleChats.length && <div className="empty-inbox"><div className="empty-icon">✳</div><b>No conversations yet.</b><p>Tap + to start a private chat using someone's phone number.</p></div>}
        </div>
        <div className="inbox-bottom"><div className="mini-user">{initials(user.phone ?? "")}</div><div><b>{user.phone ?? "My account"}</b><small>Signed in to CHATTORA</small></div><button onClick={signOut} title="Sign out">↗</button></div>
      </aside>

      <section className="chat-panel">
        <header className="chat-topbar">
          <div className="chat-person"><button className="mobile-back-button" title="Open chats" onClick={() => setMobileInboxOpen(true)}>☰</button><div className="conversation-avatar top-avatar">{initials(activeChat?.displayName || "C")}{activeChat?.isOnline && <span className="avatar-presence" />}</div><div><b>{activeChat?.displayName || "Your private chats"}</b><p>{activeChat ? (activeChat.isOnline ? <><span className="live-dot" /> Online</> : activeChat.lastSeenAt ? "Last seen " + new Date(activeChat.lastSeenAt).toLocaleString() : "Offline") : "Start a conversation"}</p></div></div>
          <div className="topbar-actions"><button title="Ask CHATTORA AI" onClick={() => setAssistantOpen(v => !v)}>✦ AI</button><button title="Conversation details" onClick={() => setMobileInfo(v => !v)}>ⓘ</button></div>
        </header>
        {mobileInfo && <div className="info-strip">Messages in private conversations are visible only to their members. CHATTORA is still adding more privacy and safety features.</div>}
        <div className="chat-canvas">
          {!activeChat ? <div className="intro-card"><div className="intro-spark">✳</div><p className="overline">WELCOME TO CHATTORA</p><h3>Your people,<br /><em>closer.</em></h3><p>Start a private conversation using the + button in your inbox.</p><div className="intro-tags"><span>✦ Be kind</span><span>◉ Stay safe</span><span>♡ Keep in touch</span></div></div> : messages.map(message => {
            const mine = message.sender_id === user.id;
            const receipt = receipts.filter(item => item.message_id === message.id && item.user_id !== user.id);
            const read = receipt.some(item => !!item.read_at);
            const delivered = receipt.some(item => !!item.delivered_at);
            return <div className={mine ? "message-row mine-row" : "message-row"} key={message.id}>
              {!mine && <div className="sender-avatar">{initials(activeChat.displayName)}</div>}
              <div className="message-content">
                <div className="message-bubble">
                  {message.deleted_for_everyone_at ? <p><i>This message was deleted.</i></p> : <>
                    {message.body && <p>{message.body}</p>}
                    {message.message_type === "voice" && message.media_path && <VoiceNote path={message.media_path} />}
                  </>}
                  <div className="message-meta"><time>{new Date(message.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>{mine && <span className={read ? "ticks read" : "ticks"}>{delivered ? "✓✓" : "✓"}</span>}</div>
                </div>
                <div className="message-actions">
                  <button onClick={() => void deleteMessage(message, false)}>Delete for me</button>
                  {mine && !message.deleted_for_everyone_at && <button onClick={() => void deleteMessage(message, true)}>Delete for everyone</button>}
                </div>
              </div>
              {mine && <div className="sender-avatar own-avatar">{initials(user.phone ?? "")}</div>}
            </div>;
          })}
          <div ref={endRef} />
        </div>
        {newChatOpen && <div className="modal-backdrop"><form className="new-chat-modal" onSubmit={event => { event.preventDefault(); void startDirectChat(); }}>
          <div className="modal-title"><div><b>Start a private chat</b><p>Enter their CHATTORA phone number with country code.</p></div><button type="button" onClick={() => setNewChatOpen(false)}>×</button></div>
          <label htmlFor="new-chat-phone">PHONE NUMBER</label>
          <input id="new-chat-phone" type="tel" value={newChatPhone} onChange={event => setNewChatPhone(event.target.value)} placeholder="+2348012345678" />
          <button className="button-primary" disabled={busy || !newChatPhone.trim()}>{busy ? "PLEASE WAIT…" : "OPEN PRIVATE CHAT →"}</button>
        </form></div>}
        {assistantOpen && <section className="assistant-panel">
          <div className="assistant-heading"><div><b>✦ CHATTORA AI</b><small>Powered by Groq</small></div><button onClick={() => setAssistantOpen(false)} aria-label="Close assistant">×</button></div>
          <div className="assistant-thread">
            {!assistantMessages.length && (<div className="assistant-welcome-wrap"><p className="assistant-welcome">Hello! I'm your CHATTORA assistant. Ask me anything — writing, coding, school, ideas, or help using CHATTORA.</p><div className="assistant-suggestions"><button type="button" onClick={() => setAssistantDraft("Help me write a friendly message.")}>Write a message</button><button type="button" onClick={() => setAssistantDraft("Explain something to me simply.")}>Explain a topic</button></div></div>)}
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
            <button className={recording ? "composer-tool recording-tool" : "composer-tool"} onClick={toggleRecording} title={recording ? "Stop recording" : "Record a voice note"} disabled={!activeChat}>{recording ? "■" : "🎙"}</button>
            <input value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void sendMessage(draft); } }} placeholder={activeChat ? "Write a message…" : "Open a chat to start messaging"} disabled={!activeChat} />
            <span className="composer-hint">Enter ↵</span>
            <button className="send-button" onClick={() => void sendMessage(draft)} disabled={!draft.trim() || !activeChat}>Send <span>↗</span></button>
          </div>
          <p className="composer-caption">A little kindness goes a long way. <span>{status}</span></p>
        </footer>
      </section>
    </main>
  );
}

function VoiceNote({ path }: { path: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    supabase.storage.from("chat-media").createSignedUrl(path, 3600).then(({ data }) => {
      if (active && data?.signedUrl) setUrl(data.signedUrl);
    });
    return () => { active = false; };
  }, [path]);
  return url ? <audio controls src={url} /> : <span className="audio-loading">Loading voice note…</span>;
}
