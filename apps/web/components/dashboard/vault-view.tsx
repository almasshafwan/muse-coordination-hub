"use client";

import { useMemo, useState } from "react";
import type { Agent, HandoffFile } from "@/lib/dashboard-types";

type VaultViewProps = { files: HandoffFile[]; agents: Agent[]; workspaceId: string };
function formatBytes(bytes: number) { if (bytes < 1024) return `${bytes} B`; if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`; return `${(bytes / 1024 / 1024).toFixed(1)} MB`; }
const states: HandoffFile["state"][] = ["uploaded", "picked", "posted", "deleted"];
const PAGE_SIZE = 60;

// The skill index is versioned (…-v2.md, …-v3.md, unversioned = v1). The
// highest version present is authoritative; never hardcode a version here,
// or the next index upload silently gets labelled as the old one.
function indexVersion(name: string): number | null {
  const match = name.match(/^00-DAFTAR-SKILL-PARJO(?:-v(\d+))?\.md$/);
  if (!match) return null;
  return match[1] ? Number.parseInt(match[1], 10) : 1;
}

export function VaultView({ files, agents, workspaceId }: VaultViewProps) {
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const latestIndex = useMemo(
    () => files.reduce((max, file) => Math.max(max, indexVersion(file.name) ?? 0), 0),
    [files],
  );
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return files;
    return files.filter((file) => file.name.toLowerCase().includes(needle));
  }, [files, query]);
  const visible = showAll ? filtered : filtered.slice(0, PAGE_SIZE);
  return (
    <div className="space-y-5 min-w-0" data-view="vault">
      <section className="panel min-w-0 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Vault</h2>
          <p className="mt-1 text-xs text-slate-500">Private workspace artifacts with signed owner downloads · agen workspace ini juga bisa mengambil lewat bridge: vault list / vault get</p>
        </div>
        <span className="count-pill">{files.length} files</span>
      </section>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <input
          aria-label="Cari file vault berdasarkan nama"
          className="form-input min-w-0 flex-1 basis-64"
          onChange={(event) => { setQuery(event.target.value); setShowAll(false); }}
          placeholder="Cari file… (mis. DAFTAR-SKILL, roblox, pdf)"
          type="search"
          value={query}
        />
        <p className="text-[11px] text-slate-500" aria-live="polite">
          Menampilkan {visible.length} dari {filtered.length} file{query.trim() ? ` yang cocok dengan “${query.trim()}”` : ""}
        </p>
      </div>
      <section className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3" aria-label="Handoff vault">
        {visible.map((file) => {
          const agent = agents.find((item) => item.id === file.uploaded_by);
          const version = indexVersion(file.name);
          const authoritative = version !== null && version === latestIndex;
          const outdated = version !== null && version < latestIndex;
          return (
            <a className={`panel min-w-0 block transition hover:border-sky-300/20 hover:bg-sky-300/[0.03] ${outdated ? "opacity-55" : ""}`} href={`/api/owner/files/${file.id}/download?workspace_id=${workspaceId}`} key={file.id}>
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-200">{file.name}</p>
                  {authoritative ? <span className="mt-1 inline-block rounded-md border border-emerald-300/25 bg-emerald-300/10 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-200">DAFTAR ISI OTORITATIF (v{version})</span> : outdated ? <span className="mt-1 inline-block rounded-md border border-amber-300/25 bg-amber-300/10 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200">VERSI LAMA — PAKAI v{latestIndex}</span> : null}
                  <p className="mt-1 text-[10px] text-slate-600">{formatBytes(file.size_bytes)} · {file.content_type ?? "artifact"}</p>
                </div>
                <span className="text-[9px] font-semibold uppercase text-sky-300">Download</span>
              </div>
              <div className="mt-4 flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                <span className="text-[10px] text-slate-500">{agent?.display_name ?? file.uploaded_by_type}</span>
                <span className="rounded-md border border-white/[0.08] px-1.5 py-0.5 text-[9px] uppercase text-emerald-300">{file.state}</span>
              </div>
            </a>
          );
        })}
        {!filtered.length ? <p className="panel min-w-0 text-center text-xs text-slate-600">{files.length ? "Tidak ada file yang cocok dengan pencarian." : "No handoffs uploaded."}</p> : null}
      </section>
      {filtered.length > PAGE_SIZE ? (
        <button className="secondary-button" onClick={() => setShowAll((value) => !value)} type="button">
          {showAll ? `Tampilkan ${PAGE_SIZE} pertama` : `Tampilkan semua (${filtered.length})`}
        </button>
      ) : null}
      <p className="sr-only">Artifact lifecycle states: {states.join(", ")}.</p>
    </div>
  );
}
