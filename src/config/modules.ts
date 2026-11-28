export type ModuleId = 'skyframe' | 'aerogrid' | 'market';
export type ViewId = 'overview' | ModuleId | 'split';
export type SourceMode = 'hosted' | 'local';

export interface ModuleConfig {
  id: ModuleId;
  code: string;
  name: string;
  shortName: string;
  projectFolder: string;
  subtitle: string;
  description: string;
  hostedUrl: string;
  defaultLocalUrl: string;
  localStartHint: string;
  accent: string;
  accentSoft: string;
  shortcut: string;
  capabilities: string[];
  hostedEmbedBlockedByDefault: boolean;
  iframeAllow: string;
}

export const MODULES: Record<ModuleId, ModuleConfig> = {
  skyframe: {
    id: 'skyframe',
    code: '01',
    name: 'SkyFrame',
    shortName: 'SkyFrame',
    projectFolder: 'lafayette-upcoming-commercial',
    subtitle: 'Acadiana Commercial Aerial Intelligence',
    description:
      'Track upcoming commercial developments, construction pipelines, and recurring aerial progress storytelling opportunities across Lafayette & Greater Acadiana.',
    hostedUrl: 'https://upcoming-commercial.charlesbraunphotography.com/',
    defaultLocalUrl: 'http://localhost:5173/',
    localStartHint: 'cd ../lafayette-upcoming-commercial && npm run dev -- --port 5173',
    accent: '#38BDF8',
    accentSoft: 'rgba(56, 189, 248, 0.14)',
    shortcut: '1',
    capabilities: ['Commercial Pipeline', 'Site Tracking', 'Aerial Progress'],
    hostedEmbedBlockedByDefault: false,
    iframeAllow: 'geolocation; fullscreen; clipboard-read; clipboard-write',
  },
  aerogrid: {
    id: 'aerogrid',
    code: '02',
    name: 'AEROGRID // CBP',
    shortName: 'AeroGrid',
    projectFolder: 'cbp-uas-scout',
    subtitle: 'Aerial Solar & Airspace Waypoint Planner',
    description:
      'Commercial & real estate UAS mission scouting with solar/shadow geometry, FAA LAANC airspace grids, and DJI Mavic 3 Classic .KMZ waypoint mission planning.',
    hostedUrl: 'https://uasscout.charlesbraun.app/',
    defaultLocalUrl: 'http://localhost:5174/',
    localStartHint: 'cd ../cbp-uas-scout && npm run dev -- --port 5174',
    accent: '#F59E0B',
    accentSoft: 'rgba(245, 158, 11, 0.14)',
    shortcut: '2',
    capabilities: ['Solar & Shadow', 'FAA LAANC Grid', 'Mavic 3 .KMZ'],
    hostedEmbedBlockedByDefault: true,
    iframeAllow: 'geolocation; fullscreen; clipboard-read; clipboard-write',
  },
  market: {
    id: 'market',
    code: '03',
    name: 'Acadiana Market Intel',
    shortName: 'Market Intel',
    projectFolder: 'Acadiana-re-market-trends',
    subtitle: 'Lafayette MSA Analytics & Photography ROI',
    description:
      'Institutional real estate market intelligence contrasting Lafayette MSA trends against U.S. benchmarks, LEDA/APC commercial corridors, and visual media ROI.',
    hostedUrl: 'https://acadiana-re-market.charlesbraunphotography.com/',
    defaultLocalUrl: 'http://localhost:3000/',
    localStartHint: 'cd ../Acadiana-re-market-trends && npm run dev -- -p 3000',
    accent: '#10B981',
    accentSoft: 'rgba(16, 185, 129, 0.14)',
    shortcut: '3',
    capabilities: ['Lafayette MSA', 'LEDA / APC Corridors', 'Media ROI'],
    hostedEmbedBlockedByDefault: false,
    iframeAllow: 'fullscreen; clipboard-read; clipboard-write',
  },
};

export const MODULE_LIST: ModuleConfig[] = [
  MODULES.skyframe,
  MODULES.aerogrid,
  MODULES.market,
];

export const LAFAYETTE_COORDS = {
  lat: 30.2241,
  lon: -92.0198,
  label: 'Lafayette, LA (KLFT)',
  timeZone: 'America/Chicago',
};

export const AEROGRID_HEADERS_SNIPPET = `# In cbp-uas-scout/public/_headers — replace X-Frame-Options: SAMEORIGIN with:
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: geolocation=*, fullscreen=*
  Content-Security-Policy: frame-ancestors 'self' https://*.charlesbraunphotography.com https://*.charlesbraun.app https://*.pages.dev http://localhost:*`;
