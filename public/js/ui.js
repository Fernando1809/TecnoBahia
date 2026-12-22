// js/ui.js

// ============================================================
// SECCIÓN 1: RENDERIZADO DE TABLA PRINCIPAL CON PAGINACIÓN
// ============================================================

// Estado de ordenamiento y paginación
if (typeof window.sortState === 'undefined') {
  window.sortState = {
    column: null,
    direction: 'desc',
    // `user` indica si el orden fue establecido por un clic del usuario.
    user: false,
    // Cuando true el orden de Inventario es mayor->menor; cuando false, menor->mayor.
    inventarioDesc: false
  };
}

// Estado de paginación para el reporte
if (typeof window.reportPageState === 'undefined') {
  window.reportPageState = {
    currentPage: 1,
    pageSize: 10
  };
}

// Estado del filtro de inventario para pedido
if (typeof window.inventoryPedidoFilter === 'undefined') {
  window.inventoryPedidoFilter = {
    includeZero: false,
    includeAtMin: false
  };
}

if (typeof window.stockProductFilter === 'undefined') {
  window.stockProductFilter = {
    active: false,
    families: [],
    presentations: []
  };
}

const STOCK_PRESENTATION_SUFFIXES = ["-1", "-5", "-1/4", "-BOT"];

function getStockProductFamily(input) {
  const prefixes = input.dataset.stockPrefix
    ? input.dataset.stockPrefix.split(",").map(prefix => prefix.trim().toUpperCase()).filter(Boolean)
    : [];
  const otherPrefixes = Array.from(document.querySelectorAll("input[data-stock-prefix]"))
    .filter(otherInput => otherInput !== input)
    .flatMap(otherInput => (otherInput.dataset.stockPrefix || "")
      .split(",")
      .map(prefix => prefix.trim().toUpperCase())
      .filter(Boolean));

  return {
    prefixes,
    ambiguousPrefixes: prefixes.filter(prefix => otherPrefixes.some(otherPrefix =>
      prefix.startsWith(otherPrefix) || otherPrefix.startsWith(prefix)
    )),
    skuPattern: input.dataset.stockPattern || "",
    nameTerms: input.dataset.stockName ? input.dataset.stockName.split("|") : [],
    requireName: input.dataset.stockRequireName === "true",
    presentations: input.dataset.stockPresentations
      ? input.dataset.stockPresentations.split(",").map(presentation => presentation.trim().toUpperCase())
      : [],
    excludeNameTerms: input.dataset.stockExcludeName ? input.dataset.stockExcludeName.split("|") : []
  };
}

function matchesStockProductFamily(row, family) {
  const sku = String(row.SKU || "").toUpperCase().replace(/\s+/g, "");
  const productName = norm(row.Producto || "");
  const presentation = STOCK_PRESENTATION_SUFFIXES.find(suffix => sku.endsWith(suffix));
  if (productName.includes("oferta")) return false;

  const matchesSku = family.skuPattern
    ? new RegExp(family.skuPattern).test(sku)
    : family.prefixes.some(prefix => sku.startsWith(prefix));
  const hasAmbiguousPrefix = family.ambiguousPrefixes.some(prefix => sku.startsWith(prefix));

  return matchesSku &&
    (!(family.requireName || hasAmbiguousPrefix) || family.nameTerms.every(term => productName.includes(term))) &&
    (!family.presentations.length || family.presentations.includes(presentation)) &&
    !family.excludeNameTerms.some(term => productName.includes(term));
}

function getStockProductFilterRows() {
  const rowsBySku = new Map((state.rows || []).map(row => [normalizeSku(row.SKU), row]));
  const rawRowsBySku = new Map();

  if (state.rawJson && state.columnMap) {
    const map = state.columnMap;
    state.rawJson.forEach(rawRow => {
      if (!rawRow) return;
      const rawSku = rawRow[map.SKU];
      const sku = String(rawSku || "").trim();
      const skuKey = normalizeSku(sku);
      if (!skuKey || rowsBySku.has(skuKey)) return;

      let row = rawRowsBySku.get(skuKey);
      if (!row) {
        row = {
          SKU: sku.toUpperCase(),
          Producto: sanitizeProductName(rawRow[map.Producto]) || sku,
          Inventario: 0,
          _stockFilterOnly: true
        };
        rawRowsBySku.set(skuKey, row);
      }

      const rawInventory = rawRow[map.Inventario];
      const inventory = rawInventory === undefined || rawInventory === null || rawInventory === ""
        ? 0
        : toNum(String(rawInventory).trim());
      if (Number.isFinite(inventory) && inventory > 0) row.Inventario += inventory;
    });
  }

  const rulesBySku = new Map(Object.entries(state.adminRules || {}).map(([sku, rule]) => [normalizeSku(sku), rule]));
  const pricesBySku = new Map(Object.entries(state.preciosLookup || {}).map(([sku, price]) => [normalizeSku(sku), price]));
  const missingRows = Array.from(rawRowsBySku.entries(), ([skuKey, row]) => {
    const rule = rulesBySku.get(skuKey) || {};
    return {
      ...row,
      CostoUnitario: pricesBySku.get(skuKey) ?? null,
      Minimo: rule.minimo ?? "",
      Maximo: rule.maximo ?? "",
      PedidoSugerido: null,
      CostoTotal: null,
      Exceso: 0,
      Estado: "SIN REGLAS"
    };
  });

  return [...rowsBySku.values(), ...missingRows];
}

function getAvailableStockPresentations(families) {
  const available = new Set();
  getStockProductFilterRows().forEach(row => {
    if (!families.some(family => matchesStockProductFamily(row, family))) return;
    const sku = String(row.SKU || "").toUpperCase().replace(/\s+/g, "");
    STOCK_PRESENTATION_SUFFIXES.forEach(suffix => {
      if (sku.endsWith(suffix)) available.add(suffix);
    });
  });
  return available;
}

if (typeof state.bulkSelection === 'undefined') {
  state.bulkSelection = {
    selectedSKUs: []
  };
}

function getBulkSelectionState() {
  if (!state.bulkSelection) {
    state.bulkSelection = { selectedSKUs: [] };
  }
  if (!Array.isArray(state.bulkSelection.selectedSKUs)) {
    state.bulkSelection.selectedSKUs = [];
  }
  return state.bulkSelection;
}

function updateBulkSelectionToolbar() {
  const selectionState = getBulkSelectionState();
  const count = selectionState.selectedSKUs.length;
  const deleteBtn = document.getElementById("bulkDeleteBtn");
  const clearBtn = document.getElementById("clearBulkSelectionBtn");
  const info = document.getElementById("bulkSelectionInfo");

  if (deleteBtn) {
    deleteBtn.disabled = count === 0;
    deleteBtn.textContent = count > 0 ? `🗑 Eliminar ${count} seleccionados` : "🗑 Eliminar seleccionados";
  }

  if (clearBtn) {
    clearBtn.style.display = count > 0 ? "inline-flex" : "none";
  }

  if (info) {
    info.textContent = count > 0 ? `${count} seleccionado${count > 1 ? "s" : ""}` : "Ninguno seleccionado";
  }
}

function toggleRowSelection(sku, checked) {
  const selectionState = getBulkSelectionState();
  if (!sku) return;

  if (checked) {
    if (!selectionState.selectedSKUs.includes(sku)) {
      selectionState.selectedSKUs.push(sku);
    }
  } else {
    selectionState.selectedSKUs = selectionState.selectedSKUs.filter(item => item !== sku);
  }

  updateBulkSelectionToolbar();
}

function clearBulkSelection() {
  const selectionState = getBulkSelectionState();
  selectionState.selectedSKUs = [];

  document.querySelectorAll('.table-row-select-checkbox').forEach(checkbox => {
    checkbox.checked = false;
  });

  const masterCheckbox = document.getElementById("selectAllVisibleCheckbox");
  if (masterCheckbox) {
    masterCheckbox.checked = false;
    masterCheckbox.indeterminate = false;
  }

  updateBulkSelectionToolbar();
}

function selectPreviousOrderProducts() {
  if (typeof getPedidoAnteriorSet !== "function") {
    mostrarNotificacion("No se pudo cargar el pedido anterior.", true);
    return;
  }

  state.activeFilter = "pedido";
  document.querySelectorAll(".filter-chip").forEach(chip => {
    chip.classList.toggle("active", chip.getAttribute("data-filter") === "pedido");
  });
  resetReportPagination();
  applyFilterAndSearch();

  const sucursal = state.inventoryOrigin || state.sucursalActiva || "Jiquilisco";
  const previousOrder = getPedidoAnteriorSet(sucursal, state.selectedProveedor);
  const previousSKUs = new Set(Array.from(previousOrder.keys(), normalizeSku));
  const selectionState = getBulkSelectionState();
  let rowsForProvider = Array.isArray(state.filtered) ? [...state.filtered] : [];
  if (state.selectedProveedor) rowsForProvider = getRowsBySelectedProveedor(rowsForProvider);
  selectionState.selectedSKUs = rowsForProvider
    .filter(row => previousSKUs.has(normalizeSku(row.SKU)))
    .map(row => row.SKU);

  applyFilterAndSearch();

  if (selectionState.selectedSKUs.length === 0) {
    const message = previousSKUs.size
      ? "No hay productos del pedido anterior en la tabla de pedido actual."
      : "No hay productos guardados del pedido anterior para esta sucursal.";
    mostrarNotificacion(message, true);
    return;
  }

  mostrarNotificacion(`${selectionState.selectedSKUs.length} producto(s) del pedido anterior seleccionados.`, false);
}

function handleRowSelectionChange(event) {
  const checkbox = event.target;
  const sku = checkbox.getAttribute('data-sku');
  if (!sku) return;

  toggleRowSelection(sku, checkbox.checked);

  const visibleCheckboxes = document.querySelectorAll('.table-row-select-checkbox');
  const checkedCount = Array.from(visibleCheckboxes).filter(item => item.checked).length;
  const masterCheckbox = document.getElementById("selectAllVisibleCheckbox");

  if (masterCheckbox) {
    masterCheckbox.checked = visibleCheckboxes.length > 0 && checkedCount === visibleCheckboxes.length;
    masterCheckbox.indeterminate = checkedCount > 0 && checkedCount < visibleCheckboxes.length;
  }
}

