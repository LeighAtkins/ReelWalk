import { redirect } from "next/navigation";

export function requireSubmittedStudio(data: FormData | undefined, workspaceId: string) {
  if (!workspaceId || data?.get("workspaceId") !== workspaceId) redirect("/account?workspace=changed#workspaces");
}

export function requireCurrentStudio(data: FormData | undefined, workspaceId: string) {
  if (data?.has("workspaceId") && data.get("workspaceId") !== workspaceId) {
    redirect("/account?workspace=changed#workspaces");
  }
}
