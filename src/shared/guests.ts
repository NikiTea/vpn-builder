export interface GuestKey {
  id: string;
  name: string;
  expiresAt: number;
  activity: boolean;
  paused?: boolean;
  metered?: boolean;
  used?: number;
  limit?: number;
  lastSeen?: number;
  edge?: string;
}

export type GuestAction =
  | { type: 'list' }
  | { type: 'create'; name: string; minutes: number; activity: boolean; metered?: boolean; limit?: number }
  | { type: 'pause'; id: string; paused: boolean }
  | { type: 'revoke'; id: string };

export type GuestResult =
  | { ok: true; keys: GuestKey[]; created?: GuestKey }
  | { ok: false; error: string };
