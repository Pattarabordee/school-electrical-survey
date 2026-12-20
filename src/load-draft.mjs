export function connectedLoad(quantity, watts) {
  if (!/^\d+$/.test(quantity.trim()) || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(watts.trim())) return null;
  const count = Number(quantity);
  const power = Number(watts);
  const result = count * power;
  return Number.isSafeInteger(count) && Number.isFinite(power) && Number.isFinite(result) ? result : null;
}
