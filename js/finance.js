(function (global) {
  "use strict";

  const FH = (global.FH = global.FH || {});

  FH.round2 = function round2(val) {
    const n = Number(val);
    if (isNaN(n) || !isFinite(n)) return 0;
    return Math.round((n + Number.EPSILON) * 100) / 100;
  };

  FH.formatMoney = function formatMoney(val) {
    const n = FH.round2(val);
    const sign = n < 0 ? "-" : "";
    const abs = Math.abs(n).toLocaleString("es-PE", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
    return sign + "S/ " + abs;
  };

  FH.shiftMonth = function shiftMonth(ym, deltaMonths) {
    const sp = String(ym || "").split("-").map(Number);
    if (sp.length !== 2 || isNaN(sp[0]) || isNaN(sp[1])) return FH.getLimaDateInfo().ym;
    const total = sp[0] * 12 + (sp[1] - 1) + deltaMonths;
    const ny = Math.floor(total / 12);
    const nm = (total % 12) + 1;
    return ny + "-" + String(nm).padStart(2, "0");
  };

  FH.monthDiff = function monthDiff(ymA, ymB) {
    const a = String(ymA || "").split("-").map(Number);
    const b = String(ymB || "").split("-").map(Number);
    if (a.length !== 2 || b.length !== 2) return 0;
    return (b[0] - a[0]) * 12 + (b[1] - a[1]);
  };

  FH.formatMonthLong = function formatMonthLong(ym) {
    const sp = String(ym || "").split("-").map(Number);
    if (sp.length !== 2 || sp[1] < 1 || sp[1] > 12) return String(ym || "");
    return FH.MONTH_NAMES_LONG[sp[1] - 1] + " " + sp[0];
  };

  FH.formatMonthShort = function formatMonthShort(ym) {
    const sp = String(ym || "").split("-").map(Number);
    if (sp.length !== 2 || sp[1] < 1 || sp[1] > 12) return String(ym || "");
    return FH.MONTH_NAMES_SHORT[sp[1] - 1] + " " + String(sp[0]).slice(2);
  };

  FH.formatCountdown = function formatCountdown(diffDays) {
    const d = Math.round(Number(diffDays));
    if (d < -1) return "¡Vencido hace " + Math.abs(d) + " días!";
    if (d === -1) return "¡Vencido ayer!";
    if (d === 0) return "¡Vence HOY!";
    if (d === 1) return "¡Vence mañana!";
    return "Vence en " + d + " días";
  };

  /**
   * Computes monthly installment using Peruvian TEA -> TEM French method + monthly insurance.
   */
  FH.calculateLoanQuota = function calculateLoanQuota(principal, teaPercent, totalInstallments, monthlyInsurance) {
    const p = Number(principal) || 0;
    const tea = Math.max(0, Number(teaPercent) || 0);
    const n = Math.max(1, Math.round(Number(totalInstallments) || 1));
    const ins = Math.max(0, Number(monthlyInsurance) || 0);
    const tem = tea > 0 ? Math.pow(1 + tea / 100, 1 / 12) - 1 : 0;

    let baseQuota = 0;
    if (p > 0) {
      if (tem > 0) {
        const factor = Math.pow(1 + tem, n);
        baseQuota = p * (tem * factor) / (factor - 1);
      } else {
        baseQuota = p / n;
      }
    }
    return {
      tem: tem,
      temPercent: tem * 100,
      baseQuota: FH.round2(baseQuota),
      monthlyPayment: FH.round2(baseQuota + ins)
    };
  };

  /**
   * Builds exact amortization schedule where final installment closes saldoVivo at S/ 0.00.
   */
  FH.buildAmortizationSchedule = function buildAmortizationSchedule(loan, executionMap) {
    const n = Math.max(1, Math.round(Number(loan.totalInstallments) || 1));
    const ins = Math.max(0, Number(loan.monthlyInsurance) || 0);
    const tea = Math.max(0, Number(loan.tea) || 0);
    const tem = tea > 0 ? Math.pow(1 + tea / 100, 1 / 12) - 1 : 0;
    const hasPrincipal = Number(loan.principal) > 0;
    const principal = hasPrincipal ? Number(loan.principal) : FH.round2((Number(loan.monthlyPayment) || 0) * n);
    const calc = FH.calculateLoanQuota(principal, tea, n, ins);
    const baseQuota = (loan.mode === "fixed" && !hasPrincipal)
      ? Math.max(0, Number(loan.monthlyPayment) - ins)
      : calc.baseQuota;

    let balance = principal;
    const rows = [];
    const exec = executionMap || {};

    for (let i = 1; i <= n; i++) {
      const monthYm = FH.shiftMonth(loan.startMonth, i - 1);
      const execKey = monthYm + "__" + loan.id;
      const reg = exec[execKey] || {};
      const paid = Boolean(reg.paid);

      let interest = 0;
      let capital = 0;
      let cuota = 0;

      if (i < n) {
        interest = tem > 0 ? FH.round2(balance * tem) : 0;
        capital = FH.round2(Math.min(balance, Math.max(0, baseQuota - interest)));
        balance = FH.round2(Math.max(0, balance - capital));
        cuota = FH.round2(capital + interest + ins);
      } else {
        // Final installment absorbs residual rounding so saldoVivo closes at exact 0.00
        interest = tem > 0 ? FH.round2(balance * tem) : 0;
        capital = FH.round2(Math.max(0, balance));
        balance = 0;
        cuota = FH.round2(capital + interest + ins);
      }

      const actualCuota = (paid && reg.actualAmount !== undefined && reg.actualAmount !== null && !isNaN(Number(reg.actualAmount)))
        ? FH.round2(reg.actualAmount)
        : cuota;

      rows.push({
        installment: i,
        monthYm: monthYm,
        monthLabel: FH.formatMonthShort(monthYm),
        dueDay: Number(loan.dueDay) || 15,
        capital: capital,
        interest: interest,
        insurance: ins,
        quota: actualCuota,
        saldoVivo: balance,
        paid: paid,
        execKey: execKey
      });
    }
    return rows;
  };

  FH.matchesMember = function matchesMember(itemOwner, memberFilter) {
    if (!memberFilter || memberFilter === "Todos") return true;
    return (itemOwner || "Familiar") === memberFilter;
  };

  FH.getActiveCommitments = function getActiveCommitments(state, ym, includePaid, memberFilter) {
    const sp = String(ym || "").split("-").map(Number);
    const anio = sp[0];
    const mesNum = sp[1];
    const lista = [];
    const ejecucion = (state && state.monthlyExecution) || {};

    (state.fixedRules || []).forEach((rule) => {
      if (rule.deleted) return;
      if (!FH.matchesMember(rule.owner, memberFilter)) return;
      const mesesActivos = Array.isArray(rule.activeMonths) && rule.activeMonths.length > 0
        ? rule.activeMonths
        : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
      if (!mesesActivos.includes(mesNum)) return;

      const execKey = ym + "__" + rule.id;
      const reg = ejecucion[execKey] || {};
      const paid = Boolean(reg.paid);
      if (!includePaid && paid) return;

      const hasValidActual = paid && reg.actualAmount !== undefined && reg.actualAmount !== null && !isNaN(Number(reg.actualAmount));
      const monto = hasValidActual ? Number(reg.actualAmount) : Number(rule.amount || 0);

      lista.push({
        id: rule.id,
        execKey: execKey,
        tipo: "fixed",
        ruleType: rule.type || "exact",
        nombreBase: rule.name,
        nombre: rule.name,
        monto: FH.round2(monto),
        montoEstimado: FH.round2(rule.amount || 0),
        diaVence: Number(rule.dueDay) || 15,
        responsable: rule.owner || "Compartido",
        paid: paid,
        paidAt: reg.paidAt || "",
        snoozeUntil: reg.snoozeUntil || ""
      });
    });

    (state.loans || []).forEach((loan) => {
      if (loan.deleted) return;
      if (!FH.matchesMember(loan.owner, memberFilter)) return;
      const partes = String(loan.startMonth || "").split("-").map(Number);
      if (partes.length !== 2) return;
      const numCuota = (anio - partes[0]) * 12 + (mesNum - partes[1]) + 1;
      const total = Number(loan.totalInstallments) || 1;
      if (numCuota < 1 || numCuota > total) return;

      const execKey = ym + "__" + loan.id;
      const reg = ejecucion[execKey] || {};
      const paid = Boolean(reg.paid);
      if (!includePaid && paid) return;

      const hasValidActual = paid && reg.actualAmount !== undefined && reg.actualAmount !== null && !isNaN(Number(reg.actualAmount));
      const monto = hasValidActual ? Number(reg.actualAmount) : Number(loan.monthlyPayment || 0);

      lista.push({
        id: loan.id,
        execKey: execKey,
        tipo: "loan",
        ruleType: "loan",
        nombreBase: loan.name,
        nombre: loan.name + " (C" + numCuota + "/" + total + ")",
        cuotaActual: numCuota,
        cuotasTotales: total,
        monto: FH.round2(monto),
        montoEstimado: FH.round2(loan.monthlyPayment || 0),
        diaVence: Number(loan.dueDay) || 15,
        responsable: loan.owner || "Compartido",
        paid: paid,
        paidAt: reg.paidAt || "",
        snoozeUntil: reg.snoozeUntil || ""
      });
    });

    lista.sort((a, b) => a.diaVence - b.diaVence);
    return lista;
  };

  /**
   * Computes single-month cashflow without rollover (internal helper).
   */
  FH.calculateSingleMonthRaw = function calculateSingleMonthRaw(state, ym, memberFilter) {
    const filter = memberFilter || "Todos";
    const ingresos = (state.incomes || [])
      .filter((i) => !i.deleted && FH.matchesMember(i.owner, filter) && (i.recurring === "monthly" || i.month === ym))
      .reduce((acc, i) => acc + Number(i.amount || 0), 0);

    const desembolsos = (state.loans || [])
      .filter((l) => !l.deleted && FH.matchesMember(l.owner, filter) && l.disbursementType === "new_cash" && l.disbursementMonth === ym)
      .reduce((acc, l) => acc + Number(l.disbursedCash || 0), 0);

    const commitments = FH.getActiveCommitments(state, ym, true, filter);
    let fijosTotal = 0;
    let fijosPagados = 0;
    let loansTotal = 0;
    let fixedRulesOnlyTotal = 0;

    commitments.forEach((c) => {
      fijosTotal += c.monto;
      if (c.paid) fijosPagados += c.monto;
      if (c.tipo === "loan") loansTotal += c.monto;
      else fixedRulesOnlyTotal += c.monto;
    });

    const varios = (state.variableExpenses || [])
      .filter((v) => !v.deleted && FH.matchesMember(v.owner, filter) && v.month === ym)
      .reduce((acc, v) => acc + Number(v.amount || 0), 0);

    const bovedaMes = (state.vaultTransactions || [])
      .filter((t) => !t.deleted && FH.matchesMember(t.owner, filter) && t.month === ym)
      .reduce((acc, t) => acc + (t.type === "withdraw" ? -Number(t.amount || 0) : Number(t.amount || 0)), 0);

    return {
      ingresos: FH.round2(ingresos),
      desembolsos: FH.round2(desembolsos),
      fijosTotal: FH.round2(fijosTotal),
      fijosPagados: FH.round2(fijosPagados),
      loansTotal: FH.round2(loansTotal),
      fixedRulesOnlyTotal: FH.round2(fixedRulesOnlyTotal),
      varios: FH.round2(varios),
      bovedaMes: FH.round2(bovedaMes),
      commitments: commitments
    };
  };

  /**
   * Computes full month metrics including Rollover from settings.startMonth + settings.initialBalance.
   * Must remain identical to backend/Codigo.gs calcularDisponibleMes().
   */
  FH.calculateMonthMetrics = function calculateMonthMetrics(state, ym, memberFilter, simulatedTodayDay) {
    const filter = memberFilter || "Todos";
    const settings = (state && state.settings) || {};
    const lima = FH.getLimaDateInfo();
    const startMonth = /^\d{4}-\d{2}$/.test(String(settings.startMonth || "")) ? settings.startMonth : lima.ym;
    const initialBalance = filter === "Todos" ? Number(settings.initialBalance || 0) : 0;

    const isBeforeStart = ym < startMonth;
    let rollover = 0;

    if (!isBeforeStart && ym > startMonth) {
      const steps = Math.min(120, Math.max(0, FH.monthDiff(startMonth, ym)));
      let cursor = startMonth;
      let carry = initialBalance;
      for (let i = 0; i < steps; i++) {
        const rawPrev = FH.calculateSingleMonthRaw(state, cursor, filter);
        const enManoPrev = carry + rawPrev.ingresos + rawPrev.desembolsos - rawPrev.bovedaMes - rawPrev.fijosPagados - rawPrev.varios;
        const sepPrev = rawPrev.fijosTotal - rawPrev.fijosPagados;
        carry = FH.round2(enManoPrev - sepPrev);
        cursor = FH.shiftMonth(cursor, 1);
      }
      rollover = carry;
    } else if (!isBeforeStart && ym === startMonth) {
      rollover = FH.round2(initialBalance);
    }

    const raw = FH.calculateSingleMonthRaw(state, ym, filter);
    const enMano = FH.round2(rollover + raw.ingresos + raw.desembolsos - raw.bovedaMes - raw.fijosPagados - raw.varios);
    const separado = FH.round2(raw.fijosTotal - raw.fijosPagados);
    const libre = FH.round2(enMano - separado);

    const sp = ym.split("-").map(Number);
    const ultimoDiaMes = new Date(sp[0], sp[1], 0).getDate();
    const activeToday = simulatedTodayDay ? Math.max(1, Math.min(ultimoDiaMes, Number(simulatedTodayDay))) : lima.diaHoy;
    const diasRestantes = (ym === lima.ym) ? Math.max(1, ultimoDiaMes - activeToday + 1) : ultimoDiaMes;
    const cuotaDiaria = libre > 0 ? FH.round2(libre / diasRestantes) : 0;

    const bovedaHouseholdTotal = FH.round2(
      (state.vaultTransactions || [])
        .filter((t) => !t.deleted)
        .reduce((acc, t) => acc + (t.type === "withdraw" ? -Number(t.amount || 0) : Number(t.amount || 0)), 0)
    );

    const bovedaTotal = filter === "Todos"
      ? bovedaHouseholdTotal
      : FH.round2(
          (state.vaultTransactions || [])
            .filter((t) => !t.deleted && FH.matchesMember(t.owner, filter))
            .reduce((acc, t) => acc + (t.type === "withdraw" ? -Number(t.amount || 0) : Number(t.amount || 0)), 0)
        );

    const baseIngresos = raw.ingresos > 0 ? raw.ingresos : 0;
    const deudaPct = baseIngresos > 0 ? Math.round((raw.loansTotal / baseIngresos) * 100) : 0;
    const cargaFijaPct = baseIngresos > 0 ? Math.round((raw.fijosTotal / baseIngresos) * 100) : 0;

    let cargaEstado = "Saludable";
    if (deudaPct >= 40 || cargaFijaPct >= 70) cargaEstado = "Alto";
    else if (deudaPct >= 25 || cargaFijaPct >= 50) cargaEstado = "Moderado";

    // Category breakdown & budgets
    const budgets = Object.assign({}, FH.DEFAULT_CATEGORY_BUDGETS, settings.categoryBudgets || {});
    const spentMap = {};
    FH.CATEGORIES.forEach((cat) => { spentMap[cat] = 0; });

    (state.variableExpenses || [])
      .filter((v) => !v.deleted && FH.matchesMember(v.owner, filter) && v.month === ym)
      .forEach((v) => {
        const cat = FH.CATEGORIES.includes(v.category) ? v.category : "Otros / Personal";
        spentMap[cat] = FH.round2((spentMap[cat] || 0) + Number(v.amount || 0));
      });

    const categoryStats = FH.CATEGORIES.map((cat) => {
      const spent = spentMap[cat] || 0;
      const limit = Number(budgets[cat] || 0);
      const pct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
      const status = limit > 0 ? (pct >= 100 ? "over" : (pct >= 80 ? "warn" : "ok")) : "ok";
      return { category: cat, spent, limit, pct, status };
    });

    return {
      ym,
      startMonth,
      initialBalance: FH.round2(initialBalance),
      isBeforeStart,
      rollover: FH.round2(rollover),
      projectedNextRollover: isBeforeStart ? 0 : libre,
      ingresos: raw.ingresos,
      desembolsos: raw.desembolsos,
      fijosTotal: raw.fijosTotal,
      fijosPagados: raw.fijosPagados,
      loansTotal: raw.loansTotal,
      fixedRulesOnlyTotal: raw.fixedRulesOnlyTotal,
      varios: raw.varios,
      bovedaMes: raw.bovedaMes,
      bovedaTotal,
      bovedaHouseholdTotal,
      enMano,
      separado,
      libre,
      diasRestantes,
      activeToday,
      cuotaDiaria,
      deudaPct,
      cargaFijaPct,
      cargaEstado,
      commitments: raw.commitments,
      categoryStats
    };
  };

  FH.calculateDebtStrategies = function calculateDebtStrategies(loans, executionMap, ym) {
    const active = (loans || [])
      .filter((l) => !l.deleted)
      .map((l) => {
        const schedule = FH.buildAmortizationSchedule(l, executionMap);
        const unpaidRows = schedule.filter((r) => !r.paid && r.monthYm >= ym);
        const remainingBalance = unpaidRows.length > 0
          ? FH.round2(unpaidRows[0].capital + unpaidRows[0].saldoVivo)
          : (schedule.length > 0 ? schedule[schedule.length - 1].saldoVivo : 0);
        const remainingCount = schedule.filter((r) => !r.paid).length;
        return {
          id: l.id,
          name: l.name,
          tea: Number(l.tea) || 0,
          monthlyPayment: Number(l.monthlyPayment) || 0,
          remainingBalance: remainingBalance,
          remainingCount: remainingCount
        };
      })
      .filter((x) => x.remainingCount > 0);

    const avalanche = active.slice().sort((a, b) => (b.tea - a.tea) || (b.monthlyPayment - a.monthlyPayment));
    const snowball = active.slice().sort((a, b) => (a.remainingBalance - b.remainingBalance) || (a.remainingCount - b.remainingCount));
    return { avalanche, snowball };
  };

  FH.calculateSixMonthProjection = function calculateSixMonthProjection(state, baseYm, memberFilter) {
    const rows = [];
    for (let i = 0; i < 6; i++) {
      const targetYm = FH.shiftMonth(baseYm, i);
      const m = FH.calculateMonthMetrics(state, targetYm, memberFilter);
      rows.push({
        ym: targetYm,
        shortLabel: FH.formatMonthShort(targetYm),
        longLabel: FH.formatMonthLong(targetYm),
        ingresos: m.ingresos,
        fixedRulesOnly: m.fixedRulesOnlyTotal,
        loans: m.loansTotal,
        varios: m.varios,
        libre: m.libre
      });
    }
    return rows;
  };
})(typeof window !== "undefined" ? window : globalThis);