function handleSelectAllVisibleChange(event) {
  const checked = event.target.checked;
  document.querySelectorAll('.table-row-select-checkbox').forEach(checkbox => {
    const sku = checkbox.getAttribute('data-sku');
    checkbox.checked = checked;
    toggleRowSelection(sku, checked);
  });

  updateBulkSelectionToolbar();
}

async function bulkDeleteSelectedProducts() {
  const selectionState = getBulkSelectionState();
  const selectedSKUs = [...selectionState.selectedSKUs];
  if (selectedSKUs.length === 0) return;

  const selectedProducts = state.rows.filter(item => selectedSKUs.includes(item.SKU));
  const preview = selectedProducts.slice(0, 3).map(item => item.Producto || item.SKU).join(", ");
  const suffix = selectedProducts.length > 3 ? ` y ${selectedProducts.length - 3} más` : "";

  if (!await mostrarConfirmacion(`¿Deseas eliminar ${selectedProducts.length} producto(s) seleccionados?\n${preview}${suffix}`)) {
    return;
  }

  const skuSet = new Set(selectedSKUs);
  state.rows = state.rows.filter(item => !skuSet.has(item.SKU));

  // Registrar como excluidos para que sobrevivan a un recalculateRows() posterior
  // (editar una regla, confirmar un SKU, cargar precios, etc. ya no los revive)
  if (!state.excludedSKUs) state.excludedSKUs = [];
  selectedSKUs.forEach(sku => {
    if (!state.excludedSKUs.includes(sku)) state.excludedSKUs.push(sku);
  });

  clearBulkSelection();

  if (typeof updateMetrics === "function") updateMetrics(state.rows);
  if (typeof recalcularTotalPorFiltroInventario === "function") recalcularTotalPorFiltroInventario();
  if (typeof resetReportPagination === "function") resetReportPagination();
  if (typeof applyFilterAndSearch === "function") applyFilterAndSearch();
  if (typeof setStatus === "function") setStatus(`✅ Se eliminaron ${selectedProducts.length} productos seleccionados`, false);
}

// Función para verificar si un producto está en su mínimo o por debajo de él.
// Esto solo se usa para filtros visuales; la matemática del pedido depende del máximo.
function getRowsBySelectedProveedor(rows = state.rows) {
  const proveedorSeleccionado = String(state.selectedProveedor || "").trim();
  if (!proveedorSeleccionado) return [...(rows || [])];
  return (rows || []).filter(row =>
    getProveedoresDelRow(row).some(proveedor =>
      norm(proveedor) === norm(proveedorSeleccionado)
    )
  );
}

function isProductoEnMinimo(producto) {
  const minimo = producto.Minimo;
  const inventario = producto.Inventario;
  
  if (minimo !== undefined && minimo !== "" && minimo !== null && !isNaN(minimo)) {
    return Number(inventario) <= Number(minimo);
  }
  return false;
}

// Función para recalcular el total del pedido según el filtro de inventario seleccionado
function recalcularTotalPorFiltroInventario() {
  if (!state.rows || state.rows.length === 0) return 0;
  
  let productosParaPedido = state.rows.filter(r => r.PedidoSugerido > 0);
  productosParaPedido = getRowsBySelectedProveedor(productosParaPedido);
  
  productosParaPedido = productosParaPedido.filter(r => {
    const inventario = r.Inventario;
    const estaEnMinimo = isProductoEnMinimo(r);
    
    if (window.inventoryPedidoFilter.includeZero && !window.inventoryPedidoFilter.includeAtMin) {
      return inventario === 0;
    }
    if (!window.inventoryPedidoFilter.includeZero && window.inventoryPedidoFilter.includeAtMin) {
      return estaEnMinimo;
    }
    return true;
  });
  
  const totalPedido = productosParaPedido.reduce((acc, r) => {
    return acc + (r.CostoTotal !== null && !isNaN(r.CostoTotal) ? r.CostoTotal : 0);
  }, 0);
  
  const elCantPedido = document.getElementById("mCantPedido");
  if (elCantPedido) {
    elCantPedido.textContent = "$" + totalPedido.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }
  
  const elPedido = document.getElementById("mPedido");
  if (elPedido) {
    elPedido.textContent = productosParaPedido.length;
  }
  
  return totalPedido;
}

// Función para cambiar el filtro de inventario desde el select
function setInventoryPedidoFilter(value) {
  if (value === "zero") {
    window.inventoryPedidoFilter.includeZero = true;
    window.inventoryPedidoFilter.includeAtMin = false;
  } else if (value === "atMin") {
    window.inventoryPedidoFilter.includeZero = false;
    window.inventoryPedidoFilter.includeAtMin = true;
  } else if (value === "both") {
    window.inventoryPedidoFilter.includeZero = true;
    window.inventoryPedidoFilter.includeAtMin = true;
  } else if (value === "all") {
    window.inventoryPedidoFilter.includeZero = false;
    window.inventoryPedidoFilter.includeAtMin = false;
  }
  
  const select = document.getElementById("inventoryPedidoSelect");
  if (select) select.value = value;
  
  recalcularTotalPorFiltroInventario();
  
  if (state.activeFilter === "pedido") {
    resetReportPagination();
    applyFilterAndSearch();
  }
  
  let mensaje = "";
  if (value === "zero") mensaje = "🔴 Mostrando solo productos con inventario = 0";
  else if (value === "atMin") mensaje = "🟡 Mostrando productos en mínimo, incluido inventario = 0";
  else if (value === "both") mensaje = "🟠 Mostrando todos los productos con inventario menor al máximo";
  else mensaje = "📊 Mostrando todos los productos con inventario menor al máximo";
  
  mostrarNotificacion(mensaje, false);
}

// ============================================================
// FUNCIÓN CORREGIDA: OBTENER PRODUCTOS PARA EXPORTAR
// PRIMERO LOS DE INVENTARIO = 0, LUEGO LOS DE MÍNIMO
// ============================================================

function getProductosParaExportar() {
  if (!state.rows || state.rows.length === 0) return [];

  // 1. OBTENER TODOS LOS PRODUCTOS QUE LA APP MARCA COMO "PEDIDO"
  let productosParaExportar = state.rows.filter(r => r.PedidoSugerido > 0);
  productosParaExportar = getRowsBySelectedProveedor(productosParaExportar);

  // 2. APLICAR EL FILTRO DE INVENTARIO SELECCIONADO (Opcional)
  if (state.activeFilter === "pedido" && window.inventoryPedidoFilter) {
    productosParaExportar = productosParaExportar.filter(r => {
      const inventario = r.Inventario;
      const estaEnMinimo = isProductoEnMinimo(r);

      if (window.inventoryPedidoFilter.includeZero && !window.inventoryPedidoFilter.includeAtMin) {
        return inventario === 0;
      }
      if (!window.inventoryPedidoFilter.includeZero && window.inventoryPedidoFilter.includeAtMin) {
        return estaEnMinimo;
      }
      return true;
    });
  }

  // 3. ORDENAMIENTO: Primero inventario = 0, luego mínimo, luego el resto.
  productosParaExportar.sort((a, b) => {
    const aZero = a.Inventario === 0;
    const bZero = b.Inventario === 0;
    const aMin = isProductoEnMinimo(a);
    const bMin = isProductoEnMinimo(b);
    const aManual = a._manual === true;
    const bManual = b._manual === true;

    if (aManual && !bManual) return -1;
    if (!aManual && bManual) return 1;
    if (aZero && !bZero) return -1;
    if (!aZero && bZero) return 1;
    if (aMin && !bMin) return -1;
    if (!aMin && bMin) return 1;
    return a.SKU.localeCompare(b.SKU);
  });

  console.log(`📦 Productos a exportar: ${productosParaExportar.length}`);
  return productosParaExportar;
}

