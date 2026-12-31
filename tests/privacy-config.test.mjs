import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, after } from 'node:test';

// Run against an isolated, empty config store; never use the developer's data/ or real devices.
const previousDirectory = process.cwd();
const tempDirectory = mkdtempSync(join(tmpdir(), 'anker-config-test-'));
process.chdir(tempDirectory);
const envKeys = ['SOLARBANK_HOST', 'SMART_METER_HOST', 'DATA_SOURCE', 'WEATHER_ENABLED', 'WEATHER_LAT', 'WEATHER_LON', 'WEATHER_LOCATION'];
const previousEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
for (const key of envKeys) delete process.env[key];
const { readConfig, writeConfig } = await import('../src/lib/config.ts');
const { getWeatherConfig, fetchWeatherSample } = await import('../src/lib/weather.ts');
after(() => {
  process.chdir(previousDirectory);
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  rmSync(tempDirectory, { recursive: true, force: true });
});

test('new installation has no LAN device addresses and stays in mock mode', () => {
  const config = readConfig();
  assert.equal(config.dataSource, 'mock');
  assert.equal(config.devices.solarbankHost, '');
  assert.equal(config.devices.smartMeterHost, '');
});

test('locally saved addresses and environment overrides work independently', () => {
  writeConfig({ devices: { solarbankHost: 'solarbank.example.invalid', smartMeterHost: 'meter.example.invalid' } });
  assert.equal(readConfig().devices.smartMeterHost, 'meter.example.invalid');
  process.env.SMART_METER_HOST = 'override.example.invalid';
  try { assert.equal(readConfig().devices.smartMeterHost, 'override.example.invalid'); }
  finally { delete process.env.SMART_METER_HOST; }
  writeConfig({ devices: { smartMeterHost: '' } });
  assert.equal(readConfig().devices.smartMeterHost, '');
});

test('weather is off without explicit valid coordinates and makes no external request', async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => { requests++; throw new Error('unexpected network request'); };
  try {
    assert.equal(getWeatherConfig().enabled, false);
    assert.equal(await fetchWeatherSample(true), null);
    process.env.WEATHER_LAT = '91'; process.env.WEATHER_LON = '1';
    assert.equal(await fetchWeatherSample(true), null);
    assert.equal(requests, 0);
  } finally { delete process.env.WEATHER_LAT; delete process.env.WEATHER_LON; globalThis.fetch = originalFetch; }
});

test('explicit valid weather coordinates still work with a stubbed service', async () => {
  const originalFetch = globalThis.fetch;
  process.env.WEATHER_LAT = '1'; process.env.WEATHER_LON = '2'; process.env.WEATHER_LOCATION = 'Example';
  globalThis.fetch = async (url) => {
    assert.equal(url.searchParams.get('latitude'), '1');
    assert.equal(url.searchParams.get('longitude'), '2');
    return { ok: true, json: async () => ({ current: { temperature_2m: 12 } }) };
  };
  try { const sample = await fetchWeatherSample(true); assert.equal(sample.locationLabel, 'Example'); assert.equal(sample.temperatureC, 12); }
  finally { delete process.env.WEATHER_LAT; delete process.env.WEATHER_LON; delete process.env.WEATHER_LOCATION; globalThis.fetch = originalFetch; }
});
