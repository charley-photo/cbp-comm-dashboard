import { LAFAYETTE_COORDS } from '../config/modules';

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

export interface SolarPosition {
  elevationDeg: number;
  azimuthDeg: number;
  compass: string;
  shadowRatio: number | null;
  phase: 'GOLDEN HOUR' | 'BLUE HOUR' | 'DAYLIGHT' | 'CIVIL TWILIGHT' | 'NIGHT';
}

export interface SolarSchedule {
  position: SolarPosition;
  civilDawn: Date | null;
  sunrise: Date | null;
  morningGoldenEnd: Date | null;
  solarNoon: Date;
  eveningGoldenStart: Date | null;
  sunset: Date | null;
  civilDusk: Date | null;
  nextGoldenLabel: string;
  nextGoldenCountdown: string;
}

function toJulianDay(date: Date): number {
  return date.getTime() / 86400000 + 2440587.5;
}

function fromJulianDay(jd: number): Date {
  return new Date((jd - 2440587.5) * 86400000);
}

function solarDeclinationAndEqTime(jd: number): { declRad: number; eqTimeMin: number } {
  const n = jd - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * DEG;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG;
  const epsilon = (23.439 - 0.0000004 * n) * DEG;

  const sinDecl = Math.sin(epsilon) * Math.sin(lambda);
  const declRad = Math.asin(sinDecl);

  const y = Math.tan(epsilon / 2) ** 2;
  const Lrad = L * DEG;
  const eqTimeRad =
    y * Math.sin(2 * Lrad) -
    2 * 0.0167086 * Math.sin(g) +
    4 * 0.0167086 * y * Math.sin(g) * Math.cos(2 * Lrad) -
    0.5 * y * y * Math.sin(4 * Lrad) -
    1.25 * 0.0167086 * 0.0167086 * Math.sin(2 * g);

  return { declRad, eqTimeMin: eqTimeRad * RAD * 4 };
}

function compassFromAzimuth(deg: number): string {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const idx = Math.round(((deg % 360) / 22.5)) % 16;
  return dirs[(idx + 16) % 16];
}

export function getSolarPosition(
  date: Date,
  lat = LAFAYETTE_COORDS.lat,
  lon = LAFAYETTE_COORDS.lon
): SolarPosition {
  const jd = toJulianDay(date);
  const { declRad, eqTimeMin } = solarDeclinationAndEqTime(jd);
  const utcMinutes = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  const trueSolarTime = ((utcMinutes + eqTimeMin + 4 * lon) % 1440 + 1440) % 1440;
  const hourAngleDeg = trueSolarTime / 4 - 180;
  const haRad = hourAngleDeg * DEG;
  const latRad = lat * DEG;

  const sinElev =
    Math.sin(latRad) * Math.sin(declRad) +
    Math.cos(latRad) * Math.cos(declRad) * Math.cos(haRad);
  const elevRad = Math.asin(Math.max(-1, Math.min(1, sinElev)));
  const elevationDeg = elevRad * RAD;

  const cosAz =
    (Math.sin(declRad) - Math.sin(latRad) * sinElev) /
    (Math.cos(latRad) * Math.cos(elevRad) || 1e-6);
  let azimuthDeg = Math.acos(Math.max(-1, Math.min(1, cosAz))) * RAD;
  if (hourAngleDeg > 0) {
    azimuthDeg = 360 - azimuthDeg;
  }

  let phase: SolarPosition['phase'] = 'NIGHT';
  if (elevationDeg >= 6) phase = 'DAYLIGHT';
  else if (elevationDeg >= -0.833) phase = 'GOLDEN HOUR';
  else if (elevationDeg >= -4) phase = 'BLUE HOUR';
  else if (elevationDeg >= -6) phase = 'CIVIL TWILIGHT';

  const shadowRatio =
    elevationDeg > 1 ? Number((1 / Math.tan(elevRad)).toFixed(2)) : null;

  return {
    elevationDeg: Number(elevationDeg.toFixed(1)),
    azimuthDeg: Number(azimuthDeg.toFixed(1)),
    compass: compassFromAzimuth(azimuthDeg),
    shadowRatio,
    phase,
  };
}

function getSolarNoonUtcDay(date: Date, lon: number): { noonJd: number; declRad: number } {
  const noonUtc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12, 0, 0));
  const jdApprox = toJulianDay(noonUtc) - lon / 360;
  const { declRad, eqTimeMin } = solarDeclinationAndEqTime(jdApprox);
  const noonJd = toJulianDay(
    new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 0, 0, 0))
  ) + (720 - 4 * lon - eqTimeMin) / 1440;
  return { noonJd, declRad };
}

