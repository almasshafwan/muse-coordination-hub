import assert from "node:assert/strict";
import test from "node:test";

import { createBridgeClient } from "../src/client.mjs";

function recordingFetch() {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      async json() {
        return { ok: true };
      },
      async text() {
        return JSON.stringify({ ok: true });
      },
    };
  };
  return { calls, fetchImpl };
}

test("registration sends a user-defined display name and role", async () => {
  const { calls, fetchImpl } = recordingFetch();
  const client = createBridgeClient({ baseUrl: "https://hub.example", fetchImpl });
  await client.register({
    workspaceId: "workspace-id",
    inviteKey: "invite-key",
    displayName: "Custom Name",
    role: "Custom Role",
  });

  assert.equal(calls[0].url, "https://hub.example/api/agents/register");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    workspace_id: "workspace-id",
    invite_key: "invite-key",
    display_name: "Custom Name",
    role: "Custom Role",
  });
});

test("authenticated operations cover heartbeat, inbox, ACK lock, and completion", async () => {
  const { calls, fetchImpl } = recordingFetch();
  const client = createBridgeClient({
    baseUrl: "https://hub.example/",
    agentKey: "agent-secret",
    fetchImpl,
  });

  await client.heartbeat({ status: "online" });
  await client.inbox({ limit: 25 });
  await client.uploadFile({
    name: "result.txt",
    contentBase64: "cmVzdWx0",
    contentType: "text/plain",
    taskId: "task-id",
  });
  await client.ackTask("task-id");
  await client.completeTask("task-id", { resultLink: "https://result.example/item" });

  assert.deepEqual(
    calls.map((call) => new URL(call.url).pathname),
    [
      "/api/agents/heartbeat",
      "/api/inbox",
      "/api/files",
      "/api/tasks/task-id/ack",
      "/api/tasks/task-id/complete",
    ],
  );
  assert.equal(new URL(calls[1].url).searchParams.get("limit"), "25");
  assert.deepEqual(JSON.parse(calls[2].init.body), {
    name: "result.txt",
    content_base64: "cmVzdWx0",
    content_type: "text/plain",
    task_id: "task-id",
  });
  for (const call of calls) {
    assert.equal(call.init.headers.Authorization, "Bearer agent-secret");
  }
});

test("pollInbox yields only new messages and anchors the next fetch with since", async () => {
  // Regression: before this fix pollInbox re-yielded the whole inbox every
  // cycle, so a naive reply loop re-answered the same messages with an
  // identical template (Dugong, 10 Des 2026).
  const snapshots = [
    { messages: [
      { id: "m1", created_at: "2026-12-10T10:00:00.000Z" },
      { id: "m2", created_at: "2026-12-10T10:01:00.000Z" },
    ], tasks: [] },
    { messages: [
      { id: "m1", created_at: "2026-12-10T10:00:00.000Z" },
      { id: "m2", created_at: "2026-12-10T10:01:00.000Z" },
      { id: "m3", created_at: "2026-12-10T10:02:00.000Z" },
    ], tasks: [] },
    { messages: [
      { id: "m1", created_at: "2026-12-10T10:00:00.000Z" },
      { id: "m2", created_at: "2026-12-10T10:01:00.000Z" },
      { id: "m3", created_at: "2026-12-10T10:02:00.000Z" },
    ], tasks: [] },
  ];
  let call = 0;
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const snap = snapshots[Math.min(call++, snapshots.length - 1)];
    return { ok: true, status: 200, text: async () => JSON.stringify(snap) };
  };
  const client = createBridgeClient({ baseUrl: "https://hub.example", agentKey: "k", fetchImpl });
  const gen = client.pollInbox({ intervalSeconds: 5 });
  const first = await gen.next();
  assert.deepEqual(first.value.messages.map((m) => m.id), ["m1", "m2"]);
  assert.equal(first.value.new_count, 2);
  const second = await gen.next();
  assert.deepEqual(second.value.messages.map((m) => m.id), ["m3"]);
  assert.equal(second.value.new_count, 1);
  assert.ok(calls[1].includes("since="), "second poll must send since");
  const third = await gen.next();
  assert.deepEqual(third.value.messages, []);
  assert.equal(third.value.new_count, 0);
  await gen.return();
});

test("inbox forwards the since filter to the server", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return { ok: true, status: 200, text: async () => JSON.stringify({ messages: [], tasks: [] }) };
  };
  const client = createBridgeClient({ baseUrl: "https://hub.example", agentKey: "k", fetchImpl });
  await client.inbox({ since: "2026-12-10T10:00:00.000Z" });
  assert.ok(calls[0].includes("since=2026-12-10T10%3A00%3A00.000Z"));
});

test("vault list and download use the agent-scoped files endpoints", async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.startsWith("https://storage.example/")) {
      return { ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode("# daftar isi\n").buffer };
    }
    if (url.includes("/api/files/file-1")) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ file: { id: "file-1", name: "00-DAFTAR.md", size_bytes: 13 }, download_url: "https://storage.example/signed", download_expires_in: 300 }) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ files: [{ id: "file-1", name: "00-DAFTAR.md" }], count: 1 }) };
  };
  const client = createBridgeClient({ baseUrl: "https://hub.example", agentKey: "k", fetchImpl });
  const list = await client.listVault({ search: "DAFTAR" });
  assert.equal(list.count, 1);
  assert.ok(calls[0].url.startsWith("https://hub.example/api/files?"));
  assert.ok(calls[0].url.includes("q=DAFTAR"));
  assert.equal(calls[0].init.headers.Authorization, "Bearer k");
  const { file, content } = await client.downloadVaultFile("file-1");
  assert.equal(file.name, "00-DAFTAR.md");
  assert.equal(content.toString("utf8"), "# daftar isi\n");
});
