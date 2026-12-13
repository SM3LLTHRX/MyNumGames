// Stable model IDs are shared by the app, forms and SQL. A family is descriptive;
// it NEVER grants compatibility to another model in that family.
export const BRANDS = [
  { id: 'numworks', name: 'NumWorks' },
  { id: 'casio', name: 'Casio' },
  { id: 'ti', name: 'Texas Instruments' },
];
export const CALCULATORS = [
  { id: 'n0110', brand: 'numworks', name: 'N0110', family: 'epsilon' },
  { id: 'n0115', brand: 'numworks', name: 'N0115', family: 'epsilon' },
  { id: 'n0120', brand: 'numworks', name: 'N0120', family: 'epsilon' },
  { id: 'graph35e2', brand: 'casio', name: 'Graph 35+E II', family: 'fx9860' },
  { id: 'graph90e', brand: 'casio', name: 'Graph 90+E', family: 'cg50' },
  { id: 'graphmathplus', brand: 'casio', name: 'Graph Math+', family: 'cg100' },
  { id: 'fxcg50', brand: 'casio', name: 'fx-CG50', family: 'cg50' },
  { id: 'fxcg100', brand: 'casio', name: 'fx-CG100', family: 'cg100' },
  { id: 'fxcg10', brand: 'casio', name: 'fx-CG10', family: 'prizm' },
  { id: 'fxcg20', brand: 'casio', name: 'fx-CG20', family: 'prizm' },
  { id: 'ti84pce', brand: 'ti', name: 'TI-84 Plus CE', family: 'ce' },
  { id: 'ti84pcepython', brand: 'ti', name: 'TI-84 Plus CE Python', family: 'ce' },
  { id: 'ti83pce', brand: 'ti', name: 'TI-83 Premium CE', family: 'ce' },
  { id: 'ti84evo', brand: 'ti', name: 'TI-84 Evo', family: 'evo' },
  { id: 'tinspirecx', brand: 'ti', name: 'TI-Nspire CX', family: 'nspire' },
  { id: 'tinspirecxcas', brand: 'ti', name: 'TI-Nspire CX CAS', family: 'nspire' },
  { id: 'tinspirecx2', brand: 'ti', name: 'TI-Nspire CX II', family: 'nspire' },
  { id: 'tinspirecx2cas', brand: 'ti', name: 'TI-Nspire CX II CAS', family: 'nspire' },
];
export const modelById = id => CALCULATORS.find(m => m.id === id) || null;
export const modelName = id => {
  const m = modelById(id);
  return m ? `${BRANDS.find(b => b.id === m.brand).name} ${m.name}`.replace(/^Texas Instruments /, '') : '';
};
export const modelsFor = brand => CALCULATORS.filter(m => !brand || m.brand === brand);
export function readPreference(storage) {
  try {
    const p = JSON.parse(storage.getItem('ng_proto') || '{}');
    return modelById(p.model)?.id || null;
  } catch { return null; }
}
