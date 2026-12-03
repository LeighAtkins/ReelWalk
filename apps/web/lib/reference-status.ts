export const recoverableReferenceStatuses = ["pending", "uploading", "failed"] as const;

export function canRetryReference(status: string) {
  return recoverableReferenceStatuses.some(value => value === status);
}
