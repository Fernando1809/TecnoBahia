// js/app.js

function getProveedorOptionsFromRows() {
  const proveedores = new Set();
  const rows = Object.values(state.inventariosPorSucursal || {})
    .flatMap(inventario => inventario.rows || []);
  (rows.length ? rows : state.rows || []).forEach(row => {
    const nombres = getProveedoresDelRow(row);
    (nombres.length ? nombres : ["Sin proveedor"]).forEach(proveedor => proveedores.add(proveedor));
  });
  const sorted = Array.from(proveedores).filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  state.proveedorOptions = sorted;
  return sorted;
}

function renderProveedorSelector() {
  const branchSelect = document.getElementById("dashboardSucursal");
  const providerSelect = document.getElementById("dashboardProveedor");
  const dashboardRows = state.sucursalDashboard === "all"
    ? Object.values(state.inventariosPorSucursal || {}).flatMap(inventario => inventario.rows || [])
    : state.inventariosPorSucursal?.[state.sucursalDashboard]?.rows || [];
  const proveedores = Array.from(new Set(dashboardRows.flatMap(getSupplierNames)))
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  const previousProvider = state.proveedorDashboard;

  if (branchSelect) {
    const branches = Object.keys(state.inventariosPorSucursal || {});
    branchSelect.innerHTML = `<option value="all">Todas las sucursales</option>` + branches
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
      .map(sucursal => `<option value="${escapeHtml(sucursal)}">${escapeHtml(sucursal)}</option>`)
      .join("");
    branchSelect.value = state.sucursalDashboard || "all";
  }

  if (providerSelect) {
    providerSelect.innerHTML = `<option value="">Todos los proveedores</option>` + proveedores
      .map(proveedor => `<option value="${escapeHtml(proveedor)}">${escapeHtml(proveedor)}</option>`)
      .join("");
    state.proveedorDashboard = proveedores.find(proveedor => norm(proveedor) === norm(previousProvider)) || "";
    providerSelect.value = state.proveedorDashboard;
    providerSelect.disabled = false;
  }
}

function getDashboardRows() {
  const inventories = state.inventariosPorSucursal || {};
  const branches = state.sucursalDashboard === "all"
    ? Object.keys(inventories)
    : [state.sucursalDashboard];
  return branches.flatMap(sucursal => inventories[sucursal]?.rows || []);
}

