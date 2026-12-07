import { useSyncExternalStore } from 'react';

import { type User, pb } from './pb';

// LocalAuthStore's `record` getter re-parses localStorage on every access,
// returning a fresh object each time. useSyncExternalStore needs a stable
// snapshot, so cache it and only recompute when the store changes.
function readUser(): User | null {
  return pb.authStore.isValid ? (pb.authStore.record as User | null) : null;
}

let current = readUser();
pb.authStore.onChange(() => {
  current = readUser();
});

function subscribe(cb: () => void) {
  return pb.authStore.onChange(cb);
}

function snapshot(): User | null {
  return current;
}

/** Current logged-in user (re-renders on login/logout/refresh). */
export function useUser(): User | null {
  return useSyncExternalStore(subscribe, snapshot);
}

export function logout() {
  pb.authStore.clear();
}

/** Refresh the stored user (fresh fields, and drops a revoked token). */
export async function refreshAuth() {
  if (!pb.authStore.isValid) return;
  try {
    await pb.collection('users').authRefresh();
  } catch {
    pb.authStore.clear();
  }
}

export function homePath(user: User | null) {
  if (!user) return '/login';
  return user.role === 'instructor' ? '/staff' : '/me';
}
