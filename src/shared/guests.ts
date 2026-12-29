export interface GuestKey {
  id: string;
  name: string;
  expiresAt: number;
  activity: boolean;
  lastSeen?: number;
  edge?: string;
}

export type GuestAction =
  | { type: 'list' }
  | { type: 'create'; name: string; minutes: number; activity: boolean }
  | { type: 'revoke'; id: string };

export type GuestResult =
  | { ok: true; keys: GuestKey[]; created?: GuestKey }
  | { ok: false; error: string };