function applyTransferRecommendations() {
  const inventories = state.inventariosPorSucursal || {};
  const branches = Object.keys(inventories).sort((a, b) => a.localeCompare(b));
  const rowsBySku = new Map();

  branches.forEach(sucursal => {
    inventories[sucursal].rows = (inventories[sucursal].rows || []).map(row => {
      const pedidoOriginal = row._pedidoOriginalTraslado !== undefined
        ? Number(row._pedidoOriginalTraslado)
        : Number(row.PedidoSugerido);
      const excesoOriginal = row._excesoOriginalTraslado !== undefined
        ? Number(row._excesoOriginalTraslado)
        : Number(row.Exceso);
      const normalizedRow = {
        ...row,
        _sucursalDestino: sucursal,
        PedidoSugerido: Number.isFinite(pedidoOriginal) && pedidoOriginal > 0 ? pedidoOriginal : row.PedidoSugerido,
        Exceso: Number.isFinite(excesoOriginal) && excesoOriginal > 0 ? excesoOriginal : 0,
        TransferenciasEntrantes: []
      };

      if (Number.isFinite(pedidoOriginal) && pedidoOriginal > 0) {
        normalizedRow._pedidoOriginalTraslado = pedidoOriginal;
      } else {
        delete normalizedRow._pedidoOriginalTraslado;
      }
      if (Number.isFinite(excesoOriginal) && excesoOriginal > 0) {
        normalizedRow._excesoOriginalTraslado = excesoOriginal;
      } else {
        delete normalizedRow._excesoOriginalTraslado;
      }

      const sku = normalizeSku(row.SKU);
      if (sku) {
        if (!rowsBySku.has(sku)) rowsBySku.set(sku, []);
        rowsBySku.get(sku).push({ sucursal, row: normalizedRow });
      }
      return normalizedRow;
    });
  });

  rowsBySku.forEach(entries => {
    const donors = entries
      .filter(entry => Number(entry.row._excesoOriginalTraslado) > 0)
      .map(entry => ({
        ...entry,
        disponible: Number(entry.row._excesoOriginalTraslado)
      }));
    const deficits = entries
      .filter(entry => Number(entry.row._pedidoOriginalTraslado) > 0)
      .sort((a, b) => a.sucursal.localeCompare(b.sucursal));

    deficits.forEach(destination => {
      let pendiente = Number(destination.row._pedidoOriginalTraslado);
      donors.forEach(donor => {
        if (donor.sucursal === destination.sucursal || pendiente <= 0 || donor.disponible <= 0) return;
        const cantidad = Math.min(pendiente, donor.disponible);
        destination.row.TransferenciasEntrantes.push({ sucursal: donor.sucursal, cantidad });
        donor.disponible -= cantidad;
        pendiente -= cantidad;
      });

      if (destination.row.TransferenciasEntrantes.length) {
        destination.row.PedidoSugerido = 0;
        destination.row.Estado = "TRASLADO";
      }
    });
  });

  branches.forEach(sucursal => {
    inventories[sucursal].rows.forEach(row => {
      if (row.TransferenciasEntrantes.length && row.PedidoSugerido !== undefined) {
        const cantidadPedido = Number(row.PedidoSugerido) || 0;
        const costo = Number(row.CostoUnitario);
        row.CostoTotal = row.CostoUnitario !== null
          && row.CostoUnitario !== ""
          && row.CostoUnitario !== undefined
          && Number.isFinite(costo)
          ? cantidadPedido * costo
          : null;
      }
    });
  });

  const activeRows = inventories[state.inventoryOrigin]?.rows;
  if (activeRows) state.rows = activeRows.map(row => ({ ...row }));
}

function getSupplierNames(row) {
  const names = getProveedoresDelRow(row);
  return names.length ? names : ["Sin proveedor"];
}

