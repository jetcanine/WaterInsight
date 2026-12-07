// Live view. All timestamps are Unix seconds. Each rain and evapotranspiration
// reading covers the hour ending at its timestamp.
const HOURS_PER_DAY = 24;
const HISTORY_DAYS = 14;
const FORECAST_DAYS = 2;
const TOTAL_DAYS = HISTORY_DAYS + FORECAST_DAYS;
const HISTORY_HOURS = HISTORY_DAYS * HOURS_PER_DAY;
const TOTAL_HOURS = TOTAL_DAYS * HOURS_PER_DAY;
const LOCATIONS_PER_BATCH = 8;
const BREMEN_STATION = '00691';

// Water deficit thresholds in millimetres, in descending order of urgency.
export const bounds = [36.1, 23, 7.9];

export function rate(deficit) {
  return bounds.reduce((tier, cutoff) => tier + Number(deficit < cutoff), 0);
}

function invalidWeather() {
  throw new Error('Unusable weather response');
}

const inRange = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const required = (value, min, max) => (inRange(value, min, max) ? value : invalidWeather());
const optional = (value, min, max) => (inRange(value, min, max) ? value : null);
const sum = (values) => values.reduce((total, value) => total + value, 0);
const rounded = (value) => Math.round((value + 1e-9) * 1000) / 1000;

// The station strip is independent of the grid's weather calculation.

export function observation(response) {
  const weather = response.weather;
  const source = response.sources?.find((item) => item.id === weather?.source_id);
  if (source?.dwd_station_id !== BREMEN_STATION) invalidWeather();

  return {
    time: required(Date.parse(weather.timestamp) / 1000, 1.5e9, 4.1e9),
    temp: required(weather.temperature, -70, 60),
    rh: optional(weather.relative_humidity, 0, 100),
    wind: optional(weather.wind_speed_10, 0, 400),
    rain: optional(weather.precipitation_60, 0, 300),
  };
}

function checkLocation(item, location, index) {
  const [latitude, longitude] = location;
  const units = item.hourly_units;
  if (
    Math.abs(item.latitude - latitude) > 0.08 ||
    Math.abs(item.longitude - longitude) > 0.12 ||
    (item.location_id ?? 0) !== index ||
    units?.precipitation !== 'mm' ||
    units?.et0_fao_evapotranspiration !== 'mm'
  ) {
    invalidWeather();
  }
}

function checkTimeline(times, currentTime) {
  const cutoff = times[HISTORY_HOURS];
  const isHourly = (time, index) =>
    inRange(time, 1.5e9, 4.1e9) && time === times[0] + index * 3600;

  if (
    times.length !== TOTAL_HOURS + 1 ||
    !times.every(isHourly) ||
    !inRange(currentTime, cutoff - 900, cutoff + 3600)
  ) {
    invalidWeather();
  }
  return cutoff;
}

function dailyTotals(readings, hourlyLimit) {
  // The first value covers the hour just before the window. Skipping it gives
  // 336 historical hours followed by 48 forecast hours without overlap.
  const hours = readings?.slice(1, TOTAL_HOURS + 1);
  if (
    hours?.length !== TOTAL_HOURS ||
    !hours.every((value) => inRange(value, 0, hourlyLimit))
  ) {
    invalidWeather();
  }
  return Array.from({ length: TOTAL_DAYS }, (_, day) => {
    const start = day * HOURS_PER_DAY;
    return rounded(sum(hours.slice(start, start + HOURS_PER_DAY)));
  });
}

export function processGroup(items, locations) {
  if (
    !Array.isArray(items) ||
    items.length !== LOCATIONS_PER_BATCH ||
    locations.length !== LOCATIONS_PER_BATCH
  ) {
    invalidWeather();
  }

  return items.map((item, index) => {
    checkLocation(item, locations[index], index);
    const { hourly, current } = item;
    const cutoff = checkTimeline(hourly.time, current.time);

    // Soil moisture is sampled at the end of each day and shown as a percentage.
    const soil = Array.from({ length: TOTAL_DAYS }, (_, day) => {
      const hour = (day + 1) * HOURS_PER_DAY;
      const value = hourly.soil_moisture_9_to_27cm?.[hour];
      return inRange(value, 0, 1) ? rounded(value * 100) : null;
    });

    return {
      time: current.time,
      cut: cutoff,
      rain: dailyTotals(hourly.precipitation, 300),
      et: dailyTotals(hourly.et0_fao_evapotranspiration, 10),
      soil,
      temp: optional(current.temperature_2m, -80, 70),
      soilTemp: optional(current.soil_temperature_6cm, -50, 80),
      rh: optional(current.relative_humidity_2m, 0, 100),
      wind: optional(current.wind_speed_10m, 0, 500),
    };
  });
}

// Validate previously saved data before restoring it in the browser.

export function validate(weather) {
  if (!weather) return weather;
  const { time, cut, rain, et, soil, temp, soilTemp, rh, wind } = weather;
  const complete = (series) => Array.isArray(series) && series.length === TOTAL_DAYS;
  return (
    inRange(time, 1.5e9, 4.1e9) &&
    inRange(cut, time - 3600, time + 900) &&
    [rain, et, soil].every(complete) &&
    rain.every((value) => inRange(value, 0, 7200)) &&
    et.every((value) => inRange(value, 0, 240)) &&
    soil.every((value) => value === null || inRange(value, 0, 100)) &&
    [temp, soilTemp, rh, wind].every((value) => value === null || inRange(value, -80, 500))
  );
}

export function balance(weather) {
  const rain14 = rounded(sum(weather.rain.slice(0, HISTORY_DAYS)));
  const et14 = rounded(sum(weather.et.slice(0, HISTORY_DAYS)));
  const forecastRain = rounded(sum(weather.rain.slice(HISTORY_DAYS)));
  const forecastEt = rounded(sum(weather.et.slice(HISTORY_DAYS)));

  // Rank by estimated water loss minus rain. Live soil readings supply context.
  const gap = rounded(et14 + forecastEt - rain14 - forecastRain);
  const displayedGap = Math.round((gap + 1e-8) * 10) / 10;

  return {
    rain14,
    et14,
    p48: forecastRain,
    e48: forecastEt,
    gap,
    level: rate(displayedGap),
    soil: weather.soil[HISTORY_DAYS - 1],
    soil48: weather.soil[TOTAL_DAYS - 1],
    w: weather,
  };
}
