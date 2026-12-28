/** Стаб модуля obsidian: подменяет импорт на время юнит-тестов ядра. */
const Module = require('module');
const stub = {
  Notice: class Notice {},
  Modal: class Modal {},
  Plugin: class Plugin {},
  PluginSettingTab: class PluginSettingTab {},
  ItemView: class ItemView {},
  FuzzySuggestModal: class FuzzySuggestModal {},
  Setting: class Setting {},
  TFile: class TFile {},
  TFolder: class TFolder {},
  normalizePath: (p) => p,
  requestUrl: async () => ({ status: 200, text: '', json: {}, arrayBuffer: async () => new ArrayBuffer(0) }),
  moment: () => ({ format: () => '' }),
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'obsidian') return stub;
  return origLoad.call(this, request, parent, isMain);
};
module.exports = stub;