function renderReplenishmentDashboard() {
  const rows = getDashboardRows();
  const providerFilter = state.proveedorDashboard || "";
  const visibleRows = providerFilter
    ? rows.filter(row => getSupplierNames(row).some(proveedor => norm(proveedor) === norm(providerFilter)))
    : rows;
  const orderRows = visibleRows.filter(row => Number(row.PedidoSugerido) > 0);
  const transferRows = visibleRows.flatMap(row =>
    (row.TransferenciasEntrantes || []).map(transfer => ({ row, transfer }))
  );
  const cardsBySupplier = new Map();

  orderRows.forEach(row => {
    getSupplierNames(row).forEach(proveedor => {
      if (providerFilter && norm(proveedor) !== norm(providerFilter)) return;
      if (!cardsBySupplier.has(proveedor)) {
        cardsBySupplier.set(proveedor, { proveedor, productos: 0, sinExistencia: 0, inversion: 0 });
      }
      const card = cardsBySupplier.get(proveedor);
      card.productos++;
      if (Number(row.Inventario) === 0) card.sinExistencia++;
      card.inversion += Number(row.CostoTotal) || 0;
    });
  });

  const cards = Array.from(cardsBySupplier.values())
    .sort((a, b) => b.productos - a.productos || b.inversion - a.inversion || a.proveedor.localeCompare(b.proveedor));
  const investment = orderRows.reduce((total, row) => total + (Number(row.CostoTotal) || 0), 0);
  const zeroCount = orderRows.filter(row => Number(row.Inventario) === 0).length;
  const setText = (id, value) => {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  };
  const currency = value => new Intl.NumberFormat("es-SV", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2
  }).format(value);

  setText("dashboardSupplierCount", String(cards.length));
  setText("dashboardProductCount", String(orderRows.length));
  setText("dashboardInvestment", currency(investment));
  setText("dashboardZeroCount", String(zeroCount));

  const cardsContainer = document.getElementById("supplierCards");
  if (!cardsContainer) return;
  if (!cards.length) {
    cardsContainer.innerHTML = `<p class="hint">${rows.length ? "No hay pedidos sugeridos para estos filtros." : "Carga los inventarios para ver los pedidos sugeridos por proveedor."}</p>`;
  } else {
    const maxProducts = Math.max(...cards.map(card => card.productos));
    cardsContainer.innerHTML = cards.map(card => `
      <article class="supplier-card">
        <div class="supplier-card-heading">
          <div>
            <strong>${escapeHtml(card.proveedor)}</strong>
            <span class="supplier-card-meta">${card.productos} producto${card.productos === 1 ? "" : "s"} por pedir</span>
          </div>
          <strong class="supplier-card-amount">${currency(card.inversion)}</strong>
        </div>
        <div class="supplier-card-progress" aria-label="${card.productos} productos por pedir">
          <span style="width:${Math.round(card.productos / maxProducts * 100)}%"></span>
        </div>
        <div class="supplier-card-footer">
          <span class="supplier-card-zero">${card.sinExistencia} producto${card.sinExistencia === 1 ? "" : "s"} sin existencia</span>
          <button type="button" class="btn-secondary" data-review-supplier="${escapeHtml(card.proveedor)}">Revisar pedido</button>
        </div>
      </article>
    `).join("");

    cardsContainer.querySelectorAll("[data-review-supplier]").forEach(button => {
      button.addEventListener("click", () => reviewSupplierOrder(button.getAttribute("data-review-supplier")));
    });
  }

  const transferSection = document.getElementById("transferRecommendationsSection");
  const transferContainer = document.getElementById("transferRecommendations");
  if (transferSection && transferContainer) {
    const pageSize = 5;
    const totalPages = Math.ceil(transferRows.length / pageSize);
    state.transferRecommendationsPage = transferRows.length
      ? Math.min(Math.max(1, Number(state.transferRecommendationsPage) || 1), totalPages)
      : 1;
    const currentPage = state.transferRecommendationsPage;
    const pageRows = transferRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

    transferSection.hidden = transferRows.length === 0;
    transferContainer.innerHTML = transferRows.length
      ? `<div class="transfer-table-wrap"><table class="transfer-table">
          <thead><tr><th>Producto</th><th>Existencias</th><th>Sucursal origen</th><th>Sucursal destino</th><th>Cantidad a trasladar</th></tr></thead>
          <tbody>${pageRows.map(({ row, transfer }) => `
            <tr>
              <td><strong>${escapeHtml(row.Producto || row.SKU)}</strong><small>${escapeHtml(row.SKU)}</small></td>
              <td>${fmt(Number(row.Inventario) || 0)}</td>
              <td>${escapeHtml(transfer.sucursal)}</td>
              <td>${escapeHtml(row.Sucursal || row._sucursalDestino || "")}</td>
              <td>${fmt(transfer.cantidad)}</td>
            </tr>
          `).join("")}</tbody>
        </table></div>
        ${totalPages > 1 ? `
          <nav class="pagination transfer-pagination" aria-label="Paginación de traslados">
            <button type="button" data-transfer-page="-1" ${currentPage === 1 ? "disabled" : ""}>« Anterior</button>
            <span class="page-info">Página ${currentPage} de ${totalPages} — ${transferRows.length} traslados</span>
            <button type="button" data-transfer-page="1" ${currentPage === totalPages ? "disabled" : ""}>Siguiente »</button>
          </nav>
        ` : ""}`
      : "";

    transferContainer.querySelectorAll("[data-transfer-page]").forEach(button => {
      button.addEventListener("click", () => {
        state.transferRecommendationsPage += Number(button.getAttribute("data-transfer-page"));
        renderReplenishmentDashboard();
      });
    });
  }
}

