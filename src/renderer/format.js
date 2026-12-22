const UNITS = ['', 'K', 'M', 'B', 'T', 'Qa', 'Qi', 'Sx', 'Sp', 'Oc', 'No', 'Dc'];

function fmt(n) {
  if (!Number.isFinite(n)) return '∞';
  if (n < 1000) return n < 10 ? (Math.floor(n * 10) / 10).toFixed(1) : Math.floor(n).toString();
  const i = Math.floor(Math.log10(n) / 3);
  if (i >= UNITS.length) return n.toExponential(2);
  return (n / Math.pow(1000, i)).toFixed(2) + UNITS[i];
}

function fmtDuration(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m`;
  return `${s}s`;
}

// how long until a milestone is reached, going by how it has gone lately (at normal speed)
function goalEta(g) {
  if (g.etaMs == null) return '';
  const h = g.etaMs / 3600e3;
  if (h < 0.75) return `about ${Math.max(5, Math.round((h * 60) / 5) * 5)} min`;
  if (h < 36) return `about ${Math.round(h) || 1} h`;
  return h < 1000 ? `about ${Math.round(h / 24)} days` : '';
}
function goalCount(g) {
  return g.count ? `${g.have.toLocaleString()} of ${g.goal.toLocaleString()}` : `${Math.floor(g.f * 100)}%`;
}
