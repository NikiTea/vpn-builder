declare const __VPN_BUILD_ID__: string;
export const BUILD_ID = typeof __VPN_BUILD_ID__ === 'string' ? __VPN_BUILD_ID__ : 'development';
