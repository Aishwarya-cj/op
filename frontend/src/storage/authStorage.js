import * as SecureStore from 'expo-secure-store';

// Stores the opaque expiring bearer token and non-sensitive server-returned
// profile metadata in OS secure storage (iOS Keychain / Android Keystore).
// Plaintext passwords are NEVER stored.
const SESSION_KEY = 'sharp_auth_session_v2';
const LEGACY_ADMIN_TOKEN_KEY = 'sharp_admin_session_token_v1';

export async function saveAuthSession({ token, expiresAt, role, account }) {
  if (typeof token !== 'string' || !token || !role || !account) return;
  const payload = JSON.stringify({
    token,
    expiresAt: expiresAt ?? null,
    role,
    account,
    authenticatedAt: new Date().toISOString(),
  });
  await SecureStore.setItemAsync(SESSION_KEY, payload);
  await SecureStore.deleteItemAsync(LEGACY_ADMIN_TOKEN_KEY).catch(() => {});
}

export async function loadAuthSession() {
  try {
    const raw = await SecureStore.getItemAsync(SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.token && parsed?.role && parsed?.account) return parsed;
    }
    // Backward-compatible read if an older admin token was stored before v2.
    const legacy = await SecureStore.getItemAsync(LEGACY_ADMIN_TOKEN_KEY);
    if (legacy) {
      return { token: legacy, expiresAt: null, role: 'admin', account: null, legacy: true };
    }
    return null;
  } catch {
    return null;
  }
}

export async function clearAuthSession() {
  await SecureStore.deleteItemAsync(SESSION_KEY).catch(() => {});
  await SecureStore.deleteItemAsync(LEGACY_ADMIN_TOKEN_KEY).catch(() => {});
}

// Explicit offline-access boundary: never silently extends server expiry.
export function canUseOfflineSalespersonSession(session, nowMs = Date.now()) {
  if (!session || session.role !== 'salesperson' || !session.account?.user_id) return false;
  if (!session.expiresAt) return false;
  const expiryMs = Date.parse(session.expiresAt);
  return Number.isFinite(expiryMs) && nowMs < expiryMs;
}
