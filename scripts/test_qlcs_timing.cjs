const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const now = Date.parse('2026-12-06T00:00:00Z');
const time = hour => new Date(now + hour * 3600000).toISOString();
const sounding = (hour, cape = 500, shear6 = 30) => ({time: time(hour).slice(0, -1), cape, shear6});
const reflectivity = hour => ({
  model: 'hrrr',
  time: time(hour),
  zones: {springfield_area: 35, approach_west: 35, upstream_west: 35},
});
const lineAt8 = [reflectivity(8), reflectivity(9)];
const native23z = lineAt8.map((row, i) => ({
  ...row,
  qlcs_native: {cycle: '2026-12-05T23:00:00Z', cape: [670, 70][i], zones: row.zones},
}));
const cases = [
  // 08Z is 2 AM Springfield time. The 09Z sounding corroborates the 08Z
  // line within the existing tolerance.
  ['native elevated CAPE beats later surface CAPE', [sounding(8, 0, 29.82), sounding(16)], native23z, 8],
  ['recent 23Z cycle qualifies when 00Z does not', [sounding(8, 0, 29.82), sounding(16)],
    native23z.map(row=>({...row, qlcs_recent:[row.qlcs_native],
      qlcs_native:{...row.qlcs_native, cycle:'2026-12-06T00:00:00Z', cape:360}})), 8],
  ['native CAPE requires same-hour shear', [sounding(9, 0, 29.82), sounding(16)], native23z, 16],
  ['native line requires persistence in the same cycle', [sounding(8, 0, 29.82), sounding(16)],
    [native23z[0], {...native23z[1], qlcs_native: {...native23z[1].qlcs_native, cycle: '2026-12-06T00:00:00Z'}}], 16],
  ['earlier HRRR line', [sounding(9), sounding(16)], lineAt8, 8],
  ['2 AM qualifying sounding beats 16 hr hit', [sounding(16), sounding(8, 500, 16)], lineAt8, 8],
  ['2 AM sounding at exactly 30 knots', [sounding(8, 500, 30 * 1852 / 3600)], [], 8],
  ['soundings only', [sounding(16)], [], 16],
  ['earlier sounding', [sounding(7)], lineAt8, 7],
  ['later line', [sounding(7), sounding(9)], lineAt8, 7],
  ['tied valid times', [sounding(8)], lineAt8, 8],
  ['line without nearby support', [sounding(16)], lineAt8, 16],
  ['line without persistence', [sounding(9)], [reflectivity(8)], 9],
  ['below sounding thresholds', [sounding(8, 499), sounding(9, 500, 15)], lineAt8, null],
];

for (const file of process.argv.length > 2 ? process.argv.slice(2) : ['tst.html', 'index.html']) {
  const html = fs.readFileSync(file, 'utf8');
  const inlineScripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attrs]) => !/\bsrc\s*=/.test(attrs) && !/\btype\s*=/.test(attrs));
  inlineScripts.forEach(([, , script], i) => new vm.Script(script, {filename: file + ':' + i}));
  const phase = html.slice(html.indexOf('function cuParseForecastTime('), html.indexOf('function threat('));
  const screen = html.slice(html.indexOf('function cuScreenHazards('), html.indexOf('function updateDowndraftScreen('));
  for (const [name, soundings, reflectivity, lead] of cases) {
    const results = new Map();
    vm.runInNewContext(phase + screen + '\ncuScreenHazards();', {
      Date: class extends Date { static now() { return now; } },
      cache: {hrrr: {rows: [{time: time(8)}]}},
      window: {cuSoundingHours: {hrrr: soundings}, cuNumericalReflectivityV102: reflectivity},
      threat: (name, status, detail, timing) => results.set(name, {status, timing}),
    });
    const qlcs = results.get('QLCS');
    assert.strictEqual(qlcs.status, lead === null ? 'none' : 'possible', file + ': ' + name);
    assert.strictEqual(qlcs.timing.label, lead === null ? 'BELOW THRESHOLD' : 'UPCOMING · ~' + lead + ' hr',
      file + ': ' + name);
  }
  console.log(file + ': ' + cases.length + ' QLCS timing cases passed');
}
