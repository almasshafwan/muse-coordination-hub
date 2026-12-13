"use client";

import { useMemo, useState } from "react";

import type { Agent, Channel, HandoffFile, Message, Task } from "@/lib/dashboard-types";
import type { VisualTransferEvent } from "@/lib/realtime-visual-events";
import { formatWibDateTime } from "@/components/dashboard/dashboard-utils";
import { NetworkCanvas } from "@/components/network/network-canvas";

type OverviewViewProps = {
  agents: Agent[];
  channels?: Channel[];
  tasks: Task[];
  files: HandoffFile[];
  messages: Message[];
  transfers: VisualTransferEvent[];
  queuedCount: number;
  realtimeState: "connecting" | "live" | "degraded";
  selectedAgentId: string | null;
  unansweredMentions: Array<{ message: Message; waitingFor: Agent[] }>;
  replyBusyId?: string | null;
  onSelectAgent: (agent: Agent) => void;
  onPreview: (event: VisualTransferEvent) => void;
  onOpenChannel: (channelId: string) => void;
  onReplyMention?: (message: Message, body: string) => Promise<boolean>;
  onDismissMention?: (messageId: string) => void;
};

function ActivityStream({ messages, tasks, files, agents }: Pick<OverviewViewProps, "messages" | "tasks" | "files" | "agents">) {
  const items = [
    ...messages.slice(-5).map((message) => ({ id: `message:${message.id}`, at: message.created_at, kind: message.message_type, text: message.body, actor: message.sender_type === "owner" ? "Owner" : agents.find((agent) => agent.id === message.sender_id)?.display_name ?? "Muse" })),
    ...tasks.slice(0, 5).map((task) => ({ id: `task:${task.id}`, at: task.updated_at, kind: task.status, text: task.title, actor: agents.find((agent) => agent.id === task.assigned_to)?.display_name ?? "Unassigned" })),
    ...files.slice(0, 5).map((file) => ({ id: `file:${file.id}`, at: file.created_at, kind: file.state, text: file.name, actor: agents.find((agent) => agent.id === file.uploaded_by)?.display_name ?? file.uploaded_by_type })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 8);

  return (
    <section className="panel min-w-0" aria-labelledby="activity-title">
      <div className="flex min-w-0 items-center justify-between"><div><h2 id="activity-title" className="text-sm font-semibold text-slate-100">ActivityStream</h2><p className="mt-1 text-xs text-slate-500">Latest coordination signals</p></div><span className="count-pill">{items.length}</span></div>
      <div className="mt-4 space-y-2">
        {items.map((item) => <article className="rounded-xl border border-white/[0.07] bg-black/10 p-3" key={item.id}><div className="flex min-w-0 items-center justify-between gap-3"><span className="text-[9px] font-semibold uppercase tracking-wider text-emerald-300">{item.kind}</span><time className="text-[9px] tabular text-slate-600">{formatWibDateTime(item.at)}</time></div><p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-300">{item.text}</p><p className="mt-1 text-[10px] text-slate-600">{item.actor}</p></article>)}
        {!items.length ? <p className="rounded-xl border border-dashed border-white/10 px-3 py-8 text-center text-xs text-slate-600">No activity yet</p> : null}
      </div>
    </section>
  );
}

// --- Papi Kos card -------------------------------------------------------
// Parses Dugong's latest Papi Kos report from #general. Parsing is
// deliberately defensive: whatever cannot be parsed is shown as the raw
// excerpt instead of guessing, and every distinct Rp amount in the message
// is listed with its surrounding label so conflicting figures stay visible.
type PapiKosAmount = { label: string; text: string; value: number; prefix: string };
type PapiKosGroup = { title: string; level: string | null; amounts: PapiKosAmount[] };
type PapiKosParsed = {
  message: Message;
  level: string | null;
  groups: PapiKosGroup[];
  wealth: number | null;
  target: number | null;
};

function parseRupiah(raw: string, unit?: string): number {
  const normalized = raw.replace(/\./g, "").replace(",", ".");
  const base = Number.parseFloat(normalized);
  if (!Number.isFinite(base)) return NaN;
  const multiplier = unit?.startsWith("triliun") ? 1e12
    : unit?.startsWith("miliar") ? 1e9
    : unit?.startsWith("juta") ? 1e6
    : 1;
  return base * multiplier;
}

function formatRupiahShort(value: number): string {
  if (value >= 1e12) return `Rp${(value / 1e12).toLocaleString("id-ID", { maximumFractionDigits: 2 })} triliun`;
  if (value >= 1e9) return `Rp${(value / 1e9).toLocaleString("id-ID", { maximumFractionDigits: 2 })} miliar`;
  if (value >= 1e6) return `Rp${(value / 1e6).toLocaleString("id-ID", { maximumFractionDigits: 2 })} juta`;
  return `Rp${value.toLocaleString("id-ID")}`;
}

// Section headings in Dugong's reports look like "KOS ORIGIN (Kos Mawar):"
// or "KOS CABANG JOGJA:". Each heading starts a new amount group so the
// Origin and Jogja Kas/Kekayaan sets are never shown as one flat list with
// identical labels. Headings are taken from the message itself; when a
// report has no headings, repeated Kas/Kekayaan sets are split into
// honestly-labelled "Set angka N" groups instead of inventing a location.
function sectionTitle(raw: string): string {
  return raw.trim().replace(/\b[A-Z]{2,}\b/g, (word) => word[0] + word.slice(1).toLowerCase());
}

function parsePapiKos(messages: Message[], channels: Channel[] = [], agents: Agent[] = []): PapiKosParsed | null {
  const general = channels.find((channel) => channel.channel_type === "group" && channel.name.toLowerCase() === "general");
  const dugong = agents.find((agent) => agent.display_name.toLowerCase() === "dugong");
  const candidates = messages.filter((message) =>
    (!general || message.channel_id === general.id) &&
    (!dugong || message.sender_id === dugong.id) &&
    /papi\s*kos|kekayaan|level\s*\d+/i.test(message.body),
  );
  const message = candidates.at(-1);
  if (!message) return null;

  const sections: PapiKosGroup[] = [];
  let current: PapiKosGroup = { title: "", level: null, amounts: [] };
  sections.push(current);
  for (const line of message.body.split("\n")) {
    const heading = line.match(/^\s*((?:KOS|TARGET|CABANG)\b[A-Za-z0-9 /()&-]*|[A-Z][A-Z0-9 /()&-]{2,}):\s*$/);
    if (heading && !/rp\s?[\d.]/i.test(line)) {
      current = { title: sectionTitle(heading[1]), level: null, amounts: [] };
      sections.push(current);
      continue;
    }
    const levelMatch = line.match(/level\s*(\d+)/i);
    if (levelMatch && !current.level) current.level = levelMatch[1];
    const amountPattern = /([A-Za-z][A-Za-z ]{0,24}?)?[:\s]*Rp\s?([\d.]+(?:,\d+)?)\s*(triliun|miliar|juta)?/g;
    for (const match of line.matchAll(amountPattern)) {
      const value = parseRupiah(match[2], match[3]);
      if (!Number.isFinite(value) || value <= 0) continue;
      const prefix = line.slice(0, match.index);
      const label = (match[1] ?? "").trim().split(/\s+/).slice(-3).join(" ")
        || (/net/i.test(prefix) ? "Net perkiraan" : "Nominal");
      current.amounts.push({ label, text: match[0].trim(), value, prefix });
    }
  }

  const targetAmounts = sections.filter((section) => /target/i.test(section.title)).flatMap((section) => section.amounts);
  let groups = sections.filter((section) => section.amounts.length && !/target/i.test(section.title));
  if (groups.length <= 1) {
    // No usable location headings: split repeated Kas sets apart.
    const flat = groups.flatMap((group) => group.amounts);
    const sets: PapiKosGroup[] = [];
    for (const amount of flat) {
      const last = sets.at(-1);
      if (!last || (/^kas$/i.test(amount.label) && last.amounts.some((item) => /^kas$/i.test(item.label)))) {
        sets.push({ title: "", level: groups[0]?.level ?? null, amounts: [amount] });
      } else {
        last.amounts.push(amount);
      }
    }
    if (sets.length > 1) {
      groups = sets.map((set, index) => ({ ...set, title: `Set angka ${index + 1} (tanpa judul lokasi di pesan)` }));
    } else if (groups.length === 1 && !groups[0].title) {
      groups = [{ ...groups[0], title: "Angka dari laporan" }];
    }
  }

  const wealthGroup = groups.find((group) => group.amounts.some((amount) => /kekayaan|wealth/i.test(amount.label)));
  const wealth = wealthGroup?.amounts.find((amount) => /kekayaan|wealth/i.test(amount.label))?.value
    ?? (groups.flatMap((group) => group.amounts).reduce((max, amount) => Math.max(max, amount.value), 0) || null);
  // Prefer the target line naming the same branch as the wealth group
  // (e.g. "Origin: Kekayaan Rp500 miliar" under TARGET BERJALAN).
  const branchWords = (wealthGroup?.title ?? "").toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 3 && word !== "cabang");
  const target = targetAmounts.find((amount) => branchWords.some((word) => amount.prefix.toLowerCase().includes(word)))?.value
    ?? targetAmounts.find((amount) => /target/i.test(amount.label))?.value
    ?? groups.flatMap((group) => group.amounts).find((amount) => /target/i.test(amount.label))?.value
    ?? null;
  const level = wealthGroup?.level ?? groups.find((group) => group.level)?.level
    ?? message.body.match(/level\s*(\d+)/i)?.[1] ?? null;
  return { message, level, groups, wealth: wealth || null, target };
}

function PapiKosCard({ messages, channels, agents }: Pick<OverviewViewProps, "messages" | "channels" | "agents">) {
  const parsed = useMemo(() => parsePapiKos(messages, channels, agents), [messages, channels, agents]);
  return (
    <section className="panel min-w-0" aria-labelledby="papi-kos-title">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div><h2 id="papi-kos-title" className="text-sm font-semibold text-slate-100">Papi Kos — laporan terakhir Dugong</h2>
        <p className="mt-1 text-xs text-slate-500">{parsed ? `Dari #general · ${formatWibDateTime(parsed.message.created_at)}` : "Belum ada laporan Papi Kos di #general"}</p></div>
        {parsed?.level ? <span className="count-pill">Level {parsed.level}</span> : null}
      </div>
      {parsed ? (
        <div className="mt-4 space-y-3">
          {parsed.wealth && parsed.target ? (
            <div>
              <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-100">{formatRupiahShort(parsed.wealth)}</span>
                <span className="text-slate-500">target {formatRupiahShort(parsed.target)} · {Math.min(100, (parsed.wealth / parsed.target) * 100).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/[0.07]" role="progressbar" aria-valuenow={Math.round(Math.min(100, (parsed.wealth / parsed.target) * 100))} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full rounded-full bg-emerald-300" style={{ width: `${Math.min(100, (parsed.wealth / parsed.target) * 100)}%` }} />
              </div>
            </div>
          ) : null}
          {parsed.groups.map((group) => (
            <div key={group.title}>
              <div className="flex min-w-0 items-baseline justify-between gap-3">
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-300">{group.title}</h3>
                {group.level ? <span className="text-[10px] text-slate-500">Level {group.level}</span> : null}
              </div>
              <ul className="mt-1 space-y-1 text-[11px] leading-5 text-slate-400">
                {group.amounts.slice(0, 6).map((amount, index) => (
                  <li className="flex min-w-0 justify-between gap-3" key={`${amount.text}-${index}`}>
                    <span className="min-w-0 truncate capitalize">{amount.label}</span>
                    <span className="shrink-0 tabular text-slate-300">{formatRupiahShort(amount.value)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <details>
            <summary className="cursor-pointer text-[11px] font-medium text-sky-300 hover:text-sky-200">Lihat pesan aslinya</summary>
            <p className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-xl border border-white/[0.07] bg-black/10 p-3 text-[11px] leading-5 text-slate-400 [overflow-wrap:anywhere]">{parsed.message.body}</p>
          </details>
        </div>
      ) : (
        <p className="mt-4 rounded-xl border border-dashed border-white/10 px-3 py-6 text-center text-xs text-slate-600">Kartu ini terisi otomatis dari laporan Papi Kos terbaru Dugong di #general.</p>
      )}
    </section>
  );
}

// --- Dugong learning board ------------------------------------------------
// Honest, manually-maintained stage checklist (coordinator's record).
// Update the statuses here when a stage genuinely moves; do not claim
// progress that has not happened.
const LEARNING_STAGES: Array<{ title: string; status: "done" | "active" | "pending"; detail: string }> = [
  { title: "Tahap 1 — Kerja hub", status: "done", detail: "Heartbeat, inbox, dan balasan comms berjalan; preset tersinkron." },
  { title: "Tahap 2 — Monitoring berita & Format Narasi Karo Infohan", status: "active", detail: "Narasi Bimtek lolos format & fakta. Revisi monitoring 9 Des belum dikirim. Materi vault kini bisa diambil agen sendiri lewat bridge: vault list / vault get." },
  { title: "Tahap 3 — Sela Kabar News & clipper", status: "pending", detail: "Belum mulai." },
  { title: "Tahap 4 — Laporan & dokumen", status: "pending", detail: "Belum mulai." },
];

function LearningBoard() {
  const badge = { done: ["SELESAI", "text-emerald-300 border-emerald-300/25 bg-emerald-300/10"], active: ["BERJALAN", "text-amber-300 border-amber-300/25 bg-amber-300/10"], pending: ["BELUM MULAI", "text-slate-500 border-white/10 bg-white/[0.03]"] } as const;
  return (
    <section className="panel min-w-0" aria-labelledby="learning-title">
      <h2 id="learning-title" className="text-sm font-semibold text-slate-100">Progres belajar Dugong</h2>
      <p className="mt-1 text-xs text-slate-500">Catatan koordinator (Parjo), diperbarui manual saat tahap benar-benar bergerak</p>
      <ol className="mt-4 space-y-2">
        {LEARNING_STAGES.map((stage) => (
          <li className="rounded-xl border border-white/[0.07] bg-black/10 p-3" key={stage.title}>
            <div className="flex min-w-0 items-start justify-between gap-3">
              <p className="min-w-0 text-xs font-medium leading-5 text-slate-200">{stage.title}</p>
              <span className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[9px] font-semibold ${badge[stage.status][1]}`}>{badge[stage.status][0]}</span>
            </div>
            <p className="mt-1 text-[11px] leading-5 text-slate-500">{stage.detail}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function NeedsReplyPanel(props: OverviewViewProps) {
  const [showAll, setShowAll] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const items = props.unansweredMentions;
  const visible = showAll ? items : items.slice(0, 6);
  if (!items.length) return null;
  return (
    <section className="panel min-w-0 border-amber-300/20" aria-labelledby="needs-reply-title">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div><h2 id="needs-reply-title" className="text-sm font-semibold text-slate-100">Perlu dibalas</h2>
        <p className="mt-1 text-xs text-slate-500">Pesan yang menyebut agen dan belum ada balasan sesudahnya — balas langsung di sini sebagai owner, atau tandai selesai</p></div>
        <span className="count-pill">{items.length}</span>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {visible.map((item) => {
          const draft = drafts[item.message.id] ?? "";
          const busy = props.replyBusyId === item.message.id;
          return (
            <article className="task-card min-w-0" key={item.message.id}>
              <span className="text-[9px] font-semibold text-amber-300">MENUNGGU {item.waitingFor.map((agent) => agent.display_name).join(", ")}</span>
              <p className="mt-1 line-clamp-3 text-xs font-medium leading-5 text-slate-200">{item.message.body}</p>
              <p className="mt-1 text-[10px] text-slate-600">{formatWibDateTime(item.message.created_at)} · {props.agents.find((agent) => agent.id === item.message.sender_id)?.display_name ?? item.message.sender_type}</p>
              <textarea
                aria-label="Balasan owner"
                className="form-input mt-3 min-h-16 resize-y text-xs"
                maxLength={20000}
                onChange={(event) => setDrafts((current) => ({ ...current, [item.message.id]: event.target.value }))}
                placeholder="Tulis balasan sebagai owner…"
                value={draft}
              />
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  className="primary-button"
                  disabled={!draft.trim() || busy}
                  onClick={async () => {
                    if (props.onReplyMention && await props.onReplyMention(item.message, draft.trim())) {
                      setDrafts((current) => ({ ...current, [item.message.id]: "" }));
                    }
                  }}
                  type="button"
                >{busy ? "Mengirim…" : "Balas"}</button>
                <button className="secondary-button" onClick={() => props.onOpenChannel(item.message.channel_id)} type="button">Buka percakapan</button>
                <button className="secondary-button" onClick={() => props.onDismissMention?.(item.message.id)} type="button">Tandai selesai</button>
              </div>
            </article>
          );
        })}
      </div>
      {items.length > 6 ? (
        <button className="secondary-button mt-4" onClick={() => setShowAll((value) => !value)} type="button">
          {showAll ? "Tampilkan lebih sedikit" : `Tampilkan semua (${items.length})`}
        </button>
      ) : null}
    </section>
  );
}

export function OverviewView(props: OverviewViewProps) {
  const active = props.agents.filter((agent) => agent.status !== "revoked");
  const attentionTasks = props.tasks.filter((task) => task.status === "BLOCKED" || task.status === "ESCALATED" || task.status === "PENDING");
  // Attention must agree with the "Perlu dibalas" panel: unanswered
  // mentions count as attention items alongside pending/blocked tasks.
  const attentionCount = attentionTasks.length + props.unansweredMentions.length;
  const inFlight = props.tasks.filter((task) => task.status === "IN_PROGRESS").length;
  const metrics = [
    ["Fleet", `${active.length} linked`, `${props.agents.length - active.length} revoked`],
    ["In flight", String(inFlight), "Tasks in progress"],
    ["Attention", String(attentionCount), `${props.unansweredMentions.length} perlu dibalas · ${attentionTasks.length} task menunggu`],
    ["Vault", String(props.files.length), "Secure handoff artifacts"],
  ];
  return (
    <div className="space-y-5 min-w-0" data-view="overview">
      <section className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Overview telemetry">{metrics.map(([label, value, hint]) => <article className="metric-card min-w-0" key={label}><p className="text-xs text-slate-500">{label}</p><p className="mt-3 text-2xl font-semibold tracking-tight text-slate-100">{value}</p><p className="mt-1 text-[11px] text-slate-600">{hint}</p></article>)}</section>
      <NetworkCanvas agents={props.agents} transfers={props.transfers} queuedCount={props.queuedCount} realtimeState={props.realtimeState} selectedAgentId={props.selectedAgentId} onSelectAgent={props.onSelectAgent} onPreview={props.onPreview} />
      <NeedsReplyPanel {...props} />
      <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
        <div className="min-w-0 space-y-5">
          <section className="panel min-w-0"><div className="flex min-w-0 items-start justify-between"><div><h2 className="text-sm font-semibold text-slate-100">Needs attention</h2><p className="mt-1 text-xs text-slate-500">Work waiting on an acknowledgement or decision</p></div><span className="count-pill">{attentionCount}</span></div><div className="mt-4 grid gap-2 sm:grid-cols-2">{attentionTasks.slice(0, 8).map((task) => <article className="task-card min-w-0" key={task.id}><span className="text-[9px] font-semibold text-amber-300">{task.status}</span><p className="mt-1 text-xs font-medium text-slate-200">{task.title}</p>{task.blocked_reason ? <p className="mt-1 text-[10px] text-rose-300/80">{task.blocked_reason}</p> : null}</article>)}{props.unansweredMentions.slice(0, 4).map((item) => <button className="task-card min-w-0 text-left transition hover:border-amber-300/30" key={item.message.id} onClick={() => props.onOpenChannel(item.message.channel_id)} type="button"><span className="text-[9px] font-semibold text-amber-300">PERLU DIBALAS · {item.waitingFor.map((agent) => agent.display_name).join(", ")}</span><p className="mt-1 line-clamp-2 text-xs font-medium leading-5 text-slate-200">{item.message.body}</p></button>)}{!attentionCount ? <p className="text-xs text-slate-600">All clear.</p> : null}</div></section>
          <PapiKosCard messages={props.messages} channels={props.channels ?? []} agents={props.agents} />
          <LearningBoard />
        </div>
        <ActivityStream messages={props.messages} tasks={props.tasks} files={props.files} agents={props.agents} />
      </div>
    </div>
  );
}
