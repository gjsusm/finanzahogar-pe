(function (global) {
  "use strict";

  const FH = (global.FH = global.FH || {});

  FH.APP_VERSION = "3.0.0";
  FH.SCHEMA_VERSION = 3;
  FH.STORAGE_KEY_STATE = "finanzahogar_v3_state";
  FH.STORAGE_KEY_SYNC = "finanzahogar_v3_sync";

  FH.CATEGORIES = [
    "Alimentación / Bodega",
    "Salidas / Comida fuera",
    "Transporte / Gasolina",
    "Salud / Imprevistos",
    "Hijos / Familia",
    "Otros / Personal"
  ];

  FH.DEFAULT_CATEGORY_BUDGETS = {
    "Alimentación / Bodega": 1200,
    "Salidas / Comida fuera": 400,
    "Transporte / Gasolina": 350,
    "Salud / Imprevistos": 300,
    "Hijos / Familia": 500,
    "Otros / Personal": 300
  };

  FH.PAYMENT_METHODS = [
    "Yape",
    "Plin",
    "Efectivo",
    "Transferencia / Débito",
    "Dinero del Préstamo"
  ];

  FH.VAULT_GOALS = [
    "Fondo de Emergencia",
    "Ahorro Familiar",
    "Viajes / Metas",
    "Educación / Hijos"
  ];

  FH.MEMBERS = ["Todos", "Esposo", "Esposa", "Compartido"];
  FH.OWNER_OPTIONS = ["Esposo", "Esposa", "Compartido"];

  FH.MONTH_NAMES_LONG = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Setiembre", "Octubre", "Noviembre", "Diciembre"
  ];

  FH.MONTH_NAMES_SHORT = [
    "Ene", "Feb", "Mar", "Abr", "May", "Jun",
    "Jul", "Ago", "Set", "Oct", "Nov", "Dic"
  ];

  /**
   * Returns current date parts in America/Lima timezone.
   */
  FH.getLimaDateInfo = function getLimaDateInfo(dateObj) {
    const d = dateObj instanceof Date ? dateObj : new Date();
    const parts = {};
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Lima",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    });
    fmt.formatToParts(d).forEach((p) => {
      if (p.type !== "literal") parts[p.type] = p.value;
    });
    const anio = Number(parts.year);
    const mesNum = Number(parts.month);
    const diaHoy = Number(parts.day);
    const ym = parts.year + "-" + parts.month;
    const hoyStr = ym + "-" + parts.day;
    return { ahora: d, anio, mesNum, diaHoy, ym, hoyStr };
  };

  FH.nowIso = function nowIso() {
    return new Date().toISOString();
  };

  FH.generateId = function generateId(prefix) {
    const p = prefix || "item";
    const rnd = Math.random().toString(36).slice(2, 6);
    return p + "-" + Date.now() + "-" + rnd;
  };

  FH.createCleanState = function createCleanState(startMonth, initialBalance) {
    const lima = FH.getLimaDateInfo();
    const startYm = /^\d{4}-\d{2}$/.test(String(startMonth || "")) ? startMonth : lima.ym;
    const initBal = Number(initialBalance);
    const now = FH.nowIso();

    return {
      schemaVersion: FH.SCHEMA_VERSION,
      version: 1,
      updatedAt: now,
      isDemo: false,
      settings: {
        startMonth: startYm,
        initialBalance: isNaN(initBal) ? 0 : Math.round(initBal * 100) / 100,
        categoryBudgets: Object.assign({}, FH.DEFAULT_CATEGORY_BUDGETS)
      },
      alertEmails: {
        husband: "",
        wife: ""
      },
      waPhones: {
        husband: "",
        wife: ""
      },
      incomes: [],
      fixedRules: [],
      loans: [],
      variableExpenses: [],
      vaultTransactions: [],
      monthlyExecution: {},
      calendarEventMap: {}
    };
  };

  FH.createDemoState = function createDemoState() {
    const lima = FH.getLimaDateInfo();
    const ym = lima.ym;
    const prevMonth = FH.shiftMonth ? FH.shiftMonth(ym, -1) : ym;
    const shiftFn = function (baseYm, delta) {
      const sp = baseYm.split("-").map(Number);
      const total = sp[0] * 12 + (sp[1] - 1) + delta;
      const ny = Math.floor(total / 12);
      const nm = (total % 12) + 1;
      return ny + "-" + String(nm).padStart(2, "0");
    };
    const now = FH.nowIso();
    const bcpStart = shiftFn(ym, -4);
    const elecStart = shiftFn(ym, -3);
    const tomorrowDay = Math.min(28, lima.diaHoy + 1);
    const dueSoonDay = Math.min(28, lima.diaHoy + 4);
    const pastDay1 = Math.max(1, Math.min(15, lima.diaHoy - 2));
    const pastDay2 = Math.max(2, Math.min(18, lima.diaHoy - 1));

    // Calculate accurate BCP quota for S/ 12,000, TEA 24%, 18 months, insurance S/ 15
    const tem = Math.pow(1 + 24 / 100, 1 / 12) - 1;
    const n = 18;
    const baseQuota = 12000 * (tem * Math.pow(1 + tem, n)) / (Math.pow(1 + tem, n) - 1);
    const bcpQuota = Math.round((baseQuota + 15) * 100) / 100;

    return {
      schemaVersion: FH.SCHEMA_VERSION,
      version: 1,
      updatedAt: now,
      isDemo: true,
      settings: {
        startMonth: ym,
        initialBalance: 0,
        categoryBudgets: Object.assign({}, FH.DEFAULT_CATEGORY_BUDGETS)
      },
      alertEmails: {
        husband: "",
        wife: ""
      },
      waPhones: {
        husband: "",
        wife: ""
      },
      incomes: [
        {
          id: "inc-1",
          name: "Sueldo Principal",
          amount: 3800,
          recurring: "monthly",
          month: ym,
          owner: "Esposo",
          updatedAt: now
        },
        {
          id: "inc-2",
          name: "Sueldo Pareja",
          amount: 2400,
          recurring: "monthly",
          month: ym,
          owner: "Esposa",
          updatedAt: now
        }
      ],
      fixedRules: [
        {
          id: "rule-1",
          name: "Internet Fibra Óptica Hogar",
          amount: 99,
          dueDay: pastDay2,
          type: "exact",
          owner: "Esposo",
          activeMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
          updatedAt: now
        },
        {
          id: "rule-2",
          name: "Recibo de Luz Eléctrica",
          amount: 145,
          dueDay: tomorrowDay,
          type: "variable_bill",
          owner: "Compartido",
          activeMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
          updatedAt: now
        },
        {
          id: "rule-3",
          name: "Recibo de Agua Sedapal",
          amount: 65,
          dueDay: dueSoonDay,
          type: "variable_bill",
          owner: "Compartido",
          activeMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
          updatedAt: now
        },
        {
          id: "rule-4",
          name: "Pensión Colegio",
          amount: 480,
          dueDay: 28,
          type: "seasonal",
          owner: "Compartido",
          activeMonths: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
          updatedAt: now
        }
      ],
      loans: [
        {
          id: "loan-1",
          name: "Préstamo Personal BCP",
          mode: "tea",
          principal: 12000,
          tea: 24,
          monthlyInsurance: 15,
          monthlyPayment: bcpQuota,
          startMonth: bcpStart,
          totalInstallments: 18,
          dueDay: Math.min(28, lima.diaHoy + 2),
          owner: "Esposo",
          disbursementType: "existing",
          disbursedCash: 0,
          disbursementMonth: "",
          updatedAt: now
        },
        {
          id: "loan-2",
          name: "Compra Electrodoméstico Cuotas",
          mode: "fixed",
          principal: 2400,
          tea: 0,
          monthlyInsurance: 0,
          monthlyPayment: 300,
          startMonth: elecStart,
          totalInstallments: 8,
          dueDay: pastDay1,
          owner: "Esposa",
          disbursementType: "existing",
          disbursedCash: 0,
          disbursementMonth: "",
          updatedAt: now
        }
      ],
      variableExpenses: [
        {
          id: "var-1",
          month: ym,
          name: "Compras Mercado Familiar",
          amount: 260,
          method: "Yape",
          category: "Alimentación / Bodega",
          owner: "Compartido",
          updatedAt: now
        },
        {
          id: "var-2",
          month: ym,
          name: "Cena Familiar Fin de Semana",
          amount: 95,
          method: "Plin",
          category: "Salidas / Comida fuera",
          owner: "Esposo",
          updatedAt: now
        }
      ],
      vaultTransactions: [
        {
          id: "vault-1",
          month: prevMonth,
          type: "deposit",
          amount: 1200,
          note: "Reserva inicial de emergencia",
          goal: "Fondo de Emergencia",
          owner: "Compartido",
          updatedAt: now
        }
      ],
      monthlyExecution: {
        [ym + "__rule-1"]: {
          paid: true,
          actualAmount: 99,
          paidAt: ym + "-" + String(pastDay2).padStart(2, "0"),
          paidBy: "Esposo",
          paidTs: Date.now() - 86400000,
          updatedAt: now
        },
        [ym + "__loan-2"]: {
          paid: true,
          actualAmount: 300,
          paidAt: ym + "-" + String(pastDay1).padStart(2, "0"),
          paidBy: "Esposa",
          paidTs: Date.now() - 172800000,
          updatedAt: now
        }
      },
      calendarEventMap: {}
    };
  };
})(typeof window !== "undefined" ? window : globalThis);