function renderTableDynamic(data, filterType) {
  const thead = document.getElementById("tableHeader");
  const tbody = document.getElementById("tableBody");
  if (!thead || !tbody) return;

  const activeFilter = String(filterType || "todos").toLowerCase();

  const selectPreviousOrderBtn = document.getElementById("selectPreviousOrderBtn");
  if (selectPreviousOrderBtn && !selectPreviousOrderBtn.dataset.bound) {
    selectPreviousOrderBtn.addEventListener("click", selectPreviousOrderProducts);
    selectPreviousOrderBtn.dataset.bound = "true";
  }
  const viewSavedOrderBtn = document.getElementById("viewSavedOrderBtn");
  if (viewSavedOrderBtn && !viewSavedOrderBtn.dataset.bound) {
    viewSavedOrderBtn.addEventListener("click", mostrarPedidoGuardado);
    viewSavedOrderBtn.dataset.bound = "true";
  }
  const closeSavedOrderBtn = document.getElementById("closeSavedOrderBtn");
  if (closeSavedOrderBtn && !closeSavedOrderBtn.dataset.bound) {
    closeSavedOrderBtn.addEventListener("click", cerrarPedidoGuardado);
    closeSavedOrderBtn.dataset.bound = "true";
  }
  const savedOrderModal = document.getElementById("savedOrderModal");
  if (savedOrderModal && !savedOrderModal.dataset.bound) {
    savedOrderModal.addEventListener("click", event => {
      if (event.target === savedOrderModal) cerrarPedidoGuardado();
    });
    savedOrderModal.dataset.bound = "true";
  }

  let columns = [];
  const selectionColumn = { key: "__select__", label: "", sortable: false };
  
    if (activeFilter === "pedido" || activeFilter === "pedir") {
      // 🔴 NUEVO ORDEN: Inventario -> Pedido -> Min -> Max -> Costo Un. -> Costo Total
    columns = [
      { key: "SKU", label: "SKU", sortable: true },
      { key: "Producto", label: "Producto", sortable: false },
      { key: "Inventario", label: "Inventario", sortable: true },
      { key: "PedidoSugerido", label: "Pedido", sortable: true },
      { key: "Minimo", label: "Min", sortable: true },
      { key: "Maximo", label: "Max", sortable: true },
      { key: "CostoUnitario", label: "Costo Un.", sortable: true },
      { key: "CostoTotal", label: "Costo total", sortable: true }
    ];
  } else if (activeFilter === "stockproducts") {
    columns = [
      { key: "SKU", label: "SKU", sortable: true },
      { key: "Producto", label: "Producto", sortable: false },
      { key: "Inventario", label: "Inventario", sortable: true },
      { key: "PedidoSugerido", label: "Cantidad a pedir", sortable: false },
      { key: "Minimo", label: "Min", sortable: true },
      { key: "Maximo", label: "Max", sortable: true },
      { key: "CostoUnitario", label: "Costo Un.", sortable: true },
      { key: "CostoTotal", label: "Costo total", sortable: true },
      { key: "AgregarPedido", label: "Acción", sortable: false }
    ];
  } else if (activeFilter === "exceso") {
    columns = [
      { key: "SKU", label: "SKU", sortable: true },
      { key: "Producto", label: "Producto", sortable: false },
      { key: "Inventario", label: "Inventario", sortable: true },
      { key: "CostoUnitario", label: "Costo Un.", sortable: true },
      { key: "CostoTotal", label: "Costo total", sortable: true },
      { key: "Exceso", label: "Exceso", sortable: true }
    ];
  } else if (activeFilter === "ok") {
    columns = [
      { key: "SKU", label: "SKU", sortable: true },
      { key: "Producto", label: "Producto", sortable: false },
      { key: "Inventario", label: "Inventario", sortable: true },
      { key: "CostoUnitario", label: "Costo Un.", sortable: true },
      { key: "CostoTotal", label: "Costo total", sortable: true },
      { key: "Estado", label: "Estado", sortable: false }
    ];
  } else if (activeFilter === "zero") {
    columns = [
      { key: "SKU", label: "SKU", sortable: true },
      { key: "Producto", label: "Producto", sortable: false },
      { key: "Inventario", label: "Inventario", sortable: true },
      { key: "PedidoSugerido", label: "Pedido", sortable: true },
      { key: "Minimo", label: "Min", sortable: true },
      { key: "Maximo", label: "Max", sortable: true },
      { key: "CostoUnitario", label: "Costo Un.", sortable: true },
      { key: "CostoTotal", label: "Costo total", sortable: true }
    ];
  } else {
    columns = [
      { key: "SKU", label: "SKU", sortable: true },
      { key: "Producto", label: "Producto", sortable: false },
      { key: "Inventario", label: "Inventario", sortable: true },
      { key: "CostoUnitario", label: "Costo Un.", sortable: true },
      { key: "PedidoSugerido", label: "Pedido", sortable: true },
      { key: "CostoTotal", label: "Costo total", sortable: true },
      { key: "Estado", label: "Estado", sortable: false }
    ];
  }

  const tableColumns = [selectionColumn, ...columns];

  thead.innerHTML = `<tr>${tableColumns.map(col => {
    if (col.key === "__select__") {
      return `<th style="width: 44px; text-align: center;"><input type="checkbox" id="selectAllVisibleCheckbox" title="Seleccionar todos los visibles" /></th>`;
    }

    let sortIcon = '';
      if (col.sortable) {
      if (window.sortState.column === col.key) {
        sortIcon = window.sortState.direction === 'desc' ? ' 🔽' : ' 🔼';
      } else if (col.key === 'Inventario' && !window.sortState.column) {
        sortIcon = ' 🔽';
      }
      // Para la columna Inventario añadimos un único botón pequeño explícito (sin onclick en el <th>)
      if (col.key === 'Inventario') {
        const invBtnLabel = (window.sortState && window.sortState.inventarioDesc) ? '↓' : '↑';
        return `<th style="position: relative;">${col.label} <button class="small-sort-btn" onclick="event.stopPropagation(); sortTable('Inventario')" title="Alternar Inventario: mayor/menor">${invBtnLabel}</button></th>`;
      }
      return `<th style="cursor: pointer;" onclick="sortTable('${col.key}')">${col.label}${sortIcon}</th>`;
    }
    return `<th>${col.label}</th>`;
  }).join('')}</tr>`;

  if (data.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${tableColumns.length}" style="text-align:center; padding:40px;">No hay productos que coincidan con el filtro seleccionado</td></tr>`;
    document.getElementById("reportPagination")?.remove();
    updateBulkSelectionToolbar();
    return;
  }

  // Para el filtro "pedido", ordenar: primero inventario 0, luego mínimo
  let sortedData = [...data];
  
  if (activeFilter === "pedido" || activeFilter === "pedir" || activeFilter === "stockproducts") {
    // Si el usuario hizo clic en una columna, reordenar según esa columna (incluye Inventario)
    if (window.sortState.user && window.sortState.column && window.sortState.filter === activeFilter) {
      // Orden personalizado para Inventario: cuando el usuario alterna, cambiamos entre
      // "mayores primero" y "ceros primero". Para otras columnas, usamos orden genérico.
      if (window.sortState.column === 'Inventario') {
        if (window.sortState.inventarioDesc) {
          // Mayores primero (orden descendente por Inventario)
          sortedData.sort((a, b) => {
            const aInv = Number(a.Inventario) || 0;
            const bInv = Number(b.Inventario) || 0;
            return bInv - aInv;
          });
        } else {
          // Menores primero (orden ascendente por Inventario)
          sortedData.sort((a, b) => {
            const aInv = Number(a.Inventario) || 0;
            const bInv = Number(b.Inventario) || 0;
            return aInv - bInv;
          });
        }
      } else {
        sortedData.sort((a, b) => {
          let valA = a[window.sortState.column];
          let valB = b[window.sortState.column];
          
          if (valA === undefined || valA === null || valA === "") valA = 0;
          if (valB === undefined || valB === null || valB === "") valB = 0;
          
          if (typeof valA === 'number' && typeof valB === 'number') {
            return window.sortState.direction === 'desc' ? valB - valA : valA - valB;
          }
          const strA = String(valA).toLowerCase();
          const strB = String(valB).toLowerCase();
          if (window.sortState.direction === 'desc') {
            return strB.localeCompare(strA);
          }
          return strA.localeCompare(strB);
        });
      }
    }
      // Si no hay ordenamiento por parte del usuario, mantener orden: zero primero, luego mínimo
  } else if (window.sortState.column) {
    sortedData.sort((a, b) => {
      let valA = a[window.sortState.column];
      let valB = b[window.sortState.column];
      
      if (valA === undefined || valA === null || valA === "") valA = 0;
      if (valB === undefined || valB === null || valB === "") valB = 0;
      
      if (typeof valA === 'number' && typeof valB === 'number') {
        return window.sortState.direction === 'desc' ? valB - valA : valA - valB;
      }
      const strA = String(valA).toLowerCase();
      const strB = String(valB).toLowerCase();
      if (window.sortState.direction === 'desc') {
        return strB.localeCompare(strA);
      }
      return strA.localeCompare(strB);
    });
  } else {
    sortedData.sort((a, b) => {
      const invA = a.Inventario || 0;
      const invB = b.Inventario || 0;
      return invB - invA;
    });
  }

  const totalItems = sortedData.length;
  const totalPages = Math.ceil(totalItems / window.reportPageState.pageSize);
  const startIndex = (window.reportPageState.currentPage - 1) * window.reportPageState.pageSize;
  const paginatedData = sortedData.slice(startIndex, startIndex + window.reportPageState.pageSize);
  const sucursalActual = state.inventoryOrigin || state.sucursalActiva || "Jiquilisco";
  const sucursalMemoria = state.pedidoMemoriaPorSucursal?.[sucursalActual];
  const proveedorActual = String(state.selectedProveedor || "").trim();
  const memoriaProveedorExacta = proveedorActual && sucursalMemoria?.proveedores
    ? Object.entries(sucursalMemoria.proveedores).find(([proveedor]) =>
        norm(proveedor) === norm(proveedorActual)
      )?.[1]
    : null;
  const memoriaProveedor = memoriaProveedorExacta
    || (proveedorActual && typeof getMemoriaHeredadaDeProveedor === "function"
      ? getMemoriaHeredadaDeProveedor(sucursalMemoria, sucursalActual, proveedorActual).memoria
      : sucursalMemoria);
  const pedidoAnteriorDetalles = new Map(
    getPedidoMemoriaItems(memoriaProveedor)
      .map(item => [normalizeSku(item.sku), item])
  );

  tbody.innerHTML = paginatedData.map(r => {
    let estadoClass = "";
    let estadoTexto = "";
    const sucursal = state.inventoryOrigin || state.sucursalActiva || "Jiquilisco";
    const pedidoAnteriorSet = typeof getPedidoAnteriorSet === "function"
      ? getPedidoAnteriorSet(sucursal, state.selectedProveedor)
      : new Map();
    const skuNormalizado = normalizeSku(r.SKU);
    const fueEnPedidoAnterior = pedidoAnteriorSet.has(skuNormalizado);
    const cantidadAnterior = fueEnPedidoAnterior ? Number(pedidoAnteriorSet.get(skuNormalizado)) || 0 : 0;
    
    if (r.PedidoSugerido > 0) {
      estadoClass = "tag-danger";
      estadoTexto = "PEDIR";
    } else if (r.Exceso > 0) {
      estadoClass = "tag-warning";
      estadoTexto = "EXCESO";
    } else if (r.Estado === "OK") {
      estadoClass = "tag-ok";
      estadoTexto = "OK";
    } else if (r.Estado === "SIN REGLAS") {
      estadoClass = "";
      estadoTexto = "SIN REGLAS";
    } else {
      estadoTexto = r.Estado || "SIN REGLAS";
    }

    const cells = tableColumns.map(col => {
      let value = r[col.key];
      let className = "";
      let displayValue = "";

      if (col.key === "__select__") {
        const selectionState = getBulkSelectionState();
        const isSelected = selectionState.selectedSKUs.includes(r.SKU);
        return `<td style="text-align: center; width: 44px;"><input type="checkbox" class="table-row-select-checkbox" data-sku="${escapeHtml(r.SKU)}" ${isSelected ? "checked" : ""} /></td>`;
      }
      
      if (col.key === "Inventario") {
        const invValue = (value === undefined || value === null || value === "") ? 0 : value;
        const hasMinMax = (r.Minimo && r.Minimo !== "") || (r.Maximo && r.Maximo !== "");
        const estaEnMinimo = isProductoEnMinimo(r);
        const esManual = r._manual === true;
        const inventoryValue = Math.floor(invValue).toLocaleString("en-US");
        let circleClass = "";

        if (esManual) {
          circleClass = "white";
        } else if (invValue === 0) {
          circleClass = "red";
        } else if (estaEnMinimo) {
          circleClass = "orange";
        }

        displayValue = `<span class="inventory-badge${esManual ? ' manual' : ''}">`;
        if (circleClass) {
          displayValue += `<span class="inventory-indicator ${circleClass}" title="${esManual ? 'Agregado manual' : invValue === 0 ? 'Sin stock' : 'En mínimo'}"></span>`;
        }
        displayValue += `<span class="inventory-number">${inventoryValue}</span>`;
        displayValue += `</span>`;

        // Se eliminó el botón que mostraba Minimo/Maximo; ahora se muestran columnas separadas
      }
      else if (col.key === "Producto") {
        let baseValue = "";
        if (value === "" || value === undefined || value === null) {
          baseValue = "-";
        } else {
          baseValue = escapeHtml(String(value));
        }

        if (fueEnPedidoAnterior) {
          const cantidadTexto = cantidadAnterior > 0 ? ` (${cantidadAnterior})` : "";
          const detalleAnterior = pedidoAnteriorDetalles.get(skuNormalizado);
          const fechaTexto = detalleAnterior ? ` · ${formatPedidoDate(detalleAnterior.fecha, true)}` : "";
          displayValue = `${baseValue} <span style="margin-left:6px; color:var(--warning); font-size:11px; font-weight:bold;" title="Fecha del último pedido: ${escapeHtml(formatPedidoDate(detalleAnterior?.fecha, true))}">↩️ anterior${cantidadTexto}${escapeHtml(fechaTexto)}</span>`;
        } else {
          displayValue = baseValue;
        }
      }
      else if (col.key === "PedidoSugerido" && (activeFilter === "stockproducts" || r.PedidoSugerido > 0 || r.PedidoSugerido === "")) {
        className = "tag-danger";
        displayValue = `<input type="number" class="pedido-sugerido-input" data-sku="${escapeHtml(r.SKU)}" 
          value="${r.PedidoSugerido > 0 ? Math.max(0, Number(r.PedidoSugerido)) : ""}" min="1" step="1" placeholder="Cantidad"
          style="width:80px; padding:4px; border:1px solid var(--border); border-radius:6px; text-align: center;" />`;
      } 
      else if (col.key === "AgregarPedido") {
        displayValue = `<button type="button" class="btn-secondary stock-product-add-to-order" data-sku="${escapeHtml(r.SKU)}" style="white-space: nowrap;">➕ Enviar al pedido</button>`;
      }
      else if (col.key === "CostoUnitario") {
        if (value !== null && value !== "" && !isNaN(value) && value > 0) {
          displayValue = `$${fmt(value)}`;
        } else {
          displayValue = `<span style="color: var(--warning);" title="Precio no definido">Sin precio</span>`;
        }
      }
      else if (col.key === "CostoTotal") {
        if (value !== null && value !== "" && !isNaN(value) && value > 0) {
          displayValue = `$${fmt(value)}`;
        } else {
          displayValue = "-";
        }
      }
      else if (col.key === "Estado") {
        displayValue = estadoTexto;
        className = estadoClass;
      }
      else if (col.key === "Minimo") {
        displayValue = (value && value !== "") ? value : "-";
      }
      else if (col.key === "Maximo") {
        displayValue = (value && value !== "") ? value : "-";
      }
      else if (value === "" || value === undefined || value === null) {
        displayValue = "-";
      }
      else if (typeof value === "number") {
        displayValue = Math.floor(value).toLocaleString("en-US");
      }
      else {
        displayValue = escapeHtml(String(value));
      }

      if (col.key === "Exceso" && r.Exceso > 0) className = "tag-warning";
      if (col.key === "PedidoSugerido" && r.PedidoSugerido > 0) className = "tag-danger";

      const isNumeric = ["Inventario", "CostoUnitario", "PedidoSugerido", "CostoTotal", "Exceso", "Minimo", "Maximo"].includes(col.key);
      const styleAlign = col.key === "Inventario" ? ' style="text-align: center;"' : (isNumeric ? ' style="text-align: right;"' : '');

      return `<td class="${className}"${styleAlign}>${displayValue}</td>`;
    }).join('');

    return `<tr>${cells}</tr>`;
  }).join('');

  renderReportPagination(totalPages, totalItems);

  const bulkDeleteBtn = document.getElementById("bulkDeleteBtn");
  if (bulkDeleteBtn && !bulkDeleteBtn.dataset.bound) {
    bulkDeleteBtn.addEventListener("click", bulkDeleteSelectedProducts);
    bulkDeleteBtn.dataset.bound = "true";
  }

  const clearSelectionBtn = document.getElementById("clearBulkSelectionBtn");
  if (clearSelectionBtn && !clearSelectionBtn.dataset.bound) {
    clearSelectionBtn.addEventListener("click", clearBulkSelection);
    clearSelectionBtn.dataset.bound = "true";
  }

  tbody.querySelectorAll('.pedido-sugerido-input').forEach(input => {
    input.removeEventListener('input', handlePedidoSugeridoChange);
    input.addEventListener('input', handlePedidoSugeridoChange);
    input.removeEventListener('change', handlePedidoSugeridoCommit);
    input.addEventListener('change', handlePedidoSugeridoCommit);
    
    input.addEventListener('keydown', function(e) {
      e.stopPropagation();
      const allowedKeys = ['Backspace', 'Delete', 'Tab', 'Enter', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
      if (!allowedKeys.includes(e.key) && !/^[0-9]$/.test(e.key)) {
        e.preventDefault();
      }
    });
  });

  tbody.querySelectorAll('.stock-product-add-to-order').forEach(button => {
    button.addEventListener('click', () => addStockProductToPedido(button.getAttribute('data-sku')));
  });

  tbody.querySelectorAll('.table-row-select-checkbox').forEach(checkbox => {
    checkbox.removeEventListener('change', handleRowSelectionChange);
    checkbox.addEventListener('change', handleRowSelectionChange);
  });

  const masterCheckbox = document.getElementById("selectAllVisibleCheckbox");
  if (masterCheckbox) {
    masterCheckbox.removeEventListener('change', handleSelectAllVisibleChange);
    masterCheckbox.addEventListener('change', handleSelectAllVisibleChange);

    const visibleCheckboxes = tbody.querySelectorAll('.table-row-select-checkbox');
    const checkedCount = Array.from(visibleCheckboxes).filter(item => item.checked).length;
    masterCheckbox.checked = visibleCheckboxes.length > 0 && checkedCount === visibleCheckboxes.length;
    masterCheckbox.indeterminate = checkedCount > 0 && checkedCount < visibleCheckboxes.length;
  }

  updateBulkSelectionToolbar();
}

function renderReportPagination(totalPages, totalItems) {
  const existingPagination = document.getElementById("reportPagination");
  if (existingPagination) existingPagination.remove();
  
  if (totalPages <= 1) return;
  
  const paginationDiv = document.createElement("div");
  paginationDiv.id = "reportPagination";
  paginationDiv.className = "pagination";
  paginationDiv.style.marginTop = "16px";
  paginationDiv.style.display = "flex";
  paginationDiv.style.gap = "8px";
  paginationDiv.style.flexWrap = "wrap";
  paginationDiv.style.alignItems = "center";
  paginationDiv.style.justifyContent = "center";
  
  const currentPage = window.reportPageState.currentPage;
  
  const prevBtn = document.createElement("button");
  prevBtn.textContent = "« Anterior";
  prevBtn.disabled = currentPage <= 1;
  prevBtn.addEventListener("click", () => {
    if (currentPage > 1) {
      window.reportPageState.currentPage--;
      applyFilterAndSearch();
    }
  });
  paginationDiv.appendChild(prevBtn);
  
  const maxButtons = 5;
  let startPage = Math.max(1, currentPage - Math.floor(maxButtons / 2));
  let endPage = Math.min(totalPages, startPage + maxButtons - 1);
  
  if (endPage - startPage + 1 < maxButtons) {
    startPage = Math.max(1, endPage - maxButtons + 1);
  }
  
  if (startPage > 1) {
    const firstBtn = document.createElement("button");
    firstBtn.textContent = "1";
    firstBtn.addEventListener("click", () => {
      window.reportPageState.currentPage = 1;
      applyFilterAndSearch();
    });
    paginationDiv.appendChild(firstBtn);
    
    if (startPage > 2) {
      const ellipsis = document.createElement("span");
      ellipsis.textContent = "...";
      ellipsis.style.padding = "0 4px";
      paginationDiv.appendChild(ellipsis);
    }
  }
  
  for (let i = startPage; i <= endPage; i++) {
    const pageBtn = document.createElement("button");
    pageBtn.textContent = i;
    if (i === currentPage) {
      pageBtn.disabled = true;
      pageBtn.style.backgroundColor = "var(--primary)";
      pageBtn.style.color = "white";
    } else {
      pageBtn.addEventListener("click", () => {
        window.reportPageState.currentPage = i;
        applyFilterAndSearch();
      });
    }
    paginationDiv.appendChild(pageBtn);
  }
  
  if (endPage < totalPages) {
    if (endPage < totalPages - 1) {
      const ellipsis = document.createElement("span");
      ellipsis.textContent = "...";
      ellipsis.style.padding = "0 4px";
      paginationDiv.appendChild(ellipsis);
    }
    const lastBtn = document.createElement("button");
    lastBtn.textContent = totalPages;
    lastBtn.addEventListener("click", () => {
      window.reportPageState.currentPage = totalPages;
      applyFilterAndSearch();
    });
    paginationDiv.appendChild(lastBtn);
  }
  
  const nextBtn = document.createElement("button");
  nextBtn.textContent = "Siguiente »";
  nextBtn.disabled = currentPage >= totalPages;
  nextBtn.addEventListener("click", () => {
    if (currentPage < totalPages) {
      window.reportPageState.currentPage++;
      applyFilterAndSearch();
    }
  });
  paginationDiv.appendChild(nextBtn);
  
  const pageInfo = document.createElement("span");
  pageInfo.className = "page-info";
  pageInfo.textContent = `Página ${currentPage} de ${totalPages} — ${totalItems} productos`;
  paginationDiv.appendChild(pageInfo);
  
  const tableContainer = document.querySelector("#resultTable").parentNode;
  tableContainer.appendChild(paginationDiv);
}

function resetReportPagination() {
  window.reportPageState.currentPage = 1;
}

function sortTable(columnKey) {
  // Manejo especial para Inventario: alternar entre mostrar primero mayores y mostrar primero ceros
  if (columnKey === 'Inventario') {
    window.sortState.inventarioDesc = !window.sortState.inventarioDesc;
    window.sortState.column = 'Inventario';
    window.sortState.user = true;
    window.sortState.direction = window.sortState.inventarioDesc ? 'desc' : 'asc';
  } else {
    if (window.sortState.column === columnKey) {
      window.sortState.direction = window.sortState.direction === 'desc' ? 'asc' : 'desc';
    } else {
      window.sortState.column = columnKey;
      window.sortState.direction = 'desc';
    }
    window.sortState.user = true;
  }
  window.sortState.filter = String(state.activeFilter || "todos").toLowerCase();
  resetReportPagination();
  applyFilterAndSearch();
}

function showMinMaxInfo(sku) {
  const product = state.rows.find(r => r.SKU === sku);
  if (product) {
    const minVal = product.Minimo && product.Minimo !== "" ? product.Minimo : "No definido";
    const maxVal = product.Maximo && product.Maximo !== "" ? product.Maximo : "No definido";
    const precio = product.CostoUnitario ? `$${product.CostoUnitario}` : "No definido";
    
    mostrarNotificacion(
      `${product.SKU}\n${product.Producto}\nMínimo: ${minVal}\nMáximo: ${maxVal}\nPrecio: ${precio}\nInventario: ${product.Inventario}`,
      false
    );
  }
}

function handlePedidoSugeridoChange(event) {
  const input = event.target;
  const sku = input.getAttribute('data-sku');
  if (!sku) return;

  const row = state.rows.find(r => r.SKU === sku);
  if (!row) return;

  const cantidadVacia = input.value.trim() === "";
  if (cantidadVacia) {
    row.PedidoSugerido = "";
    row.CostoTotal = "";
    row.Estado = "PEDIR";
  } else {
    const value = Math.max(0, parseInt(input.value, 10) || 0);
    row.PedidoSugerido = value;
    if (row.TransferenciasEntrantes?.length && row._pedidoOriginalTraslado !== undefined) {
      const cantidadTrasladada = row.TransferenciasEntrantes.reduce(
        (total, transferencia) => total + (Number(transferencia.cantidad) || 0),
        0
      );
      row._pedidoOriginalTraslado = value + cantidadTrasladada;
    }
    row.CostoTotal = (row.CostoUnitario && row.CostoUnitario !== null && row.CostoUnitario > 0) ? value * row.CostoUnitario : "";

    if (value > 0) {
      row.Estado = 'PEDIR';
    } else if (row.Exceso > 0) {
      row.Estado = 'EXCESO';
    } else if (row.Minimo !== '' || row.Maximo !== '') {
      row.Estado = 'OK';
    } else {
      row.Estado = 'SIN REGLAS';
    }
  }

  updateMetrics(state.rows);
  recalcularTotalPorFiltroInventario();
}

function handlePedidoSugeridoCommit(event) {
  if (event.target.value.trim() === "") {
    const sku = event.target.getAttribute("data-sku");
    const row = state.rows.find(item => item.SKU === sku);
    const producto = row?.Producto || "Nombre no disponible";
    mostrarNotificacion(`Debes colocar una cantidad para este producto:\n\n${sku || "SKU no disponible"} - ${producto}`, true);
    return;
  }
  applyFilterAndSearch();
}

function addStockProductToPedido(sku) {
  const keepStockProductFilter = state.activeFilter === "stockProducts" && window.stockProductFilter.active;
  let row = state.rows.find(item => normalizeSku(item.SKU) === normalizeSku(sku));
  const quantityInput = Array.from(document.querySelectorAll(".pedido-sugerido-input"))
    .find(input => normalizeSku(input.getAttribute("data-sku")) === normalizeSku(sku));
  const cantidad = Number.parseInt(quantityInput?.value, 10);

  if (!row || !Number.isInteger(cantidad) || cantidad < 1) {
    if (!row) row = getStockProductFilterRows().find(item => normalizeSku(item.SKU) === normalizeSku(sku));
  }

  if (!row || !Number.isInteger(cantidad) || cantidad < 1) {
    mostrarNotificacion("Ingresa una cantidad mayor que cero para enviar el producto al pedido.", true);
    quantityInput?.focus();
    return;
  }

  if (!state.rows.includes(row)) state.rows.push(row);
  row._manual = true;
  if (state.selectedProveedor) {
    row.Proveedor = state.selectedProveedor;
    row.Proveedores = [
      ...getProveedoresDelRow(row).filter(proveedor =>
        norm(proveedor) !== norm(state.selectedProveedor)
      ),
      state.selectedProveedor
    ];
  }
  if (state.excludedSKUs?.length) {
    state.excludedSKUs = state.excludedSKUs.filter(item => normalizeSku(item) !== normalizeSku(sku));
  }

  handlePedidoSugeridoChange({ target: quantityInput });
  if (!keepStockProductFilter) {
    state.activeFilter = "pedido";
    window.stockProductFilter.active = false;
    document.querySelectorAll(".filter-chip").forEach(chip => {
      chip.classList.toggle("active", chip.getAttribute("data-filter") === "pedido");
    });
  }
  resetReportPagination();
  applyFilterAndSearch();
  if (typeof updateExportButtonState === "function") updateExportButtonState();
  mostrarNotificacion(`${row.Producto || sku} agregado al pedido (${cantidad}).`, false);
}

// ============================================================
// SECCIÓN 2: FILTROS Y BÚSQUEDA (VERSIÓN CORREGIDA - CON PAGINACIÓN FUNCIONAL)
// ============================================================

function applyFilterAndSearch() {
  const searchTerm = norm(document.getElementById("searchInput")?.value || "");
  const presFilter = document.getElementById("filterPresentation")?.value || "all";
  
  const currentFilter = String(state.activeFilter || "todos").toLowerCase();
  let filtered = currentFilter === "stockproducts" && window.stockProductFilter.active
    ? getStockProductFilterRows()
    : [...state.rows];

  if ((currentFilter === "pedido" || currentFilter === "pedir" || currentFilter === "stockproducts") && window.sortState.filter !== currentFilter) {
    window.sortState.column = null;
    window.sortState.direction = "asc";
    window.sortState.user = false;
    window.sortState.inventarioDesc = false;
  }
  window.sortState.filter = currentFilter;

  console.log("🔍 Aplicando filtro:", currentFilter);
  console.log("📊 Total rows ANTES de filtrar:", filtered.length);
  console.log("📊 Productos con PedidoSugerido > 0:", filtered.filter(r => r.PedidoSugerido > 0).length);
  try {
    const withRule = filtered.filter(r => (r.Minimo !== '' && r.Minimo !== undefined) || (r.Maximo !== '' && r.Maximo !== undefined)).length;
    console.log(`🐞 Debug UI - rows with Min/Max present: ${withRule}`);
    const sampleRules = filtered.filter(r => (r.Minimo !== '' || r.Maximo !== '')).slice(0,20).map(r => r.SKU).join(', ');
    if (sampleRules) console.log(`🐞 Debug UI - sample SKUs with Min/Max: ${sampleRules}`);
  } catch(e) { console.warn('🐞 Debug UI logging failed', e); }

  filtered = getRowsBySelectedProveedor(filtered);

  if (currentFilter === "stockproducts" && window.stockProductFilter.active) {
    const families = window.stockProductFilter.families;
    const presentations = window.stockProductFilter.presentations;
    filtered = filtered.filter(row => {
      const sku = String(row.SKU || "").toUpperCase().replace(/\s+/g, "");
      const matchesFamily = families.some(family => matchesStockProductFamily(row, family));
      const matchesPresentation = presentations.length === 0 || presentations.some(value => sku.endsWith(value.toUpperCase()));
      return matchesFamily && matchesPresentation;
    });
  } else if (currentFilter === "pedido" || currentFilter === "pedir") {
    // ==================== FILTRO DE PEDIDO (NUEVA LÓGICA) ====================
    filtered = filtered.filter(r => {
      const pedidoSugerido = r.PedidoSugerido === null || r.PedidoSugerido === undefined || r.PedidoSugerido === ""
        ? null
        : Number(r.PedidoSugerido);
      if (!Number.isFinite(pedidoSugerido) || pedidoSugerido <= 0) return false;

      const inventario = r.Inventario;
      const estaEnMinimo = isProductoEnMinimo(r);

      if (window.inventoryPedidoFilter.includeZero && !window.inventoryPedidoFilter.includeAtMin) {
        return inventario === 0;
      }
      if (!window.inventoryPedidoFilter.includeZero && window.inventoryPedidoFilter.includeAtMin) {
        return estaEnMinimo;
      }
      return true;
    });

  } else if (currentFilter === "exceso") {
    filtered = filtered.filter(r => {
      const hasMaxRule = (r.Maximo !== "" && r.Maximo !== undefined && r.Maximo !== null);
      return hasMaxRule && r.Exceso > 0;
    });
  } else if (currentFilter === "ok") {
    filtered = filtered.filter(r => r.Estado === "OK");
  } else if (currentFilter === "zero") {
    filtered = filtered.filter(r => r.Inventario === 0);
  }

  if (searchTerm) {
    filtered = filtered.filter(r => norm(r.SKU).includes(searchTerm) || norm(r.Producto).includes(searchTerm));
  }

  if (presFilter !== "all" && currentFilter !== "stockproducts") {
    filtered = filtered.filter(r => {
      const skuLower = String(r.SKU || "").toLowerCase().trim();
      if (presFilter === "gal") return skuLower.endsWith("-1");
      if (presFilter === "cub") return skuLower.endsWith("-5");
      if (presFilter === "1/4") return skuLower.endsWith("-1/4");
      if (presFilter === "bot") return skuLower.endsWith("-bot");
      return true;
    });
  }

  const isInventoryOrderedFilter = currentFilter === "pedido" || currentFilter === "pedir" || currentFilter === "stockproducts";
  const hasManualSort = window.sortState.user && window.sortState.column && window.sortState.filter === currentFilter;
  if (isInventoryOrderedFilter && (!hasManualSort || window.sortState.column === "Inventario")) {
    const descending = hasManualSort && window.sortState.column === "Inventario" && window.sortState.inventarioDesc;
    filtered.sort((a, b) => {
      const difference = (Number(a.Inventario) || 0) - (Number(b.Inventario) || 0);
      return (descending ? -difference : difference) || String(a.SKU || "").localeCompare(String(b.SKU || ""));
    });
  }

  console.log("📊 Total rows DESPUÉS de filtrar y ordenar:", filtered.length);
  
  state.filtered = filtered;
  
  // NO resetear la paginación aquí - se resetea desde los eventos
  renderTableDynamic(filtered, currentFilter);

  const filterInfo = document.getElementById("filterInfo");
  if (filterInfo) {
    let filterText = "";
    if (currentFilter === "stockproducts") filterText = `📦 Existencias por línea (${filtered.length} producto${filtered.length === 1 ? "" : "s"})`;
    else if (currentFilter === "all" || currentFilter === "todos") filterText = "Mostrando todos los productos";
    else if (currentFilter === "pedido" || currentFilter === "pedir") {
      let tipoFiltro = "";
      if (window.inventoryPedidoFilter.includeZero && !window.inventoryPedidoFilter.includeAtMin) {
        tipoFiltro = " (solo stock = 0)";
      } else if (!window.inventoryPedidoFilter.includeZero && window.inventoryPedidoFilter.includeAtMin) {
        tipoFiltro = " (solo stock en mínimo)";
      } else if (window.inventoryPedidoFilter.includeZero && window.inventoryPedidoFilter.includeAtMin) {
        tipoFiltro = " (todos los faltantes al máximo)";
      } else {
        tipoFiltro = " (todos)";
      }
      filterText = `📦 Productos con pedido${tipoFiltro} (${filtered.length} de ${state.rows.length})`;
    }
    else if (currentFilter === "exceso") filterText = `⚠️ Productos en exceso (${filtered.length} de ${state.rows.length})`;
    else if (currentFilter === "ok") filterText = `✅ Productos dentro del rango (${filtered.length} de ${state.rows.length})`;
    else if (currentFilter === "zero") filterText = `🔴 Productos sin stock (${filtered.length} de ${state.rows.length})`;
    filterInfo.textContent = filterText;
  }

  const activeInventory = state.inventariosPorSucursal?.[state.inventoryOrigin];
  if (activeInventory) {
    activeInventory.rows = state.rows.map(row => ({ ...row }));
    activeInventory.excludedSKUs = [...(state.excludedSKUs || [])];
    if (!state.cargandoInventarios) {
      if (typeof renderProveedorSelector === "function") renderProveedorSelector();
      if (typeof renderReplenishmentDashboard === "function") renderReplenishmentDashboard();
    }
  }
}

// ============================================================
// SECCIÓN 3: MODAL PARA AGREGAR PRODUCTO (VERSIÓN CORREGIDA)
// ============================================================

let selectedProductForOrder = null;
let manualProductSearchIndex = null;
const MANUAL_SEARCH_RESULTS_LIMIT = 100;

async function asegurarAdminRulesCargado() {
  if (state.adminRules && Object.keys(state.adminRules).length > 0) {
    console.log("✅ adminRules ya cargado:", Object.keys(state.adminRules).length);
    return true;
  }
  
  console.log("🔄 adminRules vacío, intentando cargar...");
  
  if (typeof loadRules === "function") {
    try {
      await loadRules();
    } catch(e) {
      console.error("Error cargando rules:", e);
    }
  }
  
  const savedSinReglas = localStorage.getItem('tecnobahia_skus_sin_reglas');
  if (savedSinReglas) {
    try {
      const skusSinReglas = JSON.parse(savedSinReglas);
      if (!state.adminRules) state.adminRules = {};
      Object.assign(state.adminRules, skusSinReglas);
    } catch(e) {}
  }
  
  return Object.keys(state.adminRules || {}).length > 0;
}

function openAddProductModal() {
  const modal = document.getElementById("modalAddProduct");
  const searchInput = document.getElementById("searchProductInput");
  const resultsDiv = document.getElementById("searchResults");
  const cantidadInput = document.getElementById("manualPedidoCantidad");
  const confirmBtn = document.getElementById("btnConfirmAddProduct");
  
  if (!modal) return;
  
  manualProductSearchIndex = null;
  if (searchInput) searchInput.value = "";
  if (resultsDiv) {
    resultsDiv.innerHTML = '<div style="padding: 20px; text-align: center;">🔄 Cargando productos...</div>';
    resultsDiv.style.display = "block";
  }
  if (cantidadInput) cantidadInput.value = "1";
  selectedProductForOrder = null;
  if (confirmBtn) confirmBtn.disabled = true;
  
  modal.style.display = "flex";
  
  asegurarAdminRulesCargado().then(() => {
    const allResults = searchProductsInListaCompleta("");
    renderSearchResults(allResults);
    searchInput?.focus();
  });
}

function closeAddProductModal() {
  const modal = document.getElementById("modalAddProduct");
  if (modal) modal.style.display = "none";
  selectedProductForOrder = null;
}

function searchProductsInListaCompleta(searchTerm) {
  const term = searchTerm ? searchTerm.toLowerCase().trim() : "";
  if (!manualProductSearchIndex) {
    const resultsMap = new Map();
    const rowBySku = new Map((state.rows || []).map(row => [normalizeSku(row.SKU), row]));
    const rawInventoryBySku = new Map();

    if (state.rawJson && state.columnMap) {
      const map = state.columnMap;
      state.rawJson.forEach(rawRow => {
        const rawSku = rawRow && rawRow[map.SKU];
        if (rawSku === undefined || rawSku === null || rawSku === "") return;
        const skuKey = normalizeSku(rawSku);
        if (!skuKey) return;
        const rawInventory = rawRow[map.Inventario];
        let inventory = 0;
        if (rawInventory !== undefined && rawInventory !== null && rawInventory !== "") {
          const numericValue = toNum(String(rawInventory).trim());
          if (!isNaN(numericValue)) inventory = Math.max(0, numericValue);
        }
        rawInventoryBySku.set(skuKey, (rawInventoryBySku.get(skuKey) || 0) + inventory);
      });
    }

    Object.keys(state.adminRules || {}).forEach(sku => {
      const skuKey = normalizeSku(sku);
      const row = rowBySku.get(skuKey);
      let inventory = null;
      if (row && row.Inventario !== undefined && row.Inventario !== null) {
        inventory = Number(row.Inventario);
      } else if (rawInventoryBySku.has(skuKey)) {
        inventory = rawInventoryBySku.get(skuKey);
      }
      resultsMap.set(skuKey, {
        SKU: sku,
        Producto: state.adminRules[sku].producto || sku,
        Precio: (state.preciosLookup && state.preciosLookup[sku]) ? state.preciosLookup[sku] : 0,
        Inventario: inventory,
        source: "reglas"
      });
    });

    (state.rows || []).forEach(row => {
      const skuKey = normalizeSku(row.SKU);
      if (!skuKey || resultsMap.has(skuKey)) return;
      resultsMap.set(skuKey, {
        SKU: row.SKU,
        Producto: row.Producto || row.SKU,
        Precio: row.CostoUnitario || 0,
        Inventario: row.Inventario !== undefined && row.Inventario !== null ? Number(row.Inventario) : null,
        source: "inventario"
      });
    });

    manualProductSearchIndex = Array.from(resultsMap.values()).sort((a, b) => a.SKU.localeCompare(b.SKU));
  }

  return manualProductSearchIndex.filter(item =>
    !term || item.SKU.toLowerCase().includes(term) || item.Producto.toLowerCase().includes(term)
  );
}

function renderSearchResults(results) {
  const resultsDiv = document.getElementById("searchResults");
  if (!resultsDiv) return;
  
  if (!results.length) {
    resultsDiv.innerHTML = '<div style="padding: 20px; text-align: center;">No se encontraron productos</div>';
    resultsDiv.style.display = "block";
    return;
  }
  
  const visibleResults = results.slice(0, MANUAL_SEARCH_RESULTS_LIMIT);
  resultsDiv.innerHTML = visibleResults.map(item => {
    const precioMostrar = item.Precio > 0 ? `$${fmt(item.Precio)}` : '<span style="color: var(--warning);">Sin precio</span>';
    const sourceIcon = item.source === "precios" ? "💰" : (item.source === "reglas" ? "📋" : "📦");

    let inventarioMostrar;
    if (item.Inventario === null || item.Inventario === undefined) {
      inventarioMostrar = '<span style="color: var(--muted);">Sin inventario</span>';
    } else if (item.Inventario === 0) {
      inventarioMostrar = '<span style="color: var(--danger); font-weight: bold;">0 en existencia</span>';
    } else {
      inventarioMostrar = `<span style="color: var(--ok); font-weight: bold;">${fmt(item.Inventario)} en existencia</span>`;
    }

    return `
      <div class="search-result-item" data-sku="${escapeHtml(item.SKU)}" data-name="${escapeHtml(item.Producto)}" data-price="${item.Precio}">
        <div class="search-result-sku"><strong>${escapeHtml(item.SKU)}</strong> <span style="font-size: 10px;">${sourceIcon}</span></div>
        <div class="search-result-name">${escapeHtml(item.Producto)}</div>
        <div class="search-result-price" style="display:flex; justify-content:space-between; gap:8px; align-items:center;">
          <span>${precioMostrar}</span>
          <span style="font-size: 11px;">${inventarioMostrar}</span>
        </div>
      </div>
    `;
  }).join('') + (results.length > visibleResults.length
    ? `<div style="padding: 10px; text-align: center; color: var(--muted);">Mostrando ${visibleResults.length} de ${results.length}; afina la búsqueda para ver más.</div>`
    : "");
  
  resultsDiv.querySelectorAll('.search-result-item').forEach(el => {
    el.addEventListener('click', () => {
      resultsDiv.querySelectorAll('.search-result-item').forEach(r => r.classList.remove('selected'));
      el.classList.add('selected');
      
      selectedProductForOrder = {
        SKU: el.getAttribute('data-sku'),
        Producto: el.getAttribute('data-name'),
        CostoUnitario: parseFloat(el.getAttribute('data-price')) || 0
      };
      
      const confirmBtn = document.getElementById("btnConfirmAddProduct");
      if (confirmBtn) confirmBtn.disabled = false;
    });
  });
  
  resultsDiv.style.display = "block";
}

// FUNCIÓN CORREGIDA - AHORA SÍ AGREGA LOS PRODUCTOS CON PRECIO Y FORZA INVENTARIO A 0
async function addProductToPedido() {
  const keepStockProductFilter = state.activeFilter === "stockProducts" && window.stockProductFilter.active;
  if (!selectedProductForOrder) {
    setStatus("Selecciona un producto primero.", true);
    return;
  }
  
  const cantidadInput = document.getElementById("manualPedidoCantidad");
  const cantidad = parseInt(cantidadInput?.value, 10);
  if (isNaN(cantidad) || cantidad < 1) {
    setStatus("Ingresa una cantidad válida (mínimo 1).", true);
    return;
  }
  
  const sku = selectedProductForOrder.SKU;
  let precio = selectedProductForOrder.CostoUnitario;
  const producto = selectedProductForOrder.Producto;
  
  // SI EL PRECIO ES 0 O NULO, PEDIR AL USUARIO QUE INGRESE UN PRECIO
  if (!precio || precio === 0) {
    const precioIngresado = await solicitarEntrada(`El producto "${sku}" no tiene precio definido.\nIngresa el precio unitario SIN IVA:`);
    if (precioIngresado === null) {
      setStatus("Operación cancelada", true);
      return;
    }
    precio = parseFloat(precioIngresado);
    if (isNaN(precio) || precio <= 0) {
      setStatus("Precio inválido. Debe ser un número mayor a 0.", true);
      return;
    }
  }
  
  console.log("📦 Agregando producto manual:", { sku, precio, producto, cantidad });
  
  // 1. Agregar a listaCompleta con el precio
  if (!state.listaCompleta) state.listaCompleta = [];
  const existingInLista = state.listaCompleta.find(item => item.CODIGO === sku);
  if (!existingInLista) {
    state.listaCompleta.push({
      CODIGO: sku,
      DESCRIPCION: producto,
      PRECIO_SIN_IVA: precio
    });
    if (!state.preciosLookup) state.preciosLookup = {};
    state.preciosLookup[sku] = precio;
    if (typeof saveListaCompleta === "function") saveListaCompleta();
  } else {
    existingInLista.PRECIO_SIN_IVA = precio;
    state.preciosLookup[sku] = precio;
    if (typeof saveListaCompleta === "function") saveListaCompleta();
  }
  
  // 2. Agregar a adminRules
  if (!state.adminRules) state.adminRules = {};
  if (!state.adminRules[sku]) {
    state.adminRules[sku] = {
      minimo: 0,
      maximo: cantidad,
      producto: producto
    };
    if (typeof persistRules === "function") persistRules();
  } else {
    if (!state.adminRules[sku].producto) state.adminRules[sku].producto = producto;
    if (cantidad > state.adminRules[sku].maximo) {
      state.adminRules[sku].maximo = cantidad;
    }
    if (typeof persistRules === "function") persistRules();
  }
  
  // 3. Agregar o actualizar en state.rows MANUALMENTE
  if (!state.rows) state.rows = [];

  // Si este SKU había sido purgado (eliminado) antes, se está agregando de
  // nuevo a propósito: sacarlo de la lista de excluidos para que no vuelva
  // a desaparecer en el próximo recalculateRows().
  if (state.excludedSKUs && state.excludedSKUs.length) {
    state.excludedSKUs = state.excludedSKUs.filter(s => normalizeSku(s) !== normalizeSku(sku));
  }

  const skuKey = normalizeSku(sku);
  const existingRow = state.rows.find(r => normalizeSku(r.SKU) === skuKey);

  // Buscar el inventario REAL en el archivo de inventario cargado. Cubre tanto
  // un SKU que nunca estuvo en la tabla como uno que se quitó por error y se
  // vuelve a agregar: en ambos casos debe tomar la existencia real, no 0.
  const inventarioDesdeArchivo = (typeof buscarInventarioRealPorSku === "function")
    ? buscarInventarioRealPorSku(sku)
    : null;
  // Se usa solo para elegir el valor de Inventario (0 si de verdad no existe
  // en el archivo). El indicador "Agregado manual" de la tabla se marca
  // SIEMPRE que el producto se añade por este modal, tenga o no inventario
  // real, ya que engine.js ya no le fuerza el inventario a 0 por estar
  // marcado como manual.

  if (existingRow) {
    if (state.selectedProveedor) {
      existingRow.Proveedor = state.selectedProveedor;
      existingRow.Proveedores = [
        ...getProveedoresDelRow(existingRow).filter(proveedor =>
          norm(proveedor) !== norm(state.selectedProveedor)
        ),
        state.selectedProveedor
      ];
    }
    const inventarioReal = inventarioDesdeArchivo !== null
      ? inventarioDesdeArchivo
      : (existingRow.Inventario !== undefined && existingRow.Inventario !== null && existingRow.Inventario !== ""
          ? Number(existingRow.Inventario)
          : 0);

    existingRow.PedidoSugerido = cantidad;
    existingRow.CostoTotal = precio * cantidad;
    existingRow.Estado = "PEDIR";
    existingRow.CostoUnitario = precio;
    existingRow.Inventario = inventarioReal;
    existingRow.Minimo = state.adminRules[sku]?.minimo ?? existingRow.Minimo ?? 0;
    existingRow.Maximo = state.adminRules[sku]?.maximo ?? existingRow.Maximo ?? cantidad;
    if (!existingRow.Producto || existingRow.Producto === "Sin nombre") {
      existingRow.Producto = producto;
    }
    existingRow.SKU = sku.toUpperCase();
    existingRow._manual = true;
    console.log("✏️ Producto actualizado conservando inventario real:", existingRow);
  } else {
    // AGREGAR NUEVO - usa el inventario real del archivo si el SKU existe ahí;
    // solo cae a 0 si de verdad no aparece en el inventario cargado.
    const newRow = {
      SKU: sku.toUpperCase(),
      Producto: producto,
      Inventario: inventarioDesdeArchivo !== null ? inventarioDesdeArchivo : 0,
      Proveedor: state.selectedProveedor || "",
      Proveedores: state.selectedProveedor ? [state.selectedProveedor] : [],
      CostoUnitario: precio,
      Minimo: state.adminRules[sku]?.minimo ?? 0,
      Maximo: state.adminRules[sku]?.maximo ?? cantidad,
      ConsumoMensual: 0,
      PedidoSugerido: cantidad,
      CostoTotal: precio * cantidad,
      Exceso: 0,
      Estado: "PEDIR",
      _manual: true // Siempre marcado: se agregó por el modal de "Agregar producto"
    };
    state.rows.push(newRow);
    console.log(inventarioDesdeArchivo !== null
      ? "➕ Producto re-agregado con inventario real tomado del archivo:"
      : "➕ Nuevo producto agregado (no existe en inventario cargado, inventario=0):", newRow);
  }
  
  console.log("📊 Total products en state.rows:", state.rows.length);
  console.log("📊 Productos con PedidoSugerido > 0:", state.rows.filter(r => r.PedidoSugerido > 0).length);
  
  // 4. NO LLAMAR A recalculateRows() - SOLO ACTUALIZAR LA TABLA
  
  // 5. Mantener el filtro de familia al agregar; en los demás casos mostrar pedido.
  if (!keepStockProductFilter) {
    state.activeFilter = "pedido";
    window.stockProductFilter.active = false;
    const chips = document.querySelectorAll(".filter-chip");
    chips.forEach(chip => {
      if (chip.getAttribute("data-filter") === "pedido") {
        chip.classList.add("active");
      } else {
        chip.classList.remove("active");
      }
    });
  }
  
  // 6. Resetear paginación
  resetReportPagination();
  
  // 7. Actualizar métricas
  if (typeof updateMetrics === "function") updateMetrics(state.rows);
  
  // 8. Recalcular total
  recalcularTotalPorFiltroInventario();
  
  // 9. APLICAR FILTROS DIRECTAMENTE
  applyFilterAndSearch();
  
  // 10. Mantener abierto el modal para permitir agregar más productos
  manualProductSearchIndex = null;
  selectedProductForOrder = null;
  document.querySelectorAll("#searchResults .search-result-item.selected").forEach(item => item.classList.remove("selected"));
  const confirmBtn = document.getElementById("btnConfirmAddProduct");
  if (confirmBtn) confirmBtn.disabled = true;
  const cantidadInputReset = document.getElementById("manualPedidoCantidad");
  if (cantidadInputReset) cantidadInputReset.value = "1";
  document.getElementById("searchProductInput")?.focus();
  
  // 11. Actualizar botón de exportación
  if (typeof updateExportButtonState === "function") updateExportButtonState();
  
  setStatus(`✅ Producto agregado al pedido: ${sku} - ${cantidad} unidades a $${precio} c/u`, false);
  mostrarNotificacion(`✅ "${producto}" agregado al pedido (${cantidad} unidades a $${precio})`, false);
}

function initManualProductModal() {
  const addBtn = document.getElementById("btnAddProductToOrder");
  const closeBtn = document.getElementById("btnCloseModal");
  const confirmBtn = document.getElementById("btnConfirmAddProduct");
  const searchInput = document.getElementById("searchProductInput");
  const modal = document.getElementById("modalAddProduct");
  
  if (!addBtn) {
    console.warn("⚠️ Botón btnAddProductToOrder no encontrado");
    return;
  }
  
  addBtn.addEventListener("click", openAddProductModal);
  if (closeBtn) closeBtn.addEventListener("click", closeAddProductModal);
  if (confirmBtn) confirmBtn.addEventListener("click", addProductToPedido);
  
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      const results = searchProductsInListaCompleta(e.target.value);
      renderSearchResults(results);
    });
  }
  
  if (modal) {
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeAddProductModal();
    });
  }
  
  const cantidadInput = document.getElementById("manualPedidoCantidad");
  if (cantidadInput) {
    cantidadInput.addEventListener("keypress", (e) => {
      if (e.key === "Enter" && confirmBtn && !confirmBtn.disabled) addProductToPedido();
    });
  }
}

