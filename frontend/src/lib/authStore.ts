import { clearInspectedRequests } from "./inspectorStore";
import { useSyncExternalStore } from "react";

export type UserRole = "customer" | "admin";

export interface AuthSession {
  token: string;
  id: number;
  email: string;
  role: UserRole;
  expiresAtMs: number | null;
}

export interface SyntheticLabAccount {
  id: number;
  email: string;
  role: UserRole;
  token: string;
  expiresAtMs: number | null;
}

let currentSession: AuthSession | null = null;
let labAccounts: SyntheticLabAccount[] = [];
const listeners = new Set<() => void>();

let expiryTimer: ReturnType<typeof setTimeout> | undefined;
function emit() {
  clearTimeout(expiryTimer);
  const deadline = Math.min(currentSession?.expiresAtMs ?? Infinity,
    ...labAccounts.map((a) => a.expiresAtMs ?? Infinity));
  if (Number.isFinite(deadline)) {
    expiryTimer = setTimeout(() => {
      getAuthSession();
      getLabAccounts();
    }, Math.max(0, deadline - Date.now()));
  }
  for (const listener of listeners) listener();
}

export function decodeJwtExpiryMs(token: string): number | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { exp?: unknown };
    return typeof payload.exp === "number" ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export function setAuthSession(session: Omit<AuthSession, "expiresAtMs">) {
  if (currentSession) clearAuthSession();
  currentSession = {
    ...session,
    expiresAtMs: decodeJwtExpiryMs(session.token),
  };
  emit();
}

export function clearAuthSession() {
  currentSession = null;
  labAccounts = [];
  clearInspectedRequests();
  emit();
}

export function getAuthSession(): AuthSession | null {
  if (
    currentSession?.expiresAtMs != null &&
    Date.now() >= currentSession.expiresAtMs
  ) {
    clearAuthSession();
  }
  return currentSession;
}

export function addLabAccount(account: Omit<SyntheticLabAccount, "expiresAtMs">) {
  const withExp: SyntheticLabAccount = {
    ...account,
    expiresAtMs: decodeJwtExpiryMs(account.token),
  };
  labAccounts = [
    ...labAccounts.filter((a) => a.id !== withExp.id),
    withExp,
  ];
  emit();
}

export function clearLabAccounts() {
  labAccounts = [];
  emit();
}

export function getLabAccounts(): SyntheticLabAccount[] {
  const now = Date.now();
  const valid = labAccounts.filter(
    (a) => a.expiresAtMs === null || now < a.expiresAtMs,
  );
  if (valid.length !== labAccounts.length) {
    labAccounts = valid;
    emit();
  }
  return labAccounts;
}

export function useAuthSession(): AuthSession | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => currentSession,
    () => currentSession,
  );
}

export function useLabAccounts(): SyntheticLabAccount[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => labAccounts,
    () => labAccounts,
  );
}
