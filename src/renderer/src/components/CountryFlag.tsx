import { MapPin } from 'lucide-react';
import { AE, AT, AU, BR, CA, CH, CZ, DE, ES, FI, FR, GB, HK, IT, JP, KR, NL, PL, SE, SG, TR, US } from 'country-flag-icons/react/3x2';

// Bundle only the flags in the app's country list. Windows often renders flag emoji as letters.
const flags: Record<string, typeof NL> = { AE, AT, AU, BR, CA, CH, CZ, DE, ES, FI, FR, GB, HK, IT, JP, KR, NL, PL, SE, SG, TR, US };

export function CountryFlag({ code }: { code?: string }) {
  const key = code?.trim().toUpperCase();
  const Flag = key && /^[A-Z]{2}$/.test(key) ? flags[key] : undefined;
  return Flag ? <Flag aria-hidden="true" focusable="false" /> : <MapPin aria-hidden="true" />;
}