// ============================================================
// SECCIÓN 4: ADMINISTRACIÓN (CON PRODUCTO EDITABLE)
// ============================================================

function renderAdminTable(data) {
  const tbody = document.querySelector("#adminTable tbody");
  if (!tbody) return;
  tbody.innerHTML = "";
  
  if (data.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:40px;">No hay SKUs registrados</td></tr>';
    return;
  }
  
  data.forEach(r => {
    const tr = document.createElement("tr");
    const nombreProducto = r.Producto && r.Producto !== "" ? r.Producto : "Sin nombre";
    
    const confirmado = getConfirmacionStatus(r.SKU);
    const checked = confirmado ? 'checked' : '';
    
    tr.innerHTML = `
      <td>${escapeHtml(r.SKU)}</td>
      <td>
        <input type="text" 
               class="producto-edit-input" 
               data-sku="${escapeHtml(r.SKU)}" 
               value="${escapeHtml(nombreProducto)}"
               style="width:100%; padding:4px 6px; border:1px solid var(--border); border-radius:4px; background:var(--bg-secondary); color:var(--text);"
               placeholder="Ingrese el nombre del producto"
               title="Edita el nombre del producto">
      </td>
      <td><input type="number" min="0" step="1" data-role="min" data-sku="${escapeHtml(r.SKU)}" value="${escapeHtml(r.Minimo)}" style="width:90px;"></td>
      <td><input type="number" min="0" step="1" data-role="max" data-sku="${escapeHtml(r.SKU)}" value="${escapeHtml(r.Maximo)}" style="width:90px;"></td>
      <td style="text-align: center;">
        <input type="checkbox" 
               class="confirm-checkbox" 
               data-sku="${escapeHtml(r.SKU)}" 
               ${checked}
               style="width: 20px; height: 20px; cursor: pointer; accent-color: #22c55e;">
        <span style="font-size: 11px; color: var(--text-secondary); display: block; margin-top: 2px;">
          ${confirmado ? '✅ Confirmado' : '⬜ Pendiente'}
        </span>
      </td>
      <td><button class="btn-secondary" style="background:var(--danger); color:white; padding:4px 8px; cursor:pointer; border:none; border-radius:4px;" data-delete-sku="${escapeHtml(r.SKU)}">🗑</button></td>
    `;
    tbody.appendChild(tr);
  });

  // Event listener para cambios en el nombre del producto
  document.querySelectorAll('.producto-edit-input').forEach(input => {
    input.addEventListener('change', function(e) {
      const sku = this.getAttribute('data-sku');
      const nuevoNombre = sanitizeProductName(this.value);
      this.value = nuevoNombre;
      
      if (!nuevoNombre) {
        mostrarNotificacion("⚠️ El nombre no puede estar vacío", true);
        this.value = state.adminRules[sku]?.producto || sku;
        return;
      }
      
      // Actualizar en adminRules
      if (state.adminRules[sku]) {
        state.adminRules[sku].producto = nuevoNombre;
        console.log(`📝 Nombre actualizado para SKU ${sku}: "${nuevoNombre}"`);
      } else {
        // Si no existe, crear la regla
        state.adminRules[sku] = {
          minimo: "",
          maximo: "",
          producto: nuevoNombre,
          confirmado: false
        };
        console.log(`📝 SKU ${sku} creado con nombre "${nuevoNombre}"`);
      }
      
      // Guardar cambios
      if (typeof persistRules === "function") {
        persistRules();
      }
      
      // Actualizar tabla
      if (typeof applyAdminFilter === "function") {
        applyAdminFilter();
      }
      
      // Recalcular rows para que el nombre se actualice en el reporte
      if (typeof recalculateRows === "function") {
        recalculateRows();
      }
      
      mostrarNotificacion(`✅ Nombre actualizado para "${sku}"`, false);
    });
    
    // Permitir Enter para guardar
    input.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') {
        this.blur();
      }
      if (e.key === 'Escape') {
        this.value = this.defaultValue;
        this.blur();
      }
    });
  });

  // Event listener para checkboxes
  document.querySelectorAll('.confirm-checkbox').forEach(checkbox => {
    checkbox.addEventListener('change', function(e) {
      const sku = this.getAttribute('data-sku');
      if (state.adminRules[sku]) {
        state.adminRules[sku].confirmado = this.checked;
        persistRules();
        
        const parentTd = this.closest('td');
        const statusSpan = parentTd.querySelector('span');
        if (statusSpan) {
          statusSpan.textContent = this.checked ? '✅ Confirmado' : '⬜ Pendiente';
        }
        
        console.log(`📌 SKU ${sku}: ${this.checked ? 'CONFIRMADO' : 'SIN CONFIRMAR'}`);
      }
    });
  });

  // Event listener para botones de eliminar
  document.querySelectorAll('[data-delete-sku]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const sku = btn.getAttribute('data-delete-sku');
      await deleteAdminSku(sku);
    });
  });
}

