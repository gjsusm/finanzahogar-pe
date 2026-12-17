(function (global) {
  "use strict";

  const FH = (global.FH = global.FH || {});

  FH.escapeHtml = function escapeHtml(str) {
    return String(str === undefined || str === null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  };

  function safeArray(arr) {
    return Array.isArray(arr) ? arr : [];
  }

  function parseTs(isoOrMs) {
    if (typeof isoOrMs === "number") return isoOrMs;
    if (!isoOrMs) return 0;
    const t = Date.parse(String(isoOrMs));
    return isNaN(t) ? 0 : t;
  }

  /**
   * Migrates any v2.x or partial JSON backup into a valid v3.0 state.
   */
  FH.migrateState = function migrateState(raw) {
    if (!raw || typeof raw !== "object") {
      return FH.createDemoState();
    }

    const lima = FH.getLimaDateInfo();
    const now = FH.nowIso();
    const rawSettings = (raw.settings && typeof raw.settings === "object") ? raw.settings : {};

    // Determine startMonth safely: respect explicit settings.startMonth or infer earliest record month
    let inferredStart = /^\d{4}-\d{2}$/.test(String(rawSettings.startMonth || ""))
      ? rawSettings.startMonth
      : "";

    if (!inferredStart) {
      const candidateMonths = [];
      safeArray(raw.variableExpenses).forEach((v) => { if (/^\d{4}-\d{2}$/.test(String(v.month || ""))) candidateMonths.push(v.month); });
      safeArray(raw.incomes).forEach((i) => { if (/^\d{4}-\d{2}$/.test(String(i.month || ""))) candidateMonths.push(i.month); });
      candidateMonths.sort();
      inferredStart = candidateMonths[0] || lima.ym;
    }

    const budgets = Object.assign(
      {},
      FH.DEFAULT_CATEGORY_BUDGETS,
      (rawSettings.categoryBudgets && typeof rawSettings.categoryBudgets === "object") ? rawSettings.categoryBudgets : {}
    );

    const normalizeItem = function (item) {
      if (!item || typeof item !== "object") return null;
      return Object.assign({}, item, {
        id: item.id || FH.generateId("mig"),
        updatedAt: item.updatedAt || raw.updatedAt || now
      });
    };

    const migrated = {
      schemaVersion: FH.SCHEMA_VERSION,
      version: Math.max(1, Number(raw.version || 1)),
      updatedAt: raw.updatedAt || now,
      isDemo: Boolean(raw.isDemo),
      settings: {
        startMonth: inferredStart,
        initialBalance: FH.round2(rawSettings.initialBalance || 0),
        categoryBudgets: budgets
      },
      alertEmails: {
        husband: String((raw.alertEmails && raw.alertEmails.husband) || ""),
        wife: String((raw.alertEmails && raw.alertEmails.wife) || "")
      },
      waPhones: {
        husband: String((raw.waPhones && raw.waPhones.husband) || ""),
        wife: String((raw.waPhones && raw.waPhones.wife) || "")
      },
      incomes: safeArray(raw.incomes).map(normalizeItem).filter(Boolean),
      fixedRules: safeArray(raw.fixedRules).map(normalizeItem).filter(Boolean),
      loans: safeArray(raw.loans).map(normalizeItem).filter(Boolean),
      variableExpenses: safeArray(raw.variableExpenses).map(normalizeItem).filter(Boolean).map((v) => {
        if (!FH.CATEGORIES.includes(v.category)) {
          v.category = "Otros / Personal";
        }
        return v;
      }),
      vaultTransactions: safeArray(raw.vaultTransactions).map(normalizeItem).filter(Boolean),
      monthlyExecution: (raw.monthlyExecution && typeof raw.monthlyExecution === "object")
        ? Object.assign({}, raw.monthlyExecution)
        : {},
      calendarEventMap: (raw.calendarEventMap && typeof raw.calendarEventMap === "object")
        ? Object.assign({}, raw.calendarEventMap)
        : {}
    };

    return migrated;
  };

  function mergeCollectionById(localArr, remoteArr) {
    const map = new Map();
    const order = [];

    const upsert = function (item) {
      if (!item || !item.id) return;
      if (!map.has(item.id)) {
        map.set(item.id, Object.assign({}, item));
        order.push(item.id);
        return;
      }
      const existing = map.get(item.id);
      const existingTs = parseTs(existing.updatedAt || existing.deletedAt);
      const incomingTs = parseTs(item.updatedAt || item.deletedAt);
      if (incomingTs >= existingTs) {
        map.set(item.id, Object.assign({}, existing, item));
      }
    };

    safeArray(remoteArr).forEach(upsert);
    safeArray(localArr).forEach(upsert);

    return order.map((id) => map.get(id));
  }

  /**
   * Deterministic ID-based merge between local state and remote (Apps Script / WhatsApp) state.
   */
  FH.mergeStates = function mergeStates(localRaw, remoteRaw) {
    const local = FH.migrateState(localRaw);
    const remote = FH.migrateState(remoteRaw);
    const localTs = parseTs(local.updatedAt);
    const remoteTs = parseTs(remote.updatedAt);
    const newerSettings = remoteTs > localTs ? remote.settings : local.settings;

    const mergedExecution = Object.assign({}, remote.monthlyExecution || {});
    Object.keys(local.monthlyExecution || {}).forEach((key) => {
      const locVal = local.monthlyExecution[key];
      const remVal = mergedExecution[key];
      if (!remVal) {
        mergedExecution[key] = Object.assign({}, locVal);
        return;
      }
      const locExecTs = Math.max(parseTs(locVal.updatedAt), Number(locVal.paidTs || 0));
      const remExecTs = Math.max(parseTs(remVal.updatedAt), Number(remVal.paidTs || 0));
      if (locExecTs >= remExecTs) {
        mergedExecution[key] = Object.assign({}, remVal, locVal);
      }
    });

    return {
      schemaVersion: FH.SCHEMA_VERSION,
      version: Math.max(local.version || 1, remote.version || 1) + 1,
      updatedAt: FH.nowIso(),
      isDemo: Boolean(local.isDemo && remote.isDemo),
      settings: {
        startMonth: newerSettings.startMonth,
        initialBalance: FH.round2(newerSettings.initialBalance || 0),
        categoryBudgets: Object.assign({}, FH.DEFAULT_CATEGORY_BUDGETS, newerSettings.categoryBudgets || {})
      },
      alertEmails: {
        husband: (remoteTs > localTs ? remote.alertEmails.husband : local.alertEmails.husband) || local.alertEmails.husband || remote.alertEmails.husband || "",
        wife: (remoteTs > localTs ? remote.alertEmails.wife : local.alertEmails.wife) || local.alertEmails.wife || remote.alertEmails.wife || ""
      },
      waPhones: {
        husband: local.waPhones.husband || remote.waPhones.husband || "",
        wife: local.waPhones.wife || remote.waPhones.wife || ""
      },
      incomes: mergeCollectionById(local.incomes, remote.incomes),
      fixedRules: mergeCollectionById(local.fixedRules, remote.fixedRules),
      loans: mergeCollectionById(local.loans, remote.loans),
      variableExpenses: mergeCollectionById(local.variableExpenses, remote.variableExpenses),
      vaultTransactions: mergeCollectionById(local.vaultTransactions, remote.vaultTransactions),
      monthlyExecution: mergedExecution,
      calendarEventMap: Object.assign({}, local.calendarEventMap || {}, remote.calendarEventMap || {})
    };
  };

  FH.loadLocalState = function loadLocalState() {
    try {
      const raw = global.localStorage.getItem(FH.STORAGE_KEY_STATE);
      if (!raw) return FH.createDemoState();
      return FH.migrateState(JSON.parse(raw));
    } catch (e) {
      return FH.createDemoState();
    }
  };

  FH.saveLocalState = function saveLocalState(state) {
    try {
      global.localStorage.setItem(FH.STORAGE_KEY_STATE, JSON.stringify(state));
      return true;
    } catch (e) {
      return false;
    }
  };

  FH.exportJsonBackup = function exportJsonBackup(state, familyCode) {
    const code = (familyCode || "HOGAR-2026").replace(/[^a-zA-Z0-9_-]/g, "");
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Respaldo_FinanzaHogar_" + code + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  function csvCell(val) {
    let s = String(val === undefined || val === null ? "" : val);
    // Neutralize formula injection in Excel
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  FH.exportMonthCsv = function exportMonthCsv(state, ym, memberFilter) {
    const m = FH.calculateMonthMetrics(state, ym, memberFilter);
    const rows = [
      ["FinanzaHogar PE v3.0", "Mes: " + ym, "Filtro: " + (memberFilter || "Todos"), "Generado: " + FH.nowIso()],
      [],
      ["Resumen", "Monto (S/)"],
      ["Saldo Inicial / Rollover", m.rollover.toFixed(2)],
      ["Ingresos del Mes", m.ingresos.toFixed(2)],
      ["Desembolsos Prestamo", m.desembolsos.toFixed(2)],
      ["Boveda Neto Mes", m.bovedaMes.toFixed(2)],
      ["Dinero en Mano Hoy", m.enMano.toFixed(2)],
      ["Separado (Por Pagar)", m.separado.toFixed(2)],
      ["Dinero Libre Real", m.libre.toFixed(2)],
      ["Cuota Sugerida Diaria", m.cuotaDiaria.toFixed(2)],
      [],
      ["Tipo", "Concepto", "Detalle / Categoria", "Responsable", "Estado / Metodo", "Monto (S/)"]
    ];

    m.commitments.forEach((c) => {
      rows.push([
        c.tipo === "loan" ? "Prestamo" : "Gasto Fijo",
        c.nombre,
        "Vence dia " + c.diaVence,
        c.responsable,
        c.paid ? "Pagado" : "Pendiente",
        (-c.monto).toFixed(2)
      ]);
    });

    (state.variableExpenses || [])
      .filter((v) => !v.deleted && v.month === ym && FH.matchesMember(v.owner, memberFilter))
      .forEach((v) => {
        rows.push([
          "Gasto Vario",
          v.name,
          v.category,
          v.owner || "Compartido",
          v.method || "Yape",
          (-Number(v.amount || 0)).toFixed(2)
        ]);
      });

    (state.vaultTransactions || [])
      .filter((t) => !t.deleted && t.month === ym && FH.matchesMember(t.owner, memberFilter))
      .forEach((t) => {
        const amt = t.type === "withdraw" ? -Number(t.amount || 0) : Number(t.amount || 0);
        rows.push([
          "Boveda",
          t.note,
          t.goal || "Ahorro Familiar",
          t.owner || "Compartido",
          t.type === "withdraw" ? "Retiro a Caja" : "Blindado",
          amt.toFixed(2)
        ]);
      });

    const csvText = "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob([csvText], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Reporte_FinanzaHogar_" + ym + ".csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };
})(typeof window !== "undefined" ? window : globalThis);
