"use client";

import Link from "next/link";
import type { Agent, Message } from "@/lib/dashboard-types";
import { formatWibDateTime } from "@/components/dashboard/dashboard-utils";

type UnansweredMention = { message: Message; waitingFor: Agent[] };

type FleetViewProps = {
  agents: Agent[];
  agentLimit: number;
  now: number;
  busy: string;
  messages: Message[];
  unansweredMentions: UnansweredMention[];
  onInvite: () => void;
  onRevoke: (agent: Agent) => void;
  onOpenDm: (agent: Agent) => void;
};

function relativeAgo(value: string | null, now: number) {
  if (!value || !now) return "Never";
  const seconds = Math.max(0, Math.floor((now - Date.parse(value)) / 1000));
  if (seconds < 10) return "Just now";
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

function lastMessageAt(agent: Agent, messages: Message[]) {
  const last = messages
    .filter((message) => message.sender_id === agent.id)
    .map((message) => Date.parse(message.created_at))
    .sort((a, b) => b - a)[0];
  return last ?? null;
}

function presence(agent: Agent, now: number) {
  if (agent.status === "revoked") return "REVOKED";
  return agent.last_seen_at && now - Date.parse(agent.last_seen_at) <= 120_000 ? "ONLINE" : "OFFLINE";
}

export function FleetView({ agents, agentLimit, now, busy, messages, unansweredMentions, onInvite, onRevoke, onOpenDm }: FleetViewProps) {
  // Slot numbers follow registration order among active agents
  // (Slot 1 Agen Uji, Slot 2 Parjo, Slot 3 Dugong). Revoked identities
  // are listed separately below and never mixed into the active fleet.
  const active = agents
    .filter((agent) => agent.status !== "revoked")
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const revoked = agents.filter((agent) => agent.status === "revoked");
  const slotOf = new Map(active.map((agent, index) => [agent.id, index + 1]));

  function agentCard(agent: Agent) {
    const state = presence(agent, now);
    const lastMsg = lastMessageAt(agent, messages);
    const waiting = unansweredMentions.filter((item) => item.waitingFor.some((itemAgent) => itemAgent.id === agent.id)).length;
    const slot = slotOf.get(agent.id);
    return (
      <article className="panel min-w-0" key={agent.id}>
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <span className={`h-2 w-2 shrink-0 rounded-full ${state === "ONLINE" ? "bg-emerald-300" : state === "REVOKED" ? "bg-rose-300" : "bg-slate-600"}`} />
              <h3 className="truncate text-sm font-semibold text-slate-200">{slot ? `Slot ${slot} · ` : ""}{agent.display_name}</h3>
            </div>
            <p className="mt-1 truncate text-xs text-slate-500">{agent.role}</p>
          </div>
          <span className={`text-[9px] font-semibold ${state === "ONLINE" ? "text-emerald-300" : state === "REVOKED" ? "text-rose-300" : "text-slate-500"}`}>{state}</span>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-white/[0.06] pt-3 text-[10px]">
          <div><dt className="text-slate-600">Terakhir terlihat</dt><dd className="mt-1 text-slate-400">{relativeAgo(agent.last_seen_at, now)}{agent.last_seen_at ? <span className="block text-slate-600">{formatWibDateTime(agent.last_seen_at)}</span> : null}</dd></div>
          <div><dt className="text-slate-600">Registered</dt><dd className="mt-1 text-slate-400">{formatWibDateTime(agent.created_at)}</dd></div>
          <div><dt className="text-slate-600">Last message</dt><dd className="mt-1 text-slate-400">{lastMsg ? relativeAgo(new Date(lastMsg).toISOString(), now) : "Tidak ada di 200 pesan terakhir"}</dd></div>
          <div><dt className="text-slate-600">Unanswered mentions</dt><dd className={`mt-1 font-semibold ${waiting > 0 ? "text-amber-300" : "text-emerald-300"}`}>{waiting > 0 ? `${waiting} waiting` : "All answered"}</dd></div>
        </dl>
        {state !== "REVOKED" ? <Link className="secondary-button mt-4 block text-center" href={`/admin?agent=${encodeURIComponent(agent.id)}`}>Manage Role &amp; Skills</Link> : null}
        {state !== "REVOKED" ? (
          <div className="mt-4 flex min-w-0 flex-wrap gap-2">
            <button className="secondary-button flex-1" onClick={() => onOpenDm(agent)} type="button">Open Comms</button>
            <button className="danger-button" disabled={busy === `revoke:${agent.id}`} onClick={() => onRevoke(agent)} type="button">{busy === `revoke:${agent.id}` ? "Revoking…" : "Revoke"}</button>
          </div>
        ) : (
          <p className="mt-4 text-[10px] leading-4 text-slate-600">Identitas lama yang sudah dicabut. Kuncinya tidak berlaku dan tidak menempati slot fleet.</p>
        )}
      </article>
    );
  }

  return (
    <div className="space-y-5 min-w-0" data-view="fleet">
      <section className="panel min-w-0 flex flex-wrap items-start justify-between gap-4"><div><p className="section-label">Fleet access</p><h2 className="mt-2 text-xl font-semibold text-slate-100">{active.length} of {agentLimit} agents linked</h2><p className="mt-1 text-xs text-slate-500">Presence is derived from the latest heartbeat inside a two-minute window. Waktu ditampilkan dalam WIB.</p></div><button className="primary-button" onClick={onInvite} type="button">Invite Key</button></section>
      <section className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3" aria-label="Agent fleet">
        {active.map(agentCard)}
        {!active.length ? <p className="panel min-w-0 text-center text-xs text-slate-600">No agents registered. Generate an Invite Key to link the first node.</p> : null}
      </section>
      {revoked.length ? (
        <details className="panel min-w-0">
          <summary className="cursor-pointer text-sm font-semibold text-slate-300">Agen revoked ({revoked.length}) <span className="ml-1 text-xs font-normal text-slate-500">identitas lama, tidak menempati slot</span></summary>
          <section className="mt-4 grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3" aria-label="Revoked agents">
            {revoked.map(agentCard)}
          </section>
        </details>
      ) : null}
    </div>
  );
}
