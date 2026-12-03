import { createHash } from "node:crypto";

export function postRequestId(workspaceId: string, requestId: string) {
  return "igreq_" + createHash("sha256").update(JSON.stringify([workspaceId, requestId])).digest("hex").slice(0, 28);
}

/** Replay the committed outcome after an ambiguous response or a concurrent insert. */
export async function postOnce<T>(lookup: () => Promise<T | null>, create: () => Promise<T>): Promise<T> {
  const existing = await lookup();
  if (existing) return existing;
  try {
    return await create();
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "P2002") {
      const winner = await lookup();
      if (winner) return winner;
    }
    throw error;
  }
}
