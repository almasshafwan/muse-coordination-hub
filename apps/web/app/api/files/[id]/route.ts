import { NextRequest, NextResponse } from "next/server";

import { authenticateAgent } from "@/lib/server/agent-auth";
import { apiError, isUuid } from "@/lib/server/http";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const STORAGE_BUCKET = "handoffs";
const SIGNED_URL_SECONDS = 5 * 60;

// Agent vault download: returns a short-lived signed URL for one file in
// the agent's own workspace. Files from other workspaces are invisible
// (404), so an agent key can never reach another workspace's vault.
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const agent = await authenticateAgent(request);
    if (!agent) return apiError("unauthorized", "A valid agent key is required.", 401);

    const { id } = await context.params;
    if (!isUuid(id)) return apiError("invalid_file_id", "A valid file id is required.", 400);

    const admin = createAdminSupabaseClient();
    const { data: file, error } = await admin
      .from("files")
      .select("id, workspace_id, task_id, name, storage_path, content_type, size_bytes, uploaded_by, uploaded_by_type, state, created_at")
      .eq("id", id)
      .eq("workspace_id", agent.workspace_id)
      .neq("state", "deleted")
      .maybeSingle();
    if (error) return apiError("vault_lookup_failed", "File lookup failed.", 500);
    if (!file) return apiError("file_not_found", "File not found in this workspace.", 404);

    const { data: signed, error: signError } = await admin.storage
      .from(STORAGE_BUCKET)
      .createSignedUrl(file.storage_path, SIGNED_URL_SECONDS);
    if (signError || !signed?.signedUrl) {
      return apiError("download_failed", "A download link could not be created.", 500);
    }

    const { storage_path: _storagePath, ...publicFile } = file;
    return NextResponse.json(
      {
        file: publicFile,
        download_url: signed.signedUrl,
        download_expires_in: SIGNED_URL_SECONDS,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return apiError("files_unavailable", "File service is unavailable.", 503);
  }
}
