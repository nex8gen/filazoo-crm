import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAgentTask, updateAgentTask } from "@/lib/data/agent-tasks";
import { saveCompanyFollowup } from "@/lib/data/company-interactions";
import { getCompanyProfile } from "@/lib/data/crm";
import { listFlowActivity } from "@/lib/data/flow-activity";
import { mobileJson, withMobileWorkspace } from "@/lib/mobile/auth";
import { mobileEditorRoles, mobilePage } from "@/lib/mobile/data";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { activityPageSize, taskNotes } from "@/lib/task-activity";

const createInput = z.object({
  title: z.string().trim().min(1).max(200), notes: z.string().trim().max(4000).optional(),
  dueAt: z.iso.datetime({ offset: true }), requestId: z.uuid(), companyId: z.uuid().optional(),
}).strict();
const completeInput = z.object({ id: z.uuid(), updatedAt: z.iso.datetime({ offset: true }) }).strict();

export async function GET(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const page = mobilePage.parse(new URL(request.url).searchParams.get("page"));
    try {
      const result = await listFlowActivity(false, { taskPage: page - 1, alertPage: 0, taskScope: "mine" }, viewer);
      if (!("tasks" in result)) return mobileJson({ error: "Task list unavailable." }, 503);
      return mobileJson({
        tasks: result.tasks.map((task) => ({
          id: task.id, title: task.title, notes: taskNotes(task) || null, priority: task.priority,
          dueAt: task.due_at, updatedAt: task.updated_at, companyId: task.company_id, companyName: task.company?.name ?? null,
          canComplete: viewer.role !== "viewer" && !task.automation_id,
        })),
        page,
        hasMore: page * activityPageSize < result.taskCount,
        summary: result.summary,
        canWrite: viewer.role !== "viewer",
      });
    } catch {
      return mobileJson({ error: "Unable to load tasks. Please try again." }, 503);
    }
  });
}

export async function PATCH(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const input = completeInput.safeParse(await request.json().catch(() => null));
    if (!input.success) return mobileJson({ error: "Invalid task update." }, 400);
    try {
      const { id, updatedAt } = input.data;
      const { data } = await createSupabaseAdmin().from("crm_tasks").select("status")
        .eq("workspace_id", viewer.workspaceId).eq("id", id).eq("assigned_to", viewer.id).maybeSingle().throwOnError();
      if (data?.status === "done") return mobileJson({ ok: true });
      if (data?.status !== "open") return mobileJson({ error: "Task unavailable. Refresh Today before trying again." }, 404);
      await updateAgentTask(viewer, id, updatedAt, { status: "done" });
      revalidatePath("/tasks");
      return mobileJson({ ok: true });
    } catch (error) {
      return mobileJson({ error: error instanceof Error ? error.message : "Unable to update this task. Refresh Today and try again." }, 409);
    }
  }, mobileEditorRoles);
}

export async function POST(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const input = createInput.safeParse(await request.json().catch(() => null));
    if (!input.success) return mobileJson({ error: "Enter a task title and a valid due date." }, 400);
    try {
      const { title, notes, dueAt, requestId, companyId } = input.data;
      if (companyId) {
        const { details } = await getCompanyProfile(companyId, viewer);
        if (!details) return mobileJson({ error: "Customer unavailable." }, 404);
        const result = await saveCompanyFollowup(viewer, companyId, dueAt, requestId);
        if (!result.saved) return mobileJson({ error: result.error }, 503);
        revalidatePath(`/companies/${companyId}`);
        revalidatePath("/tasks");
        return mobileJson({ ok: true, ...(result.error ? { warning: result.error } : {}) });
      }

      await createAgentTask(viewer, requestId, { op: "create_task", title, notes, dueAt });
      revalidatePath("/tasks");
      return mobileJson({ ok: true });
    } catch {
      return mobileJson({ error: "Unable to confirm the follow-up. Please refresh before retrying." }, 503);
    }
  }, mobileEditorRoles);
}
