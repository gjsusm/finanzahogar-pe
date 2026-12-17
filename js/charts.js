(function (global) {
  "use strict";

  const FH = (global.FH = global.FH || {});

  let donutChart = null;
  let projectionChart = null;

  FH.destroyCharts = function destroyCharts() {
    if (donutChart) {
      donutChart.destroy();
      donutChart = null;
    }
    if (projectionChart) {
      projectionChart.destroy();
      projectionChart = null;
    }
  };

  FH.renderCharts = function renderCharts(state, ym, memberFilter) {
    const donutCanvas = document.getElementById("chartMonthDistribution");
    const projCanvas = document.getElementById("chartSixMonthsProjection");
    const fallbackEl = document.getElementById("chartsOfflineFallback");
    const summaryBody = document.getElementById("projectionSummaryBody");

    if (!donutCanvas || !projCanvas) return;

    const metrics = FH.calculateMonthMetrics(state, ym, memberFilter);
    const projection = FH.calculateSixMonthProjection(state, ym, memberFilter);

    // Always render accessible numeric table regardless of Chart.js availability
    if (summaryBody) {
      summaryBody.innerHTML = projection.map((row) => {
        const freeClass = row.libre >= 0 ? "text-emerald" : "text-rose";
        return (
          "<tr>" +
            "<td><strong>" + FH.escapeHtml(row.shortLabel) + "</strong></td>" +
            "<td class='text-right text-emerald'>" + FH.formatMoney(row.ingresos) + "</td>" +
            "<td class='text-right text-amber'>" + FH.formatMoney(row.fixedRulesOnly) + "</td>" +
            "<td class='text-right text-sky'>" + FH.formatMoney(row.loans) + "</td>" +
            "<td class='text-right'>" + FH.formatMoney(row.varios) + "</td>" +
            "<td class='text-right " + freeClass + "'><strong>" + FH.formatMoney(row.libre) + "</strong></td>" +
          "</tr>"
        );
      }).join("");
    }

    if (typeof global.Chart !== "function") {
      if (fallbackEl) fallbackEl.hidden = false;
      return;
    }
    if (fallbackEl) fallbackEl.hidden = true;

    FH.destroyCharts();

    const textColor = "#cbd5e1";
    const gridColor = "rgba(148, 163, 184, 0.12)";

    donutChart = new global.Chart(donutCanvas.getContext("2d"), {
      type: "doughnut",
      data: {
        labels: ["Gastos Fijos", "Cuotas Préstamos", "Gastos Varios", "Bóveda (Mes)", "Dinero Libre"],
        datasets: [{
          data: [
            Math.max(0, metrics.fixedRulesOnlyTotal),
            Math.max(0, metrics.loansTotal),
            Math.max(0, metrics.varios),
            Math.max(0, metrics.bovedaMes),
            Math.max(0, metrics.libre)
          ],
          backgroundColor: ["#f59e0b", "#8b5cf6", "#f43f5e", "#0ea5e9", "#10b981"],
          borderColor: "#0f172a",
          borderWidth: 2
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: "bottom",
            labels: { color: textColor, boxWidth: 12, padding: 14 }
          },
          tooltip: {
            callbacks: {
              label: function (ctx) {
                return ctx.label + ": " + FH.formatMoney(ctx.raw);
              }
            }
          }
        }
      }
    });

    projectionChart = new global.Chart(projCanvas.getContext("2d"), {
      type: "bar",
      data: {
        labels: projection.map((p) => p.shortLabel),
        datasets: [
          {
            label: "Fijos",
            data: projection.map((p) => p.fixedRulesOnly),
            backgroundColor: "#f59e0b",
            stack: "egresos",
            borderRadius: 4
          },
          {
            label: "Préstamos",
            data: projection.map((p) => p.loans),
            backgroundColor: "#8b5cf6",
            stack: "egresos",
            borderRadius: 4
          },
          {
            label: "Gastos Varios",
            data: projection.map((p) => p.varios),
            backgroundColor: "#f43f5e",
            stack: "egresos",
            borderRadius: 4
          },
          {
            label: "Libre Proyectado",
            data: projection.map((p) => Math.max(0, p.libre)),
            backgroundColor: "#10b981",
            stack: "disponible",
            borderRadius: 4
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: {
            ticks: { color: textColor, maxRotation: 0, autoSkip: false },
            grid: { display: false }
          },
          y: {
            ticks: {
              color: textColor,
              callback: function (value) { return "S/ " + value; }
            },
            grid: { color: gridColor }
          }
        },
        plugins: {
          legend: {
            position: "bottom",
            labels: { color: textColor, boxWidth: 12, padding: 14 }
          },
          tooltip: {
            callbacks: {
              label: function (ctx) {
                return ctx.dataset.label + ": " + FH.formatMoney(ctx.raw);
              }
            }
          }
        }
      }
    });
  };
})(typeof window !== "undefined" ? window : globalThis);
