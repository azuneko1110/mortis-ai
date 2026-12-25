export const passwordErrors = [
  "invalid_current_password",
  "invalid_new_password",
  "rate_limited",
  "csrf_invalid",
  "unauthenticated",
  "backend_unavailable",
] as const;
export type PasswordError = (typeof passwordErrors)[number];

/** Returns null once the backend confirms the change, which also ends every session. */
export async function changePassword(
  token: string,
  currentPassword: string,
  newPassword: string,
  signal?: AbortSignal,
): Promise<PasswordError | null> {
  try {
    const response = await fetch("/auth/password", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { "Content-Type": "application/json", "X-CSRF-TOKEN": token },
      body: JSON.stringify({ currentPassword, newPassword }),
      signal,
    });
    if (response.status === 204) return null;
    const value = (await response.json()) as { code?: unknown } | null;
    return (
      passwordErrors.find((code) => code === value?.code) ??
      "backend_unavailable"
    );
  } catch {
    return "backend_unavailable";
  }
}
