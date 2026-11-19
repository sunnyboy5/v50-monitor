// network_information expands to these fields in the V50 firmware response.
// They are response properties, not independently queryable goform commands.
function firstValue(...values) {
  return values.find(value => value !== null && value !== undefined && value !== '' &&
    !(typeof value === 'string' && /^(?:null|undefined|nan)$/i.test(value.trim())));
}

function number(value) {
  if (!['string', 'number'].includes(typeof value) || String(value).trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function bands(value, prefix) {
  const parts = Array.isArray(value) ? value : String(value ?? '').split(/[,;+|/\s]+/);
  return [...new Set(parts.map(part => {
    const match = String(part).trim().match(/^[nb]?(\d{1,3})$/i);
    return match && Number(match[1]) > 0 ? prefix + Number(match[1]) : '';
  }).filter(Boolean))].join(' + ');
}

function normalizeCell(d) {
  const network = String(d.network_type ?? '');
  const nrRsrp = number(firstValue(d.nr_rsrp, d.Z5g_rsrp, d.Nr_signal_strength));
  const validNrRsrp = nrRsrp !== null && nrRsrp < 0 && nrRsrp > -200;
  const reportedLte = network === '13' || /^(?:4G|LTE)(?:\b|$)/i.test(network);
  const reportedNr = network === '20' || /5G|NR/i.test(network);
  const is5g = !reportedLte && (reportedNr || validNrRsrp);

  return {
    provider: d.network_provider || '',
    type: is5g ? '5G' : reportedLte ? '4G' : network,
    rsrp: is5g ? (validNrRsrp ? nrRsrp : null) : number(d.lte_rsrp),
    rsrq: number(is5g ? d.nr_rsrq : d.lte_rsrq),
    sinr: number(is5g ? d.Nr_snr : d.Lte_snr),
    pci: number(is5g ? d.Nr_pci : d.Lte_pci),
    cellId: firstValue(is5g ? d.Nr_cell_id : d.Lte_cell_id) ?? null,
    arfcn: number(is5g ? d.Nr_fcn : d.Lte_fcn),
    band: bands(is5g ? d.Nr_bands : d.Lte_bands, is5g ? 'n' : 'B')
  };
}

module.exports = { normalizeCell };
