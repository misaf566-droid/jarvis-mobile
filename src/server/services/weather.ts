// Weather via Open-Meteo (free, no API key).
import { fetchWithTimeout, FetchError } from "./net";

export interface GeoPlace {
  name: string;
  country?: string;
  lat: number;
  lon: number;
  timezone?: string;
}

export async function geocode(city: string, language = "ru"): Promise<GeoPlace | null> {
  const params = new URLSearchParams({ name: city, count: "1", language, format: "json" });
  const res = await fetchWithTimeout(`https://geocoding-api.open-meteo.com/v1/search?${params}`, { timeoutMs: 8000 });
  if (!res.ok) throw new FetchError(`geocoding ${res.status}`, res.status);
  const data = (await res.json()) as { results?: { name: string; country?: string; latitude: number; longitude: number; timezone?: string }[] };
  const r = data.results?.[0];
  return r ? { name: r.name, country: r.country, lat: r.latitude, lon: r.longitude, timezone: r.timezone } : null;
}

const WMO: Record<number, string> = {
  0: "ясно",
  1: "преимущественно ясно",
  2: "переменная облачность",
  3: "пасмурно",
  45: "туман",
  48: "изморозь",
  51: "лёгкая морось",
  53: "морось",
  55: "сильная морось",
  56: "ледяная морось",
  57: "ледяная морось",
  61: "небольшой дождь",
  63: "дождь",
  65: "сильный дождь",
  66: "ледяной дождь",
  67: "ледяной дождь",
  71: "небольшой снег",
  73: "снег",
  75: "сильный снег",
  77: "снежная крупа",
  80: "ливень",
  81: "ливни",
  82: "сильные ливни",
  85: "снегопад",
  86: "сильный снегопад",
  95: "гроза",
  96: "гроза с градом",
  99: "сильная гроза с градом",
};

export interface WeatherReport {
  place: string;
  current: { temperature: number; feelsLike: number; wind: number; humidity: number; condition: string };
  days: { date: string; min: number; max: number; condition: string; precipitationChance: number | null }[];
}

export async function getWeather(place: GeoPlace, days = 2): Promise<WeatherReport> {
  const params = new URLSearchParams({
    latitude: String(place.lat),
    longitude: String(place.lon),
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code",
    daily: "temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max",
    timezone: "auto",
    forecast_days: String(Math.min(Math.max(days, 1), 7)),
    wind_speed_unit: "ms",
  });
  const res = await fetchWithTimeout(`https://api.open-meteo.com/v1/forecast?${params}`, { timeoutMs: 8000 });
  if (!res.ok) throw new FetchError(`weather ${res.status}`, res.status);
  const d = (await res.json()) as {
    current: { temperature_2m: number; apparent_temperature: number; relative_humidity_2m: number; wind_speed_10m: number; weather_code: number };
    daily: { time: string[]; temperature_2m_max: number[]; temperature_2m_min: number[]; weather_code: number[]; precipitation_probability_max?: (number | null)[] };
  };
  return {
    place: [place.name, place.country].filter(Boolean).join(", "),
    current: {
      temperature: Math.round(d.current.temperature_2m),
      feelsLike: Math.round(d.current.apparent_temperature),
      wind: Math.round(d.current.wind_speed_10m),
      humidity: Math.round(d.current.relative_humidity_2m),
      condition: WMO[d.current.weather_code] ?? "—",
    },
    days: d.daily.time.map((date, i) => ({
      date,
      min: Math.round(d.daily.temperature_2m_min[i]),
      max: Math.round(d.daily.temperature_2m_max[i]),
      condition: WMO[d.daily.weather_code[i]] ?? "—",
      precipitationChance: d.daily.precipitation_probability_max?.[i] ?? null,
    })),
  };
}