function changeDashboardSupplier(proveedor) {
  state.proveedorDashboard = proveedor;
  if (state.vistaReabastecimiento === "pedido") {
    state.selectedProveedor = proveedor;
    if (typeof updateMetrics === "function") updateMetrics(state.rows);
    if (typeof recalcularTotalPorFiltroInventario === "function") recalcularTotalPorFiltroInventario();
    if (typeof resetReportPagination === "function") resetReportPagination();
    if (typeof applyFilterAndSearch === "function") applyFilterAndSearch();
    if (typeof updateExportButtonState === "function") updateExportButtonState();
  }
  renderReplenishmentDashboard();
}

function setReplenishmentView(view) {
  state.vistaReabastecimiento = view;
  const supplierSection = document.getElementById("supplierOrdersSection");
  const resultsCard = document.getElementById("detailedResultsCard");
  const backButton = document.getElementById("btnBackToProviders");
  if (supplierSection) supplierSection.hidden = view !== "proveedores";
  if (resultsCard) resultsCard.hidden = view !== "pedido";
  if (backButton) backButton.hidden = view !== "pedido";
}

function returnToSupplierList() {
  state.selectedProveedor = "";
  state.proveedorDashboard = "";
  setReplenishmentView("proveedores");
  renderProveedorSelector();
  renderReplenishmentDashboard();
  if (typeof updateMetrics === "function") updateMetrics(state.rows);
  if (typeof recalcularTotalPorFiltroInventario === "function") recalcularTotalPorFiltroInventario();
}

function changeDashboardBranch(sucursal) {
  state.sucursalDashboard = sucursal;
  if (sucursal !== "all") {
    state.selectedProveedor = "";
    activateInventoryBranch(sucursal);
    if (typeof applyFilterAndSearch === "function") applyFilterAndSearch();
    if (typeof updateExportButtonState === "function") updateExportButtonState();
  }
  renderProveedorSelector();
  renderReplenishmentDashboard();
}

function activateInventoryBranch(sucursal) {
  const inventario = state.inventariosPorSucursal?.[sucursal];
  if (!inventario) return false;
  state.rawJson = inventario.rawJson;
  state.columnMap = inventario.columnMap;
  state.inventoryOrigin = sucursal;
  state.inventoryLoaded = true;
  state.rows = (inventario.rows || []).map(row => ({ ...row }));
  state.excludedSKUs = [...(inventario.excludedSKUs || [])];
  if (typeof activarSucursal === "function") activarSucursal(sucursal);
  recalculateRows();
  return true;
}

function closeReviewOrderModal() {
  const modal = document.getElementById("modalReviewOrder");
  if (modal) {
    modal.style.display = "none";
    delete modal.dataset.provider;
    delete modal.dataset.exportAfterBranch;
  }
}

function getProviderRowsForBranch(sucursal, proveedor) {
  const rows = state.inventariosPorSucursal?.[sucursal]?.rows || [];
  return rows.filter(row => Number(row.PedidoSugerido) > 0
    && getSupplierNames(row).some(nombre => norm(nombre) === norm(proveedor)));
}

function reviewSupplierOrder(proveedor) {
  if (state.sucursalDashboard !== "all") {
    openSupplierOrder(proveedor, state.sucursalDashboard);
    return;
  }

  const branches = Object.keys(state.inventariosPorSucursal || {})
    .filter(sucursal => getProviderRowsForBranch(sucursal, proveedor).length);
  const modal = document.getElementById("modalReviewOrder");
  const select = document.getElementById("reviewOrderBranch");
  const description = document.getElementById("reviewOrderDescription");
  if (!branches.length || !modal || !select || !description) return;

  modal.dataset.provider = proveedor;
  modal.dataset.exportAfterBranch = "false";
  description.textContent = `Elige en qué sucursal revisar el pedido de ${proveedor}.`;
  select.innerHTML = branches
    .map(sucursal => `<option value="${escapeHtml(sucursal)}">${escapeHtml(sucursal)}</option>`)
    .join("");
  modal.style.display = "flex";
}

