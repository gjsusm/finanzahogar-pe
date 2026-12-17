(function (global) {
  "use strict";

  const FH = (global.FH = global.FH || {});

  function esc(v) {
    return FH.escapeHtml(v);
  }

  function money(v) {
    return FH.formatMoney(v);
  }

  function renderTabsNav(uiState, metrics) {
    const nav = document.getElementById("tabsNav");
    if (!nav) return;

    const pendingCount = metrics.commitments.filter((c) => !c.paid).length;
    const tabs = [
      { id: "fixed", label: "Compromisos del Mes", count: pendingCount },
      { id: "loans", label: "Préstamos y Desembolsos", count: null },
      { id: "variable", label: "Gastos Varios / Yape", count: null },
      { id: "income", label: "Ingresos, Rollover y Bóveda", count: null },
      { id: "dashboard", label: "Gráficos y Futuro", count: null }
    ];

    nav.innerHTML = tabs.map((t) => {
      const isActive = uiState.activeTab === t.id;
      const countHtml = t.count !== null ? "<span class='tab-count'>" + t.count + "</span>" : "";
      return (
        "<button type='button' class='tab-btn" + (isActive ? " is-active" : "") + "' " +
        "role='tab' aria-selected='" + (isActive ? "true" : "false") + "' " +
        "data-action='switch-tab' data-tab='" + t.id + "'>" +
        "<span>" + esc(t.label) + "</span>" + countHtml +
        "</button>"
      );
    }).join("");
  }

  function renderScopeBanner(uiState, metrics) {
    const el = document.getElementById("memberScopeBanner");
    if (!el) return;

    if (metrics.isBeforeStart) {
      el.hidden = false;
      el.className = "notice-banner notice-banner--warn";
      el.innerHTML =
        "<div><strong>Mes anterior al inicio configurado (" + esc(FH.formatMonthLong(metrics.startMonth)) + "):</strong> " +
        "No se arrastra saldo de meses previos ni se proyecta rollover automático desde este mes.</div>" +
        "<button type='button' class='btn btn-sm btn-amber' data-action='open-start-config'>Ajustar Mes de Inicio</button>";
      return;
    }

    if (uiState.memberFilter !== "Todos") {
      el.hidden = false;
      el.className = "notice-banner notice-banner--info";
      el.innerHTML =
        "<div><strong>Vista filtrada por " + esc(uiState.memberFilter) + ":</strong> " +
        "Muestra solo movimientos e ingresos asignados a <em>" + esc(uiState.memberFilter) + "</em>. " +
        "El saldo inicial familiar (" + esc(money(metrics.initialBalance)) + ") solo se suma en la vista <strong>Todos</strong>.</div>" +
        "<button type='button' class='btn btn-sm btn-sky' data-action='reset-member-filter'>Ver Todos</button>";
      return;
    }

    el.hidden = true;
    el.innerHTML = "";
  }

  FH.buildWaDigestText = function buildWaDigestText(state, ym, memberFilter, simulatedDay) {
    const metrics = FH.calculateMonthMetrics(state, ym, memberFilter, simulatedDay);
    const today = metrics.activeToday;
    const pending = metrics.commitments.filter((c) => !c.paid);
    const urgent = pending.filter((c) => (c.diaVence - today) <= 7);
    const lines = [
      "📊 *FINANZAHOGAR PE (" + FH.formatMonthLong(ym) + ")*",
      "• Dinero en Mano: " + money(metrics.enMano),
      "• Separado (Por pagar): " + money(metrics.separado),
      "• *Dinero Libre Real:* " + money(metrics.libre),
      "• Cuota diaria sugerida: " + money(metrics.cuotaDiaria) + "/día (" + metrics.diasRestantes + "d rest.)",
      "• Bóveda de Ahorro: " + money(metrics.bovedaHouseholdTotal)
    ];

    if (urgent.length > 0) {
      lines.push("", "⏰ *Vencimientos próximos (≤ 7 días):*");
      urgent.forEach((c) => {
        const diff = c.diaVence - today;
        lines.push("• " + c.nombre + ": " + money(c.monto) + " (" + FH.formatCountdown(diff) + ")");
      });
    } else if (pending.length === 0) {
      lines.push("", "🎉 ¡Todos los compromisos del mes están pagados!");
    }
    return lines.join("\n");
  };

  function getWaPhoneForSelection(state, selectedKey) {
    const phones = (state && state.waPhones) || {};
    const clean = function (p) { return String(p || "").replace(/\D/g, ""); };
    if (selectedKey === "wife") return clean(phones.wife);
    if (selectedKey === "husband") return clean(phones.husband);
    return "";
  }

  FH.buildWaLink = function buildWaLink(phoneDigits, text) {
    const encoded = encodeURIComponent(text);
    if (phoneDigits) return "https://wa.me/" + phoneDigits + "?text=" + encoded;
    return "https://wa.me/?text=" + encoded;
  };

  function renderRadar(state, uiState, metrics) {
    const section = document.getElementById("radarSection");
    if (!section) return;

    const today = metrics.activeToday;
    const pending = metrics.commitments.filter((c) => !c.paid);
    const radarItems = pending.filter((c) => (c.diaVence - today) <= 7);

    if (radarItems.length === 0) {
      section.hidden = true;
      section.innerHTML = "";
      return;
    }

    const totalRadar = radarItems.reduce((acc, c) => acc + c.monto, 0);
    const phoneDigits = getWaPhoneForSelection(state, uiState.waRecipient);
    const digestLink = FH.buildWaLink(phoneDigits, FH.buildWaDigestText(state, uiState.ym, uiState.memberFilter, uiState.simulatedDay));

    section.hidden = false;
    section.innerHTML =
      "<div class='radar-header'>" +
        "<div class='radar-title-group'>" +
          "<div>" +
            "<h2 class='radar-title'>Radar Semanal de Vencimientos (" + radarItems.length + ")</h2>" +
            "<p class='radar-subtitle'>Compromisos vencidos o por vencer en los próximos 7 días · Total: <strong>" + esc(money(totalRadar)) + "</strong></p>" +
          "</div>" +
        "</div>" +
        "<div class='radar-actions'>" +
          "<label class='sr-only' for='waRecipientSelect'>Destinatario WhatsApp</label>" +
          "<select id='waRecipientSelect' class='control-select'>" +
            "<option value='wife'" + (uiState.waRecipient === "wife" ? " selected" : "") + ">Esposa</option>" +
            "<option value='husband'" + (uiState.waRecipient === "husband" ? " selected" : "") + ">Esposo</option>" +
            "<option value='choose'" + (uiState.waRecipient === "choose" ? " selected" : "") + ">Elegir chat</option>" +
          "</select>" +
          "<a class='btn btn-sm btn-primary' href='" + esc(digestLink) + "' target='_blank' rel='noopener noreferrer'>Enviar Resumen por WhatsApp</a>" +
          "<button type='button' class='btn btn-sm' data-action='open-wa-config'>+51 / Vista Previa</button>" +
        "</div>" +
      "</div>" +
      "<div class='radar-grid'>" +
        radarItems.map((item) => {
          const diff = item.diaVence - today;
          const isUrgent = diff <= 1;
          const itemMsg = "🔔 Recordatorio FinanzaHogar PE: *" + item.nombre + "* por *" + money(item.monto) + "* (" + FH.formatCountdown(diff) + ", Día " + item.diaVence + ").";
          const itemWaLink = FH.buildWaLink(phoneDigits, itemMsg);
          const payLabel = item.ruleType === "variable_bill" ? "Pagar Recibo" : "Pagar ya";

          return (
            "<div class='radar-item" + (isUrgent ? " radar-item--urgent" : "") + "'>" +
              "<div class='item-main'>" +
                "<div class='item-title'>" + esc(item.nombre) + "</div>" +
                "<div class='item-meta'>" +
                  "<span class='badge " + (diff <= 0 ? "badge-rose" : "badge-amber") + "'>" + esc(FH.formatCountdown(diff)) + "</span>" +
                  "<span>Día " + item.diaVence + " · " + esc(item.responsable) + "</span>" +
                "</div>" +
              "</div>" +
              "<div class='item-right'>" +
                "<span class='item-amount'>" + esc(money(item.monto)) + "</span>" +
                "<a class='btn btn-sm btn-ghost' href='" + esc(itemWaLink) + "' target='_blank' rel='noopener noreferrer' aria-label='Recordar por WhatsApp " + esc(item.nombre) + "'>WA</a>" +
                "<button type='button' class='btn btn-sm btn-primary' data-action='pay-commitment' data-key='" + esc(item.execKey) + "'>" + esc(payLabel) + "</button>" +
              "</div>" +
            "</div>"
          );
        }).join("") +
      "</div>";
  }

  function renderKpis(state, uiState, metrics) {
    const grid = document.getElementById("kpiGrid");
    if (!grid) return;

    const cargaBadgeClass = metrics.cargaEstado === "Alto"
      ? "badge-rose"
      : (metrics.cargaEstado === "Moderado" ? "badge-amber" : "badge-emerald");

    const vaultExtra = (uiState.memberFilter !== "Todos" && metrics.bovedaTotal !== metrics.bovedaHouseholdTotal)
      ? "Bóveda familiar total: " + money(metrics.bovedaHouseholdTotal)
      : "Ahorro blindado acumulado";

    grid.innerHTML =
      "<article class='glass-card kpi-card kpi-card--sky'>" +
        "<div class='kpi-label-row'><span class='kpi-label'>1. Dinero en Mano Hoy</span><span class='badge badge-sky'>Caja</span></div>" +
        "<div class='kpi-value'>" + esc(money(metrics.enMano)) + "</div>" +
        "<div class='kpi-foot'><span>Ingresos + Rollover − Pagado − Varios</span></div>" +
      "</article>" +

      "<article class='glass-card kpi-card kpi-card--amber'>" +
        "<div class='kpi-label-row'><span class='kpi-label'>2. Separado (Por Pagar)</span><span class='badge badge-amber'>Reservado</span></div>" +
        "<div class='kpi-value'>" + esc(money(metrics.separado)) + "</div>" +
        "<div class='kpi-foot'><span>Fijos y cuotas pendientes del mes</span></div>" +
      "</article>" +

      "<article class='glass-card kpi-card kpi-card--emerald'>" +
        "<div class='kpi-label-row'><span class='kpi-label'>3. Dinero Libre Real</span><span class='badge badge-emerald'>Disponible</span></div>" +
        "<div class='kpi-value " + (metrics.libre < 0 ? "text-rose" : "text-emerald") + "'>" + esc(money(metrics.libre)) + "</div>" +
        "<div class='kpi-foot'><span>Cuota sugerida: <strong>" + esc(money(metrics.cuotaDiaria)) + "/día</strong> (" + metrics.diasRestantes + "d rest.)</span></div>" +
      "</article>" +

      "<article class='glass-card kpi-card kpi-card--sky'>" +
        "<div class='kpi-label-row'><span class='kpi-label'>4. Bóveda de Ahorro</span><button type='button' class='btn btn-sm btn-sky' data-action='open-vault' data-mode='deposit'>+ Blindar</button></div>" +
        "<div class='kpi-value text-sky'>" + esc(money(metrics.bovedaTotal)) + "</div>" +
        "<div class='kpi-foot'><span>" + esc(vaultExtra) + "</span></div>" +
      "</article>" +

      "<article class='glass-card kpi-card kpi-card--violet kpi-card--wide'>" +
        "<div class='kpi-label-row'><span class='kpi-label'>5. Carga Fija &amp; Bancos</span><span class='badge " + cargaBadgeClass + "'>" + esc(metrics.cargaEstado) + " (" + metrics.deudaPct + "%)</span></div>" +
        "<div class='kpi-value'>" + esc(money(metrics.fijosTotal)) + "</div>" +
        "<div class='kpi-foot'><span>Deuda: " + metrics.deudaPct + "% · Fijos totales: " + metrics.cargaFijaPct + "% de ingresos</span></div>" +
      "</article>";
  }

  function renderRolloverBar(state, uiState, metrics) {
    const bar = document.getElementById("rolloverBar");
    if (!bar) return;

    const prevMonthName = FH.formatMonthLong(FH.shiftMonth(metrics.ym, -1));
    const nextMonthName = FH.formatMonthLong(FH.shiftMonth(metrics.ym, 1));
    const startLabel = FH.formatMonthLong(metrics.startMonth);

    let explanation = "";
    if (metrics.isBeforeStart) {
      explanation = "Estás viendo un mes previo a tu fecha de inicio (" + esc(startLabel) + "). El arrastre automático comienza en " + esc(startLabel) + ".";
    } else {
      explanation = "Si no registras más egresos este mes, pasarán <strong>" + esc(money(metrics.projectedNextRollover)) + "</strong> como Saldo Inicial de <strong>" + esc(nextMonthName) + "</strong>.";
    }

    const startBadge = metrics.ym === metrics.startMonth
      ? "Saldo Inicial de partida (" + esc(startLabel) + "): " + esc(money(metrics.rollover))
      : "Saldo arrastrado de " + esc(prevMonthName) + ": " + esc(money(metrics.rollover));

    bar.innerHTML =
      "<div class='rollover-top'>" +
        "<div>" +
          "<strong>Control de Sobrante, Inicio y Arrastre Mensual</strong>" +
          "<p class='panel-subtitle'>" + explanation + "</p>" +
        "</div>" +
        "<div class='rollover-pills'>" +
          "<span class='badge badge-sky'>" + startBadge + "</span>" +
          "<span class='badge badge-slate'>Inicio app: " + esc(startLabel) + "</span>" +
          "<span class='badge badge-emerald'>Bóveda este mes: " + esc(money(metrics.bovedaMes)) + "</span>" +
        "</div>" +
      "</div>" +
      "<div class='rollover-actions'>" +
        "<button type='button' class='btn btn-sm btn-primary' data-action='open-vault' data-mode='deposit'>Blindar Sobrante en Bóveda</button>" +
        "<button type='button' class='btn btn-sm btn-amber' data-action='open-vault' data-mode='withdraw'>Retirar de Bóveda a Caja</button>" +
        "<button type='button' class='btn btn-sm' data-action='open-start-config'>Configurar Mes de Inicio / Saldo</button>" +
      "</div>";
  }

  function renderTabFixed(state, uiState, metrics) {
    const container = document.getElementById("tab-fixed");
    if (!container) return;

    const items = metrics.commitments;
    const paidSum = metrics.fijosPagados;
    const pendingSum = metrics.separado;
    const today = metrics.activeToday;

    const listHtml = items.length === 0
      ? "<p class='text-muted'>No hay compromisos activos para este mes o filtro.</p>"
      : items.map((c) => {
          const diff = c.diaVence - today;
          const isUrgent = !c.paid && diff <= 1;
          const statusBadge = c.paid
            ? "<span class='badge badge-emerald'>Pagado" + (c.paidAt ? " (" + esc(c.paidAt) + ")" : "") + "</span>"
            : "<span class='badge " + (diff <= 0 ? "badge-rose" : "badge-amber") + "'>" + esc(FH.formatCountdown(diff)) + " · Día " + c.diaVence + "</span>";

          const typeLabel = c.tipo === "loan"
            ? "Préstamo · Cuota " + c.cuotaActual + " de " + c.cuotasTotales
            : (c.ruleType === "variable_bill" ? "Recibo Variable" : (c.ruleType === "seasonal" ? "Fijo Estacional" : "Fijo Automático"));

          const btnPay = c.paid
            ? "<button type='button' class='btn btn-sm' data-action='unpay-commitment' data-key='" + esc(c.execKey) + "'>Desmarcar</button>"
            : "<button type='button' class='btn btn-sm btn-primary' data-action='pay-commitment' data-key='" + esc(c.execKey) + "'>" + (c.ruleType === "variable_bill" ? "Pagar Recibo" : "Marcar Pagado") + "</button>";

          const deleteBtn = c.tipo === "fixed"
            ? "<button type='button' class='btn btn-sm btn-rose' data-action='delete-rule' data-id='" + esc(c.id) + "' aria-label='Eliminar " + esc(c.nombreBase) + "'>Eliminar</button>"
            : "";

          return (
            "<div class='item-row" + (c.paid ? " item-row--paid" : "") + (isUrgent ? " item-row--urgent" : "") + "'>" +
              "<div class='item-main'>" +
                "<div class='item-title-row'>" +
                  "<span class='item-title'>" + esc(c.nombre) + "</span>" +
                  statusBadge +
                "</div>" +
                "<div class='item-meta'>" +
                  "<span>" + esc(typeLabel) + "</span> · <span>" + esc(c.responsable) + "</span>" +
                  (c.ruleType === "variable_bill" && !c.paid ? " · <span class='text-amber'>Confirma monto exacto al pagar</span>" : "") +
                "</div>" +
              "</div>" +
              "<div class='item-right'>" +
                "<span class='item-amount'>" + esc(money(c.monto)) + "</span>" +
                btnPay +
                deleteBtn +
              "</div>" +
            "</div>"
          );
        }).join("");

    const monthCheckboxes = FH.MONTH_NAMES_SHORT.map((mName, idx) => {
      const mNum = idx + 1;
      const checked = uiState.fixedMonths.includes(mNum) ? " checked" : "";
      return "<label class='month-check'><input type='checkbox' name='fixedMonth' value='" + mNum + "'" + checked + "> " + mName + "</label>";
    }).join("");

    container.innerHTML =
      "<div class='split-grid'>" +
        "<section class='glass-card'>" +
          "<div class='panel-header'>" +
            "<div>" +
              "<h2 class='panel-title'>Pagos Fijos y Cuotas de " + esc(FH.formatMonthLong(uiState.ym)) + "</h2>" +
              "<p class='panel-subtitle'>Ordenados por día de vencimiento. Hoy: día " + today + " (hora Lima).</p>" +
            "</div>" +
            "<div class='radar-actions'>" +
              "<button type='button' class='btn btn-sm btn-ghost' data-action='toggle-day-sim'>" + (uiState.showDaySimulator ? "Ocultar simulador" : "Simular día") + "</button>" +
              (uiState.showDaySimulator
                ? "<label class='field-label' for='simTodayDayInput'>Día:</label><input id='simTodayDayInput' class='form-input budget-limit-input' type='number' min='1' max='31' value='" + today + "'>"
                : "") +
            "</div>" +
          "</div>" +
          "<div class='summary-strip'>" +
            "<div class='summary-cell'><div class='summary-cell-label'>Compromisos</div><div class='summary-cell-value'>" + esc(money(metrics.fijosTotal)) + "</div></div>" +
            "<div class='summary-cell'><div class='summary-cell-label'>Ya Pagado</div><div class='summary-cell-value text-emerald'>" + esc(money(paidSum)) + "</div></div>" +
            "<div class='summary-cell'><div class='summary-cell-label'>Separado (Por Pagar)</div><div class='summary-cell-value text-amber'>" + esc(money(pendingSum)) + "</div></div>" +
          "</div>" +
          "<div class='item-list'>" + listHtml + "</div>" +
        "</section>" +

        "<section class='glass-card'>" +
          "<div class='panel-header'>" +
            "<div>" +
              "<h2 class='panel-title'>Nueva Regla de Gasto Fijo Automático</h2>" +
              "<p class='panel-subtitle'>Se replica automáticamente cada mes activo.</p>" +
            "</div>" +
          "</div>" +
          "<form id='fixedRuleForm' class='form-stack'>" +
            "<div class='field'>" +
              "<label class='field-label' for='fixedNameInput'>Nombre del servicio o compromiso</label>" +
              "<input id='fixedNameInput' class='form-input' type='text' required maxlength='80' placeholder='Ej. Internet Claro, Pensión Colegio'>" +
            "</div>" +
            "<div class='form-grid-2'>" +
              "<div class='field'>" +
                "<label class='field-label' for='fixedAmountInput'>Monto estimado / fijo (S/)</label>" +
                "<input id='fixedAmountInput' class='form-input' type='number' step='0.01' min='0.1' required placeholder='99.00'>" +
              "</div>" +
              "<div class='field'>" +
                "<label class='field-label' for='fixedDueDayInput'>Día de vencimiento (1-31)</label>" +
                "<input id='fixedDueDayInput' class='form-input' type='number' min='1' max='31' required value='15'>" +
              "</div>" +
            "</div>" +
            "<div class='form-grid-2'>" +
              "<div class='field'>" +
                "<label class='field-label' for='fixedTypeSelect'>Tipo de regla</label>" +
                "<select id='fixedTypeSelect' class='form-select'>" +
                  "<option value='exact'>Monto Fijo Mensual</option>" +
                  "<option value='variable_bill'>Recibo Variable (Luz/Agua)</option>" +
                  "<option value='seasonal'>Estacional (Meses elegidos)</option>" +
                "</select>" +
              "</div>" +
              "<div class='field'>" +
                "<label class='field-label' for='fixedOwnerSelect'>Responsable</label>" +
                "<select id='fixedOwnerSelect' class='form-select'>" +
                  FH.OWNER_OPTIONS.map((o) => "<option value='" + esc(o) + "'>" + esc(o) + "</option>").join("") +
                "</select>" +
              "</div>" +
            "</div>" +
            "<div class='field'>" +
              "<div class='kpi-label-row'>" +
                "<span class='field-label'>Meses activos</span>" +
                "<div class='chips-row'>" +
                  "<button type='button' class='chip-btn' data-action='preset-months' data-preset='school'>Colegio (Mar-Dic)</button>" +
                  "<button type='button' class='chip-btn' data-action='preset-months' data-preset='all'>Todos</button>" +
                "</div>" +
              "</div>" +
              "<div class='months-grid'>" + monthCheckboxes + "</div>" +
            "</div>" +
            "<button type='submit' class='btn btn-primary'>Agregar Compromiso Fijo</button>" +
          "</form>" +
        "</section>" +
      "</div>";
  }

  function renderTabLoans(state, uiState) {
    const container = document.getElementById("tab-loans");
    if (!container) return;

    const loans = (state.loans || []).filter((l) => !l.deleted);
    const strategies = FH.calculateDebtStrategies(loans, state.monthlyExecution, uiState.ym);
    const isTea = uiState.loanInputMode === "tea";
    const isNewCash = uiState.loanDisbursementType === "new_cash";

    const loanCardsHtml = loans.length === 0
      ? "<p class='text-muted'>No tienes préstamos registrados.</p>"
      : loans.map((l) => {
          const schedule = FH.buildAmortizationSchedule(l, state.monthlyExecution);
          const paidCount = schedule.filter((r) => r.paid).length;
          const pct = Math.round((paidCount / schedule.length) * 100);
          const currentRow = schedule.find((r) => r.monthYm === uiState.ym);
          const endYm = FH.shiftMonth(l.startMonth, l.totalInstallments - 1);
          const quotaText = currentRow
            ? "Este mes (" + FH.formatMonthShort(uiState.ym) + "): Cuota " + currentRow.installment + " de " + l.totalInstallments
            : "Vigencia: " + FH.formatMonthShort(l.startMonth) + " → " + FH.formatMonthShort(endYm);

          return (
            "<div class='budget-row'>" +
              "<div class='budget-top'>" +
                "<div>" +
                  "<div class='item-title'>" + esc(l.name) + "</div>" +
                  "<div class='item-meta'>" + esc(quotaText) + " · Vence día " + (l.dueDay || 15) + " · " + esc(l.owner || "Compartido") +
                    (Number(l.tea) > 0 ? " · TEA " + Number(l.tea).toFixed(1) + "%" : "") + "</div>" +
                "</div>" +
                "<div class='item-right'>" +
                  "<span class='item-amount text-sky'>" + esc(money(l.monthlyPayment)) + "/mes</span>" +
                "</div>" +
              "</div>" +
              "<div class='progress-track'><div class='progress-fill progress-fill--sky' style='width:" + pct + "%'></div></div>" +
              "<div class='kpi-foot'>" +
                "<span>" + paidCount + " de " + l.totalInstallments + " cuotas pagadas (" + pct + "%)</span>" +
                "<div class='chips-row'>" +
                  "<button type='button' class='btn btn-sm btn-sky' data-action='open-schedule' data-id='" + esc(l.id) + "'>Ver Cronograma</button>" +
                  "<button type='button' class='btn btn-sm' data-action='edit-loan-cuota' data-id='" + esc(l.id) + "'>Ajustar Letra Actual</button>" +
                  "<button type='button' class='btn btn-sm btn-rose' data-action='delete-loan' data-id='" + esc(l.id) + "'>Eliminar</button>" +
                "</div>" +
              "</div>" +
            "</div>"
          );
        }).join("");

    const avalancheHtml = strategies.avalanche.length === 0
      ? "<p class='text-muted'>Sin deudas activas.</p>"
      : strategies.avalanche.map((d, idx) =>
          "<div>" + (idx + 1) + ". <strong>" + esc(d.name) + "</strong> — TEA " + d.tea.toFixed(1) + "% · Saldo aprox. " + esc(money(d.remainingBalance)) + "</div>"
        ).join("");

    const snowballHtml = strategies.snowball.length === 0
      ? "<p class='text-muted'>Sin deudas activas.</p>"
      : strategies.snowball.map((d, idx) =>
          "<div>" + (idx + 1) + ". <strong>" + esc(d.name) + "</strong> — Saldo aprox. " + esc(money(d.remainingBalance)) + " (" + d.remainingCount + " cuotas)</div>"
        ).join("");

    container.innerHTML =
      "<div class='split-grid'>" +
        "<section class='section-stack'>" +
          "<div class='glass-card'>" +
            "<div class='panel-header'><div><h2 class='panel-title'>Préstamos y Cuotas Activas</h2><p class='panel-subtitle'>Cronograma exacto TEA/TEM cerrado en S/ 0.00.</p></div></div>" +
            "<div class='item-list'>" + loanCardsHtml + "</div>" +
          "</div>" +
          "<div class='split-grid split-grid--equal'>" +
            "<div class='glass-card'><h3 class='panel-title'>Método Avalancha</h3><p class='panel-subtitle'>Prioriza la mayor tasa TEA para ahorrar intereses.</p><div class='form-stack' style='margin-top:10px;font-size:0.85rem'>" + avalancheHtml + "</div></div>" +
            "<div class='glass-card'><h3 class='panel-title'>Método Bola de Nieve</h3><p class='panel-subtitle'>Liquida primero el saldo más pequeño para liberar flujo.</p><div class='form-stack' style='margin-top:10px;font-size:0.85rem'>" + snowballHtml + "</div></div>" +
          "</div>" +
        "</section>" +

        "<section class='glass-card'>" +
          "<div class='panel-header'><div><h2 class='panel-title'>Registrar Préstamo o Compra en Cuotas</h2><p class='panel-subtitle'>Elige cuota fija directa o cálculo bancario TEA/TEM.</p></div></div>" +
          "<form id='loanForm' class='form-stack'>" +
            "<div class='segmented'>" +
              "<button type='button' class='segmented-btn" + (!isTea ? " is-active" : "") + "' data-action='set-loan-mode' data-mode='fixed'>1. Modo Cuota Fija</button>" +
              "<button type='button' class='segmented-btn" + (isTea ? " is-active" : "") + "' data-action='set-loan-mode' data-mode='tea'>2. Calculadora TEA/TEM</button>" +
            "</div>" +
            "<div class='field'>" +
              "<label class='field-label' for='loanNameInput'>Banco, tarjeta o comercio</label>" +
              "<input id='loanNameInput' class='form-input' type='text' required maxlength='80' placeholder='Ej. Compartamos, BCP, Interbank'>" +
            "</div>" +
            (isTea
              ? "<div class='form-grid-2'>" +
                  "<div class='field'><label class='field-label' for='loanPrincipalInput'>Capital Financiado (S/)</label><input id='loanPrincipalInput' class='form-input' type='number' step='0.01' min='1' required value='5000'></div>" +
                  "<div class='field'><label class='field-label' for='loanTeaInput'>TEA (% anual)</label><input id='loanTeaInput' class='form-input' type='number' step='0.01' min='0' required value='24'></div>" +
                "</div>" +
                "<div class='form-grid-2'>" +
                  "<div class='field'><label class='field-label' for='loanInsuranceInput'>Seguro / Portes mensual (S/)</label><input id='loanInsuranceInput' class='form-input' type='number' step='0.01' min='0' value='12'></div>" +
                  "<div class='field'><span class='field-label'>Cuota calculada</span><div id='loanTeaPreview' class='form-input' style='display:flex;align-items:center;font-weight:800;color:var(--emerald-bright)'>S/ 0.00</div></div>" +
                "</div>"
              : "<div class='field'><label class='field-label' for='loanQuotaInput'>Cuota mensual (S/)</label><input id='loanQuotaInput' class='form-input' type='number' step='0.01' min='1' required placeholder='642.00'></div>"
            ) +
            "<div class='form-grid-2'>" +
              "<div class='field'>" +
                "<label class='field-label' for='loanInstallmentsInput'>Cuotas totales</label>" +
                "<input id='loanInstallmentsInput' class='form-input' type='number' min='1' max='360' required value='12'>" +
                "<div class='chips-row'>" +
                  [6, 12, 18, 24, 36].map((n) => "<button type='button' class='chip-btn' data-action='set-installments' data-value='" + n + "'>" + n + "m</button>").join("") +
                "</div>" +
              "</div>" +
              "<div class='field'>" +
                "<label class='field-label' for='loanCurrentCuotaInput'>¿Qué cuota toca este mes?</label>" +
                "<input id='loanCurrentCuotaInput' class='form-input' type='number' min='1' max='360' required value='1'>" +
                "<span class='field-hint'>Ej. 3 si ya pagaste 2 letras antes.</span>" +
              "</div>" +
            "</div>" +
            "<div class='form-grid-2'>" +
              "<div class='field'><label class='field-label' for='loanDueDayInput'>Día de vencimiento (1-31)</label><input id='loanDueDayInput' class='form-input' type='number' min='1' max='31' required value='15'></div>" +
              "<div class='field'><label class='field-label' for='loanOwnerSelect'>Responsable</label><select id='loanOwnerSelect' class='form-select'>" +
                FH.OWNER_OPTIONS.map((o) => "<option value='" + esc(o) + "'>" + esc(o) + "</option>").join("") +
              "</select></div>" +
            "</div>" +
            "<div class='field'>" +
              "<label class='field-label' for='loanDisbursementSelect'>Origen del préstamo</label>" +
              "<select id='loanDisbursementSelect' class='form-select'>" +
                "<option value='existing'" + (!isNewCash ? " selected" : "") + ">Deuda anterior / Compra en cuotas</option>" +
                "<option value='new_cash'" + (isNewCash ? " selected" : "") + ">Nuevo desembolso en efectivo a caja</option>" +
              "</select>" +
            "</div>" +
            (isNewCash
              ? "<div class='form-grid-2'>" +
                  "<div class='field'><label class='field-label' for='loanCashInput'>Monto desembolsado (S/)</label><input id='loanCashInput' class='form-input' type='number' step='0.01' min='1' required placeholder='4000'></div>" +
                  "<div class='field'><label class='field-label' for='loanCashMonthInput'>Mes de depósito</label><input id='loanCashMonthInput' class='form-input' type='month' required value='" + esc(uiState.ym) + "'></div>" +
                "</div>"
              : ""
            ) +
            "<button type='submit' class='btn btn-primary'>Guardar Préstamo</button>" +
          "</form>" +
        "</section>" +
      "</div>";

    if (isTea) {
      FH.updateLoanTeaPreview();
    }
  }

  FH.updateLoanTeaPreview = function updateLoanTeaPreview() {
    const previewEl = document.getElementById("loanTeaPreview");
    if (!previewEl) return;
    const p = Number((document.getElementById("loanPrincipalInput") || {}).value || 0);
    const tea = Number((document.getElementById("loanTeaInput") || {}).value || 0);
    const n = Number((document.getElementById("loanInstallmentsInput") || {}).value || 12);
    const ins = Number((document.getElementById("loanInsuranceInput") || {}).value || 0);
    const calc = FH.calculateLoanQuota(p, tea, n, ins);
    previewEl.textContent = money(calc.monthlyPayment) + " (TEM " + calc.temPercent.toFixed(2) + "%)";
  };

  function renderTabVariable(state, uiState, metrics) {
    const container = document.getElementById("tab-variable");
    if (!container) return;

    const searchQ = (uiState.varSearch || "").trim().toLowerCase();
    const expenses = (state.variableExpenses || [])
      .filter((v) => !v.deleted && v.month === uiState.ym && FH.matchesMember(v.owner, uiState.memberFilter))
      .filter((v) => !searchQ || String(v.name || "").toLowerCase().includes(searchQ) || String(v.category || "").toLowerCase().includes(searchQ));

    const listHtml = expenses.length === 0
      ? "<p class='text-muted'>No hay gastos varios registrados que coincidan.</p>"
      : expenses.map((v) =>
          "<div class='item-row'>" +
            "<div class='item-main'>" +
              "<div class='item-title'>" + esc(v.name) + "</div>" +
              "<div class='item-meta'>" +
                "<span class='badge badge-slate'>" + esc(v.category) + "</span>" +
                "<span class='badge badge-sky'>" + esc(v.method || "Yape") + "</span>" +
                "<span>" + esc(v.owner || "Compartido") + "</span>" +
              "</div>" +
            "</div>" +
            "<div class='item-right'>" +
              "<span class='item-amount text-rose'>-" + esc(money(v.amount)) + "</span>" +
              "<button type='button' class='btn btn-sm btn-rose' data-action='delete-variable' data-id='" + esc(v.id) + "'>Eliminar</button>" +
            "</div>" +
          "</div>"
        ).join("");

    const budgetsHtml = metrics.categoryStats.map((b) => {
      const fillClass = b.status === "over" ? "progress-fill--over" : (b.status === "warn" ? "progress-fill--warn" : "");
      const widthPct = Math.min(100, b.pct);
      const statusBadge = b.status === "over"
        ? "<span class='badge badge-rose'>Excedido (" + b.pct + "%)</span>"
        : (b.status === "warn" ? "<span class='badge badge-amber'>Cerca (" + b.pct + "%)</span>" : "<span class='badge badge-emerald'>" + b.pct + "%</span>");

      return (
        "<div class='budget-row'>" +
          "<div class='budget-top'>" +
            "<div><strong>" + esc(b.category) + "</strong> " + statusBadge + "</div>" +
            "<div class='chips-row'>" +
              "<span>" + esc(money(b.spent)) + " /</span>" +
              "<label class='sr-only' for='budget-" + esc(b.category) + "'>Tope " + esc(b.category) + "</label>" +
              "<input id='budget-" + esc(b.category) + "' class='form-input budget-limit-input' type='number' min='0' step='10' " +
                "data-action='update-budget' data-category='" + esc(b.category) + "' value='" + b.limit + "'>" +
            "</div>" +
          "</div>" +
          "<div class='progress-track'><div class='progress-fill " + fillClass + "' style='width:" + widthPct + "%'></div></div>" +
        "</div>"
      );
    }).join("");

    container.innerHTML =
      "<div class='split-grid'>" +
        "<section class='section-stack'>" +
          "<div class='glass-card'>" +
            "<div class='panel-header'>" +
              "<div><h2 class='panel-title'>Gastos Varios de " + esc(FH.formatMonthLong(uiState.ym)) + "</h2><p class='panel-subtitle'>Total mes: <strong class='text-rose'>" + esc(money(metrics.varios)) + "</strong></p></div>" +
              "<label class='sr-only' for='varSearchInput'>Buscar gasto</label>" +
              "<input id='varSearchInput' class='form-input' style='max-width:220px' type='search' placeholder='Buscar concepto o rubro...' value='" + esc(uiState.varSearch) + "'>" +
            "</div>" +
            "<div class='item-list'>" + listHtml + "</div>" +
          "</div>" +
          "<div class='glass-card'>" +
            "<div class='panel-header'><div><h3 class='panel-title'>Topes Mensuales por Categoría</h3><p class='panel-subtitle'>Sincronizados con las alertas automáticas de WhatsApp (80% y 100%).</p></div></div>" +
            "<div class='budget-list'>" + budgetsHtml + "</div>" +
          "</div>" +
        "</section>" +

        "<section class='glass-card'>" +
          "<div class='panel-header'><div><h2 class='panel-title'>Registrar Gasto Diario / Yape</h2><p class='panel-subtitle'>Descuenta automáticamente de Dinero en Mano y Dinero Libre.</p></div></div>" +
          "<form id='variableForm' class='form-stack'>" +
            "<div class='field'><label class='field-label' for='varName'>Concepto o comercio</label><input id='varName' class='form-input' type='text' required maxlength='80' placeholder='Ej. Bodega D&#39;Onofrio, Gasolina'></div>" +
            "<div class='form-grid-2'>" +
              "<div class='field'><label class='field-label' for='varAmount'>Monto (S/)</label><input id='varAmount' class='form-input' type='number' step='0.01' min='0.1' required placeholder='25.00'></div>" +
              "<div class='field'><label class='field-label' for='varMethod'>Método de pago</label><select id='varMethod' class='form-select'>" +
                FH.PAYMENT_METHODS.map((m) => "<option value='" + esc(m) + "'>" + esc(m) + "</option>").join("") +
              "</select></div>" +
            "</div>" +
            "<div class='form-grid-2'>" +
              "<div class='field'><label class='field-label' for='varCategory'>Categoría</label><select id='varCategory' class='form-select'>" +
                FH.CATEGORIES.map((c) => "<option value='" + esc(c) + "'>" + esc(c) + "</option>").join("") +
              "</select></div>" +
              "<div class='field'><label class='field-label' for='varOwner'>Responsable</label><select id='varOwner' class='form-select'>" +
                FH.OWNER_OPTIONS.map((o) => "<option value='" + esc(o) + "'>" + esc(o) + "</option>").join("") +
              "</select></div>" +
            "</div>" +
            "<button type='submit' class='btn btn-primary'>Registrar Gasto</button>" +
          "</form>" +
        "</section>" +
      "</div>";
  }

  function renderTabIncome(state, uiState, metrics) {
    const container = document.getElementById("tab-income");
    if (!container) return;

    const incomes = (state.incomes || [])
      .filter((i) => !i.deleted && FH.matchesMember(i.owner, uiState.memberFilter) && (i.recurring === "monthly" || i.month === uiState.ym));

    const vaultHistory = (state.vaultTransactions || [])
      .filter((t) => !t.deleted && FH.matchesMember(t.owner, uiState.memberFilter));

    const incomesHtml = incomes.length === 0
      ? "<p class='text-muted'>Sin ingresos registrados para este mes.</p>"
      : incomes.map((i) =>
          "<div class='item-row'>" +
            "<div class='item-main'>" +
              "<div class='item-title'>" + esc(i.name) + "</div>" +
              "<div class='item-meta'><span class='badge " + (i.recurring === "monthly" ? "badge-emerald" : "badge-sky") + "'>" + (i.recurring === "monthly" ? "Fijo Mensual" : "Solo " + esc(i.month)) + "</span> · " + esc(i.owner || "Esposo") + "</div>" +
            "</div>" +
            "<div class='item-right'>" +
              "<span class='item-amount text-emerald'>+" + esc(money(i.amount)) + "</span>" +
              "<button type='button' class='btn btn-sm btn-rose' data-action='delete-income' data-id='" + esc(i.id) + "'>Eliminar</button>" +
            "</div>" +
          "</div>"
        ).join("");

    const vaultHtml = vaultHistory.length === 0
      ? "<p class='text-muted'>Aún no hay movimientos en la Bóveda de Ahorro.</p>"
      : vaultHistory.map((t) => {
          const isW = t.type === "withdraw";
          return (
            "<div class='item-row'>" +
              "<div class='item-main'>" +
                "<div class='item-title'>" + esc(t.note) + "</div>" +
                "<div class='item-meta'><span class='badge " + (isW ? "badge-amber" : "badge-sky") + "'>" + (isW ? "Retiro a Caja" : "Blindado") + "</span> · " + esc(t.goal || "Ahorro Familiar") + " · " + esc(t.month) + " · " + esc(t.owner || "Compartido") + "</div>" +
              "</div>" +
              "<div class='item-right'>" +
                "<span class='item-amount " + (isW ? "text-amber" : "text-sky") + "'>" + (isW ? "-" : "+") + esc(money(t.amount)) + "</span>" +
                "<button type='button' class='btn btn-sm btn-rose' data-action='delete-vault' data-id='" + esc(t.id) + "'>Eliminar</button>" +
              "</div>" +
            "</div>"
          );
        }).join("");

    container.innerHTML =
      "<div class='split-grid'>" +
        "<section class='section-stack'>" +
          "<div class='glass-card'>" +
            "<div class='panel-header'><div><h2 class='panel-title'>Ingresos Activos en " + esc(FH.formatMonthLong(uiState.ym)) + "</h2><p class='panel-subtitle'>Ingresos del mes: <strong class='text-emerald'>" + esc(money(metrics.ingresos)) + "</strong> · Rollover: <strong>" + esc(money(metrics.rollover)) + "</strong></p></div></div>" +
            "<div class='item-list'>" + incomesHtml + "</div>" +
          "</div>" +
          "<div class='glass-card'>" +
            "<div class='panel-header'>" +
              "<div><h3 class='panel-title'>Historial de Bóveda de Ahorro</h3><p class='panel-subtitle'>Saldo Blindado: <strong class='text-sky'>" + esc(money(metrics.bovedaTotal)) + "</strong></p></div>" +
              "<div class='chips-row'><button type='button' class='btn btn-sm btn-primary' data-action='open-vault' data-mode='deposit'>+ Blindar</button><button type='button' class='btn btn-sm btn-amber' data-action='open-vault' data-mode='withdraw'>Retirar</button></div>" +
            "</div>" +
            "<div class='item-list'>" + vaultHtml + "</div>" +
          "</div>" +
        "</section>" +

        "<section class='glass-card'>" +
          "<div class='panel-header'><div><h2 class='panel-title'>Nuevo Ingreso Familiar</h2><p class='panel-subtitle'>Sueldos mensuales, bonos, gratificaciones o ingresos extra.</p></div></div>" +
          "<form id='incomeForm' class='form-stack'>" +
            "<div class='field'><label class='field-label' for='incName'>Concepto del ingreso</label><input id='incName' class='form-input' type='text' required maxlength='80' placeholder='Ej. Sueldo Principal, Bono'></div>" +
            "<div class='form-grid-2'>" +
              "<div class='field'><label class='field-label' for='incAmount'>Monto (S/)</label><input id='incAmount' class='form-input' type='number' step='0.01' min='1' required placeholder='3200.00'></div>" +
              "<div class='field'><label class='field-label' for='incRecurring'>Frecuencia</label><select id='incRecurring' class='form-select'><option value='monthly'>Fijo Mensual</option><option value='once'>Solo en " + esc(FH.formatMonthShort(uiState.ym)) + "</option></select></div>" +
            "</div>" +
            "<div class='field'><label class='field-label' for='incOwner'>Titular</label><select id='incOwner' class='form-select'>" +
              FH.OWNER_OPTIONS.map((o) => "<option value='" + esc(o) + "'>" + esc(o) + "</option>").join("") +
            "</select></div>" +
            "<button type='submit' class='btn btn-primary'>Agregar Ingreso</button>" +
          "</form>" +
        "</section>" +
      "</div>";
  }

  function renderTabDashboard(state, uiState) {
    const container = document.getElementById("tab-dashboard");
    if (!container) return;

    container.innerHTML =
      "<div class='section-stack'>" +
        "<div id='chartsOfflineFallback' class='notice-banner notice-banner--warn' hidden>" +
          "<span>Chart.js no está disponible offline en este momento. Consulta la tabla numérica proyectada abajo.</span>" +
        "</div>" +
        "<div class='split-grid split-grid--equal'>" +
          "<section class='glass-card'><div class='panel-header'><div><h2 class='panel-title'>Distribución de " + esc(FH.formatMonthLong(uiState.ym)) + "</h2><p class='panel-subtitle'>Fijos, préstamos, gastos varios, bóveda y saldo libre.</p></div></div><div class='chart-box'><canvas id='chartMonthDistribution' aria-label='Gráfico de distribución mensual'></canvas></div></section>" +
          "<section class='glass-card'><div class='panel-header'><div><h2 class='panel-title'>Proyección Próximos 6 Meses</h2><p class='panel-subtitle'>Incluye fin de préstamos, reglas estacionales y arrastre proyectado.</p></div></div><div class='chart-box'><canvas id='chartSixMonthsProjection' aria-label='Gráfico de proyección 6 meses'></canvas></div></section>" +
        "</div>" +
        "<section class='glass-card'>" +
          "<div class='panel-header'><div><h3 class='panel-title'>Tabla Proyectada (6 Meses)</h3><p class='panel-subtitle'>Resumen numérico exacto de ingresos, egresos y sobrante proyectado.</p></div></div>" +
          "<div class='table-wrap'>" +
            "<table class='data-table'><thead><tr><th>Mes</th><th class='text-right'>Ingresos</th><th class='text-right'>Fijos</th><th class='text-right'>Préstamos</th><th class='text-right'>Varios</th><th class='text-right'>Libre Proyectado</th></tr></thead>" +
            "<tbody id='projectionSummaryBody'></tbody></table>" +
          "</div>" +
        "</section>" +
      "</div>";

    FH.renderCharts(state, uiState.ym, uiState.memberFilter);
  }

  FH.renderApp = function renderApp(state, uiState, syncConfig) {
    const metrics = FH.calculateMonthMetrics(state, uiState.ym, uiState.memberFilter, uiState.simulatedDay);

    // Header controls sync
    const monthInput = document.getElementById("currentMonthPicker");
    if (monthInput) monthInput.value = uiState.ym;
    const memberSel = document.getElementById("memberFilter");
    if (memberSel) memberSel.value = uiState.memberFilter;

    const syncLabel = document.getElementById("syncPillLabel");
    const syncDot = document.getElementById("syncPillDot");
    if (syncLabel && syncDot) {
      syncLabel.textContent = syncConfig.familyCode || "HOGAR-2026";
      syncDot.className = "status-dot " + (FH.isCloudConfigured(syncConfig) ? (syncConfig.hasLocalChanges ? "is-local" : "") : "is-local");
    }

    renderScopeBanner(uiState, metrics);
    renderRadar(state, uiState, metrics);
    renderKpis(state, uiState, metrics);
    renderRolloverBar(state, uiState, metrics);
    renderTabsNav(uiState, metrics);

    // Lazy-render only active tab container
    ["fixed", "loans", "variable", "income", "dashboard"].forEach((tabId) => {
      const el = document.getElementById("tab-" + tabId);
      if (!el) return;
      if (tabId === uiState.activeTab) {
        el.hidden = false;
      } else {
        el.hidden = true;
        el.innerHTML = "";
      }
    });

    if (uiState.activeTab === "fixed") renderTabFixed(state, uiState, metrics);
    else if (uiState.activeTab === "loans") renderTabLoans(state, uiState);
    else if (uiState.activeTab === "variable") renderTabVariable(state, uiState, metrics);
    else if (uiState.activeTab === "income") renderTabIncome(state, uiState, metrics);
    else if (uiState.activeTab === "dashboard") renderTabDashboard(state, uiState);
  };

  FH.showToast = function showToast(msg, variant) {
    const region = document.getElementById("toastRegion");
    if (!region) return;
    const toast = document.createElement("div");
    toast.className = "toast toast--" + (variant || "success");
    toast.textContent = msg;
    region.appendChild(toast);
    setTimeout(() => { toast.remove(); }, 3600);
  };
})(typeof window !== "undefined" ? window : globalThis);
