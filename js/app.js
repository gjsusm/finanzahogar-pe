(function (global) {
  "use strict";

  const FH = (global.FH = global.FH || {});

  let appState = FH.loadLocalState();
  let syncConfig = FH.loadSyncConfig();

  const limaNow = FH.getLimaDateInfo();
  const uiState = {
    ym: limaNow.ym,
    memberFilter: "Todos",
    activeTab: "fixed",
    waRecipient: "wife",
    showDaySimulator: false,
    simulatedDay: null,
    fixedMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    loanInputMode: "fixed",
    loanDisbursementType: "existing",
    varSearch: "",
    pendingVariableBillKey: "",
    pendingVaultMode: "deposit"
  };

  function commitLocalChange(message, toastType) {
    appState.version = (appState.version || 1) + 1;
    appState.updatedAt = FH.nowIso();
    FH.saveLocalState(appState);
    syncConfig.hasLocalChanges = true;
    FH.saveSyncConfig(syncConfig);
    FH.renderApp(appState, uiState, syncConfig);
    if (message) FH.showToast(message, toastType || "success");
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add("is-open");
    el.setAttribute("aria-hidden", "false");
    const firstInput = el.querySelector("input, select, button");
    if (firstInput) firstInput.focus();
  }

  function closeAllModals() {
    document.querySelectorAll(".modal-backdrop.is-open").forEach((el) => {
      el.classList.remove("is-open");
      el.setAttribute("aria-hidden", "true");
    });
  }

  function renderScheduleModal(loanId) {
    const loan = (appState.loans || []).find((l) => l.id === loanId && !l.deleted);
    if (!loan) return;
    const schedule = FH.buildAmortizationSchedule(loan, appState.monthlyExecution);

    const titleEl = document.getElementById("scheduleModalTitle");
    const metaEl = document.getElementById("scheduleModalMeta");
    const bodyEl = document.getElementById("scheduleModalBody");
    if (titleEl) titleEl.textContent = "Cronograma: " + loan.name;
    if (metaEl) {
      metaEl.textContent = loan.totalInstallments + " cuotas · Vence día " + (loan.dueDay || 15) +
        (Number(loan.tea) > 0 ? " · TEA " + Number(loan.tea).toFixed(2) + "%" : " · Cuota fija") +
        " · Saldo final garantizado: S/ 0.00";
    }
    if (bodyEl) {
      bodyEl.innerHTML = schedule.map((r) => {
        const isCurrent = r.monthYm === uiState.ym;
        const badge = r.paid
          ? "<span class='badge badge-emerald'>Pagado</span>"
          : (isCurrent ? "<span class='badge badge-amber'>Este mes</span>" : "<span class='badge badge-slate'>Pendiente</span>");
        return (
          "<tr class='" + (isCurrent ? "is-current-row" : "") + "'>" +
            "<td>" + r.installment + " / " + schedule.length + "</td>" +
            "<td>" + FH.escapeHtml(r.monthLabel) + " (Día " + r.dueDay + ")</td>" +
            "<td class='text-right'>" + FH.formatMoney(r.capital) + "</td>" +
            "<td class='text-right'>" + FH.formatMoney(r.interest) + "</td>" +
            "<td class='text-right'>" + FH.formatMoney(r.insurance) + "</td>" +
            "<td class='text-right'><strong>" + FH.formatMoney(r.quota) + "</strong></td>" +
            "<td class='text-right text-sky'><strong>" + FH.formatMoney(r.saldoVivo) + "</strong></td>" +
            "<td>" + badge + "</td>" +
          "</tr>"
        );
      }).join("");
    }
    openModal("scheduleModal");
  }

  function populateSyncModal() {
    document.getElementById("syncFamilyCodeInput").value = syncConfig.familyCode || "HOGAR-2026";
    document.getElementById("syncWebAppUrlInput").value = syncConfig.webAppUrl || "";
    document.getElementById("syncTokenInput").value = syncConfig.syncToken || "";
    document.getElementById("syncHusbandEmailInput").value = (appState.alertEmails && appState.alertEmails.husband) || "";
    document.getElementById("syncWifeEmailInput").value = (appState.alertEmails && appState.alertEmails.wife) || "";
    document.getElementById("syncAutoFocusCheck").checked = syncConfig.autoSyncOnFocus !== false;

    const statusEl = document.getElementById("syncStatusInfo");
    if (statusEl) {
      statusEl.textContent = syncConfig.lastSyncedAt
        ? "Última sincronización: " + syncConfig.lastSyncedAt + " (v" + (syncConfig.lastSyncedVersion || 1) + ")"
        : "Modo local (aún sin sincronización en la nube).";
    }
    openModal("syncModal");
  }

  function populateStartConfigModal() {
    const settings = appState.settings || {};
    document.getElementById("startMonthInput").value = settings.startMonth || FH.getLimaDateInfo().ym;
    document.getElementById("initialBalanceInput").value = Number(settings.initialBalance || 0).toFixed(2);
    openModal("startConfigModal");
  }

  function populateWaConfigModal() {
    const phones = appState.waPhones || {};
    document.getElementById("waWifePhoneInput").value = phones.wife || "";
    document.getElementById("waHusbandPhoneInput").value = phones.husband || "";
    const digest = FH.buildWaDigestText(appState, uiState.ym, uiState.memberFilter, uiState.simulatedDay);
    document.getElementById("waPreviewTextarea").value = digest;
    openModal("waConfigModal");
  }

  function populateVaultModal(mode) {
    uiState.pendingVaultMode = mode === "withdraw" ? "withdraw" : "deposit";
    const metrics = FH.calculateMonthMetrics(appState, uiState.ym, uiState.memberFilter, uiState.simulatedDay);
    const isW = uiState.pendingVaultMode === "withdraw";

    document.getElementById("vaultModalTitle").textContent = isW ? "Retirar de Bóveda a Caja del Mes" : "Blindar Dinero en Bóveda de Ahorro";
    document.getElementById("vaultModeLabel").textContent = isW
      ? "Saldo disponible en Bóveda Familiar: " + FH.formatMoney(metrics.bovedaHouseholdTotal)
      : "Dinero Libre disponible este mes: " + FH.formatMoney(metrics.libre);
    document.getElementById("vaultAmountInput").value = isW
      ? Math.max(0, Math.min(100, metrics.bovedaHouseholdTotal)).toFixed(2)
      : Math.max(0, metrics.libre).toFixed(2);
    document.getElementById("vaultNoteInput").value = isW ? "Retiro de respaldo a caja" : "Ahorro blindado del mes";
    document.getElementById("vaultSubmitBtn").textContent = isW ? "Confirmar Retiro a Caja" : "Blindar en Bóveda";
    document.getElementById("vaultQuickDepositRow").hidden = isW;
    openModal("vaultModal");
  }

  function handlePayCommitment(execKey) {
    const commitments = FH.getActiveCommitments(appState, uiState.ym, true, "Todos");
    const item = commitments.find((c) => c.execKey === execKey);
    if (!item) return;

    if (item.ruleType === "variable_bill") {
      uiState.pendingVariableBillKey = execKey;
      document.getElementById("varBillLabel").textContent = "Confirma el monto exacto pagado por " + item.nombre + ":";
      document.getElementById("varBillAmountInput").value = Number(item.montoEstimado || item.monto).toFixed(2);
      openModal("variableBillModal");
      return;
    }

    const now = FH.nowIso();
    appState.monthlyExecution[execKey] = {
      paid: true,
      actualAmount: item.monto,
      paidAt: FH.getLimaDateInfo().hoyStr,
      paidBy: item.responsable || "Web",
      paidTs: Date.now(),
      updatedAt: now
    };
    commitLocalChange("Pagado: " + item.nombre);
  }

  function handleUnpayCommitment(execKey) {
    if (!appState.monthlyExecution[execKey]) return;
    appState.monthlyExecution[execKey] = Object.assign({}, appState.monthlyExecution[execKey], {
      paid: false,
      updatedAt: FH.nowIso()
    });
    commitLocalChange("Pago desmarcado a pendiente.", "warn");
  }

  function softDeleteById(collectionName, id, label) {
    const arr = appState[collectionName] || [];
    const target = arr.find((x) => x.id === id);
    if (!target) return;
    const now = FH.nowIso();
    target.deleted = true;
    target.deletedAt = now;
    target.updatedAt = now;
    commitLocalChange(label + " eliminado.", "warn");
  }

  async function runCloudPull(silent) {
    if (!FH.isCloudConfigured(syncConfig)) {
      if (!silent) FH.showToast("Configura primero la URL /exec de Apps Script.", "warn");
      return;
    }
    try {
      const result = await FH.pullFromCloud(syncConfig, appState);
      if (result.status === "empty") {
        if (!silent) FH.showToast(result.message, "warn");
        return;
      }
      appState = result.state;
      FH.saveLocalState(appState);
      syncConfig.lastSyncedAt = result.updatedAt || FH.nowIso();
      syncConfig.lastSyncedVersion = result.remoteVersion || appState.version;
      syncConfig.hasLocalChanges = result.status === "merged";
      FH.saveSyncConfig(syncConfig);
      FH.renderApp(appState, uiState, syncConfig);
      if (!silent) {
        FH.showToast(result.status === "merged" ? "Datos combinados con la nube." : "Datos descargados de la nube.");
      }
    } catch (err) {
      if (!silent) FH.showToast(err.message || "Error al descargar de la nube.", "error");
    }
  }

  async function runCloudPush(forceOverwrite) {
    if (!FH.isCloudConfigured(syncConfig)) {
      FH.showToast("Configura primero la URL /exec de Apps Script.", "warn");
      return;
    }
    try {
      const result = await FH.pushToCloud(syncConfig, appState, uiState.memberFilter === "Todos" ? "Web" : uiState.memberFilter, forceOverwrite);
      appState = result.payload;
      FH.saveLocalState(appState);
      syncConfig.lastSyncedAt = result.updatedAt;
      syncConfig.lastSyncedVersion = result.version;
      syncConfig.hasLocalChanges = false;
      FH.saveSyncConfig(syncConfig);
      FH.renderApp(appState, uiState, syncConfig);
      FH.showToast(result.status === "merged" ? "Sincronizado y combinado con cambios recientes de WhatsApp." : "Guardado y subido a la nube.");
      closeAllModals();
    } catch (err) {
      FH.showToast(err.message || "Error al subir a la nube.", "error");
    }
  }

  function persistSyncFieldsFromModal() {
    syncConfig.familyCode = (document.getElementById("syncFamilyCodeInput").value || "HOGAR-2026").trim().toUpperCase();
    syncConfig.webAppUrl = (document.getElementById("syncWebAppUrlInput").value || "").trim();
    syncConfig.syncToken = (document.getElementById("syncTokenInput").value || "").trim();
    syncConfig.autoSyncOnFocus = Boolean(document.getElementById("syncAutoFocusCheck").checked);
    FH.saveSyncConfig(syncConfig);

    appState.alertEmails = {
      husband: (document.getElementById("syncHusbandEmailInput").value || "").trim(),
      wife: (document.getElementById("syncWifeEmailInput").value || "").trim()
    };
    appState.updatedAt = FH.nowIso();
    FH.saveLocalState(appState);
  }

  function bindGlobalEvents() {
    // Click delegation
    document.addEventListener("click", (ev) => {
      const target = ev.target.closest("[data-action]");
      if (!target) {
        if (ev.target.classList.contains("modal-backdrop")) closeAllModals();
        return;
      }

      const action = target.getAttribute("data-action");
      switch (action) {
        case "prev-month":
          uiState.ym = FH.shiftMonth(uiState.ym, -1);
          FH.renderApp(appState, uiState, syncConfig);
          break;
        case "next-month":
          uiState.ym = FH.shiftMonth(uiState.ym, 1);
          FH.renderApp(appState, uiState, syncConfig);
          break;
        case "switch-tab":
          uiState.activeTab = target.getAttribute("data-tab") || "fixed";
          FH.renderApp(appState, uiState, syncConfig);
          break;
        case "reset-member-filter":
          uiState.memberFilter = "Todos";
          FH.renderApp(appState, uiState, syncConfig);
          break;
        case "toggle-day-sim":
          uiState.showDaySimulator = !uiState.showDaySimulator;
          if (!uiState.showDaySimulator) uiState.simulatedDay = null;
          FH.renderApp(appState, uiState, syncConfig);
          break;
        case "preset-months": {
          const preset = target.getAttribute("data-preset");
          uiState.fixedMonths = preset === "school" ? [3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
          FH.renderApp(appState, uiState, syncConfig);
          break;
        }
        case "pay-commitment":
          handlePayCommitment(target.getAttribute("data-key"));
          break;
        case "unpay-commitment":
          handleUnpayCommitment(target.getAttribute("data-key"));
          break;
        case "delete-rule":
          softDeleteById("fixedRules", target.getAttribute("data-id"), "Gasto fijo");
          break;
        case "delete-loan":
          softDeleteById("loans", target.getAttribute("data-id"), "Préstamo");
          break;
        case "delete-variable":
          softDeleteById("variableExpenses", target.getAttribute("data-id"), "Gasto vario");
          break;
        case "delete-income":
          softDeleteById("incomes", target.getAttribute("data-id"), "Ingreso");
          break;
        case "delete-vault":
          softDeleteById("vaultTransactions", target.getAttribute("data-id"), "Movimiento de bóveda");
          break;
        case "set-loan-mode":
          uiState.loanInputMode = target.getAttribute("data-mode") === "tea" ? "tea" : "fixed";
          FH.renderApp(appState, uiState, syncConfig);
          break;
        case "set-installments": {
          const n = Number(target.getAttribute("data-value") || 12);
          const el = document.getElementById("loanInstallmentsInput");
          if (el) el.value = String(n);
          FH.updateLoanTeaPreview();
          break;
        }
        case "open-schedule":
          renderScheduleModal(target.getAttribute("data-id"));
          break;
        case "edit-loan-cuota": {
          const loanId = target.getAttribute("data-id");
          const loan = (appState.loans || []).find((l) => l.id === loanId && !l.deleted);
          if (!loan) return;
          const currentIdx = Math.max(1, Math.min(loan.totalInstallments, FH.monthDiff(loan.startMonth, uiState.ym) + 1));
          const ans = global.prompt("¿Qué número de cuota de \"" + loan.name + "\" corresponde pagar en " + FH.formatMonthLong(uiState.ym) + "? (1 a " + loan.totalInstallments + ")", String(currentIdx));
          if (!ans) return;
          const cuotaNum = Math.round(Number(ans));
          if (isNaN(cuotaNum) || cuotaNum < 1 || cuotaNum > loan.totalInstallments) {
            FH.showToast("Número de cuota fuera de rango.", "error");
            return;
          }
          loan.startMonth = FH.shiftMonth(uiState.ym, -(cuotaNum - 1));
          loan.updatedAt = FH.nowIso();
          commitLocalChange("Letra actual actualizada (" + cuotaNum + "/" + loan.totalInstallments + ").");
          break;
        }
        case "open-sync":
          populateSyncModal();
          break;
        case "open-start-config":
          populateStartConfigModal();
          break;
        case "open-wa-config":
          populateWaConfigModal();
          break;
        case "open-vault":
          populateVaultModal(target.getAttribute("data-mode"));
          break;
        case "vault-quick-pct": {
          const pct = Number(target.getAttribute("data-pct") || 100);
          const metrics = FH.calculateMonthMetrics(appState, uiState.ym, uiState.memberFilter, uiState.simulatedDay);
          const val = Math.max(0, FH.round2((metrics.libre * pct) / 100));
          document.getElementById("vaultAmountInput").value = val.toFixed(2);
          break;
        }
        case "export-csv":
          FH.exportMonthCsv(appState, uiState.ym, uiState.memberFilter);
          FH.showToast("Reporte CSV descargado.");
          break;
        case "export-json":
          FH.exportJsonBackup(appState, syncConfig.familyCode);
          FH.showToast("Respaldo JSON descargado.");
          break;
        case "trigger-restore-json":
          document.getElementById("restoreJsonFileInput").click();
          break;
        case "cloud-pull":
          persistSyncFieldsFromModal();
          runCloudPull(false);
          break;
        case "cloud-push":
          persistSyncFieldsFromModal();
          runCloudPush(false);
          break;
        case "cloud-overwrite":
          persistSyncFieldsFromModal();
          if (global.confirm("Esto reemplazará completamente los datos en la nube con tu versión local. ¿Continuar?")) {
            runCloudPush(true);
          }
          break;
        case "start-clean-slate": {
          const sm = document.getElementById("startMonthInput").value || FH.getLimaDateInfo().ym;
          const ib = Number(document.getElementById("initialBalanceInput").value || 0);
          if (global.confirm("Se borrarán los datos de demostración y se iniciará en blanco desde " + FH.formatMonthLong(sm) + " con saldo inicial " + FH.formatMoney(ib) + ". ¿Continuar?")) {
            appState = FH.createCleanState(sm, ib);
            uiState.ym = sm;
            commitLocalChange("App iniciada en blanco desde " + FH.formatMonthLong(sm) + ".");
            closeAllModals();
          }
          break;
        }
        case "copy-wa-preview": {
          const text = document.getElementById("waPreviewTextarea").value;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(() => FH.showToast("Resumen copiado para WhatsApp."));
          }
          break;
        }
        case "close-modal":
          closeAllModals();
          break;
      }
    });

    // Change & input delegation
    document.addEventListener("change", (ev) => {
      const t = ev.target;
      if (t.id === "currentMonthPicker" && t.value) {
        uiState.ym = t.value;
        FH.renderApp(appState, uiState, syncConfig);
      } else if (t.id === "memberFilter") {
        uiState.memberFilter = t.value || "Todos";
        FH.renderApp(appState, uiState, syncConfig);
      } else if (t.id === "waRecipientSelect") {
        uiState.waRecipient = t.value;
        FH.renderApp(appState, uiState, syncConfig);
      } else if (t.id === "simTodayDayInput") {
        const d = Math.max(1, Math.min(31, Math.round(Number(t.value || 1))));
        uiState.simulatedDay = d;
        FH.renderApp(appState, uiState, syncConfig);
      } else if (t.id === "loanDisbursementSelect") {
        uiState.loanDisbursementType = t.value;
        FH.renderApp(appState, uiState, syncConfig);
      } else if (t.name === "fixedMonth") {
        const checked = Array.from(document.querySelectorAll("input[name='fixedMonth']:checked")).map((c) => Number(c.value));
        uiState.fixedMonths = checked.length > 0 ? checked : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
      } else if (t.getAttribute("data-action") === "update-budget") {
        const cat = t.getAttribute("data-category");
        const val = Math.max(0, FH.round2(Number(t.value || 0)));
        appState.settings.categoryBudgets = appState.settings.categoryBudgets || {};
        appState.settings.categoryBudgets[cat] = val;
        commitLocalChange("Tope actualizado para " + cat);
      } else if (t.id === "restoreJsonFileInput" && t.files && t.files[0]) {
        const reader = new FileReader();
        reader.onload = function () {
          try {
            const parsed = JSON.parse(String(reader.result || "{}"));
            appState = FH.migrateState(parsed);
            commitLocalChange("Respaldo JSON restaurado correctamente.");
            closeAllModals();
          } catch (e) {
            FH.showToast("El archivo JSON no es válido.", "error");
          }
        };
        reader.readAsText(t.files[0]);
        t.value = "";
      }
    });

    document.addEventListener("input", (ev) => {
      const t = ev.target;
      if (t.id === "varSearchInput") {
        uiState.varSearch = t.value;
        const cursorPos = t.selectionStart;
        FH.renderApp(appState, uiState, syncConfig);
        const newInput = document.getElementById("varSearchInput");
        if (newInput) {
          newInput.focus();
          if (typeof cursorPos === "number") newInput.setSelectionRange(cursorPos, cursorPos);
        }
      } else if (["loanPrincipalInput", "loanTeaInput", "loanInstallmentsInput", "loanInsuranceInput"].includes(t.id)) {
        FH.updateLoanTeaPreview();
      }
    });

    // Submit delegation
    document.addEventListener("submit", (ev) => {
      const form = ev.target;
      ev.preventDefault();

      if (form.id === "fixedRuleForm") {
        const name = document.getElementById("fixedNameInput").value.trim();
        const amount = FH.round2(document.getElementById("fixedAmountInput").value);
        const dueDay = Math.max(1, Math.min(31, Math.round(Number(document.getElementById("fixedDueDayInput").value || 15))));
        const type = document.getElementById("fixedTypeSelect").value;
        const owner = document.getElementById("fixedOwnerSelect").value;
        if (!name || amount <= 0) return;

        appState.fixedRules.push({
          id: FH.generateId("rule"),
          name,
          amount,
          dueDay,
          type,
          owner,
          activeMonths: uiState.fixedMonths.slice(),
          updatedAt: FH.nowIso()
        });
        appState.isDemo = false;
        commitLocalChange("Gasto fijo agregado: " + name);
      } else if (form.id === "loanForm") {
        const name = document.getElementById("loanNameInput").value.trim();
        const totalInstallments = Math.max(1, Math.min(360, Math.round(Number(document.getElementById("loanInstallmentsInput").value || 12))));
        const currentCuota = Math.max(1, Math.min(totalInstallments, Math.round(Number(document.getElementById("loanCurrentCuotaInput").value || 1))));
        const dueDay = Math.max(1, Math.min(31, Math.round(Number(document.getElementById("loanDueDayInput").value || 15))));
        const owner = document.getElementById("loanOwnerSelect").value;
        const disbursementType = document.getElementById("loanDisbursementSelect").value;
        const isTea = uiState.loanInputMode === "tea";

        let principal = 0;
        let tea = 0;
        let monthlyInsurance = 0;
        let monthlyPayment = 0;

        if (isTea) {
          principal = FH.round2(document.getElementById("loanPrincipalInput").value);
          tea = FH.round2(document.getElementById("loanTeaInput").value);
          monthlyInsurance = FH.round2(document.getElementById("loanInsuranceInput").value);
          monthlyPayment = FH.calculateLoanQuota(principal, tea, totalInstallments, monthlyInsurance).monthlyPayment;
        } else {
          monthlyPayment = FH.round2(document.getElementById("loanQuotaInput").value);
          principal = FH.round2(monthlyPayment * totalInstallments);
        }
        if (!name || monthlyPayment <= 0) return;

        const disbursedCash = disbursementType === "new_cash"
          ? FH.round2((document.getElementById("loanCashInput") || {}).value || 0)
          : 0;
        const disbursementMonth = disbursementType === "new_cash"
          ? ((document.getElementById("loanCashMonthInput") || {}).value || uiState.ym)
          : "";

        appState.loans.push({
          id: FH.generateId("loan"),
          name,
          mode: isTea ? "tea" : "fixed",
          principal,
          tea,
          monthlyInsurance,
          monthlyPayment,
          startMonth: FH.shiftMonth(uiState.ym, -(currentCuota - 1)),
          totalInstallments,
          dueDay,
          owner,
          disbursementType,
          disbursedCash,
          disbursementMonth,
          updatedAt: FH.nowIso()
        });
        appState.isDemo = false;
        commitLocalChange("Préstamo registrado: " + name);
      } else if (form.id === "variableForm") {
        const name = document.getElementById("varName").value.trim();
        const amount = FH.round2(document.getElementById("varAmount").value);
        const method = document.getElementById("varMethod").value;
        const category = document.getElementById("varCategory").value;
        const owner = document.getElementById("varOwner").value;
        if (!name || amount <= 0) return;

        const limaDate = FH.getLimaDateInfo();
        appState.variableExpenses.unshift({
          id: FH.generateId("var"),
          month: uiState.ym,
          date: limaDate.hoyStr,
          dayOfWeek: limaDate.ahora.getDay(),
          name,
          amount,
          method,
          category,
          owner,
          updatedAt: FH.nowIso()
        });
        appState.isDemo = false;
        commitLocalChange("Gasto registrado: " + name);
      } else if (form.id === "incomeForm") {
        const name = document.getElementById("incName").value.trim();
        const amount = FH.round2(document.getElementById("incAmount").value);
        const recurring = document.getElementById("incRecurring").value;
        const owner = document.getElementById("incOwner").value;
        if (!name || amount <= 0) return;

        const limaDate = FH.getLimaDateInfo();
        appState.incomes.push({
          id: FH.generateId("inc"),
          name,
          amount,
          recurring,
          month: uiState.ym,
          date: limaDate.hoyStr,
          dayOfWeek: limaDate.ahora.getDay(),
          owner,
          updatedAt: FH.nowIso()
        });
        appState.isDemo = false;
        commitLocalChange("Ingreso agregado: " + name);
      } else if (form.id === "startConfigForm") {
        const startMonth = document.getElementById("startMonthInput").value;
        const initialBalance = FH.round2(document.getElementById("initialBalanceInput").value);
        if (!/^\d{4}-\d{2}$/.test(startMonth)) return;
        appState.settings.startMonth = startMonth;
        appState.settings.initialBalance = initialBalance;
        commitLocalChange("Mes de inicio (" + FH.formatMonthShort(startMonth) + ") y saldo inicial guardados.");
        closeAllModals();
      } else if (form.id === "waConfigForm") {
        appState.waPhones = {
          wife: document.getElementById("waWifePhoneInput").value.trim(),
          husband: document.getElementById("waHusbandPhoneInput").value.trim()
        };
        commitLocalChange("Teléfonos WhatsApp guardados.");
        closeAllModals();
      } else if (form.id === "vaultForm") {
        const amount = FH.round2(document.getElementById("vaultAmountInput").value);
        const goal = document.getElementById("vaultGoalSelect").value;
        const owner = document.getElementById("vaultOwnerSelect").value;
        const note = document.getElementById("vaultNoteInput").value.trim() || "Movimiento de Bóveda";
        if (amount <= 0) return;

        const metrics = FH.calculateMonthMetrics(appState, uiState.ym, "Todos", uiState.simulatedDay);
        if (uiState.pendingVaultMode === "withdraw" && amount > metrics.bovedaHouseholdTotal) {
          FH.showToast("No puedes retirar más del saldo en Bóveda (" + FH.formatMoney(metrics.bovedaHouseholdTotal) + ").", "error");
          return;
        }

        const limaDate = FH.getLimaDateInfo();
        appState.vaultTransactions.unshift({
          id: FH.generateId("vault"),
          month: uiState.ym,
          date: limaDate.hoyStr,
          dayOfWeek: limaDate.ahora.getDay(),
          type: uiState.pendingVaultMode,
          amount,
          goal,
          owner,
          note,
          updatedAt: FH.nowIso()
        });
        appState.isDemo = false;
        commitLocalChange(uiState.pendingVaultMode === "withdraw" ? "Retiro de bóveda a caja registrado." : "Dinero blindado en Bóveda.");
        closeAllModals();
      } else if (form.id === "variableBillForm") {
        const key = uiState.pendingVariableBillKey;
        const amount = FH.round2(document.getElementById("varBillAmountInput").value);
        if (!key || amount <= 0) return;
        const commitments = FH.getActiveCommitments(appState, uiState.ym, true, "Todos");
        const item = commitments.find((c) => c.execKey === key);
        appState.monthlyExecution[key] = {
          paid: true,
          actualAmount: amount,
          paidAt: FH.getLimaDateInfo().hoyStr,
          paidBy: (item && item.responsable) || "Web",
          paidTs: Date.now(),
          updatedAt: FH.nowIso()
        };
        commitLocalChange("Recibo confirmado por " + FH.formatMoney(amount));
        closeAllModals();
      } else if (form.id === "syncForm") {
        persistSyncFieldsFromModal();
        FH.renderApp(appState, uiState, syncConfig);
        FH.showToast("Configuración local de sincronización guardada.");
      }
    });

    // Escape closes active modal
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") closeAllModals();
    });

    // Refresh from cloud on tab focus if configured and autoSync is on
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && syncConfig.autoSyncOnFocus && FH.isCloudConfigured(syncConfig)) {
        runCloudPull(true);
      }
    });
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    bindGlobalEvents();
    FH.renderApp(appState, uiState, syncConfig);
    registerServiceWorker();
    if (FH.isCloudConfigured(syncConfig)) {
      runCloudPull(true);
    }
  });
})(typeof window !== "undefined" ? window : globalThis);
