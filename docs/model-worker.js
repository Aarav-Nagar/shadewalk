import { buildBlock, comparePlans } from './block-model.js';

let block, prepared, geometryKey;
self.onmessage = ({ data }) => {
  const { id, settings } = data;
  if (data.block) block = data.block;
  try {
    const key = JSON.stringify([settings.crown, settings.treeHeight, settings.day]);
    const changed = key !== geometryKey;
    if (changed) {
      prepared = buildBlock(block, { crown: settings.crown, treeHeight: settings.treeHeight, day: settings.day });
      geometryKey = key;
    }
    const model = { ...prepared, options: { ...prepared.options, ...settings },
      candidates: prepared.candidates.filter(p => !settings.blocked.includes(p.id)) };
    self.postMessage({ id, geometryKey, prepared: changed ? prepared : undefined, plans: comparePlans(model) });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};
