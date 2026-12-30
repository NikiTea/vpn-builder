import { CountryFlag } from '../components/CountryFlag';
import type { PublicIpInfo } from '../../../shared/types';
import { useI18n } from '../lib/i18nContext';
import { parseNodeCountry } from '../lib/nodeCountries';

export function ConnectionLocation({ nodeName, info }: { nodeName?: string; info?: PublicIpInfo | null }) {
  const { locale } = useI18n();
  const node = parseNodeCountry(nodeName || '', locale);
  const ipCode = info?.countryCode?.toUpperCase();
  const code = ipCode && /^[A-Z]{2}$/.test(ipCode) ? ipCode : node.isOther ? undefined : node.key;
  const country = code ? new Intl.DisplayNames([locale], { type: 'region' }).of(code) : undefined;
  const nodeCity = nodeName?.match(/\(([^()]+)\)\s*$/)?.[1];
  const city = info?.city || (node.key === code ? nodeCity : undefined);
  const place = country ? [country, city !== country ? city : null].filter(Boolean).join(' · ') : city || nodeName;
  if (!place) return null;
  return (
    <span className="connection-location" title={place}>
      <CountryFlag code={code} />
      <span>{place}</span>
    </span>
  );
}
