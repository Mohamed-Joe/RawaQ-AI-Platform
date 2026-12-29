"use strict";
const { contextBridge, ipcRenderer } = require("electron");
if (process.isMainFrame && location.protocol === "file:") contextBridge.exposeInMainWorld("rawaq", Object.freeze({
  init: () => ipcRenderer.invoke("chat:init"),
  info: () => ipcRenderer.invoke("chat:info"),
  models: () => ipcRenderer.invoke("chat:models"),
  send: (payload) => ipcRenderer.invoke("chat:send", payload),
  stop: () => ipcRenderer.invoke("chat:stop"),
  load: () => ipcRenderer.invoke("store:load"),
  save: (data) => ipcRenderer.invoke("store:save", data),
  cli: (args) => ipcRenderer.invoke("chat:cli", args),
  pickFolder: () => ipcRenderer.invoke("files:folder"),
  docxText: (data) => ipcRenderer.invoke("files:docx", data),
  pickProjectFolder: () => ipcRenderer.invoke("files:project-folder"),
  memoryLoad: () => ipcRenderer.invoke("memory:load"),
  memorySave: (data) => ipcRenderer.invoke("memory:save", data),
  memoryAdd: (text, explicit) => ipcRenderer.invoke("memory:add", text, explicit),
  exportData: () => ipcRenderer.invoke("store:export"),
  openConsole: (target) => ipcRenderer.invoke("console:open", target),
  onStatus: (callback) => { ipcRenderer.removeAllListeners("chat:status"); ipcRenderer.on("chat:status", (_event, text) => callback(String(text))); },
  onDelta: (callback) => { ipcRenderer.removeAllListeners("chat:delta"); ipcRenderer.on("chat:delta", (_event, text) => callback(String(text))); }
}));
