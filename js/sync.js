(function (global) {
  "use strict";

  const FH = (global.FH = global.FH || {});

  FH.loadSyncConfig = function loadSyncConfig() {
    const defaults = {
      webAppUrl: "",
      familyCode: "HOGAR-2026",
      syncToken: "",
      autoSyncOnFocus: true,
      lastSyncedAt: "",
      lastSyncedVersion: 0,
      hasLocalChanges: false
    };
    try {
      const raw = global.localStorage.getItem(FH.STORAGE_KEY_SYNC);
      if (!raw) return defaults;
      return Object.assign({}, defaults, JSON.parse(raw));
    } catch (e) {
      return defaults;
    }
  };

  FH.saveSyncConfig = function saveSyncConfig(cfg) {
    try {
      global.localStorage.setItem(FH.STORAGE_KEY_SYNC, JSON.stringify(cfg));
    } catch (e) {
      // Ignore storage quota issues
    }
  };

  FH.isCloudConfigured = function isCloudConfigured(cfg) {
    return Boolean(cfg && cfg.webAppUrl && /^https:\/\/script\.google\.com\/macros\/s\//i.test(cfg.webAppUrl.trim()));
  };

  FH.pullFromCloud = async function pullFromCloud(cfg, currentLocalState) {
    if (!FH.isCloudConfigured(cfg)) {
      throw new Error("Configura primero la URL de Google Apps Script (/exec).");
    }

    const url = new URL(cfg.webAppUrl.trim());
    url.searchParams.set("code", (cfg.familyCode || "HOGAR-2026").trim().toUpperCase());
    if (cfg.syncToken) {
      url.searchParams.set("token", cfg.syncToken.trim());
    }

    const res = await fetch(url.toString(), { method: "GET", cache: "no-store" });
    if (!res.ok) {
      throw new Error("Error HTTP " + res.status + " al consultar la nube.");
    }

    const data = await res.json();
    if (data.status === "unauthorized") {
      throw new Error("Token de sincronización inválido.");
    }
    if (data.status === "empty") {
      return { status: "empty", message: data.message || "Código sin datos previos en la nube." };
    }
    if (data.status !== "ok" || !data.payload) {
      throw new Error(data.message || "Respuesta inesperada de la nube.");
    }

    const remoteState = FH.migrateState(data.payload);
    const mergedState = cfg.hasLocalChanges
      ? FH.mergeStates(currentLocalState, remoteState)
      : remoteState;

    return {
      status: cfg.hasLocalChanges ? "merged" : "ok",
      state: mergedState,
      remoteVersion: Number(data.version || remoteState.version || 1),
      updatedAt: data.updatedAt || remoteState.updatedAt
    };
  };

  FH.pushToCloud = async function pushToCloud(cfg, localState, memberName, forceOverwrite) {
    if (!FH.isCloudConfigured(cfg)) {
      throw new Error("Configura primero la URL de Google Apps Script (/exec).");
    }

    const body = {
      code: (cfg.familyCode || "HOGAR-2026").trim().toUpperCase(),
      token: (cfg.syncToken || "").trim(),
      member: memberName || "Web",
      baseVersion: Number(cfg.lastSyncedVersion || 0),
      mode: forceOverwrite ? "overwrite" : "merge",
      payload: localState
    };

    const res = await fetch(cfg.webAppUrl.trim(), {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      throw new Error("Error HTTP " + res.status + " al subir cambios.");
    }

    const data = await res.json();
    if (data.status === "unauthorized") {
      throw new Error("Token de sincronización inválido.");
    }
    if (data.status === "error") {
      throw new Error(data.message || "No se pudo guardar en Google Sheets.");
    }

    return {
      status: data.status || "saved",
      version: Number(data.version || (localState.version || 1)),
      updatedAt: data.updatedAt || FH.nowIso(),
      payload: data.payload ? FH.migrateState(data.payload) : localState
    };
  };
})(typeof window !== "undefined" ? window : globalThis);