function confirmReviewOrder() {
  const modal = document.getElementById("modalReviewOrder");
  const branch = document.getElementById("reviewOrderBranch")?.value;
  const provider = modal?.dataset.provider;
  const exportAfterBranch = modal?.dataset.exportAfterBranch === "true";
  closeReviewOrderModal();
  if (!branch) return;
  if (exportAfterBranch) {
    state.sucursalDashboard = branch;
    activateInventoryBranch(branch);
    renderProveedorSelector();
    renderReplenishmentDashboard();
    exportResults();
  } else if (provider) {
    openSupplierOrder(provider, branch);
  }
}

function openExportBranchSelector() {
  const modal = document.getElementById("modalReviewOrder");
  const select = document.getElementById("reviewOrderBranch");
  const description = document.getElementById("reviewOrderDescription");
  const branches = Object.keys(state.inventariosPorSucursal || {});
  if (!modal || !select || !description || !branches.length) return;

  modal.dataset.provider = "";
  modal.dataset.exportAfterBranch = "true";
  description.textContent = "Elige en qué sucursal quieres generar el archivo de pedido.";
  select.innerHTML = branches
    .map(sucursal => `<option value="${escapeHtml(sucursal)}">${escapeHtml(sucursal)}</option>`)
    .join("");
  modal.style.display = "flex";
}

function openSupplierOrder(proveedor, sucursal) {
  if (!activateInventoryBranch(sucursal)) return;
  setReplenishmentView("pedido");
  state.sucursalDashboard = sucursal;
  state.proveedorDashboard = proveedor;
  state.selectedProveedor = proveedor;
  state.activeFilter = "pedido";
  document.querySelectorAll(".filter-chip").forEach(chip => {
    chip.classList.toggle("active", chip.getAttribute("data-filter") === "pedido");
  });
  renderProveedorSelector();
  renderReplenishmentDashboard();
  if (typeof updateMetrics === "function") updateMetrics(state.rows);
  if (typeof recalcularTotalPorFiltroInventario === "function") recalcularTotalPorFiltroInventario();
  if (typeof resetReportPagination === "function") resetReportPagination();
  if (typeof applyFilterAndSearch === "function") applyFilterAndSearch();
  if (typeof updateExportButtonState === "function") updateExportButtonState();
  document.getElementById("detailedResultsCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function readInventoryFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error(`No se pudo leer ${file.name}`));
    reader.readAsArrayBuffer(file);
  });
}

async function parseInventoryFile(file) {
  const buffer = await readInventoryFile(file);
  const fileName = file.name.toLowerCase();
  const workbook = fileName.endsWith(".csv")
    ? XLSX.read(new TextDecoder("utf-8").decode(new Uint8Array(buffer)), { type: "string" })
    : XLSX.read(new Uint8Array(buffer), { type: "array" });
  const sucursal = detectInventoryOrigin(workbook, file.name, state.sucursales);
  if (!sucursal) {
    throw new Error(`No se identificó la sucursal del archivo "${file.name}". Registra su nombre en Admin y úsalo en el archivo.`);
  }

  const sheetName = chooseMainSheet(workbook);
  const sheet = workbook.Sheets[sheetName];
  const previousColumnMap = state.columnMap;
  let rawJson;
  let columnMap;
  try {
    rawJson = parseSheetWithAutoHeader(sheet);
    columnMap = state.columnMap ? { ...state.columnMap } : null;
  } finally {
    state.columnMap = previousColumnMap;
  }
  if (!rawJson || !rawJson.length || !columnMap) {
    throw new Error(`No se encontraron filas de inventario válidas en "${file.name}".`);
  }
  return { sucursal, rawJson, columnMap, fileName: file.name };
}