function renderAdminPagination(currentPage, totalPages, totalItems) {
  const paginationEl = document.getElementById('adminPagination');
  if (!paginationEl) return;
  paginationEl.innerHTML = '';
  
  if (totalPages <= 1) {
    paginationEl.textContent = totalItems ? `Página ${currentPage} de ${totalPages} — ${totalItems} SKUs` : '';
    return;
  }

  const prevBtn = document.createElement('button');
  prevBtn.textContent = '« Anterior';
  prevBtn.disabled = currentPage <= 1;
  prevBtn.addEventListener('click', () => {
    state.adminPage = Math.max(1, state.adminPage - 1);
    if (typeof applyAdminFilter === "function") applyAdminFilter();
  });

  const nextBtn = document.createElement('button');
  nextBtn.textContent = 'Siguiente »';
  nextBtn.disabled = currentPage >= totalPages;
  nextBtn.addEventListener('click', () => {
    state.adminPage = Math.min(totalPages, state.adminPage + 1);
    if (typeof applyAdminFilter === "function") applyAdminFilter();
  });

  const pageInfo = document.createElement('span');
  pageInfo.className = 'page-info';
  pageInfo.textContent = `Página ${currentPage} de ${totalPages} — ${totalItems} SKUs`;

  function createPageButton(page) {
    const btn = document.createElement('button');
    btn.textContent = page;
    btn.disabled = page === currentPage;
    if (page !== currentPage) {
      btn.addEventListener('click', () => {
        state.adminPage = page;
        if (typeof applyAdminFilter === "function") applyAdminFilter();
      });
    }
    return btn;
  }

  paginationEl.appendChild(prevBtn);
  if (currentPage > 2) paginationEl.appendChild(createPageButton(1));
  if (currentPage > 3) {
    const ellipsis = document.createElement('span');
    ellipsis.textContent = '...';
    ellipsis.style.padding = '0 6px';
    paginationEl.appendChild(ellipsis);
  }
  for (let page = Math.max(1, currentPage - 1); page <= Math.min(totalPages, currentPage + 1); page++) {
    paginationEl.appendChild(createPageButton(page));
  }
  if (currentPage < totalPages - 2) {
    const ellipsis = document.createElement('span');
    ellipsis.textContent = '...';
    ellipsis.style.padding = '0 6px';
    paginationEl.appendChild(ellipsis);
  }
  if (currentPage < totalPages) paginationEl.appendChild(createPageButton(totalPages));
  paginationEl.appendChild(nextBtn);
  paginationEl.appendChild(pageInfo);
}

