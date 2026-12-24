export type SubscriptionTier = 'free' | 'pro';

export interface UserSession {
  authenticated: boolean;
  userId: string;
  displayName: string;
  email?: string;
  tier: SubscriptionTier;
}

export interface AuthAdapter {
  readonly mode: 'guest' | 'remote';
  getSession(): Promise<UserSession>;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  canAccessTier(tier: SubscriptionTier): boolean;
}

const GUEST_SESSION: UserSession = {
  authenticated: false,
  userId: 'local',
  displayName: 'Guest',
  tier: 'pro',
};

export class LocalGuestAuthAdapter implements AuthAdapter {
  readonly mode = 'guest' as const;

  async getSession(): Promise<UserSession> {
    return GUEST_SESSION;
  }

  async signIn(): Promise<void> {
    // No-op in static mode; remote auth adapter plugs in here when self-hosted.
  }

  async signOut(): Promise<void> {
    // No-op in static mode.
  }

  canAccessTier(_tier: SubscriptionTier): boolean {
    void _tier;
    return true;
  }
}

let cachedAuthAdapter: AuthAdapter | null = null;

export function getAuthAdapter(): AuthAdapter {
  if (cachedAuthAdapter) return cachedAuthAdapter;
  const authMode = import.meta.env.VITE_AUTH_MODE as string | undefined;
  if (authMode === 'remote') {
    // Placeholder hook: swap in RemoteAuthAdapter when backend auth is enabled.
    cachedAuthAdapter = new LocalGuestAuthAdapter();
  } else {
    cachedAuthAdapter = new LocalGuestAuthAdapter();
  }
  return cachedAuthAdapter;
}