function timeForElevation(
  noonJd: number,
  declRad: number,
  lat: number,
  targetElevDeg: number,
  isMorning: boolean
): Date | null {
  const latRad = lat * DEG;
  const targetRad = targetElevDeg * DEG;
  const cosH =
    (Math.sin(targetRad) - Math.sin(latRad) * Math.sin(declRad)) /
    (Math.cos(latRad) * Math.cos(declRad));

  if (cosH < -1 || cosH > 1) return null;
  const hDeg = Math.acos(cosH) * RAD;
  const deltaDays = (hDeg * 4) / 1440;
  return fromJulianDay(isMorning ? noonJd - deltaDays : noonJd + deltaDays);
}

function formatCountdown(ms: number): string {
  if (ms <= 0) return 'NOW';
  const totalMin = Math.round(ms / 60000);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours <= 0) return `in ${mins}m`;
  return `in ${hours}h ${mins}m`;
}

export function getLafayetteSolarSchedule(now = new Date()): SolarSchedule {
  const { lat, lon } = LAFAYETTE_COORDS;
  const position = getSolarPosition(now, lat, lon);

  // Align calculation day to Lafayette local calendar date
  const localParts = new Intl.DateTimeFormat('en-US', {
    timeZone: LAFAYETTE_COORDS.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const year = Number(localParts.find((p) => p.type === 'year')?.value ?? now.getUTCFullYear());
  const month = Number(localParts.find((p) => p.type === 'month')?.value ?? now.getUTCMonth() + 1);
  const day = Number(localParts.find((p) => p.type === 'day')?.value ?? now.getUTCDate());
  const localRef = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));

  const { noonJd, declRad } = getSolarNoonUtcDay(localRef, lon);
  const civilDawn = timeForElevation(noonJd, declRad, lat, -6, true);
  const sunrise = timeForElevation(noonJd, declRad, lat, -0.833, true);
  const morningGoldenEnd = timeForElevation(noonJd, declRad, lat, 6, true);
  const solarNoon = fromJulianDay(noonJd);
  const eveningGoldenStart = timeForElevation(noonJd, declRad, lat, 6, false);
  const sunset = timeForElevation(noonJd, declRad, lat, -0.833, false);
  const civilDusk = timeForElevation(noonJd, declRad, lat, -6, false);

  let nextGoldenLabel = 'PM Golden Hour';
  let nextGoldenCountdown = '--';

  if (sunrise && morningGoldenEnd && now < sunrise) {
    nextGoldenLabel = 'AM Golden Hour';
    nextGoldenCountdown = formatCountdown(sunrise.getTime() - now.getTime());
  } else if (sunrise && morningGoldenEnd && now >= sunrise && now <= morningGoldenEnd) {
    nextGoldenLabel = 'AM Golden Active';
    nextGoldenCountdown = `${formatCountdown(morningGoldenEnd.getTime() - now.getTime())} left`;
  } else if (eveningGoldenStart && now < eveningGoldenStart) {
    nextGoldenLabel = 'PM Golden Hour';
    nextGoldenCountdown = formatCountdown(eveningGoldenStart.getTime() - now.getTime());
  } else if (eveningGoldenStart && sunset && now >= eveningGoldenStart && now <= sunset) {
    nextGoldenLabel = 'PM Golden Active';
    nextGoldenCountdown = `${formatCountdown(sunset.getTime() - now.getTime())} left`;
  } else {
    // Next morning sunrise
    const tomorrow = new Date(localRef.getTime() + 86400000);
    const tmr = getSolarNoonUtcDay(tomorrow, lon);
    const tmrSunrise = timeForElevation(tmr.noonJd, tmr.declRad, lat, -0.833, true);
    nextGoldenLabel = 'Next AM Golden';
    nextGoldenCountdown = tmrSunrise
      ? formatCountdown(tmrSunrise.getTime() - now.getTime())
      : '--';
  }

  return {
    position,
    civilDawn,
    sunrise,
    morningGoldenEnd,
    solarNoon,
    eveningGoldenStart,
    sunset,
    civilDusk,
    nextGoldenLabel,
    nextGoldenCountdown,
  };
}

export function formatLocalTime(date: Date | null): string {
  if (!date) return '--:--';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: LAFAYETTE_COORDS.timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}
