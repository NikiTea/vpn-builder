import type { AppLocale, GcoreNodeTestResult } from '../../../shared/types';

export interface CountryGroupNode {
  tag: string;
  ip: string;
  name: string;
  index: number;
}

export interface CountryGroup {
  key: string;
  label: string;
  isOther: boolean;
  nodes: CountryGroupNode[];
}

interface CountryMeta {
  key: string;
  flag: string;
  ru: string;
  en: string;
  patterns: RegExp[];
}

const KNOWN_COUNTRIES: CountryMeta[] = [
  {
    key: 'NL',
    flag: '🇳🇱',
    ru: 'Нидерланды',
    en: 'Netherlands',
    patterns: [/🇳🇱/, /\b(?:нидерланд\w*|голланди\w*|netherlands|holland|amsterdam|амстердам\w*)\b/i],
  },
  {
    key: 'DE',
    flag: '🇩🇪',
    ru: 'Германия',
    en: 'Germany',
    patterns: [/🇩🇪/, /\b(?:германи\w*|germany|deutschland|frankfurt|франкфурт\w*|munich|мюнхен\w*|berlin|берлин\w*)\b/i],
  },
  {
    key: 'PL',
    flag: '🇵🇱',
    ru: 'Польша',
    en: 'Poland',
    patterns: [/🇵🇱/, /\b(?:польш\w*|poland|warsaw|варшав\w*)\b/i],
  },
  {
    key: 'GB',
    flag: '🇬🇧',
    ru: 'Великобритания',
    en: 'United Kingdom',
    patterns: [/🇬🇧/, /\b(?:великобритани\w*|англи\w*|united kingdom|england|britain|uk|london|лондон\w*|manchester|манчестер\w*)\b/i],
  },
  {
    key: 'FR',
    flag: '🇫🇷',
    ru: 'Франция',
    en: 'France',
    patterns: [/🇫🇷/, /\b(?:франци\w*|france|paris|париж\w*|marseille|марсел\w*)\b/i],
  },
  {
    key: 'IT',
    flag: '🇮🇹',
    ru: 'Италия',
    en: 'Italy',
    patterns: [/🇮🇹/, /\b(?:итали\w*|italy|rome|рим\w*|milan|милан\w*)\b/i],
  },
  {
    key: 'US',
    flag: '🇺🇸',
    ru: 'США',
    en: 'USA',
    patterns: [/🇺🇸/, /\b(?:сша|usa|united states|u\.s\.a\.?|virginia|вирджини\w*|chicago|чикаг\w*|miami|майами|los angeles|лос-анджелес\w*|new york|нью-йорк\w*)\b/i],
  },
  {
    key: 'SG',
    flag: '🇸🇬',
    ru: 'Сингапур',
    en: 'Singapore',
    patterns: [/🇸🇬/, /\b(?:сингапур\w*|singapore)\b/i],
  },
  {
    key: 'JP',
    flag: '🇯🇵',
    ru: 'Япония',
    en: 'Japan',
    patterns: [/🇯🇵/, /\b(?:япони\w*|japan|tokyo|токио|osaka|осак\w*)\b/i],
  },
  {
    key: 'BR',
    flag: '🇧🇷',
    ru: 'Бразилия',
    en: 'Brazil',
    patterns: [/🇧🇷/, /\b(?:бразили\w*|brazil|rio|рио|sao paulo|сан-паулу)\b/i],
  },
  {
    key: 'FI',
    flag: '🇫🇮',
    ru: 'Финляндия',
    en: 'Finland',
    patterns: [/🇫🇮/, /\b(?:финлянди\w*|finland|helsinki|хельсинки)\b/i],
  },
  {
    key: 'SE',
    flag: '🇸🇪',
    ru: 'Швеция',
    en: 'Sweden',
    patterns: [/🇸🇪/, /\b(?:швеци\w*|sweden|stockholm|стокгольм\w*)\b/i],
  },
  {
    key: 'CH',
    flag: '🇨🇭',
    ru: 'Швейцария',
    en: 'Switzerland',
    patterns: [/🇨🇭/, /\b(?:швейцари\w*|switzerland|zurich|цюрих\w*)\b/i],
  },
  {
    key: 'AT',
    flag: '🇦🇹',
    ru: 'Австрия',
    en: 'Austria',
    patterns: [/🇦🇹/, /\b(?:австри\w*|austria|vienna|вен\w*)\b/i],
  },
  {
    key: 'CZ',
    flag: '🇨🇿',
    ru: 'Чехия',
    en: 'Czech Republic',
    patterns: [/🇨🇿/, /\b(?:чехи\w*|czech\w*|prague|праг\w*)\b/i],
  },
  {
    key: 'ES',
    flag: '🇪🇸',
    ru: 'Испания',
    en: 'Spain',
    patterns: [/🇪🇸/, /\b(?:испани\w*|spain|madrid|мадрид\w*|barcelona|барселон\w*)\b/i],
  },
  {
    key: 'CA',
    flag: '🇨🇦',
    ru: 'Канада',
    en: 'Canada',
    patterns: [/🇨🇦/, /\b(?:канад\w*|canada|toronto|торонто|montreal|монреал\w*)\b/i],
  },
  {
    key: 'TR',
    flag: '🇹🇷',
    ru: 'Турция',
    en: 'Turkey',
    patterns: [/🇹🇷/, /\b(?:турци\w*|turkey|türkiye|istanbul|стамбул\w*)\b/i],
  },
  {
    key: 'AE',
    flag: '🇦🇪',
    ru: 'ОАЭ',
    en: 'UAE',
    patterns: [/🇦🇪/, /\b(?:оаэ|uae|dubai|дуба\w*|emirates)\b/i],
  },
  {
    key: 'KR',
    flag: '🇰🇷',
    ru: 'Корея',
    en: 'South Korea',
    patterns: [/🇰🇷/, /\b(?:коре\w*|korea|seoul|сеул\w*)\b/i],
  },
  {
    key: 'HK',
    flag: '🇭🇰',
    ru: 'Гонконг',
    en: 'Hong Kong',
    patterns: [/🇭🇰/, /\b(?:гонконг\w*|hong\s?kong)\b/i],
  },
  {
    key: 'AU',
    flag: '🇦🇺',
    ru: 'Австралия',
    en: 'Australia',
    patterns: [/🇦🇺/, /\b(?:австрали\w*|australia|sydney|сидней)\b/i],
  },
];

