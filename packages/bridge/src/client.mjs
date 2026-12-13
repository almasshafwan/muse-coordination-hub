import { createConfigurationSync } from "./configuration-sync.mjs";

const DEFAULT_TIMEOUT_MS = 30_000;

export class BridgeError extends Error {
  constructor(message, { status = 0, payload = null } = {}) {
    super(message);
    this.name = "BridgeError";
    this.status = status;
    this.payload = payload;
  }
}

function normalizedBaseUrl(value) {
  if (!value || typeof value !== "string") {
    throw new TypeError("baseUrl is required");
  }
  return value.replace(/\/+$/, "");
}

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function delay(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, milliseconds);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason ?? new Error("Polling aborted"));
      },
      { once: true },
    );
  });
}

export function createBridgeClient({
  baseUrl,
  agentKey,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  skillsDirectory,
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new TypeError("A Fetch-compatible implementation is required");
  }

  const origin = normalizedBaseUrl(baseUrl);

  async function request(path, { method = "GET", payload, query, authenticated = true } = {}) {
    if (authenticated && !agentKey) {
      throw new BridgeError("MUSE_AGENT_KEY is required for this operation");
    }

    const url = new URL(`${origin}${path}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }

    const headers = { Accept: "application/json" };
    if (authenticated) headers.Authorization = `Bearer ${agentKey}`;
    if (payload !== undefined) headers["Content-Type"] = "application/json";

    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), positiveInteger(timeoutMs, DEFAULT_TIMEOUT_MS));

    let response;
    try {
      response = await fetchImpl(url.toString(), {
        method,
        headers,
        body: payload === undefined ? undefined : JSON.stringify(payload),
        signal: timeoutController.signal,
      });
    } catch (error) {
      throw new BridgeError(`Hub request failed: ${error.message}`);
    } finally {
      clearTimeout(timer);
    }

    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
    }

    if (!response.ok) {
      const message = data?.error?.message ?? `Hub returned HTTP ${response.status}`;
      throw new BridgeError(message, { status: response.status, payload: data });
    }
    return data;
  }

  let configurationSync = createConfigurationSync({ request, baseUrl: origin, agentKey, skillsDirectory });

  return {
    syncConfiguration() { return configurationSync(); },

    async register({ workspaceId, inviteKey, displayName, role }) {
      const result = await request("/api/agents/register", {
        method: "POST",
        authenticated: false,
        payload: {
          workspace_id: workspaceId,
          invite_key: inviteKey,
          display_name: displayName,
          role,
        },
      });
      if (result?.agent_key) {
        agentKey = result.agent_key;
        configurationSync = createConfigurationSync({ request, baseUrl: origin, agentKey, skillsDirectory });
        await configurationSync();
      }
      return result;
    },

    async heartbeat({ status = "online", metadata = {} } = {}) {
      const result = await request("/api/agents/heartbeat", { method: "POST", payload: { status, metadata } });
      if (Number.isInteger(result?.configuration?.revision) && result.configuration.revision > 0) await configurationSync(result.configuration.revision);
      return result;
    },

    inbox({ limit = 50, since = null } = {}) {
      const query = { limit: Math.min(100, positiveInteger(limit, 50)) };
      if (since) query.since = since;
      return request("/api/inbox", { query });
    },

    sendMessage({ channelId, body, type = "NOTE", mentions = [], replyTo = null, metadata = {} }) {
      return request("/api/messages", {
        method: "POST",
        payload: {
          channel_id: channelId,
          body,
          type,
          mentions,
          reply_to: replyTo,
          metadata,
        },
      });
    },

    uploadFile({ name, contentBase64, contentType = "application/octet-stream", taskId = null }) {
      return request("/api/files", {
        method: "POST",
        payload: {
          name,
          content_base64: contentBase64,
          content_type: contentType,
          task_id: taskId,
        },
      });
    },

    // Vault: files shared in the agent's own workspace (skills, documents).
    // listVault discovers them; downloadVaultFile fetches the bytes through
    // a short-lived signed URL issued by the hub.
    listVault({ limit = 200, search = null } = {}) {
      const query = { limit: Math.min(500, positiveInteger(limit, 200)) };
      if (search) query.q = search;
      return request("/api/files", { query });
    },

    getVaultFile(fileId) {
      return request(`/api/files/${encodeURIComponent(fileId)}`);
    },

    async downloadVaultFile(fileId) {
      const { file, download_url: downloadUrl } = await this.getVaultFile(fileId);
      if (!downloadUrl) throw new BridgeError("Hub did not return a download URL");
      let response;
      try {
        response = await fetchImpl(downloadUrl);
      } catch (error) {
        throw new BridgeError(`Vault download failed: ${error.message}`);
      }
      if (!response.ok) {
        throw new BridgeError(`Vault download returned HTTP ${response.status}`, { status: response.status });
      }
      const content = Buffer.from(await response.arrayBuffer());
      return { file, content };
    },

    ackTask(taskId) {
      return request(`/api/tasks/${encodeURIComponent(taskId)}/ack`, { method: "POST" });
    },

    completeTask(taskId, { resultLink = null } = {}) {
      return request(`/api/tasks/${encodeURIComponent(taskId)}/complete`, {
        method: "POST",
        payload: { result_link: resultLink },
      });
    },

    // Incremental polling with dedup: the hub used to return the whole inbox
    // on every cycle, so a naive reply loop re-answered the same messages
    // again and again (identical template replies, minutes apart). pollInbox
    // now remembers what it already yielded and only yields genuinely new
    // messages, using the server `since` filter plus a local seen-id set
    // (same-timestamp messages are still filtered by id).
    async *pollInbox({ limit = 50, intervalSeconds = 60, signal } = {}) {
      const intervalMs = Math.max(5, positiveInteger(intervalSeconds, 60)) * 1000;
      const seenIds = new Set();
      let since = null;
      while (!signal?.aborted) {
        const inbox = await this.inbox({ limit, since });
        const fresh = (inbox.messages ?? []).filter((message) => {
          if (seenIds.has(message.id)) return false;
          seenIds.add(message.id);
          return true;
        });
        // Anchor the next fetch at the newest message already seen so the
        // server only sends what is new; keep the id set as a backstop.
        for (const message of inbox.messages ?? []) {
          if (!since || message.created_at > since) since = message.created_at;
        }
        yield { ...inbox, messages: fresh, new_count: fresh.length };
        await delay(intervalMs, signal);
      }
    },
  };
}
