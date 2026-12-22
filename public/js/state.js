// js/state.js

const state = {
  rows: [],
  filtered: [],
  rawJson: [],
  columnMap: null,
  adminRules: {},
  sucursales: ["Jiquilisco", "Usulután"],
  inventariosPorSucursal: {},
  sucursalDashboard: "all",
  proveedorDashboard: "",
  vistaReabastecimiento: "proveedores",
  cargandoInventarios: false,
  // Reglas de mínimos/máximos separadas por sucursal.
  adminRulesPorSucursal: { "Jiquilisco": {}, "Usulután": {} },
  sucursalActiva: null,
  // Metadata (fecha/nombre de archivo) del último import de reglas, por sucursal
  reglasMeta: { "Jiquilisco": {}, "Usulután": {} },
  // Memoria del último pedido por sucursal (productos, cantidades y fechas)
  pedidoMemoriaPorSucursal: { "Jiquilisco": null, "Usulután": null },
  adminUnlocked: false,
  userRole: null,
  activeFilter: "all",
  adminActiveFilter: "all",
  adminPage: 1,
  adminPageSize: 10,
  listaCompleta: [],
  preciosLookup: {},
  pedidoTemplateBase64: null,
  pedidoTemplateLoaded: false,
  pedidoTemplateName: null,
  inventoryOrigin: null,
  inventoryLoaded: false,
  // SKUs que el usuario eliminó manualmente de la tabla (bulkDeleteSelectedProducts).
  // recalculateRows() los respeta en cada recálculo para que no reaparezcan.
  excludedSKUs: [],
  selectedProveedor: "",
  proveedorOptions: [],
  currentView: "report",
  darkMode: false,
  bulkSelection: {
    selectedSKUs: []
  }
};

window.firebaseReady = window.firebaseReady || new Promise(resolve => { 
  window.__resolveFirebaseReady = resolve; 
});