async function handleFile(event) {
  const files = Array.from(event.target.files || []);
  if (!files.length) return;
  setStatus(`Procesando ${files.length} archivo(s) de inventario...`, false);

  try {
    const parsedInventories = await Promise.all(files.map(parseInventoryFile));
    const duplicates = parsedInventories
      .map(inventario => inventario.sucursal)
      .filter((sucursal, index, list) =>
        list.findIndex(nombre => norm(nombre) === norm(sucursal)) !== index
      );
    if (duplicates.length) {
      const sucursalesDuplicadas = Array.from(new Set(duplicates));
      throw new Error(`Se detectaron varios archivos de la misma sucursal: ${sucursalesDuplicadas.join(", ")}. Verifica los archivos y vuelve a cargar los inventarios correctos. No se cargó ninguno.`);
    }

    const previousInventories = state.inventariosPorSucursal || {};
    state.inventariosPorSucursal = {};
    parsedInventories.forEach(inventario => {
      state.inventariosPorSucursal[inventario.sucursal] = {
        ...inventario,
        rows: previousInventories[inventario.sucursal]?.rows || [],
        excludedSKUs: []
      };
    });
    state.cargandoInventarios = true;
    state.selectedProveedor = "";
    state.proveedorDashboard = "";
    state.sucursalDashboard = "all";

    try {
      parsedInventories.forEach(inventario => {
        state.rawJson = inventario.rawJson;
        state.columnMap = inventario.columnMap;
        state.inventoryOrigin = inventario.sucursal;
        state.inventoryLoaded = true;
        state.rows = [...(state.inventariosPorSucursal[inventario.sucursal].rows || [])];
        state.excludedSKUs = [];
        if (typeof activarSucursal === "function") activarSucursal(inventario.sucursal);
        recalculateRows();
      });
    } finally {
      state.cargandoInventarios = false;
    }

    activateInventoryBranch(parsedInventories[0].sucursal);
    state.sucursalDashboard = "all";
    setReplenishmentView("proveedores");
    renderProveedorSelector();
    renderReplenishmentDashboard();
    if (typeof loadPedidoMemoria === "function") {
      loadPedidoMemoria().catch(error => console.error("Error recargando memoria de pedidos desde Firebase:", error));
    }
    setTimeout(function() {
      if (typeof autoSwitchToPedidoFilter === "function") {
        autoSwitchToPedidoFilter();
        return;
      }
      state.activeFilter = "pedido";
      if (typeof resetReportPagination === "function") resetReportPagination();
      if (typeof applyFilterAndSearch === "function") applyFilterAndSearch();
    }, 300);
    if (typeof updateExportButtonState === "function") updateExportButtonState();
    const sucursalesCargadas = parsedInventories.map(inventario => inventario.sucursal);
    const mensajeCarga = sucursalesCargadas.length === 1
      ? `✅ Inventario cargado para la sucursal ${sucursalesCargadas[0]}.`
      : `✅ Inventarios cargados para ${sucursalesCargadas.length} sucursales: ${sucursalesCargadas.join(", ")}.`;
    setStatus(mensajeCarga, false);
  } catch (error) {
    console.error("Error procesando inventarios:", error);
    setStatus(error.message || "Error al procesar los archivos de inventario.", true);
  } finally {
    event.target.value = "";
  }
}

