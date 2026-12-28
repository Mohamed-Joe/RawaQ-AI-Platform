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
  openConsole: (target) => ipcRenderer.invoke("console:open", target),
  onStatus: (callback) => { ipcRenderer.removeAllListeners("chat:status"); ipcRenderer.on("chat:status", (_event, text) => callback(String(text))); },
  onDelta: (callback) => { ipcRenderer.removeAllListeners("chat:delta"); ipcRenderer.on("chat:delta", (_event, text) => callback(String(text))); }
}));