// ============================================================
// SECCIÓN 5: INICIALIZACIÓN
// ============================================================

function autoSwitchToPedidoFilter() {
  if (!state.inventoryLoaded) {
    console.log("⏭️ Se omite el cambio automático a PEDIDO porque aún no se cargó un archivo de inventario.");
    if (typeof applyFilterAndSearch === "function") {
      applyFilterAndSearch();
    }
    return;
  }

  if (!state.rows || state.rows.length === 0) {
    mostrarNotificacion("⚠️ Carga primero un archivo de inventario", true);
    return;
  }
  
  const productosConPedido = state.rows.filter(r => r.PedidoSugerido > 0).length;
  
  state.activeFilter = "pedido";
  
  const chips = document.querySelectorAll(".filter-chip");
  chips.forEach(chip => {
    if (chip.getAttribute("data-filter") === "pedido") {
      chip.classList.add("active");
    } else {
      chip.classList.remove("active");
    }
  });
  
  resetReportPagination();
  applyFilterAndSearch();
  recalcularTotalPorFiltroInventario();
  
  if (productosConPedido === 0) {
    mostrarNotificacion("📊 No hay productos que requieran pedido. Usa el botón '+' para agregar manualmente.", true);
  } else {
    mostrarNotificacion(`📊 Filtro cambiado a "PEDIDO". ${productosConPedido} productos requieren pedido.`, false);
  }
}