async function exportResults() {
  if (state.sucursalDashboard === "all" && Object.keys(state.inventariosPorSucursal || {}).length > 1) {
    openExportBranchSelector();
    return;
  }
  if (!state.rows || !state.rows.length) {
    setStatus("Carga el inventario primero.", true);
    return;
  }
  if (!state.pedidoTemplateLoaded) {
    setStatus("⚠️ No hay plantilla de pedido cargada.", true);
    return;
  }
  const productosSinCantidad = state.rows.filter(item => item.PedidoSugerido === "");
  if (productosSinCantidad.length > 0) {
    const listaProductos = productosSinCantidad.map(item => ({
      SKU: String(item.SKU || "SKU no disponible"),
      Producto: String(item.Producto || "Nombre no disponible")
    }));
    await mostrarAlerta("No podemos proceder con la generación del pedido hasta que asigne una cantidad a estos ítems:", {
      titulo: "Cantidad pendiente",
      items: listaProductos
    });
    return;
  }

  // Usar la función que respeta el filtro de inventario seleccionado
  const productsToOrder = getProductosParaExportar();
  
  if (productsToOrder.length === 0) {
    let mensaje = "";
    if (window.inventoryPedidoFilter.includeZero && !window.inventoryPedidoFilter.includeAtMin) {
      mensaje = "⚠️ No hay productos con inventario = 0 que requieran pedido.";
    } else if (!window.inventoryPedidoFilter.includeZero && window.inventoryPedidoFilter.includeAtMin) {
      mensaje = "⚠️ No hay productos con inventario en su mínimo que requieran pedido.";
    } else {
      mensaje = "⚠️ No hay productos con inventario menor al máximo.";
    }
    setStatus(mensaje, true);
    return;
  }
  
  const sucursalPedido = state.inventoryOrigin || state.sucursalActiva || "General";
  const wb = getPedidoWorkbook(); 
  if (!wb) {
    setStatus("No se pudo leer la plantilla PEDIDO.", true);
    return;
  }

  let pedidoSheetName = wb.SheetNames.find(name => 
    name.toLowerCase() === "pedido" || name.toLowerCase().includes("pedido")
  );
  if (!pedidoSheetName) pedidoSheetName = wb.SheetNames[0];
  
  const wsPedido = wb.Sheets[pedidoSheetName];
  if (!wsPedido) {
    setStatus("No se encontró una hoja válida en la plantilla.", true);
    return;
  }

  const today = new Date();
  
  wsPedido["D5"] = { t: "d", v: today, z: "dd/mm/yyyy" };
  
  if (state.inventoryOrigin) {
    wsPedido["D6"] = { t: "s", v: state.inventoryOrigin };
  }

  // Limpiar filas anteriores
  for (let row = 8; row <= 107; row++) {
    ["B", "C", "D", "E", "F", "G"].forEach(col => delete wsPedido[`${col}${row}`]);
  }

  let totalPedido = 0;

  // Llenar productos
  for (let idx = 0; idx < productsToOrder.length; idx++) {
    const rowNumber = 8 + idx;
    const item = productsToOrder[idx];
    const lookupKey = item.SKU ? item.SKU.toUpperCase() : "";
    let precioConIva = state.preciosLookup ? (state.preciosLookup[lookupKey] || item.CostoUnitario || 0) : (item.CostoUnitario || 0);
    // Redondear a 2 decimales para evitar 134.4022
    precioConIva = Math.round(precioConIva * 100) / 100;
    const importeConIva = Math.round((item.PedidoSugerido * precioConIva) * 100) / 100;
    
    totalPedido += importeConIva;
    
    wsPedido[`B${rowNumber}`] = { t: "n", v: idx + 1 };
    wsPedido[`C${rowNumber}`] = { t: "s", v: item.SKU || "" };
    wsPedido[`D${rowNumber}`] = { t: "s", v: item.Producto || "" };
    wsPedido[`E${rowNumber}`] = { t: "n", v: item.PedidoSugerido || 0 };
    wsPedido[`F${rowNumber}`] = { t: "n", v: precioConIva };
    wsPedido[`G${rowNumber}`] = { t: "n", v: importeConIva };
    
    // Aplicar formato moneda a las celdas de precio y subtotal
    wsPedido[`F${rowNumber}`].z = "$#,##0.00";
    wsPedido[`G${rowNumber}`].z = "$#,##0.00";
  }
  
  totalPedido = Math.round(totalPedido * 100) / 100;
  
  wsPedido["G3"] = { t: "n", v: totalPedido, z: "$#,##0.00" };
  wsPedido["G4"] = { t: "n", v: 0, z: "$#,##0.00" };
  wsPedido["G5"] = { t: "n", v: totalPedido, z: "$#,##0.00" };

  const day = String(today.getDate()).padStart(2, '0');
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const year = today.getFullYear();
  const fechaFormateada = `${day}-${month}-${year}`;
  let sucursal = state.inventoryOrigin || "Sucursal";
  sucursal = sucursal.replace(/[\\/:*?"<>|]/g, '');
  
  // Indicar en el nombre qué filtro se usó
  let filtroTexto = "";
  if (window.inventoryPedidoFilter.includeZero && window.inventoryPedidoFilter.includeAtMin) {
    filtroTexto = " (faltantes al maximo)";
  } else if (window.inventoryPedidoFilter.includeZero && !window.inventoryPedidoFilter.includeAtMin) {
    filtroTexto = " (solo stock 0)";
  } else if (!window.inventoryPedidoFilter.includeZero && window.inventoryPedidoFilter.includeAtMin) {
    filtroTexto = " (solo stock en mínimo)";
  }
  
  const nombreArchivo = `${fechaFormateada} - Tecno Bahia - ${sucursal}${filtroTexto}.xlsx`;
  
  console.log("📄 Generando archivo:", nombreArchivo);
  console.log("💰 Total pedido:", totalPedido);
  console.log("📦 Productos incluidos:", productsToOrder.length);
  console.log("🎯 Filtro aplicado - includeZero:", window.inventoryPedidoFilter.includeZero, "includeAtMin:", window.inventoryPedidoFilter.includeAtMin);
  
  const tipoPedido = await solicitarTipoPedido(sucursalPedido, state.selectedProveedor);
  if (!tipoPedido) return;
  const memoriaGuardada = await guardarMemoriaPedidoActual(sucursalPedido, productsToOrder, tipoPedido, state.selectedProveedor);
  if (!memoriaGuardada) return;

  wb.SheetNames = [pedidoSheetName];
  XLSX.writeFile(wb, nombreArchivo, { bookType: "xlsx", cellDates: true });
  
  let filtroDescripcion = "";
  if (window.inventoryPedidoFilter.includeZero && window.inventoryPedidoFilter.includeAtMin) {
    filtroDescripcion = "inventario menor al máximo";
  } else if (window.inventoryPedidoFilter.includeZero && !window.inventoryPedidoFilter.includeAtMin) {
    filtroDescripcion = "inventario = 0";
  } else {
    filtroDescripcion = "inventario en mínimo";
  }
  
  setStatus(`📁 Pedido descargado: ${productsToOrder.length} productos (${filtroDescripcion}). Total: $${totalPedido.toFixed(2)}`, false);
}

function solicitarTipoPedido(sucursalPedido, proveedor = "") {
  const modal = document.getElementById("modalTipoPedido");
  const description = document.getElementById("modalTipoPedidoDescription");
  const agregadoBtn = document.getElementById("btnTipoPedidoAgregado");
  const nuevoBtn = document.getElementById("btnTipoPedidoNuevo");
  if (!modal || !agregadoBtn || !nuevoBtn) return Promise.resolve(null);
  if (description) {
    const proveedorTexto = proveedor ? ` para ${proveedor}` : "";
    description.textContent = `¿Deseas agregar este pedido${proveedorTexto} al pedido anterior de ${sucursalPedido} o generar un pedido nuevo?`;
  }

  return new Promise(resolve => {
    const finalizar = tipoPedido => {
      modal.classList.remove("open");
      agregadoBtn.removeEventListener("click", seleccionarAgregado);
      nuevoBtn.removeEventListener("click", seleccionarNuevo);
      modal.removeEventListener("click", cerrarAlHacerClicFuera);
      document.removeEventListener("keydown", cerrarConEscape);
      resolve(tipoPedido);
    };
    const seleccionarAgregado = () => finalizar("agregado");
    const seleccionarNuevo = () => finalizar("nuevo");
    const cerrarAlHacerClicFuera = event => {
      if (event.target === modal) finalizar(null);
    };
    const cerrarConEscape = event => {
      if (event.key === "Escape") finalizar(null);
    };

    agregadoBtn.addEventListener("click", seleccionarAgregado);
    nuevoBtn.addEventListener("click", seleccionarNuevo);
    modal.addEventListener("click", cerrarAlHacerClicFuera);
    document.addEventListener("keydown", cerrarConEscape);
    modal.classList.add("open");
  });
}