export function parseNodeCountry(
  name: string,
  locale: AppLocale
): { key: string; label: string; isOther: boolean } {
  const raw = String(name || '').trim();
  if (raw) {
    for (const country of KNOWN_COUNTRIES) {
      if (country.patterns.some((re) => re.test(raw))) {
        return {
          key: country.key,
          label: `${country.flag} ${locale === 'en' ? country.en : country.ru}`,
          isOther: false,
        };
      }
    }
  }
  return {
    key: 'other',
    label: locale === 'en' ? 'Other nodes' : 'Другие узлы',
    isOther: true,
  };
}

export function groupNodesByCountry(
  nodes: Array<[string, string]>,
  locale: AppLocale
): CountryGroup[] {
  const map = new Map<string, CountryGroup>();
  const orderedKeys: string[] = [];

  nodes.forEach(([ip, name], index) => {
    const meta = parseNodeCountry(name, locale);
    let group = map.get(meta.key);
    if (!group) {
      group = { key: meta.key, label: meta.label, isOther: meta.isOther, nodes: [] };
      map.set(meta.key, group);
      orderedKeys.push(meta.key);
    }
    group.nodes.push({
      tag: `node-${index + 1}`,
      ip,
      name: name || ip,
      index,
    });
  });

  const known = orderedKeys.filter((k) => k !== 'other').map((k) => map.get(k)!);
  const other = map.get('other');
  return other ? [...known, other] : known;
}

export function resolveCountryValueForSelection(
  selectedTag: string,
  groups: CountryGroup[]
): string {
  if (!selectedTag || selectedTag === 'auto' || selectedTag === 'priority') return 'auto';
  for (const group of groups) {
    if (group.nodes.some((n) => n.tag === selectedTag)) {
      return group.key;
    }
  }
  return 'auto';
}

export function pickBestNodeTagInGroup(
  group: CountryGroup,
  delays?: Record<string, number | null>,
  nodeTests?: Record<string, GcoreNodeTestResult>
): string {
  if (!group.nodes.length) return 'auto';
  let bestTag = group.nodes[0].tag;
  let bestLatency = Number.POSITIVE_INFINITY;

  for (const node of group.nodes) {
    const liveDelay = delays?.[node.tag];
    if (typeof liveDelay === 'number' && liveDelay > 0 && liveDelay < bestLatency) {
      bestLatency = liveDelay;
      bestTag = node.tag;
      continue;
    }
    const test = nodeTests?.[node.ip];
    if (test?.ok && typeof test.latencyMs === 'number' && test.latencyMs > 0 && test.latencyMs < bestLatency) {
      bestLatency = test.latencyMs;
      bestTag = node.tag;
    }
  }
  return bestTag;
}
