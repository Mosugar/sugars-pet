// Read a numeric environment variable, falling back to a default when it is
// unset, not a number, or outside [min, max].
export function envNumber(name, fallback, { min = -Infinity, max = Infinity, integer = false } = {}) {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    console.warn(`⚠ ${name}="${raw}" is not a valid ${integer ? 'whole number' : 'number'} between ${min} and ${max} — using ${fallback}`);
    return fallback;
  }
  return n;
}
