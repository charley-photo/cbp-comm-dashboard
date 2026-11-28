import { MODULES, type ModuleId, type SourceMode, type ViewId } from '../config/modules';

const STORAGE_KEY = 'cbp_command_center_state_v1';

export interface ModuleSourceOverride {
  mode: SourceMode;
  hostedUrl: string;
  localUrl: string;
  forceEmbed: boolean;
}

export interface ChecklistItem {
  id: string;
  label: string;
  category: 'UAS' | 'COMMERCIAL' | 'DELIVERY';
  done: boolean;
}

export interface DashboardState {
  activeView: ViewId;
  splitLeft: ModuleId;
  splitRight: ModuleId;
  splitRatio: number;
  railCollapsed: boolean;
  sources: Record<ModuleId, ModuleSourceOverride>;
  checklist: ChecklistItem[];
  missionNotes: string;
}

export const DEFAULT_CHECKLIST: ChecklistItem[] = [
  {
    id: 'laanc',
    label: 'Verify FAA LAANC ceiling & NOTAMs in AeroGrid',
    category: 'UAS',
    done: false,
  },
  {
    id: 'weather',
    label: 'Confirm KLFT wind gusts < 20 mph & VFR visibility',
    category: 'UAS',
    done: false,
  },
  {
    id: 'mavic',
    label: 'DJI Mavic 3 Classic batteries, ND filters & .KMZ waypoints loaded',
    category: 'UAS',
    done: false,
  },
  {
    id: 'skyframe',
    label: 'Review Lafayette commercial construction targets in SkyFrame',
    category: 'COMMERCIAL',
    done: false,
  },
  {
    id: 'market',
    label: 'Pull Acadiana MSA / LEDA corridor ROI stats for client brief',
    category: 'DELIVERY',
    done: false,
  },
];

export function createDefaultState(): DashboardState {
  return {
    activeView: 'overview',
    splitLeft: 'skyframe',
    splitRight: 'market',
    splitRatio: 50,
    railCollapsed: false,
    sources: {
      skyframe: {
        mode: 'hosted',
        hostedUrl: MODULES.skyframe.hostedUrl,
        localUrl: MODULES.skyframe.defaultLocalUrl,
        forceEmbed: false,
      },
      aerogrid: {
        mode: 'hosted',
        hostedUrl: MODULES.aerogrid.hostedUrl,
        localUrl: MODULES.aerogrid.defaultLocalUrl,
        forceEmbed: false,
      },
      market: {
        mode: 'hosted',
        hostedUrl: MODULES.market.hostedUrl,
        localUrl: MODULES.market.defaultLocalUrl,
        forceEmbed: false,
      },
    },
    checklist: DEFAULT_CHECKLIST.map((item) => ({ ...item })),
    missionNotes:
      'Active Shoot Brief — Lafayette / Acadiana Commercial Corridor\n• Target window: Golden hour west-facing elevation\n• Deliver: High-res stills + 4K aerial progress reel',
  };
}

export function loadState(): DashboardState {
  const defaults = createDefaultState();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<DashboardState>;

    const sources = { ...defaults.sources };
    if (parsed.sources) {
      for (const id of ['skyframe', 'aerogrid', 'market'] as ModuleId[]) {
        if (parsed.sources[id]) {
          sources[id] = {
            ...defaults.sources[id],
            ...parsed.sources[id],
          };
        }
      }
    }

    return {
      activeView: parsed.activeView ?? defaults.activeView,
      splitLeft: parsed.splitLeft ?? defaults.splitLeft,
      splitRight: parsed.splitRight ?? defaults.splitRight,
      splitRatio:
        typeof parsed.splitRatio === 'number'
          ? Math.max(25, Math.min(75, parsed.splitRatio))
          : defaults.splitRatio,
      railCollapsed: Boolean(parsed.railCollapsed),
      sources,
      checklist: Array.isArray(parsed.checklist) ? parsed.checklist : defaults.checklist,
      missionNotes: typeof parsed.missionNotes === 'string' ? parsed.missionNotes : defaults.missionNotes,
    };
  } catch {
    return defaults;
  }
}

export function saveState(state: DashboardState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

export function getActiveModuleUrl(state: DashboardState, id: ModuleId): string {
  const src = state.sources[id];
  const candidate = src.mode === 'local' ? src.localUrl : src.hostedUrl;
  return candidate.trim() || MODULES[id].hostedUrl;
}
