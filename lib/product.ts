import release from './release.json';

export const repo = 'https://github.com/NikiTea/vpn-builder';
export const guide = 'https://github.com/NikiTea/cloudflare-vpn';
export const site = 'https://nikitea.github.io/vpn-builder/';
export const path = '/vpn-builder/';
export const version = release.version;
export const latest = repo + '/releases/latest';
export const feedback = repo + '/discussions/1';
export const tag = repo + '/releases/tag/v' + version;
export type Lang = 'ru' | 'en';
export const systems = ['Windows', 'macOS', 'Linux'] as const;
export type System = (typeof systems)[number];

const linuxPackages = {
  'AppImage':['x86_64','arm64'],
  'deb':['amd64','arm64'],
  'rpm':['x86_64','aarch64'],
  'pacman':['x64','aarch64'],
  'tar.gz':['x64','arm64'],
} as const;
export const formats = Object.keys(linuxPackages) as Array<keyof typeof linuxPackages>;
export type Format = typeof formats[number];

export function getChoices(os:System, format:Format, ru:boolean) {
  const linuxName = (index:number) => 'VPN-Builder-' + version + '-' + linuxPackages[format][index] + '.' + format;
  const variants = {
    Windows: [
      [ru?'Установщик':'Installer', 'VPN-Builder-Setup-'+version+'.exe'],
      ['Portable', 'VPN-Builder-Portable-'+version+'.exe'],
      ['ZIP', 'VPN.Builder-'+version+'-win.zip'],
    ],
    macOS: [
      ['Apple Silicon','VPN-Builder-'+version+'-arm64.dmg'],
      ['Intel','VPN-Builder-'+version+'-x64.dmg'],
    ],
    Linux: [
      ['x64',linuxName(0)], ['ARM64',linuxName(1)],
    ],
  };
  return variants[os].map(([label,filename])=>{
    const file = release.assets.find(asset=>asset.name===filename);
    if(!file) throw new Error('Missing release file: '+filename);
    return { ...file, label, url:repo+'/releases/download/v'+version+'/'+filename };
  });
}
export function localOS():System {
  const ua = navigator.userAgent;
  if(/Android|iPhone|iPad/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints>1)) return 'Windows';
  return /Macintosh/.test(ua)?'macOS':/Linux/.test(ua)?'Linux':'Windows';
}
