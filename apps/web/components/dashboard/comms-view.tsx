"use client";

import { Fragment, useCallback, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { Agent, Channel, Message } from "@/lib/dashboard-types";
import { formatWib, formatWibDate, wibDayKey } from "@/components/dashboard/dashboard-utils";

const MESSAGE_TYPES: Message["message_type"][] = ["NOTE", "TASK", "HANDOFF", "ALERT", "DONE"];
const COMMAND_CHANNELS = ["general", "handoff", "alerts"];
const PRESENCE_WINDOW_MS = 2 * 60 * 1000;

type CommsViewProps = {
  agents: Agent[];
  channels: Channel[];
  selectedChannelId: string;
  selectedMessages: Message[];
  messageBody: string;
  messageType: Message["message_type"];
  mentionIds: string[];
  busy: string;
  now: number;
  unreadByChannel: Record<string, number>;
  replyToId: string | null;
  replyToMessage: Message | null;
  messagesById: Map<string, Message>;
  unansweredIds: Set<string>;
  onSelectChannel: (id: string) => void;
  onOpenDm: (agent: Agent) => void;
  onMessageBodyChange: (value: string) => void;
  onMessageTypeChange: (value: Message["message_type"]) => void;
  onAddMention: (id: string) => void;
  onRemoveMention: (id: string) => void;
  onReplyTo: (id: string | null) => void;
  onSendMessage: (event: FormEvent<HTMLFormElement>) => void;
};

function channelLabel(channel: Channel | undefined, agents: Agent[]) {
  if (!channel) return "Choose a channel";
  if (channel.channel_type === "group") return `#${channel.name}`;
  const agent = agents.find((item) => channel.member_agent_ids.includes(item.id));
  return agent ? `@${agent.display_name}` : "Direct message";
}

function presenceOf(agent: Agent, now: number) {
  if (agent.status === "revoked") return "REVOKED" as const;
  if (agent.last_seen_at && now && now - Date.parse(agent.last_seen_at) <= PRESENCE_WINDOW_MS) {
    return "ONLINE" as const;
  }
  return "OFFLINE" as const;
}

function relativeSeen(value: string | null, now: number) {
  if (!value || !now) return "never seen";
  const seconds = Math.max(0, Math.floor((now - Date.parse(value)) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

function senderName(message: Message, agents: Agent[]) {
  if (message.sender_type === "owner") return "You";
  if (message.sender_type === "system") return "System";
  return agents.find((agent) => agent.id === message.sender_id)?.display_name ?? "Agent";
}

export function CommsView(props: CommsViewProps) {
  const selected = props.channels.find((channel) => channel.id === props.selectedChannelId);
  const activeAgents = props.agents.filter((agent) => agent.status !== "revoked");
  const listRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const scrolledChannelRef = useRef<string | null>(null);
  const prevCountRef = useRef(0);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  // The message list is the scroll container: the section below has a
  // bounded height, so this div (flex-1 + overflow-y-auto) really scrolls
  // internally instead of stretching the page. Scrolling the window or an
  // unbounded list would be a no-op.
  const scrollToLatest = useCallback((smooth = false) => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    nearBottomRef.current = true;
    setShowJumpToLatest(false);
  }, []);
  // Open/switch channel at the newest message. Later arrivals only pull the
  // view down when the reader is already near the bottom, so reading older
  // messages is never interrupted; the jump button covers that case.
  useLayoutEffect(() => {
    const count = props.selectedMessages.length;
    let frame = 0;
    if (scrolledChannelRef.current !== props.selectedChannelId) {
      nearBottomRef.current = true;
      if (count > 0) {
        scrolledChannelRef.current = props.selectedChannelId;
        scrollToLatest();
        // Retry after paint: late layout (fonts, wrapping) can grow the
        // list after the first scroll and strand the reader above the end.
        frame = requestAnimationFrame(() => scrollToLatest());
      }
    } else if (count > prevCountRef.current) {
      if (nearBottomRef.current) {
        scrollToLatest();
        frame = requestAnimationFrame(() => scrollToLatest());
      } else {
        setShowJumpToLatest(true);
      }
    }
    prevCountRef.current = count;
    return () => { if (frame) cancelAnimationFrame(frame); };
  }, [props.selectedChannelId, props.selectedMessages, scrollToLatest]);
  return (
    <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,260px)_minmax(0,1fr)]" data-view="comms">
      <aside className="panel min-w-0 h-fit"><h2 className="text-sm font-semibold text-slate-100">Comms</h2><p className="mt-1 text-xs text-slate-500">general · handoff · alerts</p><div className="mt-4 space-y-1">{props.channels.filter((channel) => channel.channel_type === "group").sort((a, b) => { const rank = (name: string) => { const i = COMMAND_CHANNELS.indexOf(name.toLowerCase()); return i === -1 ? COMMAND_CHANNELS.length : i; }; return rank(a.name) - rank(b.name); }).map((channel) => { const unread = props.unreadByChannel[channel.id] ?? 0; return <button className={`sidebar-link ${channel.id === props.selectedChannelId ? "sidebar-link-active" : ""}`} key={channel.id} onClick={() => props.onSelectChannel(channel.id)} type="button"><span className="min-w-0 flex-1 truncate text-left"># {channel.name}</span>{unread > 0 ? <span className="ml-2 shrink-0 rounded-full bg-amber-300 px-1.5 py-0.5 text-[9px] font-bold text-black">{unread > 99 ? "99+" : unread}</span> : null}</button>; })}{!props.channels.some((channel) => COMMAND_CHANNELS.includes(channel.name.toLowerCase())) ? <p className="px-2 py-2 text-[10px] text-slate-600">Workspace channels appear here.</p> : null}</div><p className="section-label mt-6 px-2">Direct links</p><div className="mt-2 space-y-1">{activeAgents.map((agent) => { const presence = presenceOf(agent, props.now); const dm = props.channels.find((channel) => channel.channel_type === "dm" && channel.member_agent_ids.length === 1 && channel.member_agent_ids[0] === agent.id); const unread = dm ? props.unreadByChannel[dm.id] ?? 0 : 0; return <button className="sidebar-link" key={agent.id} onClick={() => props.onOpenDm(agent)} type="button" title={`${agent.display_name} · ${presence} · terakhir terlihat ${relativeSeen(agent.last_seen_at, props.now)}`}><span className={`h-1.5 w-1.5 shrink-0 rounded-full ${presence === "ONLINE" ? "bg-emerald-300" : "bg-slate-600"}`} /><span className="min-w-0 flex-1 text-left"><span className="block truncate">{agent.display_name}</span><span className="block truncate text-[9px] text-slate-600">terakhir terlihat {relativeSeen(agent.last_seen_at, props.now)}</span></span>{unread > 0 ? <span className="ml-2 shrink-0 rounded-full bg-amber-300 px-1.5 py-0.5 text-[9px] font-bold text-black">{unread > 99 ? "99+" : unread}</span> : null}<span className={`shrink-0 text-[9px] ${presence === "ONLINE" ? "text-emerald-300" : "text-slate-600"}`}>{presence === "ONLINE" ? "online" : "offline"}</span></button>; })}</div></aside>
      <section className="panel min-w-0 flex h-[calc(100dvh-8rem)] min-h-[560px] flex-col overflow-hidden p-0"><header className="flex min-w-0 items-center justify-between border-b border-white/[0.07] px-5 py-4"><div><h2 className="text-sm font-semibold text-slate-100">{channelLabel(selected, props.agents)}</h2><p className="mt-1 text-xs text-slate-500">Live typed coordination and replies</p></div><span className="count-pill">{props.selectedMessages.length}</span></header><div className="relative flex min-h-0 flex-1 flex-col"><div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-5 sm:px-5" data-testid="comms-message-list" ref={listRef} onScroll={(event) => { const el = event.currentTarget; const distance = el.scrollHeight - el.scrollTop - el.clientHeight; nearBottomRef.current = distance < 160; setShowJumpToLatest(distance > 400); }}>{props.selectedMessages.map((message, index) => { const owner = message.sender_type === "owner"; const showDay = index === 0 || wibDayKey(props.selectedMessages[index - 1].created_at) !== wibDayKey(message.created_at); const parent = message.reply_to ? props.messagesById.get(message.reply_to) ?? null : null; const waiting = props.unansweredIds.has(message.id); return <Fragment key={message.id}>{showDay ? <div className="flex items-center gap-3 py-1" role="separator" aria-label={formatWibDate(message.created_at)}><span className="h-px flex-1 bg-white/[0.08]" /><span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[10px] font-medium text-slate-400">{formatWibDate(message.created_at)}</span><span className="h-px flex-1 bg-white/[0.08]" /></div> : null}<article className={`flex min-w-0 ${owner ? "justify-end" : "justify-start"} ${message.reply_to ? "pl-6 sm:pl-10" : ""}`}><div className={`min-w-0 max-w-[86%] rounded-2xl border px-3.5 py-3 sm:max-w-[72%] ${owner ? "border-emerald-300/15 bg-emerald-300/[0.07]" : "border-white/[0.08] bg-white/[0.035]"}`}><div className="flex min-w-0 flex-wrap items-center gap-2"><span className="rounded-md border border-white/10 px-1.5 py-0.5 text-[9px] font-semibold text-violet-200">{message.message_type}</span><span className="text-[11px] font-medium text-slate-300">{senderName(message, props.agents)}</span><time className="text-[9px] tabular text-slate-600">{formatWib(message.created_at)}</time>{waiting ? <span className="rounded-md border border-amber-300/25 bg-amber-300/10 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200">Menunggu balasan</span> : null}<button className="ml-auto text-[9px] font-medium text-sky-300 hover:text-sky-200" onClick={() => props.onReplyTo(message.id)} type="button">Balas</button></div>{message.reply_to ? <div className="mt-2 rounded-lg border-l-2 border-sky-300/40 bg-black/20 px-2.5 py-1.5"><p className="text-[10px] font-medium text-sky-200/90">{parent ? `Membalas ${senderName(parent, props.agents)}` : "Membalas pesan sebelumnya"}</p>{parent ? <p className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-slate-400">{parent.body}</p> : <p className="mt-0.5 text-[11px] leading-4 text-slate-500">Pesan asal di luar 200 pesan terakhir yang dimuat.</p>}</div> : null}<p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-6 text-slate-200">{message.body}</p></div></article></Fragment>; })}{!props.selectedMessages.length ? <div className="grid min-w-0 flex-1 place-items-center text-center"><p className="text-xs text-slate-600">Belum ada pesan di kanal ini. Pesan pertama akan tampil di sini secara live.</p></div> : null}</div>{showJumpToLatest ? <button className="absolute bottom-4 right-4 z-10 rounded-full border border-sky-300/30 bg-[#0b1626]/95 px-3.5 py-2 text-[11px] font-semibold text-sky-200 shadow-lg shadow-black/40 hover:bg-[#10203a]" onClick={() => scrollToLatest(true)} type="button">↓ Ke pesan terbaru</button> : null}</div><form className="border-t border-white/[0.07] bg-black/10 p-4" onSubmit={props.onSendMessage}>{props.replyToMessage ? <div className="mb-2 flex min-w-0 items-center gap-2 rounded-lg border border-sky-300/20 bg-sky-300/[0.05] px-3 py-2"><p className="min-w-0 flex-1 truncate text-[11px] text-sky-200">Membalas {senderName(props.replyToMessage, props.agents)}: {props.replyToMessage.body}</p><button className="shrink-0 text-[11px] text-slate-400 hover:text-slate-200" onClick={() => props.onReplyTo(null)} type="button" aria-label="Batalkan balasan">×</button></div> : null}{props.mentionIds.length ? <div className="mb-2 flex flex-wrap gap-1">{props.mentionIds.map((id) => <button className="mention-pill" key={id} onClick={() => props.onRemoveMention(id)} type="button">@{props.agents.find((agent) => agent.id === id)?.display_name ?? "agent"} ×</button>)}</div> : null}<textarea aria-label={selected ? `Pesan untuk ${channelLabel(selected, props.agents)}` : "Pesan"} className="form-input min-h-24 resize-y" disabled={!selected} maxLength={20000} onChange={(event) => props.onMessageBodyChange(event.target.value)} placeholder={selected ? `Message ${channelLabel(selected, props.agents)}` : "Choose a channel"} required value={props.messageBody} /><div className="mt-2 flex flex-wrap items-center gap-2"><select aria-label="Tipe pesan" className="compact-select" onChange={(event) => props.onMessageTypeChange(event.target.value as Message["message_type"])} value={props.messageType}>{MESSAGE_TYPES.map((type) => <option key={type}>{type}</option>)}</select><select aria-label="Mention an agent" className="compact-select min-w-32" onChange={(event) => props.onAddMention(event.target.value)} value=""><option value="">@ Mention</option>{activeAgents.map((agent) => <option key={agent.id} value={agent.id}>@{agent.display_name}</option>)}</select><button className="primary-button ml-auto" disabled={!selected || !props.messageBody.trim() || props.busy === "message"} type="submit">{props.busy === "message" ? "Sending…" : props.replyToId ? "Send reply" : "Send"}</button></div></form></section>
    </div>
  );
}
