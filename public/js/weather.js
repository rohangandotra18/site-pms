// Weather rules shared by server and browser: what counts as "bad weather" for each kind of work.

export const WEATHER_TYPES = {
  concrete: 'Concrete pours',
  earthworks: 'Earthworks',
  roofing: 'Roofing & waterproofing',
  external: 'External finishes',
  lifting: 'Crane lifts & steel',
};

/** Returns a short reason if the day is unsuitable for this kind of work, else null. */
export function weatherRisk(type, d) {
  if (!type || !d) return null;
  const rain = d.rainMm ?? 0;
  const prob = d.rainProb ?? 0;
  switch (type) {
    case 'concrete':
      if (rain >= 5 || prob >= 70) return `rain ${rain} mm (${prob}%) — no pours`;
      if (d.tMin != null && d.tMin <= 2) return `frost risk (${d.tMin}°C) — concrete won't cure`;
      if (d.tMax != null && d.tMax >= 35) return `heat ${d.tMax}°C — retarder / night pour`;
      return null;
    case 'earthworks':
      return rain >= 10 ? `heavy rain ${rain} mm — trenches flood` : null;
    case 'roofing':
      if (rain >= 1 || prob >= 50) return `rain ${rain} mm (${prob}%) — membrane can't be laid`;
      if ((d.windMax ?? 0) >= 40) return `wind ${d.windMax} km/h`;
      return null;
    case 'external':
      if (rain >= 2) return `rain ${rain} mm — render/paint washes off`;
      if (d.tMin != null && d.tMin <= 3) return `cold ${d.tMin}°C — render won't set`;
      return null;
    case 'lifting':
      if ((d.gustMax ?? 0) >= 50 || (d.windMax ?? 0) >= 38) return `gusts ${d.gustMax ?? d.windMax} km/h — crane stood down`;
      return null;
    default:
      return null;
  }
}

// WMO weather codes (Open-Meteo) → label + icon key.
export function weatherLabel(code) {
  if (code == null) return { label: '—', icon: 'cloud' };
  if (code === 0) return { label: 'Clear', icon: 'sun' };
  if (code <= 2) return { label: 'Partly cloudy', icon: 'cloudSun' };
  if (code === 3) return { label: 'Overcast', icon: 'cloud' };
  if (code <= 48) return { label: 'Fog', icon: 'fog' };
  if (code <= 57) return { label: 'Drizzle', icon: 'rain' };
  if (code <= 67) return { label: 'Rain', icon: 'rain' };
  if (code <= 77) return { label: 'Snow', icon: 'snow' };
  if (code <= 82) return { label: 'Showers', icon: 'rain' };
  if (code <= 86) return { label: 'Snow showers', icon: 'snow' };
  return { label: 'Thunderstorm', icon: 'storm' };
}

export const OBSERVED = {
  clear: { label: 'Clear', icon: 'sun' },
  cloudy: { label: 'Cloudy', icon: 'cloud' },
  rain: { label: 'Rain', icon: 'rain' },
  heavy_rain: { label: 'Heavy rain', icon: 'storm' },
  frost: { label: 'Frost', icon: 'snow' },
  wind: { label: 'High wind', icon: 'wind' },
  heat: { label: 'Extreme heat', icon: 'sun' },
};
