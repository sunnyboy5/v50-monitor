const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeCell } = require('../api/_cell');

test('reads the real V50 network_information group as n78 with full signal metrics', () => {
  const cell = normalizeCell({ network_type: 20, network_provider: '中国联通',
    Nr_bands: '78', Nr_fcn: 627264, Nr_pci: 3, Nr_cell_id: 123456789,
    Nr_signal_strength: -79, Nr_snr: 21, nr_rsrp: -78, nr_rsrq: -5 });
  assert.deepEqual(cell, { provider: '中国联通', type: '5G', band: 'n78',
    arfcn: 627264, pci: 3, cellId: 123456789, rsrp: -78, sinr: 21, rsrq: -5 });
});

test('preserves valid zero PCI and SINR, and formats multiple LTE bands', () => {
  const cell = normalizeCell({ network_type: '13', lte_rsrp: '-92', lte_rsrq: '-10',
    Lte_snr: '0', Lte_pci: '0', Lte_fcn: '1650', Lte_bands: '3,1,3' });
  assert.equal(cell.type, '4G');
  assert.equal(cell.pci, 0);
  assert.equal(cell.sinr, 0);
  assert.equal(cell.band, 'B3 + B1');
});

test('uses the active radio family instead of mixing cached NR data into LTE', () => {
  const cell = normalizeCell({ network_type: '4G', Nr_bands: '78', nr_rsrp: -78,
    lte_rsrp: -95, Lte_bands: 'B3', Lte_pci: 12 });
  assert.equal(cell.band, 'B3');
  assert.equal(cell.pci, 12);
  assert.equal(cell.rsrp, -95);
});

test('missing signal values remain unknown and do not become zero', () => {
  const cell = normalizeCell({ network_type: '5G', nr_rsrp: '', Nr_pci: '', Nr_snr: '', nr_rsrq: '' });
  for (const key of ['rsrp','rsrq','sinr','pci','arfcn']) assert.equal(cell[key], null);
  assert.equal(cell.band, '');
});