function initPresentationFilter() {
  const searchInput = document.getElementById("searchInput");
  if (!searchInput) return;

  let presSelect = document.getElementById("filterPresentation");
  if (!presSelect) {
    presSelect = document.createElement("select");
    presSelect.id = "filterPresentation";
    presSelect.style.cssText = `
      width: auto;
      height: 38px;
      padding: 6px 12px;
      border-radius: 8px;
      vertical-align: middle;
      margin-left: 10px;
      cursor: pointer;
    `;
    
    presSelect.innerHTML = `
      <option value="all">Presentación: Todas</option>
      <option value="gal">Galón (Gal)</option>
      <option value="cub">Cubeta (Cub)</option>
      <option value="1/4">1/4 de Galón (1/4)</option>
      <option value="bot">Botella (Bot)</option>
    `;

    searchInput.parentNode.insertBefore(presSelect, searchInput.nextSibling);
    searchInput.oninput = function() { 
      resetReportPagination();
      applyFilterAndSearch(); 
    };
    presSelect.onchange = function() { 
      resetReportPagination();
      applyFilterAndSearch(); 
    };
  }
  
  function updateSelectStyle() {
    const isDark = document.body.classList.contains('dark');
    if (isDark) {
      presSelect.style.backgroundColor = '#1f2937';
      presSelect.style.color = '#eef2ff';
      presSelect.style.borderColor = '#2d3748';
      presSelect.style.border = '1px solid #2d3748';
    } else {
      presSelect.style.backgroundColor = '#ffffff';
      presSelect.style.color = '#15233b';
      presSelect.style.borderColor = '#d8e0ef';
      presSelect.style.border = '1px solid #d8e0ef';
    }
  }
  
  updateSelectStyle();
  
  const observer = new MutationObserver(function(mutations) {
    mutations.forEach(function(mutation) {
      if (mutation.attributeName === 'class') {
        updateSelectStyle();
      }
    });
  });
  observer.observe(document.body, { attributes: true });
}

// Inicialización
setTimeout(initPresentationFilter, 400);