// SPDX-License-Identifier: GPL-2.0-or-later
// Both CE families use the existing eZ80 game/library builds. No non-CE target is inferred.
export const TI_CE_MODELS = Object.freeze({
  ti83pce: Object.freeze({ name: 'TI-83 Premium CE', buildModel: 'ti83pce' }),
  ti84pce: Object.freeze({ name: 'TI-84 Plus CE', buildModel: 'ti83pce' }),
});
export const isCeModel = model => Object.hasOwn(TI_CE_MODELS, model);
