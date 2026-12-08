// ============================================================
//  SYOAT INVENTORY ERP — Google Apps Script Backend v3.0
//
//  What's new in v3:
//  • RequestId idempotency — duplicate submissions are ignored
//  • editStockCount action added (for Edit button on count cards)
//  • doPost now handles ALL write actions (parity with doGet)
//  • Cleaner error messages for common mistakes
//
//  Deploy: Web App | Execute as: Me | Access: Anyone
// ============================================================

const SHEETS = {
  PRODUCTS:         "Products",
  LOCATIONS:        "Locations",
  STAFF:            "Staff",
  MOV_HEADERS:      "Movement_Headers",
  MOV_LINES:        "Movement_Lines",
  SALES_ORDERS:     "Sales_Orders",
  SALES_LINES:      "Sales_Order_Lines",
  STOCK_COUNTS:     "Stock_Counts",
  FEATURE_SETTINGS: "Feature_Settings",
  CHANGE_LOG:       "Change_Log",
  LISTS:            "Lists",
  APP_LOGINS:       "App_Logins",
  COMBO_BOM:        "Combo_BOM",
  AUDIT_TRAIL:      "Audit_Trail",
  LOGIN_LOG:        "Login_Log",
  SUPPORT_TICKETS:  "Support_Tickets",
  SUPPLIERS:            "Suppliers",
  PURCHASE_ORDERS:       "Purchase_Orders",
  PURCHASE_ORDER_LINES:  "Purchase_Order_Lines",
  FBA_SHIPMENTS:         "FBA_Shipments",
  FBA_SHIPMENT_LINES:    "FBA_Shipment_Lines",
  FBA_LEDGER_SNAPSHOTS:  "FBA_Ledger_Snapshots",
};

// Authentication policy. PIN length remains compatible with the current
// four-digit employee experience; hashes also accept a future move to six
// digits without changing the storage format.
const AUTH_CONFIG = {
  MIN_PIN_LENGTH:          4,
  MAX_PIN_LENGTH:          6,
  MAX_FAILED_ATTEMPTS:     5,
  LOCK_MINUTES:           15,
  SESSION_HOURS:           8,
  SESSION_IDLE_MINUTES:   30,
  SESSION_PROPERTY_PREFIX: "SYOAT_SESSION_",
  SESSION_INDEX_PROPERTY:  "SYOAT_AUTH_SESSION_INDEX",
  ATTEMPT_PROPERTY_PREFIX: "SYOAT_AUTH_ATTEMPT_",
  SAFE_PICKER_CACHE_PREFIX: "SYOAT_SAFE_STAFF_PICKER_",
  SAFE_PICKER_CACHE_SECONDS: 30,
};

const WRITE_CONFIG = {
  LOCK_WAIT_MS:             30000,
  REQUEST_PROPERTY_PREFIX: "SYOAT_WRITE_REQUEST_",
  REQUEST_RETENTION_DAYS:  30,
  MAX_REQUEST_RECORDS:      500,
};

const OPERATIONS_CONFIG = {
  VERSION:               "3.2-phase2-validation-rejection.1",
  ERROR_PROPERTY_PREFIX: "SYOAT_OPERATIONAL_ERROR_",
  ERROR_RETENTION_DAYS:  90,
  MAX_ERROR_RECORDS:     100,
  MAX_FILE_BYTES:        8 * 1024 * 1024,
  FILE_HARDEN_BATCH_SIZE: 20,
};

// Environment-specific Drive folders must be configured in Apps Script
// Properties. Name-based discovery is unsafe because staging and production
// can run under the same Google account and contain identically named folders.
const DRIVE_CONFIG = {
  ROOT_FOLDER_PROPERTY:   "SYOAT_DRIVE_ROOT_FOLDER_ID",
  LEGACY_FOLDER_PROPERTY: "SYOAT_LEGACY_ATTACHMENTS_FOLDER_ID",
};

const ENVIRONMENT_CONFIG = {
  NAME_PROPERTY:          "SYOAT_ENVIRONMENT",
  NOTIFICATION_PROPERTY:  "SYOAT_NOTIFICATION_RECIPIENTS",
};

var CURRENT_CORRELATION_ID = "";
var CURRENT_REQUEST_STARTED_AT = 0;

// Central action policy. Handler-level checks (ownership, maker-checker,
// movement type, state transitions) remain as narrower domain rules; this map
// is the mandatory module/capability gate applied before any business handler.
const ACTION_CAPABILITIES = {
  getProducts:                 "catalog.products.view",
  getLocations:                "inventory.locations.view",
  getStaff:                    "staff.view",
  getMovements:                "inventory.movements.view",
  getStock:                    "inventory.stock.view",
  getInventoryBootstrap:       "inventory.stock.view",
  getSalesOrders:              "orders.fulfilment.view",
  getStockCounts:              "inventory.counts.view",
  getFeatureSettings:          "settings.features.view",
  getLists:                    "settings.lists.view",
  getComboBOM:                 "catalog.combos.view",
  getSupportTickets:           "support.tickets.view",
  getSuppliers:                "purchasing.suppliers.view",
  getPurchaseOrders:           "purchasing.orders.view",
  getFbaShipments:             "amazon.shipments.view",
  getFbaDispatchShipmentOptions: "inventory.movements.create",
  getFbaReceiptShipmentOptions: "inventory.movements.create",
  getFbaLedgerSnapshots:       "amazon.reconciliation.view",
  getHistoricalFbaLinkingDryRun: "amazon.shipments.historicalMigration",
  getHistoricalFbaTransitCleanupDryRun: "amazon.shipments.historicalMigration",
  getOperationalFile:          "inventory.files.view",
  getSystemHealth:             "system.health.view",
  getInventoryBaselineAudit:   "system.health.view",
  createMovement:              "inventory.movements.create",
  approveMovement:             "inventory.movements.approve",
  reverseMovement:             "inventory.movements.reverse",
  editMovement:                "inventory.movements.edit",
  rejectMovement:              "inventory.movements.reject",
  createSalesOrder:            "orders.fulfilment.create",
  dispatchSalesOrder:          "orders.fulfilment.dispatch",
  createStockCount:            "inventory.counts.create",
  approveStockCount:           "inventory.counts.approve",
  rejectStockCount:            "inventory.counts.reject",
  editStockCount:              "inventory.counts.edit",
  logChange:                   "audit.manual.create",
  assembleCombo:               "inventory.combos.assemble",
  createFbaReconciliation:     "amazon.reconciliation.create",
  reviewFbaVariance:           "amazon.reconciliation.review",
  resolveFbaVariance:          "amazon.reconciliation.resolve",
  createSupportTicket:         "support.tickets.create",
  updateSupportTicket:         "support.tickets.update",
  createPurchaseOrder:         "purchasing.orders.create",
  approvePurchaseOrder:        "purchasing.orders.approve",
  rejectPurchaseOrder:         "purchasing.orders.reject",
  closePurchaseOrder:          "purchasing.orders.close",
  createFbaShipment:           "amazon.shipments.create",
  updateFbaShipmentStatus:     "amazon.shipments.update",
  linkMovementToShipment:      "amazon.shipments.linkMovement",
  unlinkMovementFromShipment:  "amazon.shipments.unlinkMovement",
  applyHistoricalFbaShipmentLinks: "amazon.shipments.historicalMigration",
  prepareHistoricalFbaTransitCleanupDrafts: "amazon.shipments.historicalMigration",
};

const COMMON_READ_CAPABILITIES = [
  "catalog.products.view",
  "catalog.combos.view",
  "inventory.locations.view",
  "inventory.movements.view",
  "inventory.stock.view",
  "inventory.counts.view",
  "inventory.files.view",
  "settings.features.view",
  "settings.lists.view",
];

const MOVEMENT_OPERATOR_CAPABILITIES = [
  "inventory.movements.create",
  "inventory.movements.edit",
  "inventory.combos.assemble",
];

const MOVEMENT_MANAGER_CAPABILITIES = [
  ...MOVEMENT_OPERATOR_CAPABILITIES,
  "inventory.movements.approve",
  "inventory.movements.reject",
  "inventory.movements.reverse",
  "inventory.counts.create",
  "inventory.counts.edit",
  "inventory.counts.approve",
  "inventory.counts.reject",
];

const AMAZON_MANAGER_CAPABILITIES = [
  "amazon.shipments.view",
  "amazon.shipments.create",
  "amazon.shipments.update",
  "amazon.shipments.linkMovement",
  "amazon.reconciliation.view",
  "amazon.reconciliation.create",
  "amazon.reconciliation.review",
  "amazon.reconciliation.resolve",
];

const FULFILMENT_CAPABILITIES = [
  "orders.fulfilment.view",
  "orders.fulfilment.create",
  "orders.fulfilment.dispatch",
];

// Server-issued UI/scope capabilities. These are not routed API actions, but
// they let the frontend render navigation and record scope without duplicating
// role lists in the browser.
const UI_CAPABILITIES = [
  "inventory.movements.viewAll",
  "inventory.openingBalance.create",
];

const ROLE_CAPABILITIES = {
  Founder: ["*"],
  "Co-Founder": ["*"],
  Admin: [
    ...COMMON_READ_CAPABILITIES,
    ...MOVEMENT_MANAGER_CAPABILITIES,
    ...AMAZON_MANAGER_CAPABILITIES,
    ...FULFILMENT_CAPABILITIES,
    "staff.view", "audit.manual.create", "inventory.movements.viewAll",
  ],
  Manager: [
    ...COMMON_READ_CAPABILITIES,
    ...MOVEMENT_MANAGER_CAPABILITIES,
    ...AMAZON_MANAGER_CAPABILITIES,
    ...FULFILMENT_CAPABILITIES,
    "audit.manual.create", "inventory.movements.viewAll",
  ],
  "Warehouse Manager": [
    ...COMMON_READ_CAPABILITIES,
    ...MOVEMENT_MANAGER_CAPABILITIES,
    ...AMAZON_MANAGER_CAPABILITIES,
    ...FULFILMENT_CAPABILITIES,
    "purchasing.suppliers.view", "purchasing.orders.view", "purchasing.orders.create", "audit.manual.create", "inventory.movements.viewAll",
  ],
  "Operations Manager": [
    ...COMMON_READ_CAPABILITIES,
    "support.tickets.view", "support.tickets.create", "support.tickets.update", "audit.manual.create", "inventory.movements.viewAll",
  ],
  Warehouse: [
    ...COMMON_READ_CAPABILITIES,
    ...MOVEMENT_OPERATOR_CAPABILITIES,
    ...FULFILMENT_CAPABILITIES,
    "purchasing.suppliers.view", "purchasing.orders.view", "audit.manual.create",
  ],
  "Warehouse Operator": [
    ...COMMON_READ_CAPABILITIES,
    ...MOVEMENT_OPERATOR_CAPABILITIES,
    ...FULFILMENT_CAPABILITIES,
    "purchasing.suppliers.view", "purchasing.orders.view", "audit.manual.create",
  ],
  Accounts: [
    ...COMMON_READ_CAPABILITIES,
    "staff.view", "inventory.counts.create", "inventory.counts.edit", "audit.manual.create", "inventory.movements.viewAll",
  ],
};

// ─────────────────────────────────────────────────────────────
//  ENTRY POINTS
// ─────────────────────────────────────────────────────────────

function doGet(e) {
  CURRENT_REQUEST_STARTED_AT = Date.now();
  CURRENT_CORRELATION_ID = Utilities.getUuid();
  return withRequestSheetReadCache(function () {
    try {
      const action = e.parameter.action;
      if (action === "ping")               return ok({ service: "Syoat ERP", status: "ok", version: OPERATIONS_CONFIG.VERSION, ts: now() });
      if (action === "getAppLogins")       return ok(getAppLogins());
      return err("GET is allowed only for ping and the safe staff picker.");
    } catch (ex) {
      return operationalErrorResponse(ex, "public-get");
    }
  });
}

function doPost(e) {
  let action = "unknown";
  CURRENT_REQUEST_STARTED_AT = Date.now();
  CURRENT_CORRELATION_ID = Utilities.getUuid();
  return withRequestSheetReadCache(function () {
    try {
      const body   = JSON.parse(e.postData.contents);
      const email  = body.email || "";
      action = body.action;
      CURRENT_CORRELATION_ID = /^[A-Za-z0-9._:-]{8,100}$/.test(String(body.requestId || ""))
        ? String(body.requestId)
        : CURRENT_CORRELATION_ID;
      if (action === "login")           return ok(loginWithPin(body));
      if (action === "logout")          return ok(logoutSession(body));
      if (action === "confirmPin")      return ok(confirmSessionPin(body));
      if (action === "verifySession")   return ok(verifySession(body));
      return handleAuthenticatedAction(action, body, email);
    } catch (ex) {
      if (!CURRENT_CORRELATION_ID) CURRENT_CORRELATION_ID = Utilities.getUuid();
      return operationalErrorResponse(ex, action);
    }
  });
}

function capabilitiesForRole(role) {
  const assigned = ROLE_CAPABILITIES[String(role || "")] || [];
  const capabilities = assigned.includes("*")
    ? [...new Set(Object.keys(ACTION_CAPABILITIES).map(action => ACTION_CAPABILITIES[action]).concat(UI_CAPABILITIES))]
    : [...new Set(assigned)];
  // Opening Balance is a migration/setup action reserved to the Founder. The
  // Co-Founder keeps every routed operational capability, but the server does
  // not issue the UI capability for this one high-impact setup action.
  return String(role || "") === "Co-Founder"
    ? capabilities.filter(capability => capability !== "inventory.openingBalance.create")
    : capabilities;
}

function isSupportedRole(role) {
  return Object.prototype.hasOwnProperty.call(ROLE_CAPABILITIES, String(role || ""));
}

function requireCapability(staff, capability) {
  if (!capability) throw new Error("Unknown or unclassified action.");
  const assigned = ROLE_CAPABILITIES[String(staff.Role || "")] || [];
  if (assigned.includes("*") || assigned.includes(capability)) return;
  throw new Error("Forbidden: role '" + staff.Role + "' lacks capability '" + capability + "'.");
}

function handleAuthenticatedAction(action, body, email) {
  const staff = requireSession(body.sessionToken);
  if (email && normaliseEmail(email) !== normaliseEmail(staff.Email)) {
    throw new Error("Unauthorised: session identity mismatch");
  }
  const capability = ACTION_CAPABILITIES[action];
  requireCapability(staff, capability);

  if (action === "getProducts")        return ok(getProducts(body));
  if (action === "getLocations")       return ok(getLocations());
  if (action === "getStaff")           return ok(getStaff(staff.Email));
  if (action === "getMovements")       return ok(getMovements(body, staff));
  if (action === "getStock")           return ok(getStock(body));
  if (action === "getInventoryBootstrap") return ok(getInventoryBootstrap(body, staff));
  if (action === "getSalesOrders")     return ok(getSalesOrders(body));
  if (action === "getStockCounts")     return ok(getStockCounts(body));
  if (action === "getFeatureSettings") return ok(getFeatureSettings(staff.Email));
  if (action === "getLists")           return ok(getLists(body.listName));
  if (action === "getComboBOM")        return ok(getComboBOM(body));
  if (action === "getSupportTickets")  return ok(getSupportTickets(body));
  if (action === "getSuppliers")       return ok(getSuppliers(body));
  if (action === "getPurchaseOrders")  return ok(getPurchaseOrders(body));
  if (action === "getFbaShipments")    return ok(getFbaShipments(body));
  if (action === "getFbaDispatchShipmentOptions") return ok(getFbaDispatchShipmentOptions(staff));
  if (action === "getFbaReceiptShipmentOptions") return ok(getFbaReceiptShipmentOptions(staff));
  if (action === "getFbaLedgerSnapshots") return ok(getFbaLedgerSnapshots(body));
  if (action === "getHistoricalFbaLinkingDryRun") return ok(getHistoricalFbaLinkingDryRun(body, staff));
  if (action === "getHistoricalFbaTransitCleanupDryRun") return ok(getHistoricalFbaTransitCleanupDryRun(body, staff));
  if (action === "getOperationalFile") return ok(getOperationalFile(body, staff));
  if (action === "getSystemHealth")    return ok(getSystemHealth(staff));
  if (action === "getInventoryBaselineAudit") return ok(getInventoryBaselineAudit(staff));

  return handleWrite(action, body, staff);
}

function handleWrite(action, body, staff) {
  requireFields(body, ["requestId"]);
  validateRequestId(body.requestId);
  if (action === "applyHistoricalFbaShipmentLinks") assertHistoricalFbaApplyGate(body, staff);
  if (action === "prepareHistoricalFbaTransitCleanupDrafts") assertHistoricalFbaTransitDraftPreparationGate(body, staff);
  return withBusinessWriteLock(function () {
    return ok(runIdempotentWrite(action, body, staff));
  });
}

function dispatchBusinessWrite(action, body, staff) {
  if (action === "createMovement")     return createMovement(body, staff);
  if (action === "approveMovement")    return approveMovement(body, staff);
  if (action === "reverseMovement")    return reverseMovement(body, staff);
  if (action === "editMovement")       return editMovement(body, staff);
  if (action === "rejectMovement")     return rejectMovement(body, staff);
  if (action === "createSalesOrder")   return createSalesOrder(body, staff);
  if (action === "dispatchSalesOrder") return dispatchSalesOrder(body, staff);
  if (action === "createStockCount")   return createStockCount(body, staff);
  if (action === "approveStockCount")  return approveStockCount(body, staff);
  if (action === "rejectStockCount")   return rejectStockCount(body, staff);
  if (action === "editStockCount")     return editStockCount(body, staff);
  if (action === "logChange")          return logChange(body, staff);
  if (action === "assembleCombo")      return assembleCombo(body, staff);
  if (action === "createFbaReconciliation") return createFbaReconciliation(body, staff);
  if (action === "reviewFbaVariance") return reviewFbaVariance(body, staff);
  if (action === "resolveFbaVariance") return resolveFbaVariance(body, staff);
  if (action === "createSupportTicket") return createSupportTicket(body, staff);
  if (action === "updateSupportTicket") return updateSupportTicket(body, staff);
  if (action === "createPurchaseOrder") return createPurchaseOrder(body, staff);
  if (action === "approvePurchaseOrder") return approvePurchaseOrder(body, staff);
  if (action === "rejectPurchaseOrder")  return rejectPurchaseOrder(body, staff);
  if (action === "closePurchaseOrder")   return closePurchaseOrder(body, staff);
  if (action === "createFbaShipment")       return createFbaShipment(body, staff);
  if (action === "updateFbaShipmentStatus") return updateFbaShipmentStatus(body, staff);
  if (action === "linkMovementToShipment")  return linkMovementToShipment(body, staff);
  if (action === "unlinkMovementFromShipment") return unlinkMovementFromShipment(body, staff);
  if (action === "applyHistoricalFbaShipmentLinks") return applyHistoricalFbaShipmentLinks(body, staff);
  if (action === "prepareHistoricalFbaTransitCleanupDrafts") return prepareHistoricalFbaTransitCleanupDrafts(body, staff);
  throw new Error("Unknown action: " + action);
}

// ─────────────────────────────────────────────────────────────
//  READ HANDLERS
// ─────────────────────────────────────────────────────────────

function getProducts(params) {
  const rows = sheetToObjects(SHEETS.PRODUCTS);
  return (params && params.status === "all") ? rows : rows.filter(r => r.Status === "Active");
}

function getLocations() {
  return sheetToObjects(SHEETS.LOCATIONS).filter(r => r.Status === "Active");
}

function getStaff(email) {
  const all = sheetToObjects(SHEETS.STAFF);
  const me  = all.find(s => s.Email === email);
  if (!me) return [];
  return ["Founder","Co-Founder","Admin","Accounts"].includes(me.Role) ? all : [me];
}

// Robust "latest first" sort by the numeric suffix of a sequential ID (MOV-068 > MOV-040).
// Fixes the bug where Sheets returns *DateTime cells as Date OBJECTS, so String(date) sorts
// by weekday name ("Wed" > "Mon") instead of chronologically — which hid the newest rows.
function _idNum(v) {
  var m = String(v == null ? "" : v).match(/(\d+)\s*$/);
  return m ? parseInt(m[1], 10) : 0;
}

function getMovements(params, staff) {
  return getMovementsFromRows(params || {}, staff, sheetToObjects(SHEETS.MOV_HEADERS), null);
}

function getMovementsFromRows(params, staff, headerRows, lineRows) {
  let headers = headerRows.slice();
  if (staff && !capabilitiesForRole(staff.Role).includes("inventory.movements.viewAll")) {
    headers = headers.filter(h => normaliseEmail(h.EnteredByEmail) === normaliseEmail(staff.Email));
  }
  if (params.status)       headers = headers.filter(h => h.Status === params.status);
  if (params.movementType) headers = headers.filter(h => h.MovementType === params.movementType);

  headers.sort((a, b) => _idNum(b.MovementID) - _idNum(a.MovementID));
  headers = headers.slice(0, parseInt(params.limit) || 100);

  if (params.includeLines === "true") {
    const allLines = lineRows || sheetToObjects(SHEETS.MOV_LINES);
    headers = headers.map(h => ({ ...h, lines: allLines.filter(l => l.MovementID === h.MovementID) }));
  }
  return headers;
}

function getStock(params) {
  return getStockFromRows(params || {}, sheetToObjects(SHEETS.MOV_HEADERS), sheetToObjects(SHEETS.MOV_LINES));
}

function getStockFromRows(params, headerRows, lineRows) {
  const approvedMap = {};
  headerRows
    .filter(h => h.Status === "Approved" && h.MovementType !== "Reversal")
    .forEach(h => { approvedMap[h.MovementID] = h; });

  const VIRTUAL = ["SUPPLIER","CUSTOMER","WEBSITE_SALES","FLIPKART_SALES","FIRSTCRY_SALES","SAMPLES","DAMAGE","FBA_ACCEPTED"];

  const stock = {};
  lineRows.forEach(line => {
    const header = approvedMap[line.MovementID];
    if (!header) return;

    const pid = line.ProductID;
    const qty = parseFloat(line.Quantity) || 0;
    const src = header.SourceLocationID;
    const dst = header.DestinationLocationID;
    if (!stock[pid]) stock[pid] = {};

    const isOpeningBalance = header.MovementType === "Opening Balance"
      || header.MovementType === "Opening Balance – WH"
      || header.MovementType === "Opening Balance – FBA";

    if (isOpeningBalance) {
      stock[pid][dst] = (stock[pid][dst] || 0) + qty;
    } else if (header.MovementType === "Assemble Combo") {
      // Combo assembly: the output line (ProductID === header.ReferenceNumber = the combo) is
      // PRODUCED; every other line is a component CONSUMED. src === dst === MAIN_WH, so both
      // post to the same physical location. Mirrors the Opening Balance special case above.
      if (pid === header.ReferenceNumber) stock[pid][dst] = (stock[pid][dst] || 0) + qty;
      else                                stock[pid][src] = (stock[pid][src] || 0) - qty;
    } else {
      if (src && !VIRTUAL.includes(src)) stock[pid][src] = (stock[pid][src] || 0) - qty;
      if (dst && !VIRTUAL.includes(dst)) stock[pid][dst] = (stock[pid][dst] || 0) + qty;
    }
  });

  let result = [];
  Object.entries(stock).forEach(([pid, locs]) => {
    Object.entries(locs).forEach(([lid, qty]) => {
      result.push({ ProductID: pid, LocationID: lid, Quantity: qty });
    });
  });

  if (params && params.productId)  result = result.filter(r => r.ProductID  === params.productId);
  if (params && params.locationId) result = result.filter(r => r.LocationID === params.locationId);
  return result;
}

// One authenticated startup read. Products, stock and recent movements share
// the same Movement sheets so the browser avoids three Apps Script executions
// and the backend reads those sheets only once. This is intentionally not
// cached: every refresh and every post-write reload still sees canonical rows.
function getInventoryBootstrap(params, staff) {
  const headerRows = sheetToObjects(SHEETS.MOV_HEADERS);
  const lineRows = sheetToObjects(SHEETS.MOV_LINES);
  return {
    products: getProducts(params || {}),
    stock: getStockFromRows({}, headerRows, lineRows),
    movements: getMovementsFromRows({
      includeLines: "true",
      limit: String((params && params.limit) || 50),
    }, staff, headerRows, lineRows),
  };
}

function getSalesOrders(params) {
  let orders = sheetToObjects(SHEETS.SALES_ORDERS);
  if (params.status)           orders = orders.filter(o => o.Status           === params.status);
  if (params.channel)          orders = orders.filter(o => o.Channel           === params.channel);
  if (params.fulfilmentStatus) orders = orders.filter(o => o.FulfilmentStatus  === params.fulfilmentStatus);
  orders.sort((a,b) => _idNum(b.OrderID) - _idNum(a.OrderID));
  orders = orders.slice(0, parseInt(params.limit) || 100);
  if (params.includeLines === "true") {
    const allLines = sheetToObjects(SHEETS.SALES_LINES);
    orders = orders.map(o => ({ ...o, lines: allLines.filter(l => l.OrderID === o.OrderID) }));
  }
  return orders;
}

function getStockCounts(params) {
  let counts = sheetToObjects(SHEETS.STOCK_COUNTS);
  if (params && params.status)     counts = counts.filter(c => c.Status     === params.status);
  if (params && params.locationId) counts = counts.filter(c => c.LocationID === params.locationId);
  counts.sort((a,b) => _idNum(b.CountID) - _idNum(a.CountID));
  return counts;
}

function getFeatureSettings(email) {
  const staff = findStaffByEmail(email);
  const role  = staff ? staff.Role : "Warehouse";
  return sheetToObjects(SHEETS.FEATURE_SETTINGS).filter(r => {
    const allowed = (r.AllowedRoles || "").split(",").map(s => s.trim());
    return allowed.includes(role) || role === "Founder" || role === "Co-Founder";
  });
}

function getLists(listName) {
  const rows = sheetToObjects(SHEETS.LISTS);
  return listName ? rows.filter(r => r.ListName === listName) : rows;
}

// v3.7 (2026-08-06): this action is served by doGet BEFORE any authentication,
// and the Web App is deployed "Access: Anyone" — so everything it returns is
// effectively public. It used to include each staff member's PIN, which meant
// anyone holding the Web App URL could read every credential and then submit
// authenticated writes, defeating the server-side check added in Step 0. The
// PIN field is gone; the browser now exchanges a PIN for a temporary session
// through loginWithPin() below. The picker is the active intersection of Staff
// and App_Logins, while Staff remains authoritative for name and role.
function getAppLogins() {
  try {
    const cache = CacheService.getScriptCache();
    const cacheKey = AUTH_CONFIG.SAFE_PICKER_CACHE_PREFIX + OPERATIONS_CONFIG.VERSION;
    const cached = cache.get(cacheKey);
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      } catch (cacheError) {
        cache.remove(cacheKey);
      }
    }

    const ss    = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEETS.APP_LOGINS);
    const staffSheet = ss.getSheetByName(SHEETS.STAFF);
    if (!sheet || !staffSheet) return { error: "Staff directory is unavailable." };
    const staffByEmail = {};
    sheetToObjects(SHEETS.STAFF).forEach(staff => {
      const email = normaliseEmail(staff.Email);
      if (email && String(staff.Status).trim().toLowerCase() === "active" && isSupportedRole(staff.Role)) {
        staffByEmail[email] = staff;
      }
    });
    const seen = {};
    const picker = sheetToObjects(SHEETS.APP_LOGINS)
      .filter(login => {
        const email = normaliseEmail(login.Email);
        if (!email || seen[email] || String(login.Status).trim().toLowerCase() !== "active" || !staffByEmail[email]) return false;
        seen[email] = true;
        return true;
      })
      .map(login => {
        const staff = staffByEmail[normaliseEmail(login.Email)];
        return {
          name:  staffDisplayName(staff, login.Name),
          email: String(staff.Email || login.Email || ""),
          role:  String(staff.Role || "Warehouse"),
        };
      });
    cache.put(cacheKey, JSON.stringify(picker), AUTH_CONFIG.SAFE_PICKER_CACHE_SECONDS);
    return picker;
  } catch(e) {
    recordOperationalError(e, "getAppLogins");
    return { error: "Staff directory is unavailable. Reference: " + CURRENT_CORRELATION_ID };
  }
}

// ── Login audit (v3.3) ───────────────────────────────────────
// Logs every login attempt — success and failure — to a new Login_Log sheet.
// Deliberately bypasses requireStaff/handleWrite: a failed attempt (wrong PIN,
// unknown email) must still be logged, not blocked by the same auth check it's
// trying to record. Fails silent (never throws) if Login_Log doesn't exist yet —
// create it manually with columns: LoginID, Timestamp, Email, Success, Reason,
// UserAgent. Known limitation: Apps Script Web Apps don't expose the caller's
// IP address to server-side code, so this captures email + User-Agent + time,
// not network-level attribution.
function logLoginAttempt(body) {
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.LOGIN_LOG);
    if (!sheet) return { logged: false, reason: "Login_Log sheet not found — create it to enable login auditing." };
    appendRow(SHEETS.LOGIN_LOG, {
      LoginID:   Utilities.getUuid(),
      Timestamp: now(),
      Email:     body.email || "",
      Success:   (body.success === "true" || body.success === true) ? "TRUE" : "FALSE",
      Reason:    body.reason || "",
      UserAgent: body.userAgent || "",
    });
    return { logged: true };
  } catch (e) {
    return { logged: false, reason: e.message };
  }
}

// ── PIN hashing, lockout and temporary sessions (Phase 1) ──────────────────
// The PIN is submitted only to POST login/confirmation actions. Successful
// login returns a random opaque token. Only its SHA-256 hash is retained in
// Script Properties, and every use re-checks current Staff/App_Logins status.

function normaliseEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function staffDisplayName(staff, fallback) {
  const row = staff || {};
  return String(row.FullName || row.Name || fallback || "").trim();
}

function isIntentionalLoginDenial(status) {
  const value = String(status || "").trim().toLowerCase();
  return value === "inactive" || value === "archived";
}

function authProperties() {
  return PropertiesService.getScriptProperties();
}

function withAuthLock(callback) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return callback(); }
  finally { lock.releaseLock(); }
}

function sha256Base64Url(value) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(value),
    Utilities.Charset.UTF_8
  );
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/g, "");
}

function secureEquals(left, right) {
  const a = String(left || "");
  const b = String(right || "");
  let mismatch = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    mismatch |= (a.charCodeAt(i % Math.max(a.length, 1)) || 0) ^
                (b.charCodeAt(i % Math.max(b.length, 1)) || 0);
  }
  return mismatch === 0;
}

function validatePinFormat(pin) {
  const value = String(pin || "");
  const pattern = new RegExp("^\\d{" + AUTH_CONFIG.MIN_PIN_LENGTH + "," + AUTH_CONFIG.MAX_PIN_LENGTH + "}$");
  return pattern.test(value);
}

function pinHash(pin, salt) {
  return sha256Base64Url(String(salt) + ":" + String(pin));
}

function findLoginByEmail(email) {
  const wanted = normaliseEmail(email);
  return sheetToObjects(SHEETS.APP_LOGINS).find(r => normaliseEmail(r.Email) === wanted) || null;
}

function verifyStoredPin(login, pin) {
  if (!login || !validatePinFormat(pin)) return false;
  const salt = String(login.PINSalt || "");
  const storedHash = String(login.PINHash || "");
  if (!salt || !storedHash) return false;
  return secureEquals(pinHash(pin, salt), storedHash);
}

function attemptPropertyKey(email) {
  return AUTH_CONFIG.ATTEMPT_PROPERTY_PREFIX + sha256Base64Url(normaliseEmail(email));
}

function getAttemptState(email) {
  const raw = authProperties().getProperty(attemptPropertyKey(email));
  if (!raw) return { failures: 0, lockedUntil: 0 };
  try { return JSON.parse(raw); } catch (e) { return { failures: 0, lockedUntil: 0 }; }
}

function clearAttemptState(email) {
  authProperties().deleteProperty(attemptPropertyKey(email));
}

function registerFailedAttempt(email) {
  const key = attemptPropertyKey(email);
  const state = getAttemptState(email);
  const nowMs = Date.now();
  if (state.lockedUntil && state.lockedUntil > nowMs) return state;
  const failures = (parseInt(state.failures, 10) || 0) + 1;
  const lockedUntil = failures >= AUTH_CONFIG.MAX_FAILED_ATTEMPTS
    ? nowMs + AUTH_CONFIG.LOCK_MINUTES * 60 * 1000
    : 0;
  const next = { failures: failures, lockedUntil: lockedUntil };
  authProperties().setProperty(key, JSON.stringify(next));
  return next;
}

function activeLockState(email) {
  const state = getAttemptState(email);
  if (state.lockedUntil && state.lockedUntil > Date.now()) return state;
  if (state.lockedUntil) clearAttemptState(email);
  return null;
}

function randomSessionToken() {
  return Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
}

function sessionPropertyKey(token) {
  return AUTH_CONFIG.SESSION_PROPERTY_PREFIX + sha256Base64Url(token);
}

function safeStaffProfile(staff) {
  return {
    name:  staffDisplayName(staff),
    email: String(staff.Email || ""),
    role:  String(staff.Role || "Warehouse"),
    capabilities: capabilitiesForRole(staff.Role),
  };
}

function cleanupExpiredSessions() {
  const properties = authProperties();
  let sessionKeys = [];
  const indexed = properties.getProperty(AUTH_CONFIG.SESSION_INDEX_PROPERTY);
  if (indexed) {
    try {
      const parsed = JSON.parse(indexed);
      if (Array.isArray(parsed)) {
        sessionKeys = parsed.filter(key => String(key).startsWith(AUTH_CONFIG.SESSION_PROPERTY_PREFIX));
      }
    } catch (e) {
      sessionKeys = [];
    }
  }
  if (!indexed || !sessionKeys.length) {
    sessionKeys = Object.keys(properties.getProperties())
      .filter(key => key.startsWith(AUTH_CONFIG.SESSION_PROPERTY_PREFIX));
  }

  const nowMs = Date.now();
  const idleMs = AUTH_CONFIG.SESSION_IDLE_MINUTES * 60 * 1000;
  const activeKeys = [];
  sessionKeys.forEach(key => {
    const raw = properties.getProperty(key);
    if (!raw) return;
    try {
      const record = JSON.parse(raw);
      if (record.expiresAt <= nowMs || record.lastSeenAt + idleMs <= nowMs) {
        properties.deleteProperty(key);
      } else {
        activeKeys.push(key);
      }
    } catch (e) {
      properties.deleteProperty(key);
    }
  });
  properties.setProperty(AUTH_CONFIG.SESSION_INDEX_PROPERTY, JSON.stringify(activeKeys));
  return activeKeys;
}

function createSession(staff) {
  const activeSessionKeys = cleanupExpiredSessions();
  const properties = authProperties();
  const token = randomSessionToken();
  const nowMs = Date.now();
  const record = {
    email: normaliseEmail(staff.Email),
    issuedAt: nowMs,
    lastSeenAt: nowMs,
    expiresAt: nowMs + AUTH_CONFIG.SESSION_HOURS * 60 * 60 * 1000,
  };
  const key = sessionPropertyKey(token);
  properties.setProperty(key, JSON.stringify(record));
  activeSessionKeys.push(key);
  properties.setProperty(AUTH_CONFIG.SESSION_INDEX_PROPERTY, JSON.stringify(activeSessionKeys));
  return {
    sessionToken: token,
    expiresAt: new Date(record.expiresAt).toISOString(),
    idleMinutes: AUTH_CONFIG.SESSION_IDLE_MINUTES,
  };
}

function loadSessionRecord(token) {
  const value = String(token || "");
  if (!value) throw new Error("Unauthorised: session required");
  const key = sessionPropertyKey(value);
  const raw = authProperties().getProperty(key);
  if (!raw) throw new Error("Unauthorised: session invalid or expired");
  let record;
  try { record = JSON.parse(raw); } catch (e) {
    authProperties().deleteProperty(key);
    throw new Error("Unauthorised: session invalid or expired");
  }

  const nowMs = Date.now();
  const idleMs = AUTH_CONFIG.SESSION_IDLE_MINUTES * 60 * 1000;
  if (record.expiresAt <= nowMs || record.lastSeenAt + idleMs <= nowMs) {
    authProperties().deleteProperty(key);
    throw new Error("Unauthorised: session expired");
  }

  const staff = findStaffByEmail(record.email);
  const login = findLoginByEmail(record.email);
  if (!staff || String(staff.Status).trim() !== "Active" ||
      !login || String(login.Status).trim() !== "Active" ||
      !isSupportedRole(staff.Role)) {
    authProperties().deleteProperty(key);
    throw new Error("Unauthorised: account inactive");
  }

  record.lastSeenAt = nowMs;
  authProperties().setProperty(key, JSON.stringify(record));
  return { key: key, record: record, staff: staff };
}

function requireSession(token) {
  return loadSessionRecord(token).staff;
}

function loginWithPin(body) {
  return withAuthLock(function () { return loginWithPinUnlocked(body); });
}

function loginWithPinUnlocked(body) {
  const email = normaliseEmail(body.email);
  const locked = activeLockState(email);
  if (locked) {
    logLoginAttempt({ email: email, success: false, reason: "Temporarily locked", userAgent: body.userAgent || "" });
    return { ok: false, reason: "Temporarily locked", lockedUntil: new Date(locked.lockedUntil).toISOString() };
  }

  const login = findLoginByEmail(email);
  const staff = findStaffByEmail(email);
  const valid = !!(
    login && staff &&
    String(login.Status).trim() === "Active" &&
    String(staff.Status).trim() === "Active" &&
    isSupportedRole(staff.Role) &&
    verifyStoredPin(login, body.pin)
  );

  if (!valid) {
    const failed = registerFailedAttempt(email);
    logLoginAttempt({
      email: email,
      success: false,
      reason: failed.lockedUntil ? "Too many failed attempts" : "Invalid PIN or inactive account",
      userAgent: body.userAgent || "",
    });
    return {
      ok: false,
      reason: failed.lockedUntil ? "Temporarily locked" : "Invalid PIN or inactive account",
      attemptsRemaining: Math.max(0, AUTH_CONFIG.MAX_FAILED_ATTEMPTS - failed.failures),
      lockedUntil: failed.lockedUntil ? new Date(failed.lockedUntil).toISOString() : "",
    };
  }

  clearAttemptState(email);
  const session = createSession(staff);
  logLoginAttempt({ email: email, success: true, reason: "", userAgent: body.userAgent || "" });
  return {
    ok: true,
    sessionToken: session.sessionToken,
    expiresAt: session.expiresAt,
    idleMinutes: session.idleMinutes,
    user: safeStaffProfile(staff),
  };
}

function confirmSessionPin(body) {
  return withAuthLock(function () { return confirmSessionPinUnlocked(body); });
}

function confirmSessionPinUnlocked(body) {
  const session = loadSessionRecord(body.sessionToken);
  const email = normaliseEmail(session.staff.Email);
  const locked = activeLockState(email);
  if (locked) return { ok: false, reason: "Temporarily locked", lockedUntil: new Date(locked.lockedUntil).toISOString() };

  const login = findLoginByEmail(email);
  if (!verifyStoredPin(login, body.pin)) {
    const failed = registerFailedAttempt(email);
    return {
      ok: false,
      reason: failed.lockedUntil ? "Temporarily locked" : "Invalid PIN",
      attemptsRemaining: Math.max(0, AUTH_CONFIG.MAX_FAILED_ATTEMPTS - failed.failures),
      lockedUntil: failed.lockedUntil ? new Date(failed.lockedUntil).toISOString() : "",
    };
  }
  clearAttemptState(email);
  return { ok: true };
}

function verifySession(body) {
  const session = loadSessionRecord(body.sessionToken);
  return { ok: true, user: safeStaffProfile(session.staff) };
}

function logoutSession(body) {
  const token = String(body.sessionToken || "");
  if (token) authProperties().deleteProperty(sessionPropertyKey(token));
  return { ok: true };
}

// Founder-run, one-time migration. Run from the Apps Script editor before
// deploying session-based login. It refuses duplicate or malformed active PINs,
// adds PINHash/PINSalt columns when missing, hashes every populated PIN, and
// clears the plaintext PIN only after all validation has passed.
function migratePinsToHashes() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.APP_LOGINS);
  if (!sheet) throw new Error("App_Logins sheet not found.");
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    let headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    ["PINHash", "PINSalt"].forEach(name => {
      if (!headers.includes(name)) {
        sheet.getRange(1, sheet.getLastColumn() + 1).setValue(name);
        headers.push(name);
      }
    });
    const pinIndex = headers.indexOf("PIN");
    const hashIndex = headers.indexOf("PINHash");
    const saltIndex = headers.indexOf("PINSalt");
    const statusIndex = headers.indexOf("Status");
    if (pinIndex === -1) throw new Error("App_Logins.PIN column not found.");

    const rowCount = Math.max(0, sheet.getLastRow() - 1);
    if (!rowCount) return { migrated: 0 };
    const values = sheet.getRange(2, 1, rowCount, headers.length).getValues();
    const activePins = {};
    values.forEach((row, index) => {
      const pin = String(row[pinIndex] || "");
      const active = String(row[statusIndex] || "").trim() === "Active";
      if (active && !validatePinFormat(pin) && !(row[hashIndex] && row[saltIndex])) {
        throw new Error("Active App_Logins row " + (index + 2) + " needs a " + AUTH_CONFIG.MIN_PIN_LENGTH + "-" + AUTH_CONFIG.MAX_PIN_LENGTH + " digit PIN.");
      }
      if (active && pin) {
        if (activePins[pin]) throw new Error("Duplicate active PINs found in App_Logins rows " + activePins[pin] + " and " + (index + 2) + ". Assign unique PINs before migration.");
        activePins[pin] = index + 2;
      }
    });

    let migrated = 0;
    values.forEach((row, index) => {
      const pin = String(row[pinIndex] || "");
      if (!pin) return;
      if (!validatePinFormat(pin)) throw new Error("Invalid PIN format in App_Logins row " + (index + 2) + ".");
      const salt = Utilities.getUuid().replace(/-/g, "");
      row[hashIndex] = pinHash(pin, salt);
      row[saltIndex] = salt;
      row[pinIndex] = "";
      migrated += 1;
    });
    sheet.getRange(2, 1, rowCount, headers.length).setValues(values);
    return { migrated: migrated };
  } finally {
    lock.releaseLock();
  }
}

// ── Structured audit trail (v3.3) ───────────────────────────────────────────
// Appends one row PER CHANGED FIELD to a new Audit_Trail sheet, instead of one
// prose sentence like Change_Log. Fails silent (never throws, never blocks the
// calling write) if Audit_Trail doesn't exist yet — create it manually with
// columns: AuditID, Timestamp, Action, RecordType, RecordID, FieldName,
// OldValue, NewValue, StaffEmail, RequestId, Notes.
// `changes` is an array of { field, oldValue, newValue }; pass [] for actions
// that create a record rather than change one (still logs a single row with
// blank field/old/new so the action itself is traceable).
function writeAuditTrail(action, recordType, recordId, changes, staff, requestId, notes) {
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.AUDIT_TRAIL);
    if (!sheet) return;
    const ts = now();
    const email = staff ? staff.Email : "";
    const rows = (changes && changes.length) ? changes : [{ field: "", oldValue: "", newValue: "" }];
    rows.forEach(c => {
      appendRow(SHEETS.AUDIT_TRAIL, {
        AuditID:    Utilities.getUuid(),
        Timestamp:  ts,
        Action:     action,
        RecordType: recordType,
        RecordID:   recordId,
        FieldName:  c.field     || "",
        OldValue:   c.oldValue  !== undefined ? c.oldValue : "",
        NewValue:   c.newValue  !== undefined ? c.newValue : "",
        StaffEmail: email,
        RequestId:  requestId || "",
        Notes:      notes || "",
      });
    });
  } catch (e) { /* best-effort — never block the write it's auditing */ }
}

function operationalEnvironment() {
  const configured = String(authProperties().getProperty(ENVIRONMENT_CONFIG.NAME_PROPERTY) || "").trim().toLowerCase();
  return ["production", "staging", "development"].includes(configured) ? configured : "development";
}

function operationalNotificationRecipients() {
  const environment = operationalEnvironment();
  const configured = String(authProperties().getProperty(ENVIRONMENT_CONFIG.NOTIFICATION_PROPERTY) || "")
    .split(/[;,]/)
    .map(value => normaliseEmail(value))
    .filter(value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
  if (configured.length) return [...new Set(configured)];

  // Staging/development fail closed: no copied production recipient is used
  // unless the owner explicitly configures a test mailbox.
  if (environment !== "production") return [];
  return [...new Set(sheetToObjects(SHEETS.APP_LOGINS)
    .filter(user => user.Status === "Active" && ["Founder", "Co-Founder"].includes(user.Role) && user.Email)
    .map(user => normaliseEmail(user.Email)))];
}

function operationalNotificationSubject(subject) {
  const environment = operationalEnvironment();
  if (environment === "production") return String(subject || "");
  return "[" + environment.toUpperCase() + "] " + String(subject || "");
}

// ── Anomaly alerts (v3.3) ────────────────────────────────────────────────────
// Extends the exact pattern notifyLowStockOnApproval already uses (rule-based
// thresholds, MailApp.sendEmail, best-effort/never blocks the approval). Flags:
// (a) a Founder/Co-Founder self-approving their own movement (visible, not hidden),
// (b) a single line moving an outsized share (>30%) of a product's current
// total on-hand stock. Call after approveMovement, wrapped in try/catch.
function checkAnomalies(movementID, header, staff, isSelfApproved) {
  const recips = operationalNotificationRecipients();
  if (!recips.length) return;

  const alerts = [];
  if (isSelfApproved) {
    alerts.push("Self-approved: " + staff.Email + " (" + staff.Role + ") both created and approved " + movementID + ".");
  }

  const lines = sheetToObjects(SHEETS.MOV_LINES).filter(l => l.MovementID === movementID);
  const stockRows = getStock({});
  lines.forEach(l => {
    const qty = Math.abs(parseFloat(l.Quantity) || 0);
    const onHand = stockRows
      .filter(r => r.ProductID === l.ProductID)
      .reduce((a, r) => a + (parseFloat(r.Quantity) || 0), 0);
    if (onHand > 0 && qty / onHand > 0.3) {
      alerts.push(l.ProductID + ": this movement's line qty (" + qty + ") is " + Math.round((qty / onHand) * 100) + "% of total on-hand (" + onHand + ").");
    }
  });

  if (!alerts.length) return;
  const subject = operationalNotificationSubject("⚠️ Syoat accountability alert: " + movementID);
  const mailBody = "Movement " + movementID + " (" + (header.MovementType || "") + ") approved by " + staff.Email + " on " + now() + ".\n\n"
    + alerts.map(a => "• " + a).join("\n")
    + "\n\nThis is an informational flag, not a block — review at your convenience.";
  MailApp.sendEmail(recips.join(","), subject, mailBody);
}

// ── Daily accountability digest (v3.3, optional) ────────────────────────────
// Run setupDailyAccountabilityDigest() ONCE manually from the Apps Script
// editor (same pattern as migrateAttachmentsToFolders) to install a daily
// time-driven trigger. Flags if one approver's share of the day's approvals
// looks disproportionate (>70% of at least 5 movements) — informational only.
function setupDailyAccountabilityDigest() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === "dailyAccountabilityDigest") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("dailyAccountabilityDigest").timeBased().everyDays(1).atHour(20).create();
  Logger.log("Daily accountability digest trigger created — runs ~8pm IST daily.");
}

function dailyAccountabilityDigest() {
  const recips = operationalNotificationRecipients();
  if (!recips.length) return;

  const today = Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd");
  const headers = sheetToObjects(SHEETS.MOV_HEADERS).filter(h => String(h.MovementDateTime || "").indexOf(today) === 0);
  if (!headers.length) return;

  const byApprover = {};
  headers.forEach(h => { if (h.ApprovedByEmail) byApprover[h.ApprovedByEmail] = (byApprover[h.ApprovedByEmail] || 0) + 1; });
  const total = headers.length;
  const flags = Object.entries(byApprover).filter(([email, count]) => total >= 5 && (count / total) > 0.7);
  if (!flags.length) return;

  const subject = operationalNotificationSubject("Syoat daily accountability digest — " + today);
  const mailBody = "Today's movement volume: " + total + ".\n\n"
    + flags.map(([email, count]) => email + " approved " + count + " of " + total + " movements (" + Math.round((count / total) * 100) + "%).").join("\n")
    + "\n\nInformational only — useful if concentration should be spread across more approvers.";
  MailApp.sendEmail(recips.join(","), subject, mailBody);
}

// ─────────────────────────────────────────────────────────────
//  WRITE HANDLERS
// ─────────────────────────────────────────────────────────────

// Shared by createMovement and editMovement — see the note in createMovement.
function validateMovementLines(lines) {
  const known = {};
  sheetToObjects(SHEETS.PRODUCTS).forEach(p => { known[String(p.ProductID)] = true; });
  lines.forEach((line, i) => {
    const q = parseFloat(line.quantity);
    if (!isFinite(q) || q <= 0) {
      throw new Error("Line " + (i + 1) + ": quantity must be a number greater than 0 — got \"" + line.quantity + "\".");
    }
    if (!line.productID || !known[String(line.productID)]) {
      throw new Error("Line " + (i + 1) + ": unknown ProductID \"" + line.productID + "\".");
    }
    ["manufacturingDate", "expiryDate"].forEach(field => {
      if (line[field] && !/^\d{4}-\d{2}-\d{2}$/.test(String(line[field]))) {
        throw new Error("Line " + (i + 1) + ": " + field + " must use YYYY-MM-DD.");
      }
    });
    if (line.manufacturingDate && line.expiryDate && String(line.expiryDate) < String(line.manufacturingDate)) {
      throw new Error("Line " + (i + 1) + ": expiryDate cannot be before manufacturingDate.");
    }
  });
}

const VIRTUAL_LOCATIONS = ["SUPPLIER","CUSTOMER","WEBSITE_SALES","FLIPKART_SALES","FIRSTCRY_SALES","SAMPLES","DAMAGE","FBA_ACCEPTED"];

function validateMovementEndpoints(sourceLocationID, destinationLocationID) {
  const known = {};
  sheetToObjects(SHEETS.LOCATIONS).forEach(location => { known[String(location.LocationID)] = true; });
  VIRTUAL_LOCATIONS.forEach(locationID => { known[locationID] = true; });
  if (!known[String(sourceLocationID || "")]) throw new Error("Unknown source LocationID: " + sourceLocationID);
  if (!known[String(destinationLocationID || "")]) throw new Error("Unknown destination LocationID: " + destinationLocationID);
}

function requiredSourceStock(header, lines) {
  const required = {};
  const opening = ["Opening Balance – WH", "Opening Balance – FBA", "Opening Balance"].includes(header.MovementType);
  if (opening || !header.SourceLocationID || header.SourceLocationID === header.DestinationLocationID || VIRTUAL_LOCATIONS.includes(header.SourceLocationID)) return required;
  lines.forEach(line => {
    const productID = String(line.ProductID || line.productID || "");
    if (header.MovementType === "Assemble Combo" && productID === String(header.ReferenceNumber || "")) return;
    required[productID] = (required[productID] || 0) + Math.abs(parseFloat(line.Quantity !== undefined ? line.Quantity : line.quantity) || 0);
  });
  return required;
}

function assertMovementStockAvailable(header, lines) {
  const required = requiredSourceStock(header, lines);
  const productIDs = Object.keys(required);
  if (!productIDs.length) return;
  const stockRows = getStock({});
  const shortages = productIDs.filter(productID => {
    const available = stockRows
      .filter(row => String(row.ProductID) === productID && String(row.LocationID) === String(header.SourceLocationID))
      .reduce((sum, row) => sum + (parseFloat(row.Quantity) || 0), 0);
    return required[productID] > available;
  }).map(productID => {
    const available = stockRows
      .filter(row => String(row.ProductID) === productID && String(row.LocationID) === String(header.SourceLocationID))
      .reduce((sum, row) => sum + (parseFloat(row.Quantity) || 0), 0);
    return productID + " (need " + required[productID] + ", have " + available + " at " + header.SourceLocationID + ")";
  });
  if (shortages.length) throw new Error("Approval would create negative stock: " + shortages.join("; "));
}

function validateManualFbaFreebieLines(body, staff) {
  const raw = body.freebieLines;
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error("freebieLines must be an array.");
  if (body.movementType !== "FBA Dispatch") {
    if (raw.length) throw new Error("Manual FBA freebies are allowed only with an FBA Dispatch.");
    return [];
  }
  if (!raw.length) return [];

  // D-031: optional freebies are entered explicitly by warehouse staff and are
  // recorded as a separate Samples/promotional-consumption movement. Never infer
  // them from the shipment plan, sellable product, combo or quantity.
  checkFeatureGate("Samples", staff.Role);
  const products = sheetToObjects(SHEETS.PRODUCTS);
  const seen = {};
  const normalized = raw.map(function (line) {
    const productID = String(line && (line.productID || line.ProductID) || "").trim();
    const quantity = parseFloat(line && (line.quantity !== undefined ? line.quantity : line.Quantity));
    if (!productID || !(quantity > 0) || !isFinite(quantity) || Math.floor(quantity) !== quantity) {
      throw new Error("Every manual freebie line needs an active freebie product and a whole-number quantity greater than 0.");
    }
    const product = products.find(function (row) { return String(row.ProductID) === productID; });
    if (!product || String(product.Status) !== "Active" || String(product.ItemType) !== "Freebie") {
      throw new Error("Manual FBA freebie product is not an active Freebie: " + productID);
    }
    if (seen[productID]) throw new Error("Manual FBA freebie product is duplicated: " + productID);
    seen[productID] = true;
    return {
      productID: productID,
      quantity: quantity,
      unitCost: parseFloat(product.UnitCost) || "",
      lineNotes: "Manually packed FBA freebie",
    };
  });

  const stockRows = getStock({});
  const shortages = normalized.filter(function (line) {
    const available = stockRows
      .filter(function (row) { return String(row.ProductID) === line.productID && String(row.LocationID) === "MAIN_WH"; })
      .reduce(function (sum, row) { return sum + (parseFloat(row.Quantity) || 0); }, 0);
    line.available = available;
    return line.quantity > available;
  }).map(function (line) {
    return line.productID + " (need " + line.quantity + ", have " + line.available + " at MAIN_WH)";
  });
  if (shortages.length) throw new Error("Not enough warehouse stock for manual FBA freebies: " + shortages.join("; "));
  normalized.forEach(function (line) { delete line.available; });
  return normalized;
}

function createMovement(body, staff) {
  requireFields(body, ["movementType","sourceLocationID","destinationLocationID","lines"]);
  if (!Array.isArray(body.lines) || body.lines.length === 0) throw new Error("lines must have at least one entry");

  // Validation (2026-08-06): every line needs a real, positive quantity and a
  // ProductID that exists. requireFields only ever rejected an empty string, so
  // "-5" (one stray minus in the qty box), "0" and even "abc" all got through —
  // "-5" silently reverses the intended stock effect and "abc" writes NaN into
  // Movement_Lines.Quantity. Enforced here, not just in the UI, because this API
  // is callable directly. Products are matched on ID regardless of Status, so
  // stock in an archived product can still be moved out.
  validateMovementLines(body.lines);
  validateMovementEndpoints(body.sourceLocationID, body.destinationLocationID);

  // v3.4: Operations Manager (Sravanthi) is scoped to Support Tickets only — no
  // Amazon or warehouse operations. This is a hard code-level block, independent
  // of Feature_Settings.AllowedRoles (which is sheet-editable and shouldn't be
  // the only thing standing between her and movement creation).
  if (staff.Role === "Operations Manager") {
    throw new Error("Operations Manager role is scoped to Support Tickets only — movement creation is not permitted.");
  }

  const OB_TYPES = ["Opening Balance – WH", "Opening Balance – FBA", "Opening Balance"];
  if (OB_TYPES.includes(body.movementType) && staff.Role !== "Founder") {
    throw new Error("Forbidden: Opening Balance can only be entered by the Founder.");
  }

  checkFeatureGate(body.movementType, staff.Role);

  // Validate the optional manual freebie aggregate before writing either Draft,
  // so invalid/non-freebie/insufficient-stock input cannot leave a partial pair.
  const manualFreebieLines = validateManualFbaFreebieLines(body, staff);

  // Every new warehouse-to-FBA dispatch belongs to one open shipment plan.
  // The server validates the selected plan and remaining quantities; the
  // limited frontend picker is only a convenience and is not trusted.
  assertFbaDispatchShipmentPlan(body, body.lines);
  assertFbaReceiptShipmentPlan(body, body.lines);

  // Step 0 (2026-07-19): negative-stock guard. Previously a typo or double-entry
  // on Stock In/Returns/Damage/dispatch movements could push a physical location
  // negative with no warning — assembleCombo already validated this for combos,
  // but plain createMovement never did. Opening Balance and Assemble Combo are
  // skipped here: Opening Balance only ever adds stock (no consumption), and
  // Assemble Combo already validates its own component shortages before calling
  // this function. Virtual locations (Supplier, Customer, sales-channel sinks,
  // Damage) aren't stock-tracked, so a virtual source needs no check either.
  const OB_TYPES_GUARD = ["Opening Balance – WH", "Opening Balance – FBA", "Opening Balance"];
  const VIRTUAL_SRC = ["SUPPLIER", "CUSTOMER", "WEBSITE_SALES", "FLIPKART_SALES", "FIRSTCRY_SALES", "SAMPLES", "DAMAGE", "FBA_ACCEPTED"];
  if (!OB_TYPES_GUARD.includes(body.movementType) && body.movementType !== "Assemble Combo"
      && body.sourceLocationID && !VIRTUAL_SRC.includes(body.sourceLocationID)) {
    const stockRows = getStock({});
    const onHand = function (pid) {
      return stockRows
        .filter(function (s) { return s.ProductID === pid && s.LocationID === body.sourceLocationID; })
        .reduce(function (a, s) { return a + (parseFloat(s.Quantity) || 0); }, 0);
    };
    const shortages = [];
    body.lines.forEach(function (line) {
      const need = parseFloat(line.quantity) || 0;
      const have = onHand(line.productID);
      if (need > have) shortages.push(line.productID + " (need " + need + ", have " + have + " at " + body.sourceLocationID + ")");
    });
    if (shortages.length) {
      throw new Error("Not enough stock at " + body.sourceLocationID + " for this movement: " + shortages.join("; "));
    }
  }

  const movementID = nextID("MOV");
  const ts = now();
  const _docFile = attachmentsToDocumentFile(body, movementID);

  // Child rows are written first; the header is the aggregate's commit marker.
  // A failure before the final header leaves no visible movement and the durable
  // request record identifies the orphan lines for manual recovery.
  const lineIDs = body.lines.map((line, idx) => {
    requireFields(line, ["productID","quantity"]);
    const lineID = movementID + "-L" + String(idx + 1).padStart(3,"0");
    appendRow(SHEETS.MOV_LINES, {
      MovementLineID:    lineID,
      MovementID:        movementID,
      ProductID:         line.productID,
      BatchNumber:       line.batchNumber       || "",
      ManufacturingDate: line.manufacturingDate || "",
      ExpiryDate:        line.expiryDate        || "",
      Quantity:          parseFloat(line.quantity),
      UnitCost:          parseFloat(line.unitCost) || "",
      LineNotes:         line.lineNotes         || "",
    });
    return lineID;
  });

  appendRow(SHEETS.MOV_HEADERS, {
    MovementID:            movementID,
    MovementDateTime:      ts,
    MovementType:          body.movementType,
    SourceLocationID:      body.sourceLocationID,
    DestinationLocationID: body.destinationLocationID,
    ReferenceType:         body.referenceType          || "",
    ReferenceNumber:       body.referenceNumber        || "",
    AmazonShipmentID:      body.amazonShipmentID       || "",
    AmazonDestinationFC:   body.amazonDestinationFC    || "",
    CarrierTrackingNumber: body.carrierTrackingNumber  || "",
    DocumentFile:          (_docFile !== undefined ? _docFile : ""),
    PurchaseOrderID:       body.purchaseOrderID || "",
    Status:                "Draft",
    EnteredByEmail:        staff.Email,
    ApprovedByEmail:       "",
    ApprovedAt:            "",
    ReversalOfMovementID:  "",
    Notes:                 body.notes || "",
  });

  let freebieResult = null;
  if (manualFreebieLines.length) {
    const shipmentID = String(body.amazonShipmentID || "").trim();
    const amazonReference = String(body.referenceNumber || "").trim();
    freebieResult = createMovement({
      movementType: "Samples",
      sourceLocationID: "MAIN_WH",
      destinationLocationID: "SAMPLES",
      referenceType: "FBA Freebie",
      referenceNumber: amazonReference,
      amazonShipmentID: shipmentID,
      amazonDestinationFC: body.amazonDestinationFC || "",
      carrierTrackingNumber: body.carrierTrackingNumber || "",
      notes: "Manual FBA freebies for " + shipmentID + "; Linked FBA Dispatch: " + movementID,
      lines: manualFreebieLines,
      requestId: body.requestId ? String(body.requestId) + ":freebie" : "",
    }, staff);
  }

  writeLog("createMovement", movementID, staff, `Created ${body.movementType} — ${body.lines.length} line(s)`, body.requestId);
  writeAuditTrail("createMovement", "Movement", movementID, [], staff, body.requestId, body.movementType);
  return {
    movementID,
    lineIDs,
    freebieMovementID: freebieResult ? freebieResult.movementID : "",
    freebieLineIDs: freebieResult ? freebieResult.lineIDs : [],
  };
}

function assertLinkedFbaFreebieApproval(header) {
  if (String(header.MovementType) !== "Samples" || String(header.ReferenceType) !== "FBA Freebie") return;
  if (String(header.SourceLocationID) !== "MAIN_WH" || String(header.DestinationLocationID) !== "SAMPLES") {
    throw new Error("Invalid FBA freebie movement route.");
  }
  const shipmentID = String(header.AmazonShipmentID || "").trim();
  const match = String(header.Notes || "").match(/Linked FBA Dispatch:\s*(MOV-[A-Za-z0-9-]+)/);
  const dispatchID = match ? match[1] : "";
  if (!shipmentID || !dispatchID) throw new Error("FBA freebie movement is missing its linked dispatch evidence.");
  const dispatch = sheetToObjects(SHEETS.MOV_HEADERS).find(function (row) { return String(row.MovementID) === dispatchID; });
  if (!dispatch || String(dispatch.MovementType) !== "FBA Dispatch" ||
      String(dispatch.AmazonShipmentID) !== shipmentID || String(dispatch.Status) !== "Approved") {
    throw new Error("Approve the linked FBA Dispatch before approving its manual freebie consumption: " + dispatchID);
  }
}

function approveMovement(body, staff) {
  requireFields(body, ["movementID"]);
  requireRole(staff, ["Founder","Co-Founder","Admin","Manager","Warehouse Manager"]);

  const headers  = sheetToObjects(SHEETS.MOV_HEADERS);
  const rowIndex = headers.findIndex(h => h.MovementID === body.movementID);
  if (rowIndex === -1) throw new Error("MovementID not found: " + body.movementID);

  const header = headers[rowIndex];
  if (header.Status === "Approved") throw new Error("Already approved.");
  if (header.Status === "Reversed") throw new Error("Cannot approve a reversed movement.");
  // 2026-08-06: previously only Approved/Reversed were blocked, so a Rejected
  // movement could be approved back into existence through a direct API call.
  if (header.Status === "Rejected") throw new Error("This movement was rejected — create a new one instead of approving it.");
  if (header.Status !== "Draft") throw new Error("Only a Draft movement can be approved. Current status: " + header.Status);

  // Maker-checker (v3.3): the creator of a movement can't also approve it — but
  // only enforced for Admin/Manager. Founder/Co-Founder are exempt (they are
  // the ultimate authority and a hard block would just create friction with no
  // one else to hand approval to) — their self-approvals still get flagged
  // distinctly below so it's visible in review, not a silent exception.
  const isSelf = header.EnteredByEmail === staff.Email;
  if (isSelf && ["Admin","Manager","Warehouse Manager"].includes(staff.Role)) {
    throw new Error("Maker-checker: you created this movement, so you can't also approve it. Ask another approver.");
  }

  const movementLines = sheetToObjects(SHEETS.MOV_LINES).filter(line => line.MovementID === body.movementID);
  if (!movementLines.length) throw new Error("Movement has no lines and cannot be approved.");
  // Recheck the shipment plan under the global write lock. Two drafts can be
  // created against the same remaining quantity, but only the first valid
  // approval may consume it.
  assertFbaDispatchShipmentPlan(header, movementLines);
  assertFbaReceiptShipmentPlan(header, movementLines);
  assertLinkedFbaFreebieApproval(header);
  // This check runs while the global business-write lock is held. It evaluates
  // the latest Approved stock, not the earlier quantity seen when the Draft was
  // created, so two competing drafts cannot both consume the same units.
  assertMovementStockAvailable(header, movementLines);

  updateRow(SHEETS.MOV_HEADERS, rowIndex + 2, {
    Status:          "Approved",
    ApprovedByEmail: staff.Email,
    ApprovedAt:      now(),
  });

  let shipmentLifecycle = null;
  if ((header.MovementType === "FBA Dispatch" || header.MovementType === "FBA Receipt") && header.AmazonShipmentID) {
    shipmentLifecycle = syncFbaShipmentLifecycle(header.AmazonShipmentID, staff, body.requestId, "approveMovement " + body.movementID);
  }

  writeLog("approveMovement", body.movementID, staff, isSelf ? "Approved [SELF-APPROVED]" : "Approved", body.requestId);
  writeAuditTrail("approveMovement", "Movement", body.movementID, [
    { field: "Status", oldValue: header.Status, newValue: "Approved" },
  ], staff, body.requestId, isSelf ? "Self-approved by " + staff.Role : "");
  try { notifyLowStockOnApproval(body.movementID); } catch (mailErr) { /* email is best-effort — never block approval */ }
  try { checkAnomalies(body.movementID, header, staff, isSelf); } catch (anomErr) { /* best-effort — never block approval */ }
  return { movementID: body.movementID, status: "Approved", shipmentLifecycle: shipmentLifecycle };
}

// ── Combo assembly (kitting) ────────────────────────────────────────────────
// Reads the Combo_BOM sheet (ComboProductID, ComponentProductID, Qty). One recipe
// row per component. Reusable for future combos — just add rows, no code change.
function getComboBOM(params) {
  const rows = sheetToObjects(SHEETS.COMBO_BOM);
  return (params && params.comboProductID)
    ? rows.filter(r => String(r.ComboProductID) === String(params.comboProductID))
    : rows;
}

// Assemble N units of a combo: consumes its components from MAIN_WH and produces the
// combo into MAIN_WH, as ONE "Assemble Combo" movement (Draft → approved like any other).
// getStock special-cases this type. Reversing the approved movement cleanly disassembles.
function assembleCombo(body, staff) {
  requireFields(body, ["comboProductID", "quantity"]);
  const combo = String(body.comboProductID);
  const qty   = parseFloat(body.quantity);
  if (!(qty > 0)) throw new Error("Quantity to assemble must be greater than 0.");

  const bom = sheetToObjects(SHEETS.COMBO_BOM)
    .filter(r => String(r.ComboProductID) === combo && (parseFloat(r.Qty) || 0) > 0);
  if (!bom.length) throw new Error("No recipe found for " + combo + ". Add its parts in the Combo_BOM sheet.");

  // Validate every component has enough on-hand in MAIN_WH (backend is the source of truth)
  const stock  = getStock({});
  const onHand = pid => stock
    .filter(s => s.ProductID === pid && s.LocationID === "MAIN_WH")
    .reduce((a, s) => a + (parseFloat(s.Quantity) || 0), 0);

  const componentLines = [];
  const shortages = [];
  bom.forEach(r => {
    const need = qty * (parseFloat(r.Qty) || 0);
    if (onHand(r.ComponentProductID) < need)
      shortages.push(r.ComponentProductID + " (need " + need + ", have " + onHand(r.ComponentProductID) + ")");
    componentLines.push({ productID: r.ComponentProductID, quantity: need });
  });
  if (shortages.length) throw new Error("Not enough stock in Main Warehouse to assemble: " + shortages.join("; "));

  // Output line (the combo) FIRST, then the consumed component lines.
  const lines = [{ productID: combo, quantity: qty }].concat(componentLines);

  const res = createMovement({
    movementType:          "Assemble Combo",
    sourceLocationID:      "MAIN_WH",
    destinationLocationID: "MAIN_WH",
    referenceType:         "Assembly",
    referenceNumber:       combo,
    notes:                 body.notes || ("Assemble " + qty + " x " + combo),
    lines:                 lines,
  }, staff);

  writeLog("assembleCombo", res.movementID, staff, "Assemble " + qty + " x " + combo, body.requestId);
  return { movementID: res.movementID, comboProductID: combo, quantity: qty, components: componentLines };
}

// ── Low-stock email alert (best-effort; fires after an approval) ─────────────
// Matches the in-app login alert exactly: sellable = MAIN_WH + AMAZON_FBA + FBA_TRANSIT
// (Returns Hold excluded — units need QC before sale). Emails active Founders/Co-Founders
// when a product touched by this movement is at LOW tier or worse (<=60% of ReorderLevel,
// or 0). Reuses getStock(), so it automatically respects the reversal fix.
function notifyLowStockOnApproval(movementID) {
  const SELLABLE = ["MAIN_WH","AMAZON_FBA","FBA_TRANSIT"];

  const lines = sheetToObjects(SHEETS.MOV_LINES).filter(l => l.MovementID === movementID);
  if (!lines.length) return;
  const pids = {};
  lines.forEach(l => { pids[l.ProductID] = true; });

  const products  = sheetToObjects(SHEETS.PRODUCTS);
  const stockRows = getStock({});

  const alerts = [];
  Object.keys(pids).forEach(pid => {
    const prod = products.find(p => p.ProductID === pid);
    if (!prod) return;
    const lvl = parseInt(prod.ReorderLevel, 10);
    if (isNaN(lvl) || lvl <= 0) return;
    const qty = stockRows
      .filter(r => r.ProductID === pid && SELLABLE.indexOf(r.LocationID) !== -1)
      .reduce((a, r) => a + (parseFloat(r.Quantity) || 0), 0);
    const pct  = Math.round((qty / lvl) * 100);
    const tier = qty === 0 ? "OUT OF STOCK" : (pct <= 30 ? "CRITICAL" : (pct <= 60 ? "LOW" : null));
    if (tier) alerts.push({ name: prod.ProductName || pid, sku: prod.SKU || "", qty: qty, lvl: lvl, pct: pct, tier: tier });
  });
  if (!alerts.length) return;

  const recips = operationalNotificationRecipients();
  if (!recips.length) return;

  const subject = operationalNotificationSubject("\u26A0\uFE0F Syoat low stock: " + alerts.map(a => a.name).join(", "));
  let body = "Low-stock alert triggered by approval of " + movementID + " on " + now() + ".\n\n";
  alerts.forEach(a => {
    body += "\u2022 " + a.name + (a.sku ? " (" + a.sku + ")" : "") + "\n"
         +  "    On-hand (WH + FBA + Transit): " + a.qty + " / reorder " + a.lvl + "  \u2192  " + a.pct + "%  [" + a.tier + "]\n";
  });
  body += "\nOpen the Syoat Inventory ERP to review and reorder.";

  MailApp.sendEmail(recips.join(","), subject, body);
}

// ── Private attachment storage in Google Drive ───────────────────────────────
// Files stay PRIVATE in Drive. The sheet stores opaque descriptors, never public
// view/thumbnail links. Authenticated employees retrieve bytes through
// getOperationalFile(), which also verifies the file belongs to a movement they
// are allowed to see.
function attachmentsToDocumentFile(body, movementID) {
  if (Array.isArray(body.attachmentImages) && body.attachmentImages.length) {
    return JSON.stringify(saveAttachmentsToDrive(body.attachmentImages, movementID, body.movementType));
  }
  if (body.documentFile !== undefined) return body.documentFile; // legacy path
  return undefined;
}

function extractDriveFileId(reference) {
  if (!reference) return "";
  if (typeof reference === "object" && reference.fileId) return String(reference.fileId);
  const value = String(reference);
  const query = value.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (query) return query[1];
  const path = value.match(/\/d\/([A-Za-z0-9_-]{10,})/);
  if (path) return path[1];
  if (/^[A-Za-z0-9_-]{10,}$/.test(value)) return value;
  return "";
}

function parseStoredFileReferences(documentFile) {
  if (!documentFile) return [];
  let values = [documentFile];
  if (typeof documentFile === "string" && documentFile.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(documentFile);
      if (Array.isArray(parsed)) values = parsed;
    } catch (e) { values = [documentFile]; }
  }
  return values.map(value => {
    if (value && typeof value === "object") return value;
    const fileId = extractDriveFileId(value);
    if (fileId) return { fileId: fileId, name: "Operational file", mimeType: "" };
    if (typeof value === "string" && value.startsWith("data:")) return { inlineData: value };
    return null;
  }).filter(Boolean);
}

function hardenDriveFile(file) {
  // New Drive files are private by default; this explicit call makes the policy
  // fail-safe if a parent/default ever changes. Direct viewers/editors are also
  // removed so access occurs through the authenticated ERP route only.
  file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.EDIT);
  try { file.getViewers().forEach(user => file.removeViewer(user.getEmail())); } catch (e) {}
  try { file.getEditors().forEach(user => file.removeEditor(user.getEmail())); } catch (e) {}
  try { file.setSecurityUpdateEnabled(true); } catch (e) {}
  return file;
}

function privateFileDescriptor(file) {
  return {
    fileId: file.getId(),
    name: file.getName(),
    mimeType: file.getMimeType(),
    size: file.getSize(),
  };
}

// ── Attachment folder routing (v3.2) ────────────────────────────────────────
// Routes new attachments straight into the correct Syoat/Syoat Inventory ERP/
// subfolder based on movement type, instead of the old flat "Syoat ERP
// Attachments" folder. See CLAUDE.md Section 7.5 for the folder map and the
// one-time migrateAttachmentsToFolders() below that moved existing files.
function getInventoryErpRoot() {
  const folderId = String(authProperties().getProperty(DRIVE_CONFIG.ROOT_FOLDER_PROPERTY) || "").trim();
  if (!folderId) return null;
  try { return DriveApp.getFolderById(folderId); }
  catch (error) { throw new Error("Configured operational Drive root is unavailable."); }
}

function getLegacyAttachmentsFolder() {
  const folderId = String(authProperties().getProperty(DRIVE_CONFIG.LEGACY_FOLDER_PROPERTY) || "").trim();
  if (!folderId) return null;
  try { return DriveApp.getFolderById(folderId); }
  catch (error) { throw new Error("Configured legacy attachment folder is unavailable."); }
}

function getOrCreateSubfolder(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

// Resolves a "A/B" style relative path under the ERP root, creating any
// missing folder along the way. Returns null if the ERP root itself is missing.
function resolveErpFolderPath(relativePath) {
  const root = getInventoryErpRoot();
  if (!root) return null;
  let folder = root;
  relativePath.split("/").forEach(name => { folder = getOrCreateSubfolder(folder, name); });
  return folder;
}

// MovementType -> folder path under "Syoat Inventory ERP/". Anything not
// listed here falls back to "11_Other_Attachments".
const ATTACHMENT_FOLDER_MAP = {
  "Stock In":          "02_Supplier_Invoices",
  "Damage":            "08_Damage_Photos",
  "Returns – to WH":   "09_Returns",
  "Returns – Damaged": "09_Returns",
  "Samples":           "10_Samples",
  "FBA Dispatch":      "03_FBA_Documents/02_Shipment_Plans_Labels",
  "FBA Receipt":       "03_FBA_Documents/02_Shipment_Plans_Labels",
};

function getAttachmentFolder(movementType) {
  const relPath = ATTACHMENT_FOLDER_MAP[movementType] || "11_Other_Attachments";
  const folder = resolveErpFolderPath(relPath);
  if (folder) return folder;
  throw new Error("Operational Drive root is not configured.");
}

// Decodes each data-URL, writes it privately, and returns opaque descriptors.
function saveAttachmentsToDrive(dataUrls, movementID, movementType) {
  const folder = getAttachmentFolder(movementType);
  const files = [];
  // Backstop only — the frontend now refuses the 5th attachment at selection
  // time (MAX_ATTACH in syoat-app.js). Keep these two numbers in step.
  (dataUrls || []).slice(0, 4).forEach((dataUrl, i) => {
    if (typeof dataUrl !== "string") return;
    const marker = "base64,";
    const idx = dataUrl.indexOf(marker);
    if (idx === -1) return;
    const header      = dataUrl.substring(0, idx);
    // 2026-08-06: PDFs are now stored instead of silently dropped. The picker
    // has always accepted application/pdf and the notes claimed one was
    // attached, but the frontend filtered uploads to data:image only, so the
    // file never reached Drive. Supplier invoices are usually PDFs.
    const isPdf       = header.indexOf("pdf") !== -1;
    const isPng       = header.indexOf("png") !== -1;
    const contentType = isPdf ? "application/pdf" : (isPng ? "image/png" : "image/jpeg");
    const ext         = isPdf ? ".pdf" : (isPng ? ".png" : ".jpg");
    const bytes = Utilities.base64Decode(dataUrl.substring(idx + marker.length));
    const blob  = Utilities.newBlob(bytes, contentType, (movementID || "ATT") + "_" + (i + 1) + ext);
    const file  = hardenDriveFile(folder.createFile(blob));
    files.push(privateFileDescriptor(file));
  });
  return files;
}

function getOperationalFile(body, staff) {
  requireFields(body, ["movementID", "fileId"]);
  const movements = sheetToObjects(SHEETS.MOV_HEADERS);
  const movement = movements.find(row => String(row.MovementID) === String(body.movementID));
  if (!movement) throw new Error("Operational file not found.");
  if (!capabilitiesForRole(staff.Role).includes("inventory.movements.viewAll") && normaliseEmail(movement.EnteredByEmail) !== normaliseEmail(staff.Email)) {
    throw new Error("Forbidden: this file belongs to another employee's movement.");
  }
  const allowed = parseStoredFileReferences(movement.DocumentFile)
    .some(reference => String(reference.fileId || "") === String(body.fileId));
  if (!allowed) throw new Error("Operational file not found.");

  const file = DriveApp.getFileById(String(body.fileId));
  if (file.getSize() > OPERATIONS_CONFIG.MAX_FILE_BYTES) throw new Error("This file is too large for in-app viewing. Ask a Founder for access.");
  const blob = file.getBlob();
  const mimeType = blob.getContentType() || file.getMimeType() || "application/octet-stream";
  const encoded = Utilities.base64Encode(blob.getBytes());
  writeAuditTrail("getOperationalFile", "MovementFile", body.movementID, [], staff, body.requestId || CURRENT_CORRELATION_ID, "Viewed " + file.getName());
  return {
    name: file.getName(),
    mimeType: mimeType,
    size: file.getSize(),
    dataUrl: "data:" + mimeType + ";base64," + encoded,
  };
}

// ── One-time migration: move existing attachments out of the flat
// "Syoat ERP Attachments" folder into the correct Syoat Inventory ERP
// subfolder (see ATTACHMENT_FOLDER_MAP above). Run this ONCE manually from
// the Apps Script editor: select migrateAttachmentsToFolders in the function
// dropdown and click Run. File IDs remain valid when files move folders.
function migrateAttachmentsToFolders() {
  const oldFolder = getLegacyAttachmentsFolder();
  if (!oldFolder) {
    Logger.log("No legacy attachment folder ID is configured — nothing to migrate.");
    return;
  }

  const headers = sheetToObjects(SHEETS.MOV_HEADERS);
  const typeById = {};
  headers.forEach(h => { typeById[h.MovementID] = h.MovementType; });

  const moved = {};    // destination path -> count
  const skipped = [];  // filenames we couldn't confidently route

  const files = oldFolder.getFiles();
  while (files.hasNext()) {
    const file = files.next();
    const name = file.getName();
    const m = name.match(/^(MOV-\d+)/);
    if (!m) { skipped.push(name + " (no MovementID prefix)"); continue; }

    const movementId = m[1];
    const movementType = typeById[movementId];
    if (!movementType) { skipped.push(name + " (MovementID " + movementId + " not found in Movement_Headers)"); continue; }

    const relPath = ATTACHMENT_FOLDER_MAP[movementType] || "11_Other_Attachments";
    const destFolder = resolveErpFolderPath(relPath);
    if (!destFolder) { skipped.push(name + " (ERP root folder 'Syoat Inventory ERP' not found)"); continue; }

    destFolder.addFile(file);
    const parents = file.getParents();
    while (parents.hasNext()) {
      const parent = parents.next();
      if (parent.getId() !== destFolder.getId()) parent.removeFile(file);
    }

    moved[relPath] = (moved[relPath] || 0) + 1;
  }

  Logger.log("Moved: " + JSON.stringify(moved));
  Logger.log("Skipped (" + skipped.length + "): " + skipped.join(" | "));
}

function visitDriveFolder(folder, visitor) {
  const files = folder.getFiles();
  while (files.hasNext()) visitor(files.next());
  const folders = folder.getFolders();
  while (folders.hasNext()) visitDriveFolder(folders.next(), visitor);
}

// Manual pre-deployment migration. It revokes link/domain and direct-user
// access from files under the ERP root and legacy attachment folder, then
// rewrites movement cells from old Drive URLs to private descriptors.
function normalizeOperationalFileReferences() {
  let referencesUpdated = 0;
  const movements = sheetToObjects(SHEETS.MOV_HEADERS);
  movements.forEach((movement, index) => {
    const refs = parseStoredFileReferences(movement.DocumentFile);
    if (!refs.some(ref => ref.fileId)) return;
    const normalized = refs.map(ref => ref.inlineData || {
      fileId: ref.fileId,
      name: ref.name || "Operational file",
      mimeType: ref.mimeType || "",
      size: ref.size || "",
    });
    const nextValue = JSON.stringify(normalized);
    if (nextValue !== String(movement.DocumentFile || "")) {
      updateRow(SHEETS.MOV_HEADERS, index + 2, { DocumentFile: nextValue });
      referencesUpdated++;
    }
  });
  return referencesUpdated;
}

// Safe to run repeatedly. Each invocation scans both configured roots, skips
// files already private with no direct users, and hardens only a bounded batch
// so Apps Script's execution limit cannot strand every run at the same point.
// Sheet references are normalized only after no exposed files remain.
function hardenOperationalDriveFiles() {
  return withBusinessWriteLock(function () {
    const stats = {
      checked: 0,
      alreadyPrivate: 0,
      filesHardened: 0,
      remaining: 0,
      referencesUpdated: 0,
      errors: [],
    };
    const seen = {};
    const harden = function (file) {
      if (seen[file.getId()]) return;
      seen[file.getId()] = true;
      stats.checked++;
      try {
        const privateAccess = String(file.getSharingAccess()) === String(DriveApp.Access.PRIVATE);
        const directViewers = file.getViewers().length;
        const directEditors = file.getEditors().length;
        if (privateAccess && !directViewers && !directEditors) {
          stats.alreadyPrivate++;
          return;
        }
        if (stats.filesHardened >= OPERATIONS_CONFIG.FILE_HARDEN_BATCH_SIZE) {
          stats.remaining++;
          return;
        }
        hardenDriveFile(file);
        stats.filesHardened++;
      }
      catch (error) { stats.errors.push(file.getId() + ": " + String(error.message || error)); }
    };

    const root = getInventoryErpRoot();
    if (root) visitDriveFolder(root, harden);
    const legacy = getLegacyAttachmentsFolder();
    if (legacy) visitDriveFolder(legacy, harden);

    if (stats.remaining === 0 && stats.errors.length === 0) {
      stats.referencesUpdated = normalizeOperationalFileReferences();
    }
    Logger.log("Operational file hardening: " + JSON.stringify(stats));
    return stats;
  });
}

// Read-only manual verification used before and after the migration.
function auditOperationalFilePrivacy() {
  const result = { checked: 0, private: 0, exposed: [], errors: [] };
  const seen = {};
  const inspect = function (file) {
    if (seen[file.getId()]) return;
    seen[file.getId()] = true;
    result.checked++;
    try {
      const access = String(file.getSharingAccess());
      const viewers = file.getViewers().map(user => user.getEmail());
      const editors = file.getEditors().map(user => user.getEmail());
      if (access === String(DriveApp.Access.PRIVATE) && !viewers.length && !editors.length) result.private++;
      else result.exposed.push({ fileId: file.getId(), name: file.getName(), access: access, viewers: viewers, editors: editors });
    } catch (error) {
      result.errors.push({ fileId: file.getId(), error: String(error.message || error) });
    }
  };
  const root = getInventoryErpRoot();
  if (root) visitDriveFolder(root, inspect);
  const legacy = getLegacyAttachmentsFolder();
  if (legacy) visitDriveFolder(legacy, inspect);
  Logger.log("Operational file privacy audit: " + JSON.stringify({
    checked: result.checked,
    private: result.private,
    exposedCount: result.exposed.length,
    errorCount: result.errors.length,
    exposedSample: result.exposed.slice(0, 10),
    errorSample: result.errors.slice(0, 10),
  }));
  return result;
}

// ──────────────────────────────────────────────────────────
//  Phase 2 FBA Inventory Ledger evidence import.
//  The frontend parses the Ledger SUMMARY and POSTs the latest SELLABLE
//  balance per product/FC. The raw report is archived privately, the snapshot
//  is stored once, and each variance becomes a Pending review count. Importing
//  a report never creates or approves a stock movement.
// ──────────────────────────────────────────────────────────
function getLedgerArchiveFolder() {
  var root = getInventoryErpRoot();
  if (!root) return null;
  var fbaIt = root.getFoldersByName("03_FBA_Documents");
  if (!fbaIt.hasNext()) return null;
  var fba = fbaIt.next();
  var subIt = fba.getFoldersByName("01_Inventory_Ledgers");
  return subIt.hasNext() ? subIt.next() : fba.createFolder("01_Inventory_Ledgers");
}

function saveLedgerToDrive(fileName, fileText, mime) {
  var folder = getLedgerArchiveFolder();
  if (!folder || !fileText) return null;
  var blob = Utilities.newBlob(fileText, mime || "text/csv", fileName);
  var file = hardenDriveFile(folder.createFile(blob));
  return privateFileDescriptor(file);
}

function fbaReportDateKey(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, "Asia/Kolkata", "yyyy-MM-dd");
  }
  var text = String(value || "").trim();
  var direct = text.match(/^(\d{4}-\d{2}-\d{2})/);
  if (direct) return direct[1];
  var parsed = new Date(text);
  return isNaN(parsed.getTime()) ? text : Utilities.formatDate(parsed, "Asia/Kolkata", "yyyy-MM-dd");
}

const FBA_LEDGER_ACTIVE_PROPERTY_PREFIX = "SYOAT_FBA_LEDGER_ACTIVE_";

function fbaLedgerActivePropertyKey(reportDate) {
  return FBA_LEDGER_ACTIVE_PROPERTY_PREFIX + String(reportDate || "").replace(/[^0-9]/g, "");
}

function fbaSnapshotImportKey(row) {
  var snapshotID = String(row && row.SnapshotID || "").trim();
  var match = snapshotID.match(/^LSN-(.+)-(\d{3})$/);
  return match ? match[1] : "";
}

function fbaVarianceImportKey(notes) {
  var match = String(notes || "").match(/(?:^|\|)\s*import:([A-Za-z0-9_-]+)/);
  return match ? match[1] : "";
}

function readFbaLedgerActiveImport(reportDate, rows) {
  var property = authProperties().getProperty(fbaLedgerActivePropertyKey(reportDate));
  if (property) {
    try {
      var parsed = JSON.parse(property);
      if (parsed && parsed.importKey) return parsed;
    } catch (e) { /* fall through to preserved snapshot evidence */ }
  }

  var batches = {};
  (rows || []).forEach(function (row, index) {
    if (fbaReportDateKey(row.ReportDate) !== reportDate) return;
    var importKey = fbaSnapshotImportKey(row);
    if (!importKey) return;
    var uploadedAt = String(row.UploadedAt || "");
    if (!batches[importKey]) batches[importKey] = { importKey: importKey, uploadedAt: uploadedAt, lastIndex: index, rowCount: 0 };
    batches[importKey].rowCount++;
    if (uploadedAt > batches[importKey].uploadedAt) batches[importKey].uploadedAt = uploadedAt;
    batches[importKey].lastIndex = index;
  });
  return Object.keys(batches).map(function (key) { return batches[key]; }).sort(function (left, right) {
    return left.uploadedAt === right.uploadedAt ? left.lastIndex - right.lastIndex : left.uploadedAt.localeCompare(right.uploadedAt);
  }).pop() || null;
}

function isSameFbaImportKey(left, right) {
  left = String(left || "");
  right = String(right || "");
  return !!left && !!right && (left === right || left.slice(0, 18) === right.slice(0, 18));
}

function activeFbaLedgerSnapshotRows(rows) {
  var byDate = {};
  (rows || []).forEach(function (row) {
    var reportDate = fbaReportDateKey(row.ReportDate);
    if (!reportDate) return;
    (byDate[reportDate] = byDate[reportDate] || []).push(row);
  });

  var activeRows = [];
  Object.keys(byDate).forEach(function (reportDate) {
    var active = readFbaLedgerActiveImport(reportDate, byDate[reportDate]);
    if (!active) return;
    byDate[reportDate].forEach(function (row) {
      if (!isSameFbaImportKey(fbaSnapshotImportKey(row), active.importKey)) return;
      activeRows.push(Object.assign({}, row, {
        ImportKey: active.importKey,
        FileChecksum: active.fileChecksum || "",
        IsActive: true,
      }));
    });
  });
  return activeRows;
}

// Avee is a retired external brand, not a Syoat inventory identity (D-028).
// Keep the title/brand check as the primary rule and retain the confirmed
// historical identifiers as a fail-safe for report formats without a title.
const FBA_EXCLUDED_AVEE_IDENTIFIERS = {
  B0CZP73V3Y: true,
  X0020QXF2F: true,
};

function splitFbaEvidenceRow(line, delimiter) {
  var out = [], current = "", quoted = false;
  String(line || "").split("").forEach(function (character, index, all) {
    if (character === '"') {
      if (quoted && all[index + 1] === '"') {
        current += '"';
        all[index + 1] = "";
      } else {
        quoted = !quoted;
      }
    } else if (character === delimiter && !quoted) {
      out.push(current.trim());
      current = "";
    } else {
      current += character;
    }
  });
  out.push(current.trim());
  return out;
}

function isExcludedAveeFbaIdentity(asin, fnsku, title, brand) {
  var identity = [asin, fnsku].map(function (value) { return String(value || "").trim().toUpperCase(); });
  if (identity.some(function (value) { return !!FBA_EXCLUDED_AVEE_IDENTIFIERS[value]; })) return true;
  return /(^|[^A-Z0-9])AVEE(?:\s+KIDS)?([^A-Z0-9]|$)/i.test([title, brand].join(" "));
}

function excludedAveeFbaEvidence(fileText) {
  var lines = String(fileText || "").split(/\r?\n/).filter(function (line) { return line.trim(); });
  if (!lines.length) return { asins: {}, fnskus: {}, rows: 0 };
  var delimiter = lines[0].indexOf("\t") !== -1 && lines[0].indexOf(",") === -1 ? "\t" : ",";
  var header = splitFbaEvidenceRow(lines[0], delimiter), positions = {};
  header.forEach(function (name, index) { positions[String(name || "").trim().toLowerCase()] = index; });
  var asinIndex = positions.asin, fnskuIndex = positions.fnsku;
  var titleIndex = positions.title !== undefined ? positions.title : positions["product name"];
  var brandIndex = positions.brand;
  var result = { asins: {}, fnskus: {}, rows: 0 };
  for (var index = 1; index < lines.length; index++) {
    var row = splitFbaEvidenceRow(lines[index], delimiter);
    var asin = asinIndex === undefined ? "" : row[asinIndex];
    var fnsku = fnskuIndex === undefined ? "" : row[fnskuIndex];
    var title = titleIndex === undefined ? "" : row[titleIndex];
    var brand = brandIndex === undefined ? "" : row[brandIndex];
    if (!isExcludedAveeFbaIdentity(asin, fnsku, title, brand)) continue;
    result.rows++;
    if (asin) result.asins[String(asin).trim().toUpperCase()] = true;
    if (fnsku) result.fnskus[String(fnsku).trim().toUpperCase()] = true;
  }
  return result;
}

const FBA_VARIANCE_REASON = "FBA Report Variance Review";
const FBA_VARIANCE_CLASSIFICATIONS = {
  sale_timing: "Sale timing",
  receipt: "Receipt",
  damage: "Damage or loss",
  removal: "Removal order",
  unexplained: "Unexplained",
};

const FBA_VARIANCE_RESOLUTIONS = {
  evidence_confirmed: { label: "Evidence confirmed", status: "Resolved" },
  superseded: { label: "Superseded by later evidence", status: "Superseded" },
};

function fbaVarianceReviewFromNotes(notes) {
  var match = String(notes || "").match(/\|\s*FBA_REVIEW:(\{.*\})(?=\s*\|\s*FBA_RESOLUTION:|\s*$)/);
  if (!match) return null;
  try { return JSON.parse(match[1]); } catch (e) { return null; }
}

function withoutFbaVarianceReview(notes) {
  return String(notes || "").replace(/\s*\|\s*FBA_REVIEW:\{.*\}\s*$/, "").trim();
}

function fbaVarianceResolutionFromNotes(notes) {
  var match = String(notes || "").match(/\|\s*FBA_RESOLUTION:(\{.*\})\s*$/);
  if (!match) return null;
  try { return JSON.parse(match[1]); } catch (e) { return null; }
}

function isFbaVarianceReview(count) {
  if (!count) return false;
  return count.Reason === FBA_VARIANCE_REASON || /^FBA report\s+\d{4}-\d{2}-\d{2}\b/.test(String(count.Notes || ""));
}

function createFbaReconciliation(body, staff) {
  requireRole(staff, ["Founder","Co-Founder","Admin","Manager","Warehouse Manager"]);
  var aveeEvidence = excludedAveeFbaEvidence(body.fileText);
  var excludedProductIDs = {};
  sheetToObjects(SHEETS.PRODUCTS).forEach(function (product) {
    var asin = String(product.AmazonASIN || "").trim().toUpperCase();
    var fnsku = String(product.FNSKU || "").trim().toUpperCase();
    if (aveeEvidence.asins[asin] || aveeEvidence.fnskus[fnsku] ||
        isExcludedAveeFbaIdentity(asin, fnsku, product.ProductName, product.Brand)) {
      excludedProductIDs[String(product.ProductID || "")] = true;
    }
  });
  var items = (body.items || []).filter(function (item) { return !excludedProductIDs[String(item.productID || "")]; });
  var fcSnapshotIn = (Array.isArray(body.fcSnapshot) ? body.fcSnapshot : [])
    .filter(function (row) { return !excludedProductIDs[String(row.productID || "")]; });
  // A week where every product already matches the ledger (no adjustments
  // needed) still needs its history row saved for week-over-week comparisons —
  // only reject if there's truly nothing to do at all.
  if (!items.length && !fcSnapshotIn.length) throw new Error("No products to reconcile.");
  var reportDate = fbaReportDateKey(body.reportDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) throw new Error("A valid FBA report date is required.");
  if (!String(body.fileText || "").trim()) throw new Error("The original FBA report file is required for review evidence.");

  var existingSnapshots = sheetToObjects(SHEETS.FBA_LEDGER_SNAPSHOTS);
  var previousActive = readFbaLedgerActiveImport(reportDate, existingSnapshots);
  var fileChecksum = sha256Base64Url(String(body.fileText));
  var importKey = sha256Base64Url(reportDate + "\n" + String(body.fileText));
  if (previousActive && isSameFbaImportKey(previousActive.importKey, importKey)) {
    throw new Error("Invalid FBA report import: this exact report file was already imported and is the active snapshot for " + reportDate + ". Review the existing snapshot instead of uploading it again.");
  }
  if (previousActive && !isSameFbaImportKey(body.supersedeImportKey, previousActive.importKey)) {
    throw new Error("Invalid FBA report import: this report date already has an active snapshot. Refresh the Amazon page and explicitly confirm replacement of import " + previousActive.importKey + ".");
  }

  var driveFile = null;
  try {
    if (body.fileText) {
      var ext   = (body.fileMime === "text/plain") ? ".txt" : ".csv";
      var who   = String(staffDisplayName(staff, staff.Email) || "staff").split(" ")[0];
      var stamp = reportDate;
      driveFile = saveLedgerToDrive(stamp + "_FBA-Ledger_" + who + ext, body.fileText, body.fileMime || "text/csv");
    }
  } catch (e) { driveFile = null; }
  if (!driveFile && operationalEnvironment() !== "development") {
    throw new Error("Invalid FBA report import: the original report could not be archived privately, so no snapshot or review row was created.");
  }

  var note = "FBA report " + reportDate + " | import:" + importKey + " | checksum:" + fileChecksum + (driveFile ? " | private-file:" + driveFile.fileId : "");
  var pending = 0, unchanged = 0;
  items.forEach(function (it) {
    var pid = it.productID;
    var ledgerQty = parseFloat(it.ledgerQty);
    if (!pid || isNaN(ledgerQty)) return;
    var rows = getStock({ productId: pid, locationId: "AMAZON_FBA" });
    var sys  = rows.length ? Number(rows[0].Quantity) : 0;
    var diff = ledgerQty - sys;
    if (diff === 0) { unchanged++; return; }
    var countID = nextID("CNT");
    appendRow(SHEETS.STOCK_COUNTS, {
      CountID:              countID,
      CountDateTime:        now(),
      LocationID:           "AMAZON_FBA",
      ProductID:            pid,
      SystemQty:            sys,
      PhysicalQty:          ledgerQty,
      Difference:           diff,
      CountedByEmail:       staff.Email,
      ApprovedByEmail:      "",
      Status:               "Pending",
      Reason:               FBA_VARIANCE_REASON,
      AdjustmentMovementID: "",
      Notes:                note,
    });
    recordWriteCheckpoint("StockCount", countID, "pending_fba_report_variance");
    pending++;
  });

  // 2026-07-24: persist the FULL per-product-per-FC breakdown of this upload —
  // not just the products that had a delta — so dated-snapshot comparisons
  // (Locations–FC, Recommendations, Analytics) have real history to compare
  // against instead of only ever seeing the single latest snapshot. Uploads
  // are irregular and often weekly, so "history" here means one row set per
  // report cutoff date, not a daily series. Snapshot writes fail closed so a partial
  // report import remains visible in the write-recovery queue.
  var snapshotSaved = 0;
  var uploadedAt = now();
  try {
    var fcSnapshot = fcSnapshotIn;
    fcSnapshot.forEach(function (row, index) {
      if (!row.productID || !row.fc) return;
      appendRow(SHEETS.FBA_LEDGER_SNAPSHOTS, {
        SnapshotID:      "LSN-" + importKey + "-" + String(index + 1).padStart(3, "0"),
        ReportDate:      reportDate,
        ProductID:       row.productID,
        FC:              row.fc,
        Qty:             parseFloat(row.qty) || 0,
        Sold:            parseFloat(row.sold) || 0,
        UploadedByEmail: staff.Email,
        UploadedAt:      uploadedAt,
      });
      recordWriteCheckpoint("FbaLedgerSnapshot", "LSN-" + importKey + "-" + String(index + 1).padStart(3, "0"), "snapshot_saved");
      snapshotSaved++;
    });
  } catch (e) { throw new Error("FBA report snapshot could not be saved. Review recovery status before retrying."); }

  var supersededReviewCount = 0;
  if (previousActive) {
    var latestCounts = sheetToObjects(SHEETS.STOCK_COUNTS);
    latestCounts.forEach(function (count, index) {
      if (!isFbaVarianceReview(count) || count.Status !== "Pending") return;
      if (!isSameFbaImportKey(fbaVarianceImportKey(count.Notes), previousActive.importKey)) return;
      var countReportDateMatch = String(count.Notes || "").match(/^FBA report\s+(\d{4}-\d{2}-\d{2})/);
      if (fbaReportDateKey(countReportDateMatch ? countReportDateMatch[1] : "") !== reportDate) return;
      var supersededAt = now();
      var resolution = {
        resolution: "superseded",
        resolutionLabel: FBA_VARIANCE_RESOLUTIONS.superseded.label,
        evidenceReference: "same-date import " + importKey,
        resolutionNote: "Automatically superseded by a corrected report for the same Amazon cutoff date.",
        resolvedByEmail: staff.Email,
        resolvedAt: supersededAt,
        stockChanged: false,
        supersededByImportKey: importKey,
      };
      var oldNotes = String(count.Notes || "").trim();
      updateRow(SHEETS.STOCK_COUNTS, index + 2, {
        Status: "Superseded",
        ApprovedByEmail: staff.Email,
        Notes: oldNotes + (oldNotes ? " | " : "") + "FBA_RESOLUTION:" + JSON.stringify(resolution),
      });
      recordWriteCheckpoint("StockCount", count.CountID, "same_date_evidence_superseded");
      writeAuditTrail("createFbaReconciliation", "StockCount", count.CountID, [
        { field: "Status", oldValue: count.Status, newValue: "Superseded" },
        { field: "FbaVarianceResolution", oldValue: "", newValue: "superseded" },
      ], staff, body.requestId, "Superseded by same-date import " + importKey + "; stock unchanged");
      supersededReviewCount++;
    });
  }

  authProperties().setProperty(fbaLedgerActivePropertyKey(reportDate), JSON.stringify({
    reportDate: reportDate,
    importKey: importKey,
    fileChecksum: fileChecksum,
    uploadedAt: uploadedAt,
    rowCount: snapshotSaved,
    previousImportKey: previousActive ? previousActive.importKey : "",
  }));
  recordWriteCheckpoint("FbaLedgerImport", importKey, "active_snapshot_committed");

  writeLog("createFbaReconciliation", reportDate, staff,
    "FBA evidence import " + importKey + ": " + pending + " pending review, " + unchanged + " unchanged, " + snapshotSaved + " FC-snapshot row(s), " + supersededReviewCount + " earlier unresolved row(s) superseded, " + aveeEvidence.rows + " Avee row(s) ignored. " + (driveFile ? "private-file:" + driveFile.fileId : "no-file"),
    body.requestId);
  return {
    pendingReviewCount: pending,
    unchanged: unchanged,
    snapshotSaved: snapshotSaved,
    supersededReviewCount: supersededReviewCount,
    supersededImportKey: previousActive ? previousActive.importKey : "",
    ignoredAveeRows: aveeEvidence.rows,
    ledgerArchived: !!driveFile,
    importKey: importKey,
    fileChecksum: fileChecksum,
    stockChanged: false,
  };
}

function reviewFbaVariance(body, staff) {
  requireFields(body, ["countID", "classification", "reviewNote"]);
  requireRole(staff, ["Founder","Co-Founder","Admin","Manager","Warehouse Manager"]);

  var classification = String(body.classification || "").trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(FBA_VARIANCE_CLASSIFICATIONS, classification)) {
    throw new Error("Invalid FBA variance review: choose a valid classification.");
  }
  var reviewNote = String(body.reviewNote || "").trim();
  if (reviewNote.length < 3) throw new Error("Invalid FBA variance review: add a short evidence note before saving.");
  if (reviewNote.length > 500) throw new Error("Invalid FBA variance review: notes must be 500 characters or fewer.");

  var counts = sheetToObjects(SHEETS.STOCK_COUNTS);
  var idx = counts.findIndex(function (count) { return count.CountID === body.countID; });
  if (idx === -1) throw new Error("CountID not found: " + body.countID);
  var count = counts[idx];
  if (!isFbaVarianceReview(count)) throw new Error("Invalid FBA variance review: this stock count is not an imported Amazon variance.");
  if (count.Status !== "Pending") throw new Error("Only a Pending FBA variance can be reviewed. Current status: " + count.Status);

  var previousReview = fbaVarianceReviewFromNotes(count.Notes);
  var reviewedAt = now();
  var review = {
    classification: classification,
    classificationLabel: FBA_VARIANCE_CLASSIFICATIONS[classification],
    reviewNote: reviewNote,
    reviewedByEmail: staff.Email,
    reviewedAt: reviewedAt,
  };
  var notes = withoutFbaVarianceReview(count.Notes);
  updateRow(SHEETS.STOCK_COUNTS, idx + 2, {
    Notes: notes + (notes ? " | " : "") + "FBA_REVIEW:" + JSON.stringify(review),
  });

  writeLog("reviewFbaVariance", body.countID, staff, "Classified as " + classification, body.requestId);
  writeAuditTrail("reviewFbaVariance", "StockCount", body.countID, [
    {
      field: "FbaVarianceClassification",
      oldValue: previousReview ? previousReview.classification : "",
      newValue: classification,
    },
  ], staff, body.requestId, FBA_VARIANCE_CLASSIFICATIONS[classification]);
  return {
    countID: body.countID,
    status: count.Status,
    classification: classification,
    classificationLabel: FBA_VARIANCE_CLASSIFICATIONS[classification],
    reviewedAt: reviewedAt,
  };
}

function resolveFbaVariance(body, staff) {
  requireFields(body, ["countID", "resolution", "evidenceReference", "resolutionNote", "reviewedAt", "reviewClassification", "reviewNote"]);
  requireRole(staff, ["Founder","Co-Founder","Admin","Manager","Warehouse Manager"]);

  var resolutionKey = String(body.resolution || "").trim().toLowerCase();
  var resolutionRule = FBA_VARIANCE_RESOLUTIONS[resolutionKey];
  if (!resolutionRule) throw new Error("Invalid FBA variance resolution: choose a valid resolution.");

  var evidenceReference = String(body.evidenceReference || "").trim();
  var resolutionNote = String(body.resolutionNote || "").trim();
  if (evidenceReference.length < 3 || evidenceReference.length > 160) {
    throw new Error("Invalid FBA variance resolution: add an evidence reference between 3 and 160 characters.");
  }
  if (resolutionNote.length < 3 || resolutionNote.length > 500) {
    throw new Error("Invalid FBA variance resolution: notes must be between 3 and 500 characters.");
  }

  var counts = sheetToObjects(SHEETS.STOCK_COUNTS);
  var idx = counts.findIndex(function (count) { return count.CountID === body.countID; });
  if (idx === -1) throw new Error("CountID not found: " + body.countID);
  var count = counts[idx];
  if (!isFbaVarianceReview(count)) throw new Error("Invalid FBA variance resolution: this stock count is not imported Amazon evidence.");
  if (count.Status !== "Pending") throw new Error("Only a Pending FBA variance can be resolved. Current status: " + count.Status);
  if (count.AdjustmentMovementID) throw new Error("Invalid FBA variance resolution: imported evidence cannot already have an adjustment movement.");
  if (fbaVarianceResolutionFromNotes(count.Notes)) throw new Error("Invalid FBA variance resolution: this evidence already has a resolution record.");

  var review = fbaVarianceReviewFromNotes(count.Notes);
  if (!review || !review.classification || !review.reviewedAt || !review.reviewedByEmail) {
    throw new Error("Cannot resolve this FBA variance before it is classified with evidence.");
  }
  if (review.classification === "unexplained") {
    throw new Error("Cannot resolve unexplained FBA evidence. Update the classification after obtaining evidence.");
  }
  if (String(body.reviewedAt) !== String(review.reviewedAt) ||
      String(body.reviewClassification) !== String(review.classification) ||
      String(body.reviewNote) !== String(review.reviewNote)) {
    throw new Error("Cannot resolve this FBA variance because its review changed. Refresh and review the latest evidence.");
  }
  if (String(review.reviewedByEmail).trim().toLowerCase() === String(staff.Email).trim().toLowerCase()) {
    throw new Error("Maker-checker required: the employee who classified this variance cannot resolve it.");
  }

  var resolvedAt = now();
  var resolution = {
    resolution: resolutionKey,
    resolutionLabel: resolutionRule.label,
    evidenceReference: evidenceReference,
    resolutionNote: resolutionNote,
    resolvedByEmail: staff.Email,
    resolvedAt: resolvedAt,
    stockChanged: false,
  };
  var notes = String(count.Notes || "").trim();
  updateRow(SHEETS.STOCK_COUNTS, idx + 2, {
    Status: resolutionRule.status,
    ApprovedByEmail: staff.Email,
    Notes: notes + (notes ? " | " : "") + "FBA_RESOLUTION:" + JSON.stringify(resolution),
  });

  writeLog("resolveFbaVariance", body.countID, staff,
    resolutionRule.status + " without stock change: " + resolutionKey, body.requestId);
  writeAuditTrail("resolveFbaVariance", "StockCount", body.countID, [
    { field: "Status", oldValue: count.Status, newValue: resolutionRule.status },
    { field: "FbaVarianceResolution", oldValue: "", newValue: resolutionKey },
  ], staff, body.requestId, resolutionRule.label + "; stock unchanged");
  return {
    countID: body.countID,
    status: resolutionRule.status,
    resolution: resolutionKey,
    resolutionLabel: resolutionRule.label,
    resolvedAt: resolvedAt,
    stockChanged: false,
  };
}

// Dated ledger history for snapshot-to-snapshot comparisons (Locations–FC deltas,
// Recommendations "did the refill happen", Analytics trend). One row per
// product per FC per upload — see createFbaReconciliation for how rows get
// written. Read-only, no role gate beyond normal Amazon-tab access checked
// client-side, same as getFbaShipments.
function getFbaLedgerSnapshots(params) {
  params = params || {};
  var rows;
  try { rows = activeFbaLedgerSnapshotRows(sheetToObjects(SHEETS.FBA_LEDGER_SNAPSHOTS)); } catch (e) { return []; }
  if (params.productID) rows = rows.filter(function (r) { return r.ProductID === params.productID; });
  if (params.fc)         rows = rows.filter(function (r) { return r.FC === params.fc; });
  rows.sort(function (a, b) { return String(a.ReportDate).localeCompare(String(b.ReportDate)); });
  return rows;
}

function reverseMovement(body, staff) {
  // 2026-08-06: reason is now required server-side too. The UI and the staff
  // guides both say it is mandatory, but the API accepted a reversal without one.
  requireFields(body, ["movementID","reason"]);
  requireRole(staff, ["Founder","Co-Founder","Admin","Manager","Warehouse Manager"]);

  const headers  = sheetToObjects(SHEETS.MOV_HEADERS);
  const original = headers.find(h => h.MovementID === body.movementID);
  if (!original) throw new Error("MovementID not found: " + body.movementID);
  if (original.Status !== "Approved") throw new Error("Only Approved movements can be reversed.");

  const originalLines = sheetToObjects(SHEETS.MOV_LINES).filter(l => l.MovementID === body.movementID);
  if (!originalLines.length) throw new Error("Movement has no lines and cannot be reversed.");
  const reverseID = nextID("MOV");
  const ts = now();

  const reversalHeader = {
    MovementType: "Reversal",
    SourceLocationID: original.DestinationLocationID,
    DestinationLocationID: original.SourceLocationID,
    ReferenceNumber: original.ReferenceNumber,
  };
  assertMovementStockAvailable(reversalHeader, originalLines);

  const reversalLineIDs = originalLines.map((line, idx) => {
    const lineID = reverseID + "-L" + String(idx+1).padStart(3,"0");
    appendRow(SHEETS.MOV_LINES, {
      MovementLineID:    lineID,
      MovementID:        reverseID,
      ProductID:         line.ProductID,
      BatchNumber:       line.BatchNumber       || "",
      ManufacturingDate: line.ManufacturingDate || "",
      ExpiryDate:        line.ExpiryDate        || "",
      Quantity:          parseFloat(line.Quantity),
      UnitCost:          line.UnitCost          || "",
      LineNotes:         "Reversal of " + line.MovementLineID,
    });
    return lineID;
  });

  appendRow(SHEETS.MOV_HEADERS, {
    MovementID:            reverseID,
    MovementDateTime:      ts,
    MovementType:          "Reversal",
    SourceLocationID:      original.DestinationLocationID,
    DestinationLocationID: original.SourceLocationID,
    ReferenceType:         "Reversal",
    ReferenceNumber:       original.ReferenceNumber,
    AmazonShipmentID:      "",
    AmazonDestinationFC:   "",
    CarrierTrackingNumber: "",
    DocumentFile:          "",
    Status:                "Approved",
    EnteredByEmail:        staff.Email,
    ApprovedByEmail:       staff.Email,
    ApprovedAt:            ts,
    ReversalOfMovementID:  body.movementID,
    Notes:                 body.reason || "Reversal of " + body.movementID,
  });

  const origIdx = headers.findIndex(h => h.MovementID === body.movementID);
  updateRow(SHEETS.MOV_HEADERS, origIdx + 2, { Status: "Reversed" });

  let shipmentLifecycle = null;
  if ((original.MovementType === "FBA Dispatch" || original.MovementType === "FBA Receipt") && original.AmazonShipmentID) {
    shipmentLifecycle = syncFbaShipmentLifecycle(original.AmazonShipmentID, staff, body.requestId, "reverseMovement " + body.movementID);
  }

  writeLog("reverseMovement", body.movementID, staff, "Reversed → " + reverseID, body.requestId);
  writeAuditTrail("reverseMovement", "Movement", body.movementID, [
    { field: "Status", oldValue: original.Status, newValue: "Reversed" },
  ], staff, body.requestId, "Reason: " + (body.reason || "") + " | Reversal movement: " + reverseID);
  return { originalMovementID: body.movementID, reversalMovementID: reverseID, reversalLineIDs, shipmentLifecycle };
}

function editMovement(body, staff) {
  requireFields(body, ["movementID","lines"]);
  if (!Array.isArray(body.lines) || body.lines.length === 0) throw new Error("lines must have at least one entry");
  validateMovementLines(body.lines);

  const headers  = sheetToObjects(SHEETS.MOV_HEADERS);
  const rowIndex = headers.findIndex(h => h.MovementID === body.movementID);
  if (rowIndex === -1) throw new Error("MovementID not found: " + body.movementID);
  const header = headers[rowIndex];

  if (header.Status !== "Draft") throw new Error("Only Draft movements can be edited. Reject it and create a new one instead.");

  // Only the person who entered it, or someone who can approve, may edit it
  const canEditAny = ["Founder","Co-Founder","Admin","Manager","Warehouse Manager"].includes(staff.Role);
  if (header.EnteredByEmail !== staff.Email && !canEditAny) {
    throw new Error("You can only edit movements you created.");
  }

  const headerUpdates = {};
  if (body.referenceNumber       !== undefined) headerUpdates.ReferenceNumber       = body.referenceNumber;
  if (body.carrierTrackingNumber !== undefined) headerUpdates.CarrierTrackingNumber = body.carrierTrackingNumber;
  if (body.notes                 !== undefined) headerUpdates.Notes                 = body.notes;
  if (Array.isArray(body.attachmentImages) && body.attachmentImages.length)
                                                headerUpdates.DocumentFile          = JSON.stringify(saveAttachmentsToDrive(body.attachmentImages, body.movementID));
  else if (body.documentFile     !== undefined) headerUpdates.DocumentFile          = body.documentFile;

  // Structured audit trail (v3.3): capture old→new per changed header field BEFORE
  // overwriting — this is the one place data used to be lost with no before/after record.
  const fieldChanges = Object.keys(headerUpdates)
    .filter(k => String(header[k] || "") !== String(headerUpdates[k] || ""))
    .map(k => ({ field: k, oldValue: header[k] || "", newValue: headerUpdates[k] }));

  if (Object.keys(headerUpdates).length > 0) {
    updateRow(SHEETS.MOV_HEADERS, rowIndex + 2, headerUpdates);
  }

  // Replace existing lines with the corrected set (delete bottom-up so row numbers stay valid)
  const lineSheet  = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.MOV_LINES);
  const allLines   = sheetToObjects(SHEETS.MOV_LINES);
  const oldLinesSummary = allLines
    .filter(l => l.MovementID === body.movementID)
    .map(l => l.ProductID + ":" + l.Quantity).join(", ");
  const rowsToKill = [];
  allLines.forEach((l, idx) => { if (l.MovementID === body.movementID) rowsToKill.push(idx + 2); });
  rowsToKill.sort((a, b) => b - a).forEach(r => lineSheet.deleteRow(r));

  const lineIDs = body.lines.map((line, idx) => {
    requireFields(line, ["productID","quantity"]);
    const lineID = body.movementID + "-L" + String(idx + 1).padStart(3,"0");
    appendRow(SHEETS.MOV_LINES, {
      MovementLineID:    lineID,
      MovementID:        body.movementID,
      ProductID:         line.productID,
      BatchNumber:       line.batchNumber       || "",
      ManufacturingDate: line.manufacturingDate || "",
      ExpiryDate:        line.expiryDate        || "",
      Quantity:          parseFloat(line.quantity),
      UnitCost:          parseFloat(line.unitCost) || "",
      LineNotes:         line.lineNotes         || "",
    });
    return lineID;
  });

  writeLog("editMovement", body.movementID, staff, `Edited draft — ${body.lines.length} line(s)`, body.requestId);
  const newLinesSummary = body.lines.map(l => l.productID + ":" + l.quantity).join(", ");
  writeAuditTrail("editMovement", "Movement", body.movementID,
    fieldChanges.concat([{ field: "Lines", oldValue: oldLinesSummary, newValue: newLinesSummary }]),
    staff, body.requestId, "");
  return { movementID: body.movementID, lineIDs };
}

function rejectMovement(body, staff) {
  requireFields(body, ["movementID"]);
  requireRole(staff, ["Founder","Co-Founder","Admin","Manager","Warehouse Manager"]);

  const headers  = sheetToObjects(SHEETS.MOV_HEADERS);
  const rowIndex = headers.findIndex(h => h.MovementID === body.movementID);
  if (rowIndex === -1) throw new Error("MovementID not found: " + body.movementID);
  const header = headers[rowIndex];

  if (header.Status === "Approved") throw new Error("Cannot reject an already approved movement. Use Reverse instead.");
  if (header.Status === "Rejected") throw new Error("Already rejected.");

  updateRow(SHEETS.MOV_HEADERS, rowIndex + 2, {
    Status:          "Rejected",
    ApprovedByEmail: staff.Email,
    ApprovedAt:      now(),
    Notes:           (header.Notes || "") + (body.reason ? " | Rejected: " + body.reason : " | Rejected"),
  });

  writeLog("rejectMovement", body.movementID, staff, "Rejected" + (body.reason ? ": " + body.reason : ""), body.requestId);
  writeAuditTrail("rejectMovement", "Movement", body.movementID, [
    { field: "Status", oldValue: header.Status, newValue: "Rejected" },
  ], staff, body.requestId, body.reason || "");
  return { movementID: body.movementID, status: "Rejected" };
}

function createSalesOrder(body, staff) {
  requireFields(body, ["channel","lines"]);
  if (!Array.isArray(body.lines) || body.lines.length === 0) throw new Error("lines must not be empty");
  validateMovementLines(body.lines);
  validateMovementEndpoints(body.sourceLocationID || "MAIN_WH", "CUSTOMER");

  const orderID = nextID("ORD");
  const ts = now();

  const lineIDs = body.lines.map((line, idx) => {
    const lineID = orderID + "-L" + String(idx+1).padStart(3,"0");
    appendRow(SHEETS.SALES_LINES, {
      OrderLineID: lineID,
      OrderID:     orderID,
      ProductID:   line.productID,
      Quantity:    parseFloat(line.quantity),
      UnitPrice:   parseFloat(line.unitPrice) || "",
      LineStatus:  line.lineStatus || "Pending",
      Notes:       line.notes     || "",
    });
    return lineID;
  });

  appendRow(SHEETS.SALES_ORDERS, {
    OrderID:             orderID,
    Channel:             body.channel,
    ExternalOrderNumber: body.externalOrderNumber || "",
    AWBBarcode:          body.awbBarcode          || "",
    OrderDateTime:       body.orderDateTime        || ts,
    PaymentStatus:       body.paymentStatus        || "Pending",
    FulfilmentStatus:    "Pending",
    SourceLocationID:    body.sourceLocationID     || "MAIN_WH",
    CustomerName:        body.customerName         || "",
    ImportedAt:          ts,
    DispatchMovementID:  "",
    Status:              "Active",
    Notes:               body.notes               || "",
  });

  writeLog("createSalesOrder", orderID, staff, `${body.channel} order — ${body.lines.length} line(s)`);
  return { orderID, lineIDs };
}

function dispatchSalesOrder(body, staff) {
  requireFields(body, ["orderID"]);
  const orders   = sheetToObjects(SHEETS.SALES_ORDERS);
  const orderIdx = orders.findIndex(o => o.OrderID === body.orderID);
  if (orderIdx === -1) throw new Error("OrderID not found: " + body.orderID);

  const order = orders[orderIdx];
  if (order.FulfilmentStatus === "Dispatched") throw new Error("Order already dispatched.");

  const orderLines = sheetToObjects(SHEETS.SALES_LINES)
    .filter(l => l.OrderID === body.orderID && l.LineStatus !== "Cancelled");
  if (orderLines.length === 0) throw new Error("No active lines for order " + body.orderID);

  const { movementID } = createMovement({
    movementType:          "Website Dispatch",
    sourceLocationID:      order.SourceLocationID || "MAIN_WH",
    destinationLocationID: "CUSTOMER",
    referenceType:         "Sales Order",
    referenceNumber:       body.orderID,
    carrierTrackingNumber: body.carrierTrackingNumber || "",
    notes:                 body.notes || "",
    lines: orderLines.map(l => ({ productID: l.ProductID, quantity: parseFloat(l.Quantity), lineNotes: l.OrderLineID })),
  }, staff);

  approveMovement({ movementID }, staff);

  updateRow(SHEETS.SALES_ORDERS, orderIdx + 2, {
    FulfilmentStatus:   "Dispatched",
    AWBBarcode:         body.awbBarcode || order.AWBBarcode,
    DispatchMovementID: movementID,
  });

  writeLog("dispatchSalesOrder", body.orderID, staff, "Dispatched via " + movementID);
  return { orderID: body.orderID, dispatchMovementID: movementID };
}

function createStockCount(body, staff) {
  requireFields(body, ["locationID","productID","physicalQty"]);
  requireRole(staff, ["Founder","Co-Founder","Admin","Manager","Warehouse Manager","Accounts"]);

  const stockRows = getStock({ productId: body.productID, locationId: body.locationID });
  const systemQty = stockRows.length > 0 ? stockRows[0].Quantity : 0;
  const physQty   = parseFloat(body.physicalQty);
  if (!isFinite(physQty) || physQty < 0) throw new Error("physicalQty must be a number greater than or equal to 0.");
  validateMovementLines([{ productID: body.productID, quantity: Math.max(physQty, 1) }]);
  validateMovementEndpoints(body.locationID, body.locationID);
  const diff      = physQty - systemQty;
  const countID   = nextID("CNT");

  appendRow(SHEETS.STOCK_COUNTS, {
    CountID:              countID,
    CountDateTime:        body.countDateTime || now(),
    LocationID:           body.locationID,
    ProductID:            body.productID,
    SystemQty:            systemQty,
    PhysicalQty:          physQty,
    Difference:           diff,
    CountedByEmail:       staff.Email,
    ApprovedByEmail:      "",
    Status:               "Pending",
    Reason:               body.reason || "",
    AdjustmentMovementID: "",
    Notes:                body.notes  || "",
  });

  writeLog("createStockCount", countID, staff, `${body.productID}@${body.locationID} diff:${diff}`, body.requestId);
  writeAuditTrail("createStockCount", "StockCount", countID, [], staff, body.requestId, body.productID + "@" + body.locationID + " diff:" + diff);
  return { countID, systemQty, physicalQty: physQty, difference: diff };
}

function editStockCount(body, staff) {
  requireFields(body, ["countID","physicalQty"]);
  requireRole(staff, ["Founder","Co-Founder","Admin","Manager","Warehouse Manager","Accounts"]);

  const counts = sheetToObjects(SHEETS.STOCK_COUNTS);
  const orig   = counts.find(c => c.CountID === body.countID);
  if (!orig) throw new Error("CountID not found: " + body.countID);
  if (isFbaVarianceReview(orig)) throw new Error("Invalid FBA variance review: use Review FBA Variance instead of editing an imported Amazon variance.");
  if (orig.Status === "Approved") throw new Error("Cannot edit an already approved count. Reject it first.");

  const stockRows = getStock({ productId: orig.ProductID, locationId: orig.LocationID });
  const systemQty = stockRows.length > 0 ? stockRows[0].Quantity : 0;
  const physQty   = parseFloat(body.physicalQty);
  if (!isFinite(physQty) || physQty < 0) throw new Error("physicalQty must be a number greater than or equal to 0.");
  const diff      = physQty - systemQty;
  const newCountID = nextID("CNT");

  appendRow(SHEETS.STOCK_COUNTS, {
    CountID:              newCountID,
    CountDateTime:        now(),
    LocationID:           orig.LocationID,
    ProductID:            orig.ProductID,
    SystemQty:            systemQty,
    PhysicalQty:          physQty,
    Difference:           diff,
    CountedByEmail:       staff.Email,
    ApprovedByEmail:      "",
    Status:               "Pending",
    Reason:               orig.Reason || "",
    AdjustmentMovementID: "",
    Notes:                `Corrected from ${orig.PhysicalQty} to ${physQty}. Original: ${body.countID}. ${body.notes || ""}`.trim(),
  });

  const origIdx = counts.findIndex(c => c.CountID === body.countID);
  updateRow(SHEETS.STOCK_COUNTS, origIdx + 2, {
    Status: "Rejected",
    Notes:  (orig.Notes || "") + " | Superseded by " + newCountID,
  });

  writeLog("editStockCount", body.countID, staff, `Corrected → ${newCountID}`, body.requestId);
  writeAuditTrail("editStockCount", "StockCount", body.countID, [
    { field: "PhysicalQty", oldValue: orig.PhysicalQty, newValue: physQty },
    { field: "Status",      oldValue: orig.Status,      newValue: "Rejected (superseded by " + newCountID + ")" },
  ], staff, body.requestId, "");
  return { originalCountID: body.countID, newCountID, systemQty, physicalQty: physQty, difference: diff };
}

function rejectStockCount(body, staff) {
  requireFields(body, ["countID"]);
  requireRole(staff, ["Founder","Co-Founder","Admin","Manager","Warehouse Manager"]);

  const counts = sheetToObjects(SHEETS.STOCK_COUNTS);
  const idx    = counts.findIndex(c => c.CountID === body.countID);
  if (idx === -1) throw new Error("CountID not found: " + body.countID);
  if (isFbaVarianceReview(counts[idx])) throw new Error("Invalid FBA variance review: use Review FBA Variance instead of rejecting an imported Amazon variance.");
  if (counts[idx].Status === "Approved") throw new Error("Cannot reject an already approved count.");

  updateRow(SHEETS.STOCK_COUNTS, idx + 2, {
    Status:          "Rejected",
    ApprovedByEmail: staff.Email,
    Notes:           (counts[idx].Notes || "") + " | Rejected by " + staff.Email,
  });

  writeLog("rejectStockCount", body.countID, staff, "Count rejected.", body.requestId);
  writeAuditTrail("rejectStockCount", "StockCount", body.countID, [
    { field: "Status", oldValue: counts[idx].Status, newValue: "Rejected" },
  ], staff, body.requestId, "");
  return { countID: body.countID, status: "Rejected" };
}

function approveStockCount(body, staff) {
  requireFields(body, ["countID"]);
  requireRole(staff, ["Founder","Co-Founder","Admin","Manager","Warehouse Manager"]);

  const counts = sheetToObjects(SHEETS.STOCK_COUNTS);
  const idx    = counts.findIndex(c => c.CountID === body.countID);
  if (idx === -1) throw new Error("CountID not found: " + body.countID);

  const count = counts[idx];
  if (count.Status === "Approved") throw new Error("Already approved.");
  // 2026-08-06: same hole as approveMovement. Live data has Rejected counts
  // carrying differences of +522/+141/+23/+13, so approving one would have
  // injected several hundred phantom units at AMAZON_FBA.
  if (count.Status === "Rejected") throw new Error("This count was rejected — record a new count instead of approving it.");
  if (count.Status !== "Pending") throw new Error("Only a Pending count can be approved. Current status: " + count.Status);
  if (isFbaVarianceReview(count)) {
    throw new Error("Invalid FBA variance review: an FBA report variance cannot be approved as a normal stock count. Review the shipment, receipt and Amazon exception evidence first.");
  }

  // Maker-checker (v3.3): same rule as approveMovement — Admin/Manager can't
  // approve a count they submitted themselves. Founder/Co-Founder exempt,
  // flagged distinctly in the log instead of silently allowed.
  const isSelf = count.CountedByEmail === staff.Email;
  if (isSelf && ["Admin","Manager","Warehouse Manager"].includes(staff.Role)) {
    throw new Error("Maker-checker: you submitted this count, so you can't also approve it. Ask another approver.");
  }

  const currentRows = getStock({ productId: count.ProductID, locationId: count.LocationID });
  const currentSystemQty = currentRows.length ? Number(currentRows[0].Quantity) : 0;
  if (currentSystemQty !== Number(count.SystemQty)) {
    throw new Error("Stock changed after this count was recorded (was " + count.SystemQty + ", now " + currentSystemQty + "). Record a new count.");
  }

  let adjMovID = "";
  if (parseFloat(count.Difference) !== 0) {
    const isPositive = parseFloat(count.Difference) > 0;
    const { movementID } = createMovement({
      movementType:          "Stock Adjustment",
      sourceLocationID:      isPositive ? "SUPPLIER"          : count.LocationID,
      destinationLocationID: isPositive ? count.LocationID    : "DAMAGE",
      referenceType:         "Cycle Count",
      referenceNumber:       body.countID,
      notes:                 "Adjustment from count " + body.countID,
      lines: [{ productID: count.ProductID, quantity: Math.abs(parseFloat(count.Difference)), lineNotes: "count diff" }],
    }, staff);
    approveMovement({ movementID }, staff);
    adjMovID = movementID;
  }

  updateRow(SHEETS.STOCK_COUNTS, idx + 2, {
    Status:               "Approved",
    ApprovedByEmail:      staff.Email,
    AdjustmentMovementID: adjMovID,
  });

  writeLog("approveStockCount", body.countID, staff, (isSelf ? "[SELF-APPROVED] " : "") + "Approved. Adj: " + (adjMovID || "none"), body.requestId);
  writeAuditTrail("approveStockCount", "StockCount", body.countID, [
    { field: "Status", oldValue: count.Status, newValue: "Approved" },
  ], staff, body.requestId, isSelf ? "Self-approved by " + staff.Role : "");
  return { countID: body.countID, adjustmentMovementID: adjMovID };
}

// ─────────────────────────────────────────────────────────────
//  MODULE A: SUPPORT / RETURNS TICKETS
//  Same role gate as who can create Return movements today.
//  Simpler lifecycle than Movements — no stock impact, so no
//  maker-checker approval step: Open → In Progress → Resolved → Closed.
// ─────────────────────────────────────────────────────────────

// v3.4: only Operations Manager or Founder/Co-Founder
// can create or resolve tickets. Zubedha (Warehouse) and Pushpanjali (Warehouse Manager) are
// not part of this workflow at all.
const SUPPORT_TICKET_ROLES = ["Founder","Co-Founder","Operations Manager"];

// v3.6: a ticket links to the movement that actually matters to the customer's query —
// the order that was shipped to them (Website – WH Ship, Flipkart Dispatch, Firstcry
// Dispatch) since most Support queries are about a new order, before or after delivery —
// not just to what came back to the warehouse (kept too, since some tickets are opened
// after a physical return). Keep this in sync with TICKET_LINKABLE_MOVEMENT_TYPES_FE in
// syoat-app.js. Website – FBA Ship and FBA Dispatch are deliberately excluded (Lalith's call).
const TICKET_LINKABLE_MOVEMENT_TYPES = ["Website – WH Ship", "Flipkart Dispatch", "Firstcry Dispatch", "Returns – to WH", "Returns – Damaged", "Damage"];

function validateLinkedMovementID(movementID) {
  if (!movementID) return;
  const mv = sheetToObjects(SHEETS.MOV_HEADERS).find(m => m.MovementID === movementID);
  if (!mv) throw new Error("Linked MovementID not found: " + movementID);
  if (!TICKET_LINKABLE_MOVEMENT_TYPES.includes(mv.MovementType)) {
    throw new Error("MovementID " + movementID + " is a '" + mv.MovementType + "' movement — that type can't be linked to a ticket.");
  }
}

function getSupportTickets(params) {
  let rows = sheetToObjects(SHEETS.SUPPORT_TICKETS);
  if (params && params.status)    rows = rows.filter(r => r.Status === params.status);
  if (params && params.productId) rows = rows.filter(r => r.ProductID === params.productId);
  return rows.sort((a, b) => _idNum(b.TicketID) - _idNum(a.TicketID));
}

function createSupportTicket(body, staff) {
  requireFields(body, ["customerName","reasonCode","description"]);
  requireRole(staff, SUPPORT_TICKET_ROLES);
  validateLinkedMovementID(body.linkedMovementID);

  const ticketID = nextID("TKT");
  appendRow(SHEETS.SUPPORT_TICKETS, {
    TicketID:         ticketID,
    TicketDateTime:   now(),
    CustomerName:     body.customerName,
    ContactInfo:      body.contactInfo      || "",
    Channel:          body.channel          || "",
    ProductID:        body.productID        || "",
    ReasonCode:       body.reasonCode,
    Description:      body.description,
    LinkedMovementID: body.linkedMovementID || "",
    Status:           "Open",
    Resolution:       "",
    CreatedByEmail:   staff.Email,
    ResolvedByEmail:  "",
    ResolvedAt:       "",
    Notes:            body.notes || "",
  });

  writeLog("createSupportTicket", ticketID, staff, `${body.reasonCode} — ${body.customerName}`, body.requestId);
  writeAuditTrail("createSupportTicket", "SupportTicket", ticketID, [], staff, body.requestId, body.reasonCode + " — " + body.customerName);
  return { ticketID, status: "Open" };
}

// v3.5: status is now optional — this lets Operations Manager or Founder/Co-Founder attach or
// change the Linked Movement ID later, once the Return/Damage movement actually exists, without
// forcing a status change at the same time. At least one of status/resolution/notes/
// linkedMovementID must be provided.
function updateSupportTicket(body, staff) {
  requireFields(body, ["ticketID"]);
  requireRole(staff, SUPPORT_TICKET_ROLES);

  const tickets = sheetToObjects(SHEETS.SUPPORT_TICKETS);
  const idx = tickets.findIndex(t => t.TicketID === body.ticketID);
  if (idx === -1) throw new Error("TicketID not found: " + body.ticketID);
  const orig = tickets[idx];

  const updates = {};
  if (body.status !== undefined) {
    const validStatuses = ["Open","In Progress","Resolved","Closed"];
    if (!validStatuses.includes(body.status)) throw new Error("Invalid status: " + body.status);
    updates.Status = body.status;
  }
  if (body.resolution !== undefined) updates.Resolution = body.resolution;
  if (body.notes !== undefined)      updates.Notes = body.notes;
  if (body.linkedMovementID !== undefined) {
    validateLinkedMovementID(body.linkedMovementID);
    updates.LinkedMovementID = body.linkedMovementID;
  }
  if (Object.keys(updates).length === 0) throw new Error("Nothing to update.");

  if (updates.Status === "Resolved" || updates.Status === "Closed") {
    updates.ResolvedByEmail = staff.Email;
    updates.ResolvedAt      = now();
  }

  updateRow(SHEETS.SUPPORT_TICKETS, idx + 2, updates);

  const changes = [];
  if (updates.Status !== undefined)           changes.push({ field: "Status", oldValue: orig.Status, newValue: updates.Status });
  if (updates.LinkedMovementID !== undefined) changes.push({ field: "LinkedMovementID", oldValue: orig.LinkedMovementID, newValue: updates.LinkedMovementID });

  writeLog("updateSupportTicket", body.ticketID, staff,
    (updates.Status !== undefined ? `${orig.Status} → ${updates.Status}` : "updated") +
    (updates.LinkedMovementID !== undefined ? " | linked " + (updates.LinkedMovementID || "(cleared)") : ""),
    body.requestId);
  writeAuditTrail("updateSupportTicket", "SupportTicket", body.ticketID, changes, staff, body.requestId, body.resolution || "");
  return { ticketID: body.ticketID, status: updates.Status || orig.Status, linkedMovementID: updates.LinkedMovementID !== undefined ? updates.LinkedMovementID : orig.LinkedMovementID };
}

function logChange(body, staff) {
  writeLog(body.module || "manual", body.ref || "-", staff, body.description || "");
  return { logged: true };
}

// ─────────────────────────────────────────────────────────────
//  MODULE B: PURCHASING / SUPPLIER POs (2026-07-19, roles revised 2026-07-19)
//  Founder and Co-Founder are the only top-authority roles. Create and
//  approve are now split into two tiers, not one shared list:
//    - Create:  Founder, Co-Founder, Warehouse Manager (Pushpanjali creates POs)
//    - Approve/Reject/Close: Founder, Co-Founder only (Warehouse Manager cannot
//      approve her own or anyone else's PO — a PO commits real money, so the
//      sign-off stays with the top tier)
//  Warehouse Operator (Zubedha) and everyone else can see the Purchasing tab
//  read-only (to know what's expected when linking a Stock In to a PO) but
//  cannot create/approve/reject/close — enforced here server-side, not just
//  hidden client-side.
//  Stock In movements optionally link back to a PO (Movement_Headers gains
//  PurchaseOrderID) — received quantity is computed dynamically from
//  approved Stock In movements against that PO, mirroring how getStock()
//  derives on-hand stock from movements rather than storing a running total.
// ─────────────────────────────────────────────────────────────

const PURCHASE_ORDER_CREATE_ROLES  = ["Founder","Co-Founder","Warehouse Manager"];
const PURCHASE_ORDER_APPROVE_ROLES = ["Founder","Co-Founder"];

function getSuppliers(params) {
  const rows = sheetToObjects(SHEETS.SUPPLIERS);
  return (params && params.status === "all") ? rows : rows.filter(r => r.Status === "Active");
}

// { [POID]: { [ProductID]: receivedQty } } — summed from Approved "Stock In"
// movements whose Movement_Headers.PurchaseOrderID matches. Draft/Rejected
// Stock In movements don't count, same as getStock() only counting Approved.
function receivedQtyByPO() {
  const result = {};
  const headers = sheetToObjects(SHEETS.MOV_HEADERS)
    .filter(h => h.Status === "Approved" && h.MovementType === "Stock In" && h.PurchaseOrderID);
  const headerByMovID = {};
  headers.forEach(h => { headerByMovID[h.MovementID] = h; });
  sheetToObjects(SHEETS.MOV_LINES).forEach(line => {
    const h = headerByMovID[line.MovementID];
    if (!h) return;
    const poid = h.PurchaseOrderID;
    result[poid] = result[poid] || {};
    result[poid][line.ProductID] = (result[poid][line.ProductID] || 0) + (parseFloat(line.Quantity) || 0);
  });
  return result;
}

function getPurchaseOrders(params) {
  params = params || {};
  let headers = sheetToObjects(SHEETS.PURCHASE_ORDERS);
  if (params.status)     headers = headers.filter(h => h.Status === params.status);
  if (params.supplierId) headers = headers.filter(h => h.SupplierID === params.supplierId);
  headers.sort((a, b) => _idNum(b.POID) - _idNum(a.POID));

  if (params.includeLines === "true") {
    const allLines = sheetToObjects(SHEETS.PURCHASE_ORDER_LINES);
    const received = receivedQtyByPO();
    headers = headers.map(h => ({
      ...h,
      lines: allLines.filter(l => l.POID === h.POID).map(l => ({
        ...l,
        ReceivedQty: (received[h.POID] && received[h.POID][l.ProductID]) || 0,
      })),
    }));
  }
  return headers;
}

function createPurchaseOrder(body, staff) {
  requireFields(body, ["supplierID","lines"]);
  requireRole(staff, PURCHASE_ORDER_CREATE_ROLES);
  if (!Array.isArray(body.lines) || body.lines.length === 0) throw new Error("A purchase order needs at least one line item.");
  const supplier = sheetToObjects(SHEETS.SUPPLIERS).find(row => String(row.SupplierID) === String(body.supplierID) && String(row.Status) === "Active");
  if (!supplier) throw new Error("Unknown or inactive SupplierID: " + body.supplierID);
  validateMovementLines(body.lines.map(line => ({ productID: line.productID, quantity: line.qty })));

  const poID = nextID("PO");
  const ts = now();

  let totalAmount = 0, totalGST = 0;
  const lineRows = body.lines.map((line, idx) => {
    requireFields(line, ["productID","qty","rate"]);
    const qty   = parseFloat(line.qty);
    const rate  = parseFloat(line.rate);
    if (!isFinite(qty) || qty <= 0) throw new Error("PO line " + (idx + 1) + ": qty must be greater than 0.");
    if (!isFinite(rate) || rate < 0) throw new Error("PO line " + (idx + 1) + ": rate cannot be negative.");
    const assessable = qty * rate;
    const cgst  = parseFloat(line.cgst) || 0;
    const sgst  = parseFloat(line.sgst) || 0;
    const igst  = parseFloat(line.igst) || 0;
    const amount = assessable + cgst + sgst + igst;
    totalAmount += assessable;
    totalGST    += (cgst + sgst + igst);
    return {
      POLineID:        poID + "-L" + String(idx + 1).padStart(3,"0"),
      POID:            poID,
      ProductID:       line.productID,
      HSNCode:         line.hsnCode  || "",
      BoxSize:         line.boxSize  || "",
      PackSize:        line.packSize || "",
      PackType:        line.packType || "",
      Qty:             qty,
      UOM:             line.uom || "NUM",
      Rate:            rate,
      MRP:             line.mrp || "",
      AssessableValue: assessable,
      TaxableValue:    assessable,
      GSTPercent:      parseFloat(line.gstPercent) || 0,
      CGST:            cgst,
      SGST:            sgst,
      IGST:            igst,
      Amount:          amount,
    };
  });

  // Lines first, header last: the header is the visible commit marker.
  lineRows.forEach(row => appendRow(SHEETS.PURCHASE_ORDER_LINES, row));
  appendRow(SHEETS.PURCHASE_ORDERS, {
    POID:                 poID,
    PODateTime:           ts,
    SupplierID:           body.supplierID,
    ExpectedDeliveryDate: body.expectedDeliveryDate || "",
    Status:               "Draft",
    CreatedByEmail:       staff.Email,
    ApprovedByEmail:      "",
    ApprovedAt:           "",
    Notes:                body.notes || "",
    TotalAmount:          totalAmount,
    TotalGST:             totalGST,
    GrandTotal:           totalAmount + totalGST,
  });

  writeLog("createPurchaseOrder", poID, staff, "Created PO — " + body.lines.length + " line(s), supplier " + body.supplierID, body.requestId);
  writeAuditTrail("createPurchaseOrder", "PurchaseOrder", poID, [], staff, body.requestId, "Supplier " + body.supplierID);
  return { poID: poID };
}

function approvePurchaseOrder(body, staff) {
  requireFields(body, ["poID"]);
  requireRole(staff, PURCHASE_ORDER_APPROVE_ROLES);

  const headers = sheetToObjects(SHEETS.PURCHASE_ORDERS);
  const idx = headers.findIndex(h => h.POID === body.poID);
  if (idx === -1) throw new Error("POID not found: " + body.poID);
  const po = headers[idx];
  if (po.Status !== "Draft") throw new Error("Only a Draft PO can be approved. Current status: " + po.Status);

  // No maker-checker block here anymore: only Founder/Co-Founder can reach
  // this function at all (Warehouse Manager, who creates POs, is not in
  // PURCHASE_ORDER_APPROVE_ROLES and can never call this). Founder/Co-Founder
  // self-approving their own PO is allowed but flagged, same convention used
  // everywhere else in this app for that tier.
  const isSelf = po.CreatedByEmail === staff.Email;

  updateRow(SHEETS.PURCHASE_ORDERS, idx + 2, {
    Status:          "Approved",
    ApprovedByEmail: staff.Email,
    ApprovedAt:      now(),
  });

  writeLog("approvePurchaseOrder", body.poID, staff, isSelf ? "Approved [SELF-APPROVED]" : "Approved", body.requestId);
  writeAuditTrail("approvePurchaseOrder", "PurchaseOrder", body.poID, [
    { field: "Status", oldValue: po.Status, newValue: "Approved" },
  ], staff, body.requestId, isSelf ? "Self-approved by " + staff.Role : "");
  return { poID: body.poID, status: "Approved" };
}

function rejectPurchaseOrder(body, staff) {
  requireFields(body, ["poID"]);
  requireRole(staff, PURCHASE_ORDER_APPROVE_ROLES);

  const headers = sheetToObjects(SHEETS.PURCHASE_ORDERS);
  const idx = headers.findIndex(h => h.POID === body.poID);
  if (idx === -1) throw new Error("POID not found: " + body.poID);
  const po = headers[idx];
  if (po.Status !== "Draft") throw new Error("Only a Draft PO can be rejected.");

  updateRow(SHEETS.PURCHASE_ORDERS, idx + 2, {
    Status: "Rejected",
    ApprovedByEmail: staff.Email,
    ApprovedAt: now(),
    Notes: (po.Notes || "") + (body.reason ? " | Rejected: " + body.reason : " | Rejected"),
  });

  writeLog("rejectPurchaseOrder", body.poID, staff, "Rejected" + (body.reason ? ": " + body.reason : ""), body.requestId);
  writeAuditTrail("rejectPurchaseOrder", "PurchaseOrder", body.poID, [
    { field: "Status", oldValue: po.Status, newValue: "Rejected" },
  ], staff, body.requestId, body.reason || "");
  return { poID: body.poID, status: "Rejected" };
}

// Manual close — for when a PO is settled (fully received, or a shortage was
// accepted) and shouldn't keep showing as an open, waiting-on-goods PO. Only
// an Approved PO can be closed; received-quantity comparison is still visible
// on the PO itself (via getPurchaseOrders' computed ReceivedQty) so closing
// doesn't hide whether it was actually fulfilled in full.
function closePurchaseOrder(body, staff) {
  requireFields(body, ["poID"]);
  requireRole(staff, PURCHASE_ORDER_APPROVE_ROLES);

  const headers = sheetToObjects(SHEETS.PURCHASE_ORDERS);
  const idx = headers.findIndex(h => h.POID === body.poID);
  if (idx === -1) throw new Error("POID not found: " + body.poID);
  const po = headers[idx];
  if (po.Status !== "Approved") throw new Error("Only an Approved PO can be closed.");

  updateRow(SHEETS.PURCHASE_ORDERS, idx + 2, {
    Status: "Closed",
    Notes: (po.Notes || "") + (body.reason ? " | Closed: " + body.reason : " | Closed"),
  });

  writeLog("closePurchaseOrder", body.poID, staff, "Closed" + (body.reason ? ": " + body.reason : ""), body.requestId);
  writeAuditTrail("closePurchaseOrder", "PurchaseOrder", body.poID, [
    { field: "Status", oldValue: po.Status, newValue: "Closed" },
  ], staff, body.requestId, body.reason || "");
  return { poID: body.poID, status: "Closed" };
}

// ─────────────────────────────────────────────────────────────
//  MODULE C: FBA SHIPMENT TRACKING (2026-07-19)
//  Controlled-chain design, same pattern as Module B's PO↔Stock-In linking:
//  Managers create an FBA shipment plan with a destination FC and expected
//  product lines. Staff who may record FBA Dispatch receive only a minimal
//  open-shipment picker (shipment ID, destination, status and remaining
//  quantities); they do not receive the full Amazon module data. Creation and
//  approval both validate the dispatch against the latest remaining plan.
//  Amazon-tab roles retain the full shipment lifecycle and correction tools.
//  Reuses the existing (previously unused) Movement_Headers.AmazonShipmentID
//  column to store the link — no new Movement_Headers column needed.
//  Roles mirror who already sees the Amazon tab today.
// ─────────────────────────────────────────────────────────────

const FBA_SHIPMENT_ROLES = ["Founder","Co-Founder","Admin","Manager","Warehouse Manager"];
const FBA_SHIPMENT_STATUSES = ["Working","Shipped","In Transit","Receiving","Received"];
const FBA_SHIPMENT_AMAZON_REFERENCE_FIELD = "AmazonReferenceID";
// Undoing a link is a correction to already-approved audit data, not a routine
// action — deliberately a higher bar than linking itself (which Warehouse
// Manager can do). Founder/Co-Founder only, matching how Reversal is gated.
const UNLINK_SHIPMENT_ROLES = ["Founder","Co-Founder"];

function fbaFreebieProductIDs() {
  const result = {};
  sheetToObjects(SHEETS.PRODUCTS).forEach(function (product) {
    if (String(product.ItemType || "").trim().toLowerCase() === "freebie") {
      result[String(product.ProductID || "").trim()] = true;
    }
  });
  return result;
}

function assertNoFbaWorkflowFreebies(lines, workflowName, freebieProductIDs) {
  const freebies = freebieProductIDs || fbaFreebieProductIDs();
  const found = {};
  (lines || []).forEach(function (line) {
    const productID = String(line.ProductID || line.productID || "").trim();
    if (freebies[productID]) found[productID] = true;
  });
  const productIDs = Object.keys(found);
  if (productIDs.length) {
    throw new Error("Invalid " + workflowName + ": Freebie products must be recorded only as a separate linked Samples movement and must never enter FBA Transit or FBA Receipt: " + productIDs.join(", "));
  }
}

// { [ShipmentID]: { shipped: {[ProductID]: qty}, received: {[ProductID]: qty} } }
// — summed from Approved FBA Dispatch / FBA Receipt movements whose
// Movement_Headers.AmazonShipmentID matches. Mirrors receivedQtyByPO()'s
// derive-don't-store pattern.
function shipmentQtyTotals(freebieProductIDs) {
  const result = {};
  const freebies = freebieProductIDs || fbaFreebieProductIDs();
  const headers = sheetToObjects(SHEETS.MOV_HEADERS)
    .filter(h => h.Status === "Approved" && h.AmazonShipmentID &&
      (h.MovementType === "FBA Dispatch" || h.MovementType === "FBA Receipt"));
  const headerByMovID = {};
  headers.forEach(h => { headerByMovID[h.MovementID] = h; });
  sheetToObjects(SHEETS.MOV_LINES).forEach(line => {
    const h = headerByMovID[line.MovementID];
    if (!h) return;
    if (freebies[String(line.ProductID || "").trim()]) return;
    const sid = h.AmazonShipmentID;
    result[sid] = result[sid] || { shipped: {}, received: {} };
    const bucket = h.MovementType === "FBA Dispatch" ? result[sid].shipped : result[sid].received;
    bucket[line.ProductID] = (bucket[line.ProductID] || 0) + (parseFloat(line.Quantity) || 0);
  });
  return result;
}

// Shipment lifecycle is evidence-driven. A shipment is not closed merely
// because somebody selected "Received": every planned unit must first have an
// Approved FBA Dispatch and every dispatched unit must then have an Approved
// FBA Receipt. Classified shortages/excesses are intentionally not part of the
// equation until the separate exception workflow (Phase 2 P0-2) is implemented.
function deriveFbaShipmentLifecycle(shipmentID, data) {
  data = data || {};
  const shipments = data.shipments || sheetToObjects(SHEETS.FBA_SHIPMENTS);
  const shipment = shipments.find(row => String(row.ShipmentID) === String(shipmentID));
  if (!shipment) throw new Error("ShipmentID not found: " + shipmentID);

  const allLines = data.lines || sheetToObjects(SHEETS.FBA_SHIPMENT_LINES);
  const freebies = data.freebieProductIDs || fbaFreebieProductIDs();
  const totalsByShipment = data.totals || shipmentQtyTotals(freebies);
  const totals = totalsByShipment[shipment.ShipmentID] || { shipped: {}, received: {} };
  const expected = {};
  const shipmentPlanLines = allLines.filter(line => String(line.ShipmentID) === String(shipment.ShipmentID));
  shipmentPlanLines.filter(line => !freebies[String(line.ProductID || "").trim()]).forEach(line => {
    const productID = String(line.ProductID || "");
    expected[productID] = (expected[productID] || 0) + (parseFloat(line.ExpectedQty) || 0);
  });

  const productIDs = {};
  Object.keys(expected).forEach(productID => { productIDs[productID] = true; });
  Object.keys(totals.shipped || {}).forEach(productID => { productIDs[productID] = true; });
  Object.keys(totals.received || {}).forEach(productID => { productIDs[productID] = true; });

  const lines = Object.keys(productIDs).map(productID => {
    const expectedQty = parseFloat(expected[productID]) || 0;
    const dispatchedQty = parseFloat((totals.shipped || {})[productID]) || 0;
    const receivedQty = parseFloat((totals.received || {})[productID]) || 0;
    return {
      productID: productID,
      expectedQty: expectedQty,
      dispatchedQty: dispatchedQty,
      receivedQty: receivedQty,
      remainingToDispatch: Math.max(0, expectedQty - dispatchedQty),
      remainingInTransit: Math.max(0, dispatchedQty - receivedQty),
      quantityMismatch: dispatchedQty > expectedQty || receivedQty > dispatchedQty,
    };
  });

  const totalExpected = lines.reduce((sum, line) => sum + line.expectedQty, 0);
  const totalDispatched = lines.reduce((sum, line) => sum + line.dispatchedQty, 0);
  const totalReceived = lines.reduce((sum, line) => sum + line.receivedQty, 0);
  const hasQuantityMismatch = lines.some(line => line.quantityMismatch);
  const fullyDispatched = totalExpected > 0 && lines.every(line => line.dispatchedQty === line.expectedQty);
  const fullyReceived = totalDispatched > 0 && lines.every(line => line.receivedQty === line.dispatchedQty);
  const closureReady = fullyDispatched && fullyReceived && !hasQuantityMismatch;

  let status = "Working";
  let reason = "Waiting for an Approved FBA Dispatch.";
  if (closureReady) {
    status = "Received";
    reason = "All planned units were dispatched and all dispatched units have Approved FBA Receipt evidence.";
  } else if (totalReceived > 0) {
    status = "Receiving";
    reason = "Amazon receipt evidence is partial; planned or dispatched quantities remain open.";
  } else if (totalDispatched > 0) {
    status = "In Transit";
    reason = "Approved dispatch exists; no Approved FBA Receipt has been recorded yet.";
  }

  return {
    shipmentID: shipment.ShipmentID,
    storedStatus: String(shipment.Status || ""),
    status: status,
    statusMismatch: String(shipment.Status || "") !== status,
    closureReady: closureReady,
    fullyDispatched: fullyDispatched,
    fullyReceived: fullyReceived,
    hasQuantityMismatch: hasQuantityMismatch,
    totalExpected: totalExpected,
    totalDispatched: totalDispatched,
    totalReceived: totalReceived,
    excludedFreebiePlanLines: shipmentPlanLines.filter(line => freebies[String(line.ProductID || "").trim()]).length,
    excludedFreebiePlanQty: shipmentPlanLines
      .filter(line => freebies[String(line.ProductID || "").trim()])
      .reduce((sum, line) => sum + (parseFloat(line.ExpectedQty) || 0), 0),
    remainingToDispatch: lines.reduce((sum, line) => sum + line.remainingToDispatch, 0),
    remainingInTransit: lines.reduce((sum, line) => sum + line.remainingInTransit, 0),
    reason: reason,
    lines: lines,
  };
}

function syncFbaShipmentLifecycle(shipmentID, staff, requestId, sourceAction) {
  const shipments = sheetToObjects(SHEETS.FBA_SHIPMENTS);
  const idx = shipments.findIndex(row => String(row.ShipmentID) === String(shipmentID));
  if (idx === -1) throw new Error("ShipmentID not found: " + shipmentID);
  const shipment = shipments[idx];
  const lifecycle = deriveFbaShipmentLifecycle(shipmentID, { shipments: shipments });
  if (!lifecycle.statusMismatch) return Object.assign({ changed: false }, lifecycle);

  const updates = { Status: lifecycle.status };
  updates.ClosedAt = lifecycle.status === "Received" ? (shipment.ClosedAt || now()) : "";
  updateRow(SHEETS.FBA_SHIPMENTS, idx + 2, updates);
  writeLog("syncFbaShipmentLifecycle", shipmentID, staff,
    lifecycle.storedStatus + " → " + lifecycle.status + " from " + sourceAction, requestId);
  writeAuditTrail("syncFbaShipmentLifecycle", "FbaShipment", shipmentID, [
    { field: "Status", oldValue: lifecycle.storedStatus, newValue: lifecycle.status },
    { field: "ClosedAt", oldValue: shipment.ClosedAt || "", newValue: updates.ClosedAt },
  ], staff, requestId, lifecycle.reason + " Source: " + sourceAction);
  return Object.assign({ changed: true }, lifecycle);
}

// Minimal shipment-plan view for employees who may record an FBA Dispatch but
// do not have access to the full Amazon module. Never returns creator identity,
// notes, files, reconciliation history or other Amazon operational detail.
function getFbaDispatchShipmentOptions(staff) {
  requireRole(staff, ["Founder","Co-Founder","Admin","Manager","Warehouse Manager","Warehouse","Warehouse Operator"]);
  checkFeatureGate("FBA Dispatch", staff.Role);

  const freebies = fbaFreebieProductIDs();
  const totals = shipmentQtyTotals(freebies);
  const allLines = sheetToObjects(SHEETS.FBA_SHIPMENT_LINES);
  const shipments = sheetToObjects(SHEETS.FBA_SHIPMENTS);
  const lifecycleData = { shipments: shipments, lines: allLines, totals: totals, freebieProductIDs: freebies };
  return shipments
    .filter(shipment => !deriveFbaShipmentLifecycle(shipment.ShipmentID, lifecycleData).closureReady)
    .map(shipment => {
      const lifecycle = deriveFbaShipmentLifecycle(shipment.ShipmentID, lifecycleData);
      const shipped = (totals[shipment.ShipmentID] && totals[shipment.ShipmentID].shipped) || {};
      const lines = allLines
        .filter(line => line.ShipmentID === shipment.ShipmentID && !freebies[String(line.ProductID || "").trim()])
        .map(line => {
          const expectedQty = parseFloat(line.ExpectedQty) || 0;
          const dispatchedQty = parseFloat(shipped[line.ProductID]) || 0;
          return {
            productID: line.ProductID,
            expectedQty: expectedQty,
            dispatchedQty: dispatchedQty,
            remainingQty: Math.max(0, expectedQty - dispatchedQty),
          };
        })
        .filter(line => line.remainingQty > 0);
      return {
        shipmentID: shipment.ShipmentID,
        amazonReferenceID: shipment[FBA_SHIPMENT_AMAZON_REFERENCE_FIELD] || "",
        destinationFC: shipment.DestinationFC,
        status: lifecycle.status,
        lines: lines,
      };
    })
    .filter(shipment => shipment.lines.length > 0)
    .sort((a, b) => _idNum(b.shipmentID) - _idNum(a.shipmentID));
}

// Minimal shipment view for an FBA Receipt. Unlike the dispatch picker, this
// is derived from Approved linked dispatches rather than planned quantities.
// A plan becomes receivable only after stock actually moved to FBA_TRANSIT.
function getFbaReceiptShipmentOptions(staff) {
  requireRole(staff, FBA_SHIPMENT_ROLES);
  checkFeatureGate("FBA Receipt", staff.Role);

  const freebies = fbaFreebieProductIDs();
  const totals = shipmentQtyTotals(freebies);
  const allLines = sheetToObjects(SHEETS.FBA_SHIPMENT_LINES);
  const shipments = sheetToObjects(SHEETS.FBA_SHIPMENTS);
  const lifecycleData = { shipments: shipments, lines: allLines, totals: totals, freebieProductIDs: freebies };
  return shipments
    .map(shipment => {
      const lifecycle = deriveFbaShipmentLifecycle(shipment.ShipmentID, lifecycleData);
      const shipmentTotals = totals[shipment.ShipmentID] || { shipped: {}, received: {} };
      const productIDs = {};
      allLines
        .filter(line => line.ShipmentID === shipment.ShipmentID && !freebies[String(line.ProductID || "").trim()])
        .forEach(line => { productIDs[String(line.ProductID)] = true; });
      Object.keys(shipmentTotals.shipped || {}).forEach(productID => { productIDs[String(productID)] = true; });

      const lines = Object.keys(productIDs).map(productID => {
        const dispatchedQty = parseFloat((shipmentTotals.shipped || {})[productID]) || 0;
        const receivedQty = parseFloat((shipmentTotals.received || {})[productID]) || 0;
        return {
          productID: productID,
          dispatchedQty: dispatchedQty,
          receivedQty: receivedQty,
          remainingQty: Math.max(0, dispatchedQty - receivedQty),
        };
      }).filter(line => line.remainingQty > 0);

      return {
        shipmentID: shipment.ShipmentID,
        amazonReferenceID: shipment[FBA_SHIPMENT_AMAZON_REFERENCE_FIELD] || "",
        destinationFC: shipment.DestinationFC,
        status: lifecycle.status,
        lines: lines,
      };
    })
    .filter(shipment => shipment.lines.length > 0)
    .sort((a, b) => _idNum(b.shipmentID) - _idNum(a.shipmentID));
}

function assertFbaDispatchShipmentPlan(header, lines) {
  const movementType = String(header.MovementType || header.movementType || "");
  if (movementType !== "FBA Dispatch") return;
  const freebies = fbaFreebieProductIDs();
  assertNoFbaWorkflowFreebies(lines, "FBA Dispatch", freebies);

  const shipmentID = String(header.AmazonShipmentID || header.amazonShipmentID || "").trim();
  const referenceNumber = String(header.ReferenceNumber || header.referenceNumber || "").trim();
  if (!shipmentID) throw new Error("Invalid FBA Dispatch: select an open FBA shipment before recording this dispatch.");
  if (!referenceNumber) throw new Error("Invalid FBA Dispatch: enter the Amazon Shipment ID in Reference No.");

  const source = String(header.SourceLocationID || header.sourceLocationID || "");
  const destination = String(header.DestinationLocationID || header.destinationLocationID || "");
  if (source !== "MAIN_WH" || destination !== "FBA_TRANSIT") {
    throw new Error("Invalid FBA Dispatch: stock must move from MAIN_WH to FBA_TRANSIT.");
  }

  const shipment = sheetToObjects(SHEETS.FBA_SHIPMENTS).find(row => row.ShipmentID === shipmentID);
  if (!shipment) throw new Error("FBA shipment not found: " + shipmentID);
  const lifecycle = deriveFbaShipmentLifecycle(shipmentID, { freebieProductIDs: freebies });
  if (lifecycle.closureReady) {
    throw new Error("Invalid FBA Dispatch: shipment " + shipmentID + " is already closed by approved receipt evidence.");
  }

  const plannedReference = normalizeAmazonReferenceID(shipment[FBA_SHIPMENT_AMAZON_REFERENCE_FIELD], false);
  const suppliedReference = normalizeAmazonReferenceID(referenceNumber, false);
  if (plannedReference && suppliedReference !== plannedReference) {
    throw new Error("Invalid FBA Dispatch: Amazon reference must match shipment " + shipmentID + ": " + plannedReference);
  }
  if (plannedReference && Object.prototype.hasOwnProperty.call(header, "referenceNumber")) {
    header.referenceNumber = plannedReference;
  }

  const suppliedFC = String(header.AmazonDestinationFC || header.amazonDestinationFC || "").trim().toUpperCase();
  const plannedFC = String(shipment.DestinationFC || "").trim().toUpperCase();
  if (suppliedFC && suppliedFC !== plannedFC) {
    throw new Error("Invalid FBA Dispatch: destination FC must match shipment " + shipmentID + ": " + plannedFC);
  }
  if (Object.prototype.hasOwnProperty.call(header, "amazonDestinationFC")) header.amazonDestinationFC = plannedFC;

  const expected = {};
  sheetToObjects(SHEETS.FBA_SHIPMENT_LINES)
    .filter(line => line.ShipmentID === shipmentID && !freebies[String(line.ProductID || "").trim()])
    .forEach(line => { expected[line.ProductID] = (expected[line.ProductID] || 0) + (parseFloat(line.ExpectedQty) || 0); });
  const dispatched = (shipmentQtyTotals(freebies)[shipmentID] || { shipped: {} }).shipped || {};
  const requested = {};
  lines.forEach(line => {
    const productID = String(line.ProductID || line.productID || "");
    const quantity = parseFloat(line.Quantity !== undefined ? line.Quantity : line.quantity) || 0;
    requested[productID] = (requested[productID] || 0) + quantity;
  });

  const problems = Object.keys(requested).filter(productID => {
    const remaining = (expected[productID] || 0) - (parseFloat(dispatched[productID]) || 0);
    return !expected[productID] || requested[productID] > remaining;
  }).map(productID => {
    const remaining = Math.max(0, (expected[productID] || 0) - (parseFloat(dispatched[productID]) || 0));
    return productID + " (dispatch " + requested[productID] + ", remaining " + remaining + ")";
  });
  if (problems.length) throw new Error("Invalid FBA Dispatch: quantity exceeds the selected shipment plan: " + problems.join("; "));
}

function assertFbaReceiptShipmentPlan(header, lines) {
  const movementType = String(header.MovementType || header.movementType || "");
  if (movementType !== "FBA Receipt") return;
  const freebies = fbaFreebieProductIDs();
  assertNoFbaWorkflowFreebies(lines, "FBA Receipt", freebies);

  const shipmentID = String(header.AmazonShipmentID || header.amazonShipmentID || "").trim();
  const referenceNumber = String(header.ReferenceNumber || header.referenceNumber || "").trim();
  if (!shipmentID) throw new Error("Invalid FBA Receipt: select a dispatched FBA shipment before recording this receipt.");
  if (!referenceNumber) throw new Error("Invalid FBA Receipt: the Amazon Shipment ID / Reference is required.");

  const source = String(header.SourceLocationID || header.sourceLocationID || "");
  const destination = String(header.DestinationLocationID || header.destinationLocationID || "");
  // D-033: Amazon acceptance clears the operational Transit balance, while the
  // dated Amazon Inventory Ledger remains the sole authority for AMAZON_FBA.
  // FBA_ACCEPTED is therefore an auditable virtual endpoint, not stock on hand.
  if (source !== "FBA_TRANSIT" || destination !== "FBA_ACCEPTED") {
    throw new Error("Invalid FBA Receipt: accepted stock must clear from FBA_TRANSIT to the FBA_ACCEPTED evidence endpoint.");
  }

  const shipment = sheetToObjects(SHEETS.FBA_SHIPMENTS).find(row => row.ShipmentID === shipmentID);
  if (!shipment) throw new Error("FBA shipment not found: " + shipmentID);

  const plannedReference = normalizeAmazonReferenceID(shipment[FBA_SHIPMENT_AMAZON_REFERENCE_FIELD], false);
  const suppliedReference = normalizeAmazonReferenceID(referenceNumber, false);
  if (!plannedReference) throw new Error("Invalid FBA Receipt: shipment " + shipmentID + " has no dedicated Amazon reference.");
  if (suppliedReference !== plannedReference) {
    throw new Error("Invalid FBA Receipt: Amazon reference must match shipment " + shipmentID + ": " + plannedReference);
  }
  if (Object.prototype.hasOwnProperty.call(header, "referenceNumber")) header.referenceNumber = plannedReference;

  const suppliedFC = String(header.AmazonDestinationFC || header.amazonDestinationFC || "").trim().toUpperCase();
  const plannedFC = String(shipment.DestinationFC || "").trim().toUpperCase();
  if (!suppliedFC || suppliedFC !== plannedFC) {
    throw new Error("Invalid FBA Receipt: destination FC must match shipment " + shipmentID + ": " + plannedFC);
  }
  if (Object.prototype.hasOwnProperty.call(header, "amazonDestinationFC")) header.amazonDestinationFC = plannedFC;

  const totals = shipmentQtyTotals(freebies)[shipmentID] || { shipped: {}, received: {} };
  const requested = {};
  lines.forEach(line => {
    const productID = String(line.ProductID || line.productID || "");
    const quantity = parseFloat(line.Quantity !== undefined ? line.Quantity : line.quantity) || 0;
    requested[productID] = (requested[productID] || 0) + quantity;
  });

  const problems = Object.keys(requested).filter(productID => {
    const remaining = (parseFloat(totals.shipped[productID]) || 0) - (parseFloat(totals.received[productID]) || 0);
    return remaining <= 0 || requested[productID] > remaining;
  }).map(productID => {
    const remaining = Math.max(0,
      (parseFloat(totals.shipped[productID]) || 0) - (parseFloat(totals.received[productID]) || 0));
    return productID + " (receive " + requested[productID] + ", dispatched-not-received " + remaining + ")";
  });
  if (problems.length) {
    throw new Error("Invalid FBA Receipt: quantity exceeds the selected shipment's dispatched-not-received balance: " + problems.join("; "));
  }
}

function getFbaShipments(params) {
  params = params || {};
  let headers = sheetToObjects(SHEETS.FBA_SHIPMENTS);
  const allLines = sheetToObjects(SHEETS.FBA_SHIPMENT_LINES);
  const freebies = fbaFreebieProductIDs();
  const totals = shipmentQtyTotals(freebies);
  const lifecycleData = { shipments: headers, lines: allLines, totals: totals, freebieProductIDs: freebies };
  headers = headers.map(header => {
    const lifecycle = deriveFbaShipmentLifecycle(header.ShipmentID, lifecycleData);
    return Object.assign({}, header, {
      StoredStatus: lifecycle.storedStatus,
      Status: lifecycle.status,
      StatusMismatch: lifecycle.statusMismatch,
      Closure: lifecycle,
    });
  });
  if (params.status) headers = headers.filter(h => h.Status === params.status);
  headers.sort((a, b) => _idNum(b.ShipmentID) - _idNum(a.ShipmentID));

  if (params.includeLines === "true") {
    // Movements actually linked to each shipment (any status — a movement that
    // was later Reversed stays visible here even though shipmentQtyTotals()
    // stops counting it) so Founder/Co-Founder have something concrete to pick
    // from when unlinking a mistaken match. Also carries the movement's own
    // product lines + destination FC so the picker/unlink UI can show enough
    // detail to tell shipments apart without guessing.
    const movHeaders = sheetToObjects(SHEETS.MOV_HEADERS);
    const movLines = sheetToObjects(SHEETS.MOV_LINES);
    headers = headers.map(h => ({
      ...h,
      lines: allLines.filter(l => l.ShipmentID === h.ShipmentID && !freebies[String(l.ProductID || "").trim()]).map(l => ({
        ...l,
        ShippedQty:  (totals[h.ShipmentID] && totals[h.ShipmentID].shipped[l.ProductID]) || 0,
        ReceivedQty: (totals[h.ShipmentID] && totals[h.ShipmentID].received[l.ProductID]) || 0,
      })),
      excludedFreebiePlanLines: allLines
        .filter(l => l.ShipmentID === h.ShipmentID && freebies[String(l.ProductID || "").trim()])
        .map(l => ({ ...l, StockWorkflowExcluded: true })),
      linkedMovements: movHeaders.filter(m => m.AmazonShipmentID === h.ShipmentID).map(m => ({
        MovementID: m.MovementID,
        MovementType: m.MovementType,
        Status: m.Status,
        MovementDateTime: m.MovementDateTime,
        AmazonDestinationFC: m.AmazonDestinationFC || "",
        CarrierTrackingNumber: m.CarrierTrackingNumber || "",
        Notes: m.Notes || "",
        lines: movLines.filter(l => l.MovementID === m.MovementID),
      })),
    }));
  }
  return headers;
}

function createFbaShipment(body, staff) {
  requireFields(body, ["amazonReferenceID","destinationFC","lines"]);
  requireRole(staff, FBA_SHIPMENT_ROLES);
  if (!Array.isArray(body.lines) || body.lines.length === 0) throw new Error("A shipment needs at least one product line.");
  const destinationFC = String(body.destinationFC || "").trim().toUpperCase();
  // FC codes are shipment metadata during the Phase 2 aggregate bridge. They
  // do not become stock locations until the reviewed Phase 3 FC migration.
  if (!/^[A-Z0-9]{3,10}$/.test(destinationFC)) throw new Error("Invalid Amazon destination FC: " + body.destinationFC);
  body.destinationFC = destinationFC;
  const amazonReferenceID = normalizeAmazonReferenceID(body.amazonReferenceID, true);
  requireSheetColumns(SHEETS.FBA_SHIPMENTS, [FBA_SHIPMENT_AMAZON_REFERENCE_FIELD]);
  const duplicateReference = sheetToObjects(SHEETS.FBA_SHIPMENTS).find(shipment =>
    String(shipment[FBA_SHIPMENT_AMAZON_REFERENCE_FIELD] || "").trim().toUpperCase() === amazonReferenceID
  );
  if (duplicateReference) {
    throw new Error("Invalid FBA shipment: Amazon reference is already linked to shipment " + duplicateReference.ShipmentID + ": " + amazonReferenceID);
  }
  validateMovementLines(body.lines.map(line => ({ productID: line.productID, quantity: line.expectedQty })));
  assertNoFbaWorkflowFreebies(body.lines, "FBA shipment plan");

  const shipmentID = nextID("SHIP");
  const ts = now();

  body.lines.forEach((line, idx) => {
    requireFields(line, ["productID","expectedQty"]);
    appendRow(SHEETS.FBA_SHIPMENT_LINES, {
      ShipmentLineID: shipmentID + "-L" + String(idx + 1).padStart(3,"0"),
      ShipmentID:     shipmentID,
      ProductID:      line.productID,
      ExpectedQty:    parseFloat(line.expectedQty) || 0,
      Notes:          line.notes || "",
    });
  });

  appendRow(SHEETS.FBA_SHIPMENTS, {
    ShipmentID:            shipmentID,
    AmazonReferenceID:     amazonReferenceID,
    ShipmentDateTime:      ts,
    DestinationFC:         body.destinationFC,
    Status:                "Working",
    CarrierTrackingNumber: body.carrierTrackingNumber || "",
    ExpectedDeliveryDate:  body.expectedDeliveryDate || "",
    CreatedByEmail:        staff.Email,
    ClosedAt:              "",
    Notes:                 body.notes || "",
  });

  writeLog("createFbaShipment", shipmentID, staff, "Created FBA shipment — Amazon reference " + amazonReferenceID + ", " + body.lines.length + " line(s), destination " + body.destinationFC, body.requestId);
  writeAuditTrail("createFbaShipment", "FbaShipment", shipmentID, [], staff, body.requestId, "Amazon reference " + amazonReferenceID + "; destination " + body.destinationFC);
  return { shipmentID: shipmentID, amazonReferenceID: amazonReferenceID };
}

function normalizeAmazonReferenceID(value, required) {
  const normalized = String(value || "").trim().toUpperCase();
  if (!normalized) {
    if (required) throw new Error("Missing required field: amazonReferenceID");
    return "";
  }
  if (!/^[A-Z0-9]{6,40}$/.test(normalized)) {
    throw new Error("Invalid Amazon reference ID: " + value);
  }
  return normalized;
}

function normalizeFbaDestinationFC(value) {
  return String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function normalizeFbaShipmentDateTime(value) {
  if (value && typeof value.getTime === "function" && !isNaN(value.getTime())) {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const timeZone = spreadsheet && typeof spreadsheet.getSpreadsheetTimeZone === "function"
      ? spreadsheet.getSpreadsheetTimeZone()
      : Session.getScriptTimeZone();
    return Utilities.formatDate(value, timeZone || "Asia/Kolkata", "yyyy-MM-dd HH:mm:ss");
  }
  const text = String(value || "").trim();
  const direct = text.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  return direct ? direct[1] + " " + direct[2] + ":" + direct[3] + ":" + (direct[4] || "00") : text;
}

// Reviewed historical shipment-linking manifest. This is intentionally fixed
// source data rather than an arbitrary browser payload. It creates shipment
// metadata and movement links only; it never creates a receipt, adjustment or
// other stock-changing movement. The original approved ReferenceNumber values
// remain untouched, including the three source typos documented below.
const HISTORICAL_FBA_LINKING_CONFIG = {
  MANIFEST_ID: "FBA-HISTORICAL-LINKING-2026-11-11-V2",
  ENABLE_PROPERTY: "SYOAT_HISTORICAL_FBA_LINKING_APPROVED_FINGERPRINT",
  MAX_APPLY_BATCH_SIZE: 5,
};

const HISTORICAL_FBA_LINKING_MANIFEST = [
  [1,"HSHIP-001","MOV-069","FBA15M13T314","FBA15M13T314","2026-07-13 00:00:00","PNQ3","Closed","2026-07-31 00:00:00",20,0,20,20,0,"No variance","Matched exactly",[["PRD-C001",10],["PRD-C002",10]]],
  [2,"HSHIP-002","MOV-073","FBA15M1B9Z8Y","FBA15M1B9Z8Y","2026-07-14 00:00:00","BLR8","Closed","2026-08-02 00:00:00",92,0,92,92,0,"No variance","Matched exactly",[["PRD-P001",72],["PRD-C001",10],["PRD-C002",10]]],
  [3,"HSHIP-003","MOV-076","FBA15M1F9NRC","FBA15M1F9NRC","2026-07-15 00:00:00","BLR7","Closed","2026-08-10 00:00:00",92,0,92,92,0,"No variance","Matched exactly",[["PRD-P001",72],["PRD-C001",10],["PRD-C002",10]]],
  [4,"HSHIP-004","MOV-080","FBA15M1QCB2P","FBA15M1QCB2P","2026-07-16 00:00:00","HYD8","Closed","2026-08-04 00:00:00",56,0,56,56,0,"No variance","Matched exactly",[["PRD-P003",36],["PRD-C001",10],["PRD-C002",10]]],
  [5,"HSHIP-005","MOV-088","FBA15M1Z6GTC","FBA15M1Z6GTC","2026-07-18 00:00:00","DEL4","Closed","2026-08-09 00:00:00",62,0,62,24,-38,"Receipt discrepancy: shortage 38 units","Owner-approved local classification; no automatic stock correction",[["PRD-P001",40],["PRD-C001",12],["PRD-C002",10]]],
  [6,"HSHIP-006","MOV-102","FBA15M23FXSW","FBA15M23FXSW","2026-07-20 00:00:00","DEL4","Closed","2026-10-08 00:00:00",165,0,165,205,40,"Receipt discrepancy: excess 40 units","Owner-approved local classification; no automatic stock correction",[["PRD-P001",80],["PRD-P002",36],["PRD-P004",49]]],
  [7,"HSHIP-007","MOV-108","FBA15M27SQ7H","FBA15M27SQ7H","2026-07-21 00:00:00","BOM5","Closed","2026-09-22 00:00:00",307,72,235,236,1,"Receipt discrepancy: excess 1 unit","Owner-approved local classification; 72 wooden comb units excluded",[["PRD-P001",80],["PRD-C001",24],["PRD-C002",10],["PRD-P002",72],["PRD-P004",49]]],
  [8,"HSHIP-008","MOV-109","FBA15M2F1Q18","FBA15M2F1Q18","2026-07-22 00:00:00","HYD3","Closed","2026-08-08 00:00:00",33,0,33,33,0,"No variance","Matched exactly",[["PRD-P003",4],["PRD-P004",29]]],
  [9,"HSHIP-009","MOV-125","FBA15M322THO","FBA15M322TH0","2026-07-29 00:00:00","HYD8","Closed","2026-08-25 00:00:00",231,36,195,195,0,"No variance","ERP final character O should be zero; 36 freebie units excluded",[["PRD-P001",80],["PRD-P002",36],["PRD-P004",49],["PRD-C004",10],["PRD-C005",10],["PRD-C003",10]]],
  [10,"HSHIP-010","MOV-144","FBA15M3THR38","FBA15M3THR38","2026-08-01 00:00:00","PNQ3","Closed","2026-09-18 00:00:00",200,36,164,164,0,"No variance","36 wooden comb units excluded",[["PRD-P001",98],["PRD-P002",36],["PRD-C004",10],["PRD-C005",10],["PRD-C003",10]]],
  [11,"HSHIP-011","MOV-161","FBA15M3QDFV1","FBA15M3QDFV1","2026-08-04 00:00:00","BLR7","Closed","2026-09-17 00:00:00",171,36,135,135,0,"No variance","36 wooden comb units excluded",[["PRD-P002",36],["PRD-P004",49],["PRD-C007",20],["PRD-C004",10],["PRD-C005",10],["PRD-C003",10]]],
  [12,"HSHIP-012","MOV-200","FBA15M76ZZ04","FBA15M76ZZ04","2026-08-21 00:00:00","HYD3","Closed","2026-09-12 00:00:00",159,0,159,159,0,"No variance","Matched exactly",[["PRD-P001",110],["PRD-P004",49]]],
  [13,"HSHIP-013","MOV-208","FBA15M72S6FH","FBA15M72S6FH","2026-08-24 00:00:00","HYD3","Closed","2026-09-12 00:00:00",63,0,63,63,0,"No variance","Matched exactly",[["PRD-P005",63]]],
  [14,"HSHIP-014","MOV-213","FBA15M7TSS2H","FBA15M7TSS2H","2026-08-24 00:00:00","DEL5","Closed","2026-09-16 00:00:00",98,0,98,98,0,"No variance","Matched exactly",[["PRD-P001",98]]],
  [15,"HSHIP-015","MOV-216","FBA15M73P19","FBA15M7J3P19","2026-08-25 00:00:00","DED4","Closed","2026-09-18 00:00:00",98,0,98,98,0,"No variance","ERP reference is missing J",[["PRD-P001",98]]],
  [16,"HSHIP-016","MOV-218","FBA15M83W07Q","FBA15M83W07Q","2026-08-26 00:00:00","DEL4","Closed","2026-10-11 00:00:00",514,152,362,362,0,"No variance","80 loofah and 72 wooden comb units excluded",[["PRD-P003",80],["PRD-P001",98],["PRD-P005",63],["PRD-P002",72],["PRD-P004",49]]],
  [17,"HSHIP-017","MOV-225","FBA15M8SZTON","FBA15M8SZT0N","2026-08-28 00:00:00","BLR8","Closed","2026-09-27 00:00:00",612,152,460,460,0,"No variance","ERP uses letter O instead of zero; 152 freebie units excluded",[["PRD-P001",147],["PRD-P004",98],["PRD-P005",63],["PRD-P003",80],["PRD-P002",72]]],
  [18,"HSHIP-018","MOV-231","FBA15M9RVFSQ","FBA15M9RVFSQ","2026-09-01 00:00:00","BLR7","Closed","2026-09-24 00:00:00",362,76,286,286,0,"No variance","40 loofah and 36 wooden comb units excluded",[["PRD-P001",98],["PRD-P002",36],["PRD-P003",40],["PRD-P004",49],["PRD-P005",63]]],
  [19,"HSHIP-019","MOV-239","FBA15MBD201D","FBA15MBD201D","2026-09-02 00:00:00","HYD8","Closed","2026-10-15 00:00:00",307,80,227,227,0,"No variance","40 loofah and 40 wooden comb units excluded",[["PRD-P001",98],["PRD-P004",49],["PRD-P003",40],["PRD-P002",40]]],
  [20,"HSHIP-020","MOV-258","FBA15MD4S73W","FBA15MD4S73W","2026-09-08 00:00:00","BOM5","Closed","2026-10-23 00:00:00",370,80,290,290,0,"No variance","80 loofah units excluded",[["PRD-P001",98],["PRD-P003",80],["PRD-P005",63],["PRD-P004",49]]],
  [21,"HSHIP-021","MOV-328","FBA15ML9B7SM","FBA15ML9B7SM","2026-09-30 00:00:00","DEL4","Receiving","2026-10-27 00:00:00",50,0,50,50,0,"Receiving; all expected units located","Status remains Receiving in Amazon",[["PRD-C001",30],["PRD-C006",20]]],
  [22,"HSHIP-022","MOV-350","FBA15MMTYWWB","FBA15MMTYWWB","2026-10-08 00:00:00","DEL5","Receiving","2026-10-26 00:00:00",98,0,98,98,0,"Receiving; all expected units located","Status remains Receiving in Amazon",[["PRD-P001",98]]],
  [23,"HSHIP-023","MOV-360","FBA15MPD5V4M","FBA15MPD5V4M","2026-10-14 00:00:00","BLR7","Receiving","2026-10-24 00:00:00",118,0,118,118,0,"Receiving; all expected units located","Status remains Receiving in Amazon",[["PRD-P001",98],["PRD-C001",20]]],
].map(row => ({
  seq: row[0], shipmentID: row[1], movementID: row[2], sourceReference: row[3],
  amazonReferenceID: row[4], shipmentDateTime: row[5], destinationFC: row[6],
  sourceAmazonStatus: row[7], sourceLastUpdated: row[8], movementLineUnits: row[9],
  freebieComponentUnits: row[10], amazonExpected: row[11], amazonLocated: row[12],
  variance: row[13], varianceTreatment: row[14], notes: row[15], lines: row[16],
}));

function historicalFbaLinkingManifestFingerprint() {
  return sha256Base64Url(JSON.stringify(stableRequestValue({
    manifestID: HISTORICAL_FBA_LINKING_CONFIG.MANIFEST_ID,
    entries: HISTORICAL_FBA_LINKING_MANIFEST,
  })));
}

function requireHistoricalFbaMigrationOwner(staff) {
  if (!staff || String(staff.Role || "") !== "Founder") {
    throw new Error("Forbidden: historical FBA migration is Founder-only.");
  }
}

function historicalFbaExpectedLines(entry) {
  return entry.lines.map((line, index) => ({
    ShipmentLineID: entry.shipmentID + "-L" + String(index + 1).padStart(3, "0"),
    ShipmentID: entry.shipmentID,
    ProductID: line[0],
    ExpectedQty: Number(line[1]),
    Notes: "Historical manifest " + HISTORICAL_FBA_LINKING_CONFIG.MANIFEST_ID,
  }));
}

function historicalFbaMigrationNote(entry) {
  return [
    "Historical manifest " + HISTORICAL_FBA_LINKING_CONFIG.MANIFEST_ID,
    "Amazon source status " + entry.sourceAmazonStatus,
    "source updated " + entry.sourceLastUpdated,
    entry.varianceTreatment,
    entry.notes,
    "No receipt or stock adjustment created",
  ].filter(Boolean).join(" | ");
}

function getHistoricalFbaLinkingDryRun(body, staff) {
  requireHistoricalFbaMigrationOwner(staff);
  return buildHistoricalFbaLinkingPlan();
}

function buildHistoricalFbaLinkingPlan(includeInternal) {
  requireSheetColumns(SHEETS.FBA_SHIPMENTS, [
    "ShipmentID", FBA_SHIPMENT_AMAZON_REFERENCE_FIELD, "ShipmentDateTime",
    "DestinationFC", "Status", "CreatedByEmail", "Notes",
  ]);
  requireSheetColumns(SHEETS.FBA_SHIPMENT_LINES, ["ShipmentLineID", "ShipmentID", "ProductID", "ExpectedQty", "Notes"]);
  requireSheetColumns(SHEETS.MOV_HEADERS, [
    "MovementID", "MovementType", "SourceLocationID", "DestinationLocationID",
    "ReferenceNumber", "AmazonShipmentID", "AmazonDestinationFC", "Status",
  ]);
  requireSheetColumns(SHEETS.MOV_LINES, ["MovementID", "ProductID", "Quantity"]);

  const shipments = sheetToObjects(SHEETS.FBA_SHIPMENTS);
  const shipmentLines = sheetToObjects(SHEETS.FBA_SHIPMENT_LINES);
  const movements = sheetToObjects(SHEETS.MOV_HEADERS);
  const movementLines = sheetToObjects(SHEETS.MOV_LINES);
  const conflicts = [];
  const entries = [];

  const controlShipmentIndex = shipments.findIndex(row => row.ShipmentID === "SHIP-001");
  const controlShipment = controlShipmentIndex >= 0 ? shipments[controlShipmentIndex] : null;
  const controlMovement = movements.find(row => row.MovementID === "MOV-379");
  const controlReference = controlShipment ? normalizeAmazonReferenceID(controlShipment[FBA_SHIPMENT_AMAZON_REFERENCE_FIELD], false) : "";
  const updateControlReference = Boolean(controlShipment && !controlReference);
  if (!controlShipment) {
    conflicts.push("Control shipment SHIP-001 is missing.");
  } else if (controlReference && controlReference !== "FBA15MRFBLH8") {
    conflicts.push("Control shipment SHIP-001 Amazon reference is already set to a different value.");
  }
  if (!controlMovement || String(controlMovement.AmazonShipmentID || "") !== "SHIP-001") {
    conflicts.push("Control movement MOV-379 is not linked to SHIP-001.");
  }

  HISTORICAL_FBA_LINKING_MANIFEST.forEach(entry => {
    const entryConflicts = [];
    const movementIndex = movements.findIndex(row => row.MovementID === entry.movementID);
    const movement = movementIndex >= 0 ? movements[movementIndex] : null;
    const movementProductQty = {};
    const sourceLines = movementLines.filter(line => line.MovementID === entry.movementID);
    sourceLines.forEach(line => {
      const productID = String(line.ProductID || "");
      movementProductQty[productID] = (movementProductQty[productID] || 0) + (parseFloat(line.Quantity) || 0);
    });
    const movementTotal = sourceLines.reduce((sum, line) => sum + (parseFloat(line.Quantity) || 0), 0);
    const expectedLines = historicalFbaExpectedLines(entry);
    const expectedTotal = expectedLines.reduce((sum, line) => sum + line.ExpectedQty, 0);

    if (!movement) entryConflicts.push("Movement is missing.");
    if (movement && movement.MovementType !== "FBA Dispatch") entryConflicts.push("Movement type is not FBA Dispatch.");
    if (movement && movement.Status !== "Approved") entryConflicts.push("Movement is not Approved.");
    if (movement && (movement.SourceLocationID !== "MAIN_WH" || movement.DestinationLocationID !== "FBA_TRANSIT")) {
      entryConflicts.push("Movement route is not MAIN_WH to FBA_TRANSIT.");
    }
    if (movement && String(movement.ReferenceNumber || "").trim().toUpperCase() !== entry.sourceReference) {
      entryConflicts.push("Approved ReferenceNumber no longer matches the preserved source value.");
    }
    if (movement && movement.AmazonDestinationFC && normalizeFbaDestinationFC(movement.AmazonDestinationFC) !== normalizeFbaDestinationFC(entry.destinationFC)) {
      entryConflicts.push("Movement destination FC differs from the reviewed manifest.");
    }
    if (movementTotal !== entry.movementLineUnits) entryConflicts.push("Movement-line total differs from the reviewed manifest.");
    if (expectedTotal !== entry.amazonExpected) entryConflicts.push("Shipment-line total differs from Amazon expected units.");
    if (movementTotal - expectedTotal !== entry.freebieComponentUnits) entryConflicts.push("Excluded freebie total differs from the reviewed manifest.");
    expectedLines.forEach(line => {
      if (Number(movementProductQty[line.ProductID] || 0) !== line.ExpectedQty) {
        entryConflicts.push("Movement quantity differs for " + line.ProductID + ".");
      }
    });

    const byID = shipments.find(row => row.ShipmentID === entry.shipmentID);
    const byReference = shipments.find(row => normalizeAmazonReferenceID(row[FBA_SHIPMENT_AMAZON_REFERENCE_FIELD], false) === entry.amazonReferenceID);
    if (byID && byReference && byID !== byReference) entryConflicts.push("Shipment ID and Amazon reference point to different rows.");
    if (byID && normalizeAmazonReferenceID(byID[FBA_SHIPMENT_AMAZON_REFERENCE_FIELD], false) !== entry.amazonReferenceID) {
      entryConflicts.push("Shipment ID is already used by another Amazon reference.");
    }
    if (byReference && byReference.ShipmentID !== entry.shipmentID) entryConflicts.push("Amazon reference is already used by another shipment ID.");
    const existingShipment = byID || byReference || null;
    if (existingShipment) {
      if (normalizeFbaShipmentDateTime(existingShipment.ShipmentDateTime) !== normalizeFbaShipmentDateTime(entry.shipmentDateTime)) {
        entryConflicts.push("Existing shipment date differs.");
      }
      if (normalizeFbaDestinationFC(existingShipment.DestinationFC) !== normalizeFbaDestinationFC(entry.destinationFC)) entryConflicts.push("Existing shipment destination differs.");
      if (String(existingShipment.Status || "") !== "In Transit") entryConflicts.push("Existing shipment status is not In Transit.");
    }

    const existingLines = shipmentLines.filter(line => line.ShipmentID === entry.shipmentID);
    const expectedIDs = expectedLines.map(line => line.ShipmentLineID);
    const missingLines = [];
    expectedLines.forEach(expected => {
      const matches = existingLines.filter(line => line.ShipmentLineID === expected.ShipmentLineID);
      if (matches.length > 1) entryConflicts.push("Duplicate shipment line " + expected.ShipmentLineID + ".");
      if (!matches.length) missingLines.push(expected);
      if (matches.length === 1 && (matches[0].ProductID !== expected.ProductID || Number(matches[0].ExpectedQty) !== expected.ExpectedQty)) {
        entryConflicts.push("Existing shipment line differs: " + expected.ShipmentLineID + ".");
      }
    });
    existingLines.filter(line => !expectedIDs.includes(String(line.ShipmentLineID || ""))).forEach(line => {
      entryConflicts.push("Unexpected shipment line exists: " + String(line.ShipmentLineID || "(blank)") + ".");
    });
    if (existingShipment && missingLines.length) entryConflicts.push("Committed shipment header has missing lines.");

    let updateLink = false;
    if (movement) {
      const currentLink = String(movement.AmazonShipmentID || "");
      if (!currentLink) updateLink = true;
      else if (currentLink !== entry.shipmentID) entryConflicts.push("Movement is linked to another shipment: " + currentLink + ".");
    }

    const result = {
      seq: entry.seq,
      shipmentID: entry.shipmentID,
      movementID: entry.movementID,
      sourceReference: entry.sourceReference,
      amazonReferenceID: entry.amazonReferenceID,
      referenceCorrection: entry.sourceReference !== entry.amazonReferenceID,
      closedShipmentVariance: entry.sourceAmazonStatus === "Closed" && entry.variance !== 0,
      insertHeader: !existingShipment,
      missingLines: missingLines,
      updateLink: updateLink,
      movementRowNumber: movementIndex >= 0 ? movementIndex + 2 : 0,
      conflicts: entryConflicts,
    };
    entries.push(result);
    entryConflicts.forEach(problem => conflicts.push(entry.movementID + ": " + problem));
  });

  const summary = entries.reduce((totals, entry) => {
    totals.insertHeaders += entry.insertHeader ? 1 : 0;
    totals.insertLines += entry.missingLines.length;
    totals.updateLinks += entry.updateLink ? 1 : 0;
    totals.referenceCorrections += entry.referenceCorrection ? 1 : 0;
    totals.closedShipmentVariances += entry.closedShipmentVariance ? 1 : 0;
    return totals;
  }, { insertHeaders: 0, insertLines: 0, updateLinks: 0, referenceCorrections: 0, closedShipmentVariances: 0 });
  summary.updateControlReferences = updateControlReference ? 1 : 0;
  summary.businessMutations = summary.insertHeaders + summary.insertLines + summary.updateLinks + summary.updateControlReferences;
  summary.stockDelta = 0;
  summary.referenceNumberEdits = 0;
  summary.movementStatusEdits = 0;
  summary.receiptMovementsCreated = 0;
  summary.adjustmentMovementsCreated = 0;

  return {
    manifestID: HISTORICAL_FBA_LINKING_CONFIG.MANIFEST_ID,
    manifestFingerprint: historicalFbaLinkingManifestFingerprint(),
    applyEnabled: authProperties().getProperty(HISTORICAL_FBA_LINKING_CONFIG.ENABLE_PROPERTY) === historicalFbaLinkingManifestFingerprint(),
    dryRun: true,
    ready: conflicts.length === 0,
    control: {
      shipmentID: "SHIP-001",
      movementID: "MOV-379",
      amazonReferenceID: "FBA15MRFBLH8",
      verified: conflicts.filter(value => value.startsWith("Control ")).length === 0,
      referenceBackfillRequired: updateControlReference,
      shipmentRowNumber: includeInternal === true && controlShipmentIndex >= 0 ? controlShipmentIndex + 2 : undefined,
    },
    summary: summary,
    conflicts: conflicts,
    entries: includeInternal === true ? entries : entries.map(entry => ({
      seq: entry.seq,
      shipmentID: entry.shipmentID,
      movementID: entry.movementID,
      sourceReference: entry.sourceReference,
      amazonReferenceID: entry.amazonReferenceID,
      referenceCorrection: entry.referenceCorrection,
      closedShipmentVariance: entry.closedShipmentVariance,
      insertHeader: entry.insertHeader,
      insertLineCount: entry.missingLines.length,
      updateLink: entry.updateLink,
      conflicts: entry.conflicts,
    })),
  };
}

// P0-3 reviewed historical Transit cleanup. The dry run remains non-posting.
// A separate, disabled-by-default command may prepare bounded Draft movements;
// it never approves a movement or changes stock.
const HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG = {
  MANIFEST_ID: "FBA-TRANSIT-CLEANUP-2026-11-17-V1",
  FREEBIE_REFERENCE_TYPE: "Historical FBA Freebie Correction",
  RECEIPT_REFERENCE_TYPE: "Historical FBA Transit Clearance",
  PREPARATION_ENABLE_PROPERTY: "SYOAT_HISTORICAL_FBA_TRANSIT_DRAFTS_APPROVED_FINGERPRINT",
  MAX_PREPARATION_BATCH_SIZE: 5,
};

const HISTORICAL_FBA_FREEBIE_CORRECTION_MANIFEST = [
  [1,"MOV-108","HSHIP-007","FBA15M27SQ7H","FBA15M27SQ7H","BOM5",[["PRD-F001",72]]],
  [2,"MOV-125","HSHIP-009","FBA15M322THO","FBA15M322TH0","HYD8",[["PRD-F001",36]]],
  [3,"MOV-144","HSHIP-010","FBA15M3THR38","FBA15M3THR38","PNQ3",[["PRD-F001",36]]],
  [4,"MOV-161","HSHIP-011","FBA15M3QDFV1","FBA15M3QDFV1","BLR7",[["PRD-F001",36]]],
  [5,"MOV-218","HSHIP-016","FBA15M83W07Q","FBA15M83W07Q","DEL4",[["PRD-F001",72],["PRD-F002",80]]],
  [6,"MOV-225","HSHIP-017","FBA15M8SZTON","FBA15M8SZT0N","BLR8",[["PRD-F001",72],["PRD-F002",80]]],
  [7,"MOV-231","HSHIP-018","FBA15M9RVFSQ","FBA15M9RVFSQ","BLR7",[["PRD-F001",36],["PRD-F002",40]]],
  [8,"MOV-239","HSHIP-019","FBA15MBD201D","FBA15MBD201D","HYD8",[["PRD-F001",40],["PRD-F002",40]]],
  [9,"MOV-258","HSHIP-020","FBA15MD4S73W","FBA15MD4S73W","BOM5",[["PRD-F002",80]]],
].map(function (row) {
  return {
    seq: row[0], sourceMovementID: row[1], shipmentID: row[2],
    sourceReference: row[3], amazonReferenceID: row[4], destinationFC: row[5],
    lines: row[6],
  };
});

// This one preserved Approved line was historically mapped to Syoat shampoo,
// while the reviewed Amazon evidence identifies it as Avee. D-028 requires it
// to remain immutable external evidence and never become a Syoat receipt.
const HISTORICAL_FBA_TRANSIT_EXCLUSIONS = [
  {
    shipmentID: "HSHIP-005",
    sourceMovementID: "MOV-088",
    sourceMovementLineID: "MOV-088-L001",
    productID: "PRD-P001",
    quantity: 40,
    classification: "EXCLUDED_LEGACY_AVEE",
  },
];

function historicalFbaTransitCleanupFingerprint() {
  return sha256Base64Url(JSON.stringify(stableRequestValue({
    manifestID: HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.MANIFEST_ID,
    freebies: HISTORICAL_FBA_FREEBIE_CORRECTION_MANIFEST,
    exclusions: HISTORICAL_FBA_TRANSIT_EXCLUSIONS,
  })));
}

function historicalFbaQtyByProduct(lines) {
  return (lines || []).reduce(function (totals, line) {
    const productID = String(line.ProductID || line.productID || "");
    if (!productID) return totals;
    totals[productID] = (totals[productID] || 0) + (parseFloat(line.Quantity || line.quantity) || 0);
    return totals;
  }, {});
}

function historicalFbaQtyTotal(totals) {
  return Object.keys(totals || {}).reduce(function (sum, productID) {
    return sum + (Number(totals[productID]) || 0);
  }, 0);
}

function getHistoricalFbaTransitCleanupDryRun(body, staff) {
  requireHistoricalFbaMigrationOwner(staff);
  return buildHistoricalFbaTransitCleanupPlan();
}

function buildHistoricalFbaTransitCleanupPlan() {
  requireSheetColumns(SHEETS.PRODUCTS, ["ProductID", "Status", "ItemType"]);
  requireSheetColumns(SHEETS.FBA_SHIPMENTS, ["ShipmentID", FBA_SHIPMENT_AMAZON_REFERENCE_FIELD, "DestinationFC"]);
  requireSheetColumns(SHEETS.FBA_SHIPMENT_LINES, ["ShipmentID", "ProductID", "ExpectedQty"]);
  requireSheetColumns(SHEETS.MOV_HEADERS, [
    "MovementID", "MovementType", "SourceLocationID", "DestinationLocationID",
    "ReferenceType", "ReferenceNumber", "AmazonShipmentID", "AmazonDestinationFC", "Status", "Notes",
  ]);
  requireSheetColumns(SHEETS.MOV_LINES, ["MovementLineID", "MovementID", "ProductID", "Quantity"]);

  const products = sheetToObjects(SHEETS.PRODUCTS);
  const shipments = sheetToObjects(SHEETS.FBA_SHIPMENTS);
  const shipmentLines = sheetToObjects(SHEETS.FBA_SHIPMENT_LINES);
  const movements = sheetToObjects(SHEETS.MOV_HEADERS);
  const movementLines = sheetToObjects(SHEETS.MOV_LINES);
  const conflicts = [];

  const transitByProduct = {};
  getStock({ locationId: "FBA_TRANSIT" }).forEach(function (row) {
    transitByProduct[String(row.ProductID || "")] = Number(row.Quantity) || 0;
  });
  const currentTransitTotal = historicalFbaQtyTotal(transitByProduct);

  ["PRD-F001", "PRD-F002"].forEach(function (productID) {
    const product = products.find(function (row) { return String(row.ProductID || "") === productID; });
    if (!product) conflicts.push("Freebie product is missing: " + productID + ".");
    else if (String(product.Status || "") !== "Active" || String(product.ItemType || "") !== "Freebie") {
      conflicts.push("Freebie product is not Active ItemType=Freebie: " + productID + ".");
    }
  });

  const freebieEntries = HISTORICAL_FBA_FREEBIE_CORRECTION_MANIFEST.map(function (entry) {
    const entryConflicts = [];
    const movement = movements.find(function (row) { return String(row.MovementID || "") === entry.sourceMovementID; });
    const shipment = shipments.find(function (row) { return String(row.ShipmentID || "") === entry.shipmentID; });
    const sourceQty = historicalFbaQtyByProduct(movementLines.filter(function (line) {
      return String(line.MovementID || "") === entry.sourceMovementID &&
        entry.lines.some(function (expected) { return expected[0] === String(line.ProductID || ""); });
    }));
    if (!movement) entryConflicts.push("Source movement is missing.");
    if (movement && String(movement.Status || "") !== "Approved") entryConflicts.push("Source movement is not Approved.");
    if (movement && String(movement.MovementType || "") !== "FBA Dispatch") entryConflicts.push("Source movement is not FBA Dispatch.");
    if (movement && (String(movement.SourceLocationID || "") !== "MAIN_WH" || String(movement.DestinationLocationID || "") !== "FBA_TRANSIT")) {
      entryConflicts.push("Source movement route is not MAIN_WH to FBA_TRANSIT.");
    }
    if (movement && String(movement.AmazonShipmentID || "") !== entry.shipmentID) entryConflicts.push("Source movement shipment link changed.");
    if (movement && String(movement.ReferenceNumber || "").trim().toUpperCase() !== entry.sourceReference) entryConflicts.push("Preserved source reference changed.");
    if (movement && movement.AmazonDestinationFC && normalizeFbaDestinationFC(movement.AmazonDestinationFC) !== normalizeFbaDestinationFC(entry.destinationFC)) {
      entryConflicts.push("Source movement destination FC changed.");
    }
    if (!shipment) entryConflicts.push("ERP shipment is missing.");
    if (shipment && normalizeAmazonReferenceID(shipment[FBA_SHIPMENT_AMAZON_REFERENCE_FIELD], false) !== entry.amazonReferenceID) {
      entryConflicts.push("ERP shipment Amazon reference changed.");
    }
    if (shipment && normalizeFbaDestinationFC(shipment.DestinationFC) !== normalizeFbaDestinationFC(entry.destinationFC)) {
      entryConflicts.push("ERP shipment destination FC changed.");
    }
    entry.lines.forEach(function (expected) {
      if (Number(sourceQty[expected[0]] || 0) !== Number(expected[1])) entryConflicts.push("Freebie quantity changed for " + expected[0] + ".");
    });

    const existingCorrections = movements.filter(function (row) {
      return String(row.ReferenceType || "") === HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.FREEBIE_REFERENCE_TYPE &&
        String(row.AmazonShipmentID || "") === entry.shipmentID &&
        String(row.Notes || "").includes(HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.MANIFEST_ID) &&
        String(row.Notes || "").includes(entry.sourceMovementID) &&
        ["Draft", "Approved"].includes(String(row.Status || ""));
    });
    if (existingCorrections.length > 1) entryConflicts.push("Multiple historical freebie corrections already exist.");
    existingCorrections.forEach(function (row) {
      if (String(row.MovementType || "") !== "Samples" || String(row.SourceLocationID || "") !== "FBA_TRANSIT" || String(row.DestinationLocationID || "") !== "SAMPLES") {
        entryConflicts.push("Existing correction route or type differs from the reviewed contract.");
      }
      const correctionQty = historicalFbaQtyByProduct(movementLines.filter(function (line) { return line.MovementID === row.MovementID; }));
      entry.lines.forEach(function (expected) {
        if (Number(correctionQty[expected[0]] || 0) !== Number(expected[1])) entryConflicts.push("Existing correction quantity differs for " + expected[0] + ".");
      });
      Object.keys(correctionQty).forEach(function (productID) {
        if (!entry.lines.some(function (expected) { return expected[0] === productID; })) entryConflicts.push("Existing correction contains unexpected product " + productID + ".");
      });
    });
    entryConflicts.forEach(function (problem) { conflicts.push(entry.sourceMovementID + ": " + problem); });
    return {
      seq: entry.seq,
      sourceMovementID: entry.sourceMovementID,
      shipmentID: entry.shipmentID,
      sourceReference: entry.sourceReference,
      amazonReferenceID: entry.amazonReferenceID,
      destinationFC: entry.destinationFC,
      lines: entry.lines.map(function (line) { return { productID: line[0], quantity: line[1] }; }),
      existingCorrectionMovementIDs: existingCorrections.map(function (row) { return row.MovementID; }),
      proposeDraft: existingCorrections.length === 0,
      conflicts: entryConflicts,
    };
  });

  HISTORICAL_FBA_TRANSIT_EXCLUSIONS.forEach(function (excluded) {
    const line = movementLines.find(function (row) { return String(row.MovementLineID || "") === excluded.sourceMovementLineID; });
    const movement = movements.find(function (row) { return String(row.MovementID || "") === excluded.sourceMovementID; });
    if (!line || String(line.MovementID || "") !== excluded.sourceMovementID || String(line.ProductID || "") !== excluded.productID || Number(line.Quantity) !== excluded.quantity) {
      conflicts.push("Legacy Avee exclusion source line changed: " + excluded.sourceMovementLineID + ".");
    }
    if (!movement || String(movement.Status || "") !== "Approved" || String(movement.AmazonShipmentID || "") !== excluded.shipmentID) {
      conflicts.push("Legacy Avee exclusion source movement changed: " + excluded.sourceMovementID + ".");
    }
  });

  const legacyCohort = [{ shipmentID: "SHIP-001", movementID: "MOV-379" }].concat(
    HISTORICAL_FBA_LINKING_MANIFEST.map(function (entry) { return { shipmentID: entry.shipmentID, movementID: entry.movementID }; })
  );
  const legacyShipmentIDs = {};
  legacyCohort.forEach(function (entry) { legacyShipmentIDs[entry.shipmentID] = true; });

  const receiptEntries = legacyCohort.map(function (cohort) {
    const shipment = shipments.find(function (row) { return String(row.ShipmentID || "") === cohort.shipmentID; });
    if (!shipment) conflicts.push(cohort.shipmentID + ": ERP shipment is missing.");
    if (shipment && !normalizeAmazonReferenceID(shipment[FBA_SHIPMENT_AMAZON_REFERENCE_FIELD], false)) conflicts.push(cohort.shipmentID + ": Amazon reference is missing.");
    if (shipment && !normalizeFbaDestinationFC(shipment.DestinationFC)) conflicts.push(cohort.shipmentID + ": destination FC is missing.");
    const planQty = historicalFbaQtyByProduct(shipmentLines.filter(function (line) { return String(line.ShipmentID || "") === cohort.shipmentID; }).map(function (line) {
      return { ProductID: line.ProductID, Quantity: line.ExpectedQty };
    }));
    const exclusions = HISTORICAL_FBA_TRANSIT_EXCLUSIONS.filter(function (row) { return row.shipmentID === cohort.shipmentID; });
    exclusions.forEach(function (row) { planQty[row.productID] = Number(planQty[row.productID] || 0) - row.quantity; });
    Object.keys(planQty).forEach(function (productID) {
      if (planQty[productID] < 0) conflicts.push(cohort.shipmentID + ": excluded quantity exceeds shipment plan for " + productID + ".");
      if (planQty[productID] === 0) delete planQty[productID];
    });

    const approvedHeaders = movements.filter(function (row) {
      return String(row.AmazonShipmentID || "") === cohort.shipmentID && String(row.MovementType || "") === "FBA Receipt" && String(row.Status || "") === "Approved";
    });
    const draftHeaders = movements.filter(function (row) {
      return String(row.AmazonShipmentID || "") === cohort.shipmentID && String(row.MovementType || "") === "FBA Receipt" && String(row.Status || "") === "Draft";
    });
    approvedHeaders.concat(draftHeaders).forEach(function (row) {
      if (String(row.SourceLocationID || "") !== "FBA_TRANSIT" || String(row.DestinationLocationID || "") !== "FBA_ACCEPTED") {
        conflicts.push(cohort.shipmentID + ": FBA Receipt route differs from FBA_TRANSIT to FBA_ACCEPTED: " + row.MovementID + ".");
      }
    });
    const approvedQty = historicalFbaQtyByProduct(movementLines.filter(function (line) {
      return approvedHeaders.some(function (header) { return header.MovementID === line.MovementID; });
    }));
    const draftQty = historicalFbaQtyByProduct(movementLines.filter(function (line) {
      return draftHeaders.some(function (header) { return header.MovementID === line.MovementID; });
    }));
    const proposedLines = [];
    Object.keys(planQty).forEach(function (productID) {
      const remaining = Number(planQty[productID] || 0) - Number(approvedQty[productID] || 0);
      const uncovered = remaining - Number(draftQty[productID] || 0);
      if (remaining < 0) conflicts.push(cohort.shipmentID + ": Approved receipt exceeds eligible evidence for " + productID + ".");
      if (uncovered < 0) conflicts.push(cohort.shipmentID + ": Draft receipt exceeds remaining evidence for " + productID + ".");
      if (uncovered > 0) proposedLines.push({ productID: productID, quantity: uncovered });
    });
    Object.keys(approvedQty).concat(Object.keys(draftQty)).forEach(function (productID) {
      if (!Object.prototype.hasOwnProperty.call(planQty, productID)) conflicts.push(cohort.shipmentID + ": receipt contains excluded or unexpected product " + productID + ".");
    });
    return {
      shipmentID: cohort.shipmentID,
      amazonReferenceID: shipment ? normalizeAmazonReferenceID(shipment[FBA_SHIPMENT_AMAZON_REFERENCE_FIELD], false) : "",
      destinationFC: shipment ? normalizeFbaDestinationFC(shipment.DestinationFC) : "",
      eligibleEvidenceQty: historicalFbaQtyTotal(planQty),
      approvedReceiptQty: historicalFbaQtyTotal(approvedQty),
      existingDraftReceiptQty: historicalFbaQtyTotal(draftQty),
      existingDraftMovementIDs: draftHeaders.map(function (row) { return row.MovementID; }),
      proposedLines: proposedLines,
      proposedQty: proposedLines.reduce(function (sum, line) { return sum + line.quantity; }, 0),
      proposeDraft: proposedLines.length > 0,
    };
  });

  const freebieRequiredByProduct = historicalFbaQtyByProduct(HISTORICAL_FBA_FREEBIE_CORRECTION_MANIFEST.reduce(function (lines, entry) {
    return lines.concat(entry.lines.map(function (line) { return { ProductID: line[0], Quantity: line[1] }; }));
  }, []));
  const existingFreebieCorrectionQty = historicalFbaQtyByProduct(movementLines.filter(function (line) {
    return movements.some(function (header) {
      return header.MovementID === line.MovementID &&
        String(header.ReferenceType || "") === HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.FREEBIE_REFERENCE_TYPE &&
        String(header.Status || "") === "Approved";
    });
  }));
  const existingFreebieDraftQty = historicalFbaQtyByProduct(movementLines.filter(function (line) {
    return movements.some(function (header) {
      return header.MovementID === line.MovementID &&
        String(header.ReferenceType || "") === HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.FREEBIE_REFERENCE_TYPE &&
        String(header.Status || "") === "Draft";
    });
  }));
  const pendingFreebieQty = {};
  const proposedFreebieQty = {};
  Object.keys(freebieRequiredByProduct).forEach(function (productID) {
    pendingFreebieQty[productID] = Number(freebieRequiredByProduct[productID] || 0) - Number(existingFreebieCorrectionQty[productID] || 0);
    proposedFreebieQty[productID] = pendingFreebieQty[productID] - Number(existingFreebieDraftQty[productID] || 0);
    if (proposedFreebieQty[productID] < 0) conflicts.push("Active historical freebie Draft/Approved correction exceeds the reviewed manifest for " + productID + ".");
    if (Number(transitByProduct[productID] || 0) < pendingFreebieQty[productID]) conflicts.push("Current Transit is insufficient for reviewed freebie correction " + productID + ".");
  });

  const legacyDispatchQty = legacyCohort.reduce(function (sum, cohort) {
    const header = movements.find(function (row) { return String(row.MovementID || "") === cohort.movementID; });
    if (!header || String(header.Status || "") !== "Approved" || String(header.MovementType || "") !== "FBA Dispatch" ||
        String(header.SourceLocationID || "") !== "MAIN_WH" || String(header.DestinationLocationID || "") !== "FBA_TRANSIT" ||
        String(header.AmazonShipmentID || "") !== cohort.shipmentID) {
      conflicts.push(cohort.movementID + ": legacy dispatch evidence changed.");
      return sum;
    }
    return sum + historicalFbaQtyTotal(historicalFbaQtyByProduct(movementLines.filter(function (line) { return line.MovementID === cohort.movementID; })));
  }, 0);
  const eligibleEvidenceQty = receiptEntries.reduce(function (sum, entry) { return sum + entry.eligibleEvidenceQty; }, 0);
  const approvedReceiptQty = receiptEntries.reduce(function (sum, entry) { return sum + entry.approvedReceiptQty; }, 0);
  const existingDraftReceiptQty = receiptEntries.reduce(function (sum, entry) { return sum + entry.existingDraftReceiptQty; }, 0);
  const proposedReceiptQty = receiptEntries.reduce(function (sum, entry) { return sum + entry.proposedQty; }, 0);
  const excludedLegacyQty = HISTORICAL_FBA_TRANSIT_EXCLUSIONS.reduce(function (sum, entry) { return sum + entry.quantity; }, 0);
  const freebieManifestQty = historicalFbaQtyTotal(freebieRequiredByProduct);
  const legacyOutstandingQty = legacyDispatchQty - approvedReceiptQty - historicalFbaQtyTotal(existingFreebieCorrectionQty);
  const legacyMovementIDs = {};
  legacyCohort.forEach(function (entry) { legacyMovementIDs[entry.movementID] = true; });
  const newDispatchHeaders = movements.filter(function (row) {
    return String(row.Status || "") === "Approved" && String(row.MovementType || "") === "FBA Dispatch" &&
      String(row.SourceLocationID || "") === "MAIN_WH" && String(row.DestinationLocationID || "") === "FBA_TRANSIT" &&
      !legacyMovementIDs[String(row.MovementID || "")];
  });
  const newReceiptHeaders = movements.filter(function (row) {
    return String(row.Status || "") === "Approved" && String(row.MovementType || "") === "FBA Receipt" &&
      String(row.SourceLocationID || "") === "FBA_TRANSIT" && String(row.DestinationLocationID || "") === "FBA_ACCEPTED" &&
      !legacyShipmentIDs[String(row.AmazonShipmentID || "")];
  });
  const newDispatchQty = historicalFbaQtyTotal(historicalFbaQtyByProduct(movementLines.filter(function (line) {
    return newDispatchHeaders.some(function (header) { return header.MovementID === line.MovementID; });
  })));
  const newReceiptQty = historicalFbaQtyTotal(historicalFbaQtyByProduct(movementLines.filter(function (line) {
    return newReceiptHeaders.some(function (header) { return header.MovementID === line.MovementID; });
  })));
  const newShipmentOutstandingQty = newDispatchQty - newReceiptQty;
  if (legacyOutstandingQty !== eligibleEvidenceQty - approvedReceiptQty + excludedLegacyQty + freebieManifestQty - historicalFbaQtyTotal(existingFreebieCorrectionQty)) {
    conflicts.push("Legacy Transit classification no longer reconciles to dispatch, receipt, exclusion and freebie evidence.");
  }
  if (newShipmentOutstandingQty < 0) conflicts.push("Current Transit is below the reviewed legacy outstanding quantity.");
  if (currentTransitTotal !== legacyOutstandingQty + newShipmentOutstandingQty) {
    conflicts.push("Current Transit contains an unexplained movement outside the reviewed legacy and new-shipment cohorts.");
  }

  const legacyFbaAdjustments = movements.filter(function (row) {
    return String(row.Status || "") === "Approved" && String(row.MovementType || "") === "Stock Adjustment" &&
      (String(row.SourceLocationID || "") === "AMAZON_FBA" || String(row.DestinationLocationID || "") === "AMAZON_FBA");
  });
  const projectedTransitByProduct = Object.assign({}, transitByProduct);
  Object.keys(pendingFreebieQty).forEach(function (productID) {
    projectedTransitByProduct[productID] = Number(projectedTransitByProduct[productID] || 0) - Math.max(0, pendingFreebieQty[productID]);
  });

  // The preparation sequence is deliberately fixed across reruns. Entries that
  // already have Draft/Approved evidence become no-ops instead of disappearing,
  // so a later batchStartSequence can never shift after an earlier batch.
  const preparationEntries = freebieEntries.map(function (entry) {
    return {
      seq: entry.seq,
      kind: "FREEBIE_CORRECTION",
      sourceMovementID: entry.sourceMovementID,
      shipmentID: entry.shipmentID,
      amazonReferenceID: entry.amazonReferenceID,
      destinationFC: entry.destinationFC,
      lines: entry.lines,
      proposeDraft: entry.proposeDraft,
    };
  }).concat(receiptEntries.map(function (entry, index) {
    return {
      seq: HISTORICAL_FBA_FREEBIE_CORRECTION_MANIFEST.length + index + 1,
      kind: "FBA_RECEIPT",
      sourceMovementID: legacyCohort[index].movementID,
      shipmentID: entry.shipmentID,
      amazonReferenceID: entry.amazonReferenceID,
      destinationFC: entry.destinationFC,
      lines: entry.proposedLines,
      proposeDraft: entry.proposeDraft,
    };
  }));
  const preparationEnabled = authProperties().getProperty(HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.PREPARATION_ENABLE_PROPERTY) === historicalFbaTransitCleanupFingerprint();

  return {
    manifestID: HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.MANIFEST_ID,
    manifestFingerprint: historicalFbaTransitCleanupFingerprint(),
    dryRun: true,
    applyAuthorized: false,
    applyActionAvailable: false,
    preparationEnabled: preparationEnabled,
    preparationActionAvailable: true,
    readyForOwnerReview: conflicts.length === 0,
    conflicts: conflicts,
    summary: {
      currentTransitQty: currentTransitTotal,
      legacyCohortDispatchQty: legacyDispatchQty,
      approvedTransitClearanceQty: approvedReceiptQty,
      legacyOutstandingTransitQty: legacyOutstandingQty,
      newShipmentDispatchQty: newDispatchQty,
      newShipmentTransitClearanceQty: newReceiptQty,
      newShipmentOutstandingTransitQty: newShipmentOutstandingQty,
      eligibleHistoricalEvidenceQty: eligibleEvidenceQty,
      remainingEvidenceQty: eligibleEvidenceQty - approvedReceiptQty,
      existingDraftReceiptQty: existingDraftReceiptQty,
      proposedAdditionalReceiptQty: proposedReceiptQty,
      excludedLegacyAveeQty: excludedLegacyQty,
      historicalFreebieQty: freebieManifestQty,
      existingDraftFreebieQty: historicalFbaQtyTotal(existingFreebieDraftQty),
      proposedFreebieCorrectionQty: historicalFbaQtyTotal(proposedFreebieQty),
      proposedFreebieDraftHeaders: freebieEntries.filter(function (entry) { return entry.proposeDraft; }).length,
      proposedFreebieDraftLines: freebieEntries.filter(function (entry) { return entry.proposeDraft; }).reduce(function (sum, entry) { return sum + entry.lines.length; }, 0),
      proposedReceiptDraftHeaders: receiptEntries.filter(function (entry) { return entry.proposeDraft; }).length,
      proposedReceiptDraftLines: receiptEntries.reduce(function (sum, entry) { return sum + entry.proposedLines.length; }, 0),
      legacyFbaAdjustmentMovements: legacyFbaAdjustments.length,
      projectedTransitAfterFreebieCorrection: historicalFbaQtyTotal(projectedTransitByProduct),
      projectedWarehouseDelta: 0,
      projectedAmazonFbaDelta: 0,
      writesPerformed: 0,
    },
    transitByProduct: Object.keys(transitByProduct).sort().map(function (productID) {
      return {
        productID: productID,
        currentQty: transitByProduct[productID],
        proposedFreebieDelta: -(Math.max(0, pendingFreebieQty[productID] || 0)),
        projectedAfterFreebieCorrection: projectedTransitByProduct[productID],
      };
    }),
    freebieEntries: freebieEntries,
    receiptEntries: receiptEntries,
    preparationEntries: preparationEntries,
    exclusions: HISTORICAL_FBA_TRANSIT_EXCLUSIONS.map(function (entry) {
      return {
        shipmentID: entry.shipmentID,
        sourceMovementID: entry.sourceMovementID,
        sourceMovementLineID: entry.sourceMovementLineID,
        productID: entry.productID,
        quantity: entry.quantity,
        classification: entry.classification,
      };
    }),
    pendingDesign: {
      amazonFbaLegacyAdjustmentMovements: legacyFbaAdjustments.length,
      requirement: "Replace or supersede the legacy Amazon FBA adjustment basis separately; Transit clearance never adds to AMAZON_FBA.",
    },
  };
}

function assertHistoricalFbaTransitDraftPreparationGate(body, staff) {
  requireHistoricalFbaMigrationOwner(staff);
  const fingerprint = historicalFbaTransitCleanupFingerprint();
  const batchStartSequence = Number(body.batchStartSequence);
  const batchSize = Number(body.batchSize);
  const totalEntries = HISTORICAL_FBA_FREEBIE_CORRECTION_MANIFEST.length + HISTORICAL_FBA_LINKING_MANIFEST.length + 1;
  if (!Number.isInteger(batchStartSequence) || batchStartSequence < 1 || batchStartSequence > totalEntries) {
    throw new Error("batchStartSequence must be an integer from 1 to " + totalEntries + ".");
  }
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.MAX_PREPARATION_BATCH_SIZE) {
    throw new Error("batchSize must be an integer from 1 to " + HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.MAX_PREPARATION_BATCH_SIZE + ".");
  }
  if (String(body.manifestFingerprint || "") !== fingerprint) throw new Error("Historical FBA Transit cleanup manifest fingerprint mismatch.");
  if (String(body.confirmation || "") !== "PREPARE:" + fingerprint) throw new Error("Historical FBA Transit Draft preparation confirmation is missing or invalid.");
  const expectedCurrentTransitQty = Number(body.expectedCurrentTransitQty);
  if (!Number.isFinite(expectedCurrentTransitQty) || expectedCurrentTransitQty < 0) {
    throw new Error("expectedCurrentTransitQty must be the non-negative Transit total from the reviewed dry run.");
  }
  if (authProperties().getProperty(HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.PREPARATION_ENABLE_PROPERTY) !== fingerprint) {
    throw new Error("Historical FBA Transit Draft preparation is disabled. A separate owner approval must enable the reviewed manifest fingerprint.");
  }
}

function appendHistoricalFbaTransitCleanupDraft(entry, staff, requestId) {
  const movementID = nextID("MOV");
  const isReceipt = entry.kind === "FBA_RECEIPT";
  const lines = entry.lines || [];
  if (!lines.length) throw new Error("Historical FBA Transit Draft entry has no remaining lines: " + entry.seq + ".");
  validateMovementLines(lines);
  lines.forEach(function (line, index) {
    appendRow(SHEETS.MOV_LINES, {
      MovementLineID: movementID + "-L" + String(index + 1).padStart(3, "0"),
      MovementID: movementID,
      ProductID: line.productID,
      BatchNumber: "",
      ManufacturingDate: "",
      ExpiryDate: "",
      Quantity: Number(line.quantity),
      UnitCost: "",
      LineNotes: HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.MANIFEST_ID + "; fixed sequence " + entry.seq,
    });
  });
  recordWriteCheckpoint("MOVEMENT_LINES", movementID, "LINES_READY");

  const note = HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.MANIFEST_ID +
    "; fingerprint " + historicalFbaTransitCleanupFingerprint() +
    "; sequence " + entry.seq +
    "; source movement " + entry.sourceMovementID +
    "; Draft only; requires separate maker-checker approval";
  appendRow(SHEETS.MOV_HEADERS, {
    MovementID: movementID,
    MovementDateTime: now(),
    MovementType: isReceipt ? "FBA Receipt" : "Samples",
    SourceLocationID: "FBA_TRANSIT",
    DestinationLocationID: isReceipt ? "FBA_ACCEPTED" : "SAMPLES",
    ReferenceType: isReceipt ? HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.RECEIPT_REFERENCE_TYPE : HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.FREEBIE_REFERENCE_TYPE,
    ReferenceNumber: entry.amazonReferenceID,
    AmazonShipmentID: entry.shipmentID,
    AmazonDestinationFC: entry.destinationFC,
    CarrierTrackingNumber: "",
    DocumentFile: "",
    PurchaseOrderID: "",
    Status: "Draft",
    EnteredByEmail: staff.Email,
    ApprovedByEmail: "",
    ApprovedAt: "",
    ReversalOfMovementID: "",
    Notes: note,
  });
  recordWriteCheckpoint("MOVEMENT_HEADER", movementID, "DRAFT_COMMITTED");
  writeAuditTrail("prepareHistoricalFbaTransitCleanupDrafts", "Movement", movementID, [], staff, requestId, note);
  writeLog("prepareHistoricalFbaTransitCleanupDrafts", movementID, staff,
    "Prepared historical " + (isReceipt ? "FBA Receipt" : "freebie correction") + " Draft; no approval or stock change", requestId);
  return { movementID: movementID, kind: entry.kind, sequence: entry.seq, lineCount: lines.length };
}

function prepareHistoricalFbaTransitCleanupDrafts(body, staff) {
  assertHistoricalFbaTransitDraftPreparationGate(body, staff);
  const before = buildHistoricalFbaTransitCleanupPlan();
  if (!before.readyForOwnerReview) throw new Error("Historical FBA Transit cleanup preflight failed: " + before.conflicts.join(" | "));
  if (Number(body.expectedCurrentTransitQty) !== Number(before.summary.currentTransitQty)) {
    throw new Error("Current FBA Transit quantity changed after owner review. Run the dry run again before preparing Drafts.");
  }

  const start = Number(body.batchStartSequence);
  const endExclusive = Math.min(start - 1 + Number(body.batchSize), before.preparationEntries.length);
  const selected = before.preparationEntries.slice(start - 1, endExclusive);
  const prepared = { draftHeaders: 0, draftLines: 0, receiptDraftHeaders: 0, freebieDraftHeaders: 0, movements: [] };
  selected.forEach(function (entry) {
    if (!entry.proposeDraft) return;
    const created = appendHistoricalFbaTransitCleanupDraft(entry, staff, body.requestId);
    prepared.draftHeaders += 1;
    prepared.draftLines += created.lineCount;
    if (entry.kind === "FBA_RECEIPT") prepared.receiptDraftHeaders += 1;
    else prepared.freebieDraftHeaders += 1;
    prepared.movements.push(created);
  });

  const after = buildHistoricalFbaTransitCleanupPlan();
  if (!after.readyForOwnerReview) throw new Error("Historical FBA Transit cleanup post-check failed: " + after.conflicts.join(" | "));
  const nextSequence = endExclusive < before.preparationEntries.length ? endExclusive + 1 : 0;
  return {
    manifestID: HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.MANIFEST_ID,
    manifestFingerprint: historicalFbaTransitCleanupFingerprint(),
    batchStartSequence: start,
    batchEndSequence: endExclusive,
    nextSequence: nextSequence,
    prepared: prepared,
    remainingDraftHeaders: after.preparationEntries.filter(function (entry) { return entry.proposeDraft; }).length,
    stockDelta: 0,
    warehouseDelta: 0,
    amazonFbaDelta: 0,
    approvalsPerformed: 0,
    movementStatusEdits: 0,
  };
}

// Apps Script-editor helpers for the owner. They are intentionally not routed
// through the web app and can only set/remove this release's fixed fingerprint.
function enableHistoricalFbaTransitDraftPreparationGate() {
  const fingerprint = historicalFbaTransitCleanupFingerprint();
  authProperties().setProperty(HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.PREPARATION_ENABLE_PROPERTY, fingerprint);
  Logger.log("Historical FBA Transit Draft preparation gate enabled: " + fingerprint);
  return { propertyName: HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.PREPARATION_ENABLE_PROPERTY, fingerprint: fingerprint, enabled: true };
}

function disableHistoricalFbaTransitDraftPreparationGate() {
  const propertyName = HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.PREPARATION_ENABLE_PROPERTY;
  const existed = !!authProperties().getProperty(propertyName);
  authProperties().deleteProperty(propertyName);
  Logger.log("Historical FBA Transit Draft preparation gate removed: " + propertyName);
  return { propertyName: propertyName, existed: existed, removed: true };
}

function assertHistoricalFbaApplyGate(body, staff) {
  requireHistoricalFbaMigrationOwner(staff);
  const fingerprint = historicalFbaLinkingManifestFingerprint();
  const batchStartSequence = Number(body.batchStartSequence);
  const batchSize = Number(body.batchSize);
  if (!Number.isInteger(batchStartSequence) || batchStartSequence < 1 || batchStartSequence > HISTORICAL_FBA_LINKING_MANIFEST.length) {
    throw new Error("batchStartSequence must be an integer from 1 to " + HISTORICAL_FBA_LINKING_MANIFEST.length + ".");
  }
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > HISTORICAL_FBA_LINKING_CONFIG.MAX_APPLY_BATCH_SIZE) {
    throw new Error("batchSize must be an integer from 1 to " + HISTORICAL_FBA_LINKING_CONFIG.MAX_APPLY_BATCH_SIZE + ".");
  }
  if (String(body.manifestFingerprint || "") !== fingerprint) throw new Error("Historical FBA manifest fingerprint mismatch.");
  if (String(body.confirmation || "") !== "APPLY:" + fingerprint) throw new Error("Historical FBA apply confirmation is missing or invalid.");
  if (authProperties().getProperty(HISTORICAL_FBA_LINKING_CONFIG.ENABLE_PROPERTY) !== fingerprint) {
    throw new Error("Historical FBA apply is disabled. A separate owner approval must set the reviewed manifest fingerprint.");
  }
}

function applyHistoricalFbaShipmentLinks(body, staff) {
  assertHistoricalFbaApplyGate(body, staff);
  const before = buildHistoricalFbaLinkingPlan(true);
  if (!before.ready) throw new Error("Historical FBA migration preflight failed: " + before.conflicts.join(" | "));
  const start = Number(body.batchStartSequence);
  const endExclusive = Math.min(start - 1 + Number(body.batchSize), HISTORICAL_FBA_LINKING_MANIFEST.length);
  const selected = HISTORICAL_FBA_LINKING_MANIFEST.slice(start - 1, endExclusive);
  const applied = { insertedHeaders: 0, insertedLines: 0, updatedLinks: 0, updatedControlReferences: 0 };

  if (start === 1 && before.control.referenceBackfillRequired) {
    updateRow(SHEETS.FBA_SHIPMENTS, before.control.shipmentRowNumber, {
      AmazonReferenceID: before.control.amazonReferenceID,
    });
    recordWriteCheckpoint("FBA_SHIPMENTS", before.control.shipmentID, "CONTROL_REFERENCE_COMMITTED");
    writeAuditTrail("applyHistoricalFbaShipmentLinks", "FbaShipment", before.control.shipmentID, [
      { field: "AmazonReferenceID", oldValue: "", newValue: before.control.amazonReferenceID },
    ], staff, body.requestId, HISTORICAL_FBA_LINKING_CONFIG.MANIFEST_ID + "; verified by approved movement MOV-379");
    writeLog("applyHistoricalFbaShipmentLinks", before.control.shipmentID, staff,
      "Backfilled verified Amazon reference " + before.control.amazonReferenceID, body.requestId);
    applied.updatedControlReferences += 1;
  }

  selected.forEach(entry => {
    const planned = before.entries.find(item => item.seq === entry.seq);
    if (!planned) throw new Error("Historical FBA manifest entry missing from preflight: " + entry.seq);
    planned.missingLines.forEach(line => {
      appendRow(SHEETS.FBA_SHIPMENT_LINES, line);
      applied.insertedLines += 1;
    });
    if (planned.missingLines.length) recordWriteCheckpoint("FBA_SHIPMENT_LINES", entry.shipmentID, "LINES_READY");

    if (planned.insertHeader) {
      appendRow(SHEETS.FBA_SHIPMENTS, {
        ShipmentID: entry.shipmentID,
        AmazonReferenceID: entry.amazonReferenceID,
        ShipmentDateTime: entry.shipmentDateTime,
        DestinationFC: entry.destinationFC,
        Status: "In Transit",
        CarrierTrackingNumber: "",
        ExpectedDeliveryDate: "",
        CreatedByEmail: staff.Email,
        ClosedAt: "",
        Notes: historicalFbaMigrationNote(entry),
      });
      recordWriteCheckpoint("FBA_SHIPMENTS", entry.shipmentID, "HEADER_COMMITTED");
      writeAuditTrail("applyHistoricalFbaShipmentLinks", "FbaShipment", entry.shipmentID, [], staff, body.requestId,
        HISTORICAL_FBA_LINKING_CONFIG.MANIFEST_ID + "; source movement " + entry.movementID);
      applied.insertedHeaders += 1;
    }

    if (planned.updateLink) {
      updateRow(SHEETS.MOV_HEADERS, planned.movementRowNumber, { AmazonShipmentID: entry.shipmentID });
      recordWriteCheckpoint("MOVEMENT_LINK", entry.movementID, "LINK_COMMITTED");
      writeAuditTrail("applyHistoricalFbaShipmentLinks", "Movement", entry.movementID, [
        { field: "AmazonShipmentID", oldValue: "", newValue: entry.shipmentID },
      ], staff, body.requestId, HISTORICAL_FBA_LINKING_CONFIG.MANIFEST_ID + "; ReferenceNumber preserved as " + entry.sourceReference);
      applied.updatedLinks += 1;
    }
    if (planned.insertHeader || planned.updateLink) {
      writeLog("applyHistoricalFbaShipmentLinks", entry.movementID, staff,
        "Historical shipment " + entry.shipmentID + " linked; approved reference preserved", body.requestId);
    }
  });

  const after = buildHistoricalFbaLinkingPlan();
  if (!after.ready) throw new Error("Historical FBA migration post-check failed: " + after.conflicts.join(" | "));
  const nextSequence = endExclusive < HISTORICAL_FBA_LINKING_MANIFEST.length ? endExclusive + 1 : 0;
  return {
    manifestID: HISTORICAL_FBA_LINKING_CONFIG.MANIFEST_ID,
    manifestFingerprint: historicalFbaLinkingManifestFingerprint(),
    batchStartSequence: start,
    batchEndSequence: endExclusive,
    nextSequence: nextSequence,
    applied: applied,
    remainingBusinessMutations: after.summary.businessMutations,
    stockDelta: 0,
    referenceNumberEdits: 0,
    movementStatusEdits: 0,
  };
}

// Compatibility endpoint: shipment lifecycle is no longer manually advanced.
// The requested status must exactly match current Approved movement evidence;
// the call can then repair a stale stored status and optionally update metadata.
function updateFbaShipmentStatus(body, staff) {
  requireFields(body, ["shipmentID","status"]);
  requireRole(staff, FBA_SHIPMENT_ROLES);

  if (!FBA_SHIPMENT_STATUSES.includes(body.status)) {
    throw new Error("Invalid status. Must be one of: " + FBA_SHIPMENT_STATUSES.join(", "));
  }

  const lifecycle = deriveFbaShipmentLifecycle(body.shipmentID);
  if (body.status !== lifecycle.status) {
    throw new Error("Shipment status is evidence-driven. Current approved evidence requires '" + lifecycle.status + "', not '" + body.status + "'. " + lifecycle.reason);
  }
  const synced = syncFbaShipmentLifecycle(body.shipmentID, staff, body.requestId, "updateFbaShipmentStatus reconciliation");
  const headers = sheetToObjects(SHEETS.FBA_SHIPMENTS);
  const idx = headers.findIndex(h => h.ShipmentID === body.shipmentID);
  const shipment = headers[idx];
  const updates = {};
  if (body.carrierTrackingNumber) updates.CarrierTrackingNumber = body.carrierTrackingNumber;
  if (body.reason) updates.Notes = (shipment.Notes || "") + " | " + body.status + ": " + body.reason;
  if (Object.keys(updates).length) updateRow(SHEETS.FBA_SHIPMENTS, idx + 2, updates);
  return { shipmentID: body.shipmentID, status: lifecycle.status, closureReady: lifecycle.closureReady, changed: synced.changed };
}

// Tags an existing, already-Approved FBA Dispatch/FBA Receipt movement to a
// shipment, purely for shipped/received quantity tracking on the shipment
// record — done from the Amazon tab, never from the Record Movement screen.
// Only Approved movements are linkable (not Draft/Rejected/Reversed), so a
// shipment's numbers only ever reflect real, approved stock activity.
function linkMovementToShipment(body, staff) {
  requireFields(body, ["movementID","shipmentID"]);
  requireRole(staff, FBA_SHIPMENT_ROLES);

  const movHeaders = sheetToObjects(SHEETS.MOV_HEADERS);
  const movIdx = movHeaders.findIndex(h => h.MovementID === body.movementID);
  if (movIdx === -1) throw new Error("MovementID not found: " + body.movementID);
  const mov = movHeaders[movIdx];

  if (mov.MovementType !== "FBA Dispatch" && mov.MovementType !== "FBA Receipt") {
    throw new Error("Only FBA Dispatch or FBA Receipt movements can be linked to a shipment.");
  }
  if (mov.Status !== "Approved") throw new Error("Only an Approved movement can be linked to a shipment.");
  if (mov.AmazonShipmentID) {
    throw new Error("This movement is already linked to shipment " + mov.AmazonShipmentID + ". Unlink it before making a correction.");
  }

  const shipments = sheetToObjects(SHEETS.FBA_SHIPMENTS);
  if (!shipments.find(s => s.ShipmentID === body.shipmentID)) throw new Error("ShipmentID not found: " + body.shipmentID);

  // The manual linker is a correction path for older Approved movements. It
  // must enforce the same plan/reference/quantity rules as the normal linked
  // draft workflow; otherwise it could silently overstate shipped or received
  // quantities after approval.
  const candidate = Object.assign({}, mov, { AmazonShipmentID: body.shipmentID });
  const movementLines = sheetToObjects(SHEETS.MOV_LINES)
    .filter(line => line.MovementID === body.movementID);
  assertFbaDispatchShipmentPlan(candidate, movementLines);
  assertFbaReceiptShipmentPlan(candidate, movementLines);

  updateRow(SHEETS.MOV_HEADERS, movIdx + 2, { AmazonShipmentID: body.shipmentID });
  const shipmentLifecycle = syncFbaShipmentLifecycle(body.shipmentID, staff, body.requestId, "linkMovementToShipment " + body.movementID);

  writeLog("linkMovementToShipment", body.movementID, staff, "Linked to shipment " + body.shipmentID, body.requestId);
  writeAuditTrail("linkMovementToShipment", "Movement", body.movementID, [
    { field: "AmazonShipmentID", oldValue: mov.AmazonShipmentID || "", newValue: body.shipmentID },
  ], staff, body.requestId, "");
  return { movementID: body.movementID, shipmentID: body.shipmentID, shipmentLifecycle: shipmentLifecycle };
}

// Undoes a mistaken link (wrong movement linked to wrong shipment). Founder/
// Co-Founder only, and a reason is required — same accountability pattern as
// Reversal. Does not touch the movement itself (still Approved, stock
// unaffected) or the shipment's own Status — only clears the tag that made it
// count toward that shipment's shipped/received totals.
function unlinkMovementFromShipment(body, staff) {
  requireFields(body, ["movementID","reason"]);
  requireRole(staff, UNLINK_SHIPMENT_ROLES);

  const movHeaders = sheetToObjects(SHEETS.MOV_HEADERS);
  const movIdx = movHeaders.findIndex(h => h.MovementID === body.movementID);
  if (movIdx === -1) throw new Error("MovementID not found: " + body.movementID);
  const mov = movHeaders[movIdx];

  if (!mov.AmazonShipmentID) throw new Error("This movement isn't linked to any shipment.");
  const oldShipmentID = mov.AmazonShipmentID;

  updateRow(SHEETS.MOV_HEADERS, movIdx + 2, { AmazonShipmentID: "" });
  const shipmentLifecycle = syncFbaShipmentLifecycle(oldShipmentID, staff, body.requestId, "unlinkMovementFromShipment " + body.movementID);

  writeLog("unlinkMovementFromShipment", body.movementID, staff, "Unlinked from shipment " + oldShipmentID + " — " + body.reason, body.requestId);
  writeAuditTrail("unlinkMovementFromShipment", "Movement", body.movementID, [
    { field: "AmazonShipmentID", oldValue: oldShipmentID, newValue: "" },
  ], staff, body.requestId, body.reason);
  return { movementID: body.movementID, unlinkedFrom: oldShipmentID, shipmentLifecycle: shipmentLifecycle };
}

// ─────────────────────────────────────────────────────────────
//  DURABLE IDEMPOTENCY + WRITE RECOVERY (WORK PACKAGE 5)
// ─────────────────────────────────────────────────────────────

function withBusinessWriteLock(callback) {
  const lock = LockService.getScriptLock();
  lock.waitLock(WRITE_CONFIG.LOCK_WAIT_MS);
  try { return callback(); }
  finally { lock.releaseLock(); }
}

function validateRequestId(requestId) {
  const value = String(requestId || "");
  if (!/^[A-Za-z0-9._:-]{8,100}$/.test(value)) {
    throw new Error("requestId must be 8-100 characters using letters, numbers, dot, underscore, colon or hyphen.");
  }
}

function requestPropertyKey(requestId) {
  return WRITE_CONFIG.REQUEST_PROPERTY_PREFIX + sha256Base64Url(String(requestId));
}

function parseRequestRecord(value) {
  try { return value ? JSON.parse(value) : null; }
  catch (e) { return null; }
}

function cleanupRequestRegistry() {
  const properties = authProperties();
  const all = properties.getProperties();
  const cutoff = Date.now() - WRITE_CONFIG.REQUEST_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const records = Object.keys(all)
    .filter(key => key.startsWith(WRITE_CONFIG.REQUEST_PROPERTY_PREFIX))
    .map(key => ({ key: key, record: parseRequestRecord(all[key]) }))
    .sort((a, b) => Number(b.record && b.record.updatedAt || 0) - Number(a.record && a.record.updatedAt || 0));

  let retainedTerminal = 0;
  records.forEach(entry => {
    const updatedAt = Number(entry.record && entry.record.updatedAt || 0);
    const isRecovery = entry.record && ["IN_PROGRESS", "FAILED_REVIEW_REQUIRED"].includes(entry.record.status);
    if (isRecovery) return; // unresolved recovery evidence is never aged out automatically
    retainedTerminal += 1;
    if (!entry.record || updatedAt < cutoff || retainedTerminal > WRITE_CONFIG.MAX_REQUEST_RECORDS) {
      properties.deleteProperty(entry.key);
    }
  });
}

function stableRequestValue(value) {
  if (Array.isArray(value)) return value.map(stableRequestValue);
  if (value && typeof value === "object") {
    const sorted = {};
    Object.keys(value).sort().forEach(key => {
      if (key !== "sessionToken" && key !== "pin") sorted[key] = stableRequestValue(value[key]);
    });
    return sorted;
  }
  return value;
}

function requestPayloadFingerprint(body) {
  return sha256Base64Url(JSON.stringify(stableRequestValue(body || {})));
}

var ACTIVE_WRITE_REQUEST_KEY = "";
var ACTIVE_WRITE_REQUEST_RECORD = null;

function recordWriteCheckpoint(recordType, recordId, phase) {
  if (!ACTIVE_WRITE_REQUEST_KEY || !ACTIVE_WRITE_REQUEST_RECORD) return;
  ACTIVE_WRITE_REQUEST_RECORD.checkpoints = ACTIVE_WRITE_REQUEST_RECORD.checkpoints || [];
  ACTIVE_WRITE_REQUEST_RECORD.checkpoints.push({
    recordType: String(recordType || ""),
    recordId: String(recordId || ""),
    phase: String(phase || ""),
    at: Date.now(),
  });
  ACTIVE_WRITE_REQUEST_RECORD.updatedAt = Date.now();
  authProperties().setProperty(ACTIVE_WRITE_REQUEST_KEY, JSON.stringify(ACTIVE_WRITE_REQUEST_RECORD));
}

function runIdempotentWrite(action, body, staff) {
  cleanupRequestRegistry();
  const requestId = String(body.requestId);
  const key = requestPropertyKey(requestId);
  const properties = authProperties();
  const existing = parseRequestRecord(properties.getProperty(key));
  const payloadFingerprint = requestPayloadFingerprint(body);

  if (existing) {
    if (existing.requestId !== requestId || existing.action !== action || normaliseEmail(existing.email) !== normaliseEmail(staff.Email) || existing.payloadFingerprint !== payloadFingerprint) {
      throw new Error("Request ID collision: this requestId belongs to a different command, payload or employee.");
    }
    if (existing.status === "COMPLETED") {
      const replay = existing.result && typeof existing.result === "object"
        ? Object.assign({}, existing.result)
        : { result: existing.result };
      replay.idempotentReplay = true;
      return replay;
    }
    if (existing.status === "REJECTED_VALIDATION") {
      const rejection = new Error(existing.error || "The command was rejected before any write.");
      rejection.errorType = "VALIDATION";
      rejection.retryable = false;
      rejection.requestStatus = existing.status;
      throw rejection;
    }
    const recoveryError = new Error("Recovery required for request " + requestId + " (status " + existing.status + "). Do not retry with a new requestId until it is reviewed.");
    recoveryError.errorType = "RECOVERY";
    recoveryError.retryable = false;
    recoveryError.requestStatus = existing.status;
    throw recoveryError;
  }

  const startedAt = Date.now();
  const record = {
    requestId: requestId,
    action: action,
    email: normaliseEmail(staff.Email),
    payloadFingerprint: payloadFingerprint,
    status: "IN_PROGRESS",
    startedAt: startedAt,
    updatedAt: startedAt,
    targetReference: String(body.movementID || body.orderID || body.countID || body.ticketID || body.poID || body.shipmentID || ""),
    checkpoints: [],
  };
  properties.setProperty(key, JSON.stringify(record));
  ACTIVE_WRITE_REQUEST_KEY = key;
  ACTIVE_WRITE_REQUEST_RECORD = record;

  try {
    const result = dispatchBusinessWrite(action, body, staff);
    record.status = "COMPLETED";
    record.result = result;
    record.updatedAt = Date.now();
    properties.setProperty(key, JSON.stringify(record));
    return result;
  } catch (error) {
    const checkpoints = Array.isArray(record.checkpoints) ? record.checkpoints : [];
    const validationRejectedBeforeWrite = checkpoints.length === 0 && isExpectedClientError(error && error.message || error);
    record.status = validationRejectedBeforeWrite ? "REJECTED_VALIDATION" : "FAILED_REVIEW_REQUIRED";
    record.error = String(error && error.message || error).slice(0, 500);
    record.updatedAt = Date.now();
    properties.setProperty(key, JSON.stringify(record));
    if (validationRejectedBeforeWrite && error && typeof error === "object") {
      error.errorType = "VALIDATION";
      error.retryable = false;
      error.requestStatus = record.status;
    } else if (error && typeof error === "object") {
      error.errorType = "OPERATIONAL";
      error.retryable = false;
      error.requestStatus = record.status;
    }
    throw error;
  } finally {
    ACTIVE_WRITE_REQUEST_KEY = "";
    ACTIVE_WRITE_REQUEST_RECORD = null;
  }
}

// Manual Apps Script-editor recovery view. It is intentionally not routed to
// the web app. A failed/in-progress record means a command may have written
// only part of an aggregate and must be inspected before its marker is cleared.
function listWriteRecoveryRecords() {
  const all = authProperties().getProperties();
  return Object.keys(all)
    .filter(key => key.startsWith(WRITE_CONFIG.REQUEST_PROPERTY_PREFIX))
    .map(key => parseRequestRecord(all[key]))
    .filter(record => record && ["IN_PROGRESS", "FAILED_REVIEW_REQUIRED"].includes(record.status))
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
}

// Safe Apps Script-editor diagnostic. It deliberately omits employee identity,
// payload fingerprints and request bodies while retaining the checkpoints and
// error needed to decide whether an aggregate was partially written.
function auditWriteRecoveryRecords() {
  const summary = listWriteRecoveryRecords().map(record => ({
    requestId: String(record.requestId || ""),
    action: String(record.action || ""),
    status: String(record.status || ""),
    targetReference: String(record.targetReference || ""),
    startedAt: Number(record.startedAt || 0),
    updatedAt: Number(record.updatedAt || 0),
    checkpoints: Array.isArray(record.checkpoints) ? record.checkpoints : [],
    error: String(record.error || "").slice(0, 500),
  }));
  Logger.log("Write recovery audit: " + JSON.stringify(summary));
  return summary;
}

// Owner-run Phase 2 diagnostic. This function is intentionally not routed to
// the web app. It correlates unresolved write markers and operational errors
// while omitting employee identity, payloads, fingerprints, raw messages,
// stack traces, URLs, file IDs and configuration values.
function auditPhase2SystemHealth() {
  const recoveryRequired = listWriteRecoveryRecords().map(record => ({
    requestId: String(record.requestId || ""),
    action: String(record.action || ""),
    status: String(record.status || ""),
    targetReference: String(record.targetReference || ""),
    startedAt: Number(record.startedAt || 0),
    updatedAt: Number(record.updatedAt || 0),
    checkpoints: Array.isArray(record.checkpoints) ? record.checkpoints : [],
    errorCategory: classifyOperationalError(record.error),
  }));
  const recoveryRequestIds = {};
  recoveryRequired.forEach(record => { if (record.requestId) recoveryRequestIds[record.requestId] = true; });
  const unresolvedErrors = listOperationalErrors(false).map(record => ({
    errorId: String(record.errorId || ""),
    requestId: String(record.requestId || ""),
    action: String(record.action || ""),
    at: Number(record.at || 0),
    category: classifyOperationalError(record.message),
    linkedToRecovery: !!recoveryRequestIds[String(record.requestId || "")],
  }));
  const summary = {
    generatedAt: now(),
    recoveryRequired: recoveryRequired,
    unresolvedErrors: unresolvedErrors,
  };
  Logger.log("Phase 2 system health audit: " + JSON.stringify(summary));
  return summary;
}

function classifyOperationalError(message) {
  const value = String(message || "");
  if (!value) return "NO_MESSAGE";
  if (/Operational Drive root|Drive root.*configur/i.test(value)) return "DRIVE_CONFIGURATION";
  if (/Sheet not found/i.test(value)) return "MISSING_SHEET";
  if (/Column not found/i.test(value)) return "MISSING_COLUMN";
  if (/DriveApp|file not found|folder not found|permission.*Drive/i.test(value)) return "DRIVE_OPERATION";
  if (/Service invoked too many times|timed out|timeout|temporar|rate limit|quota/i.test(value)) return "PLATFORM_TEMPORARY";
  if (/Cannot call|undefined|null|is not a function|TypeError|ReferenceError/i.test(value)) return "CODE_DEFECT";
  if (/JSON|parse|malformed|invalid response/i.test(value)) return "DATA_FORMAT";
  return "UNCLASSIFIED";
}

// Safe Apps Script-editor check for environment configuration. Folder IDs and
// notification addresses are intentionally omitted from the log.
function auditOperationalConfiguration() {
  const rootConfigured = !!String(authProperties().getProperty(DRIVE_CONFIG.ROOT_FOLDER_PROPERTY) || "").trim();
  let rootAvailable = false;
  try { rootAvailable = !!getInventoryErpRoot(); } catch (error) { rootAvailable = false; }
  const summary = {
    environment: operationalEnvironment(),
    driveRootConfigured: rootConfigured,
    driveRootAvailable: rootAvailable,
    notificationsEnabled: operationalNotificationRecipients().length > 0,
  };
  Logger.log("Operational configuration audit: " + JSON.stringify(summary));
  return summary;
}

// Manual recovery acknowledgement. Only use after comparing the affected
// sheets and logs. Removing the marker permits a deliberate retry with the
// original requestId; `resolutionNotes` is retained in a resolved record.
function resolveWriteRecoveryRecord(requestId, resolutionNotes, allowRetry) {
  validateRequestId(requestId);
  const properties = authProperties();
  const key = requestPropertyKey(requestId);
  const record = parseRequestRecord(properties.getProperty(key));
  if (!record) throw new Error("Request recovery record not found: " + requestId);
  if (record.status === "COMPLETED") throw new Error("Completed request records cannot be cleared.");
  if (!String(resolutionNotes || "").trim()) throw new Error("resolutionNotes are required.");
  if (allowRetry === true) {
    properties.deleteProperty(key);
    return { requestId: requestId, status: "CLEARED_FOR_RETRY", notes: String(resolutionNotes) };
  }
  record.status = "RESOLVED_NO_RETRY";
  record.resolutionNotes = String(resolutionNotes).slice(0, 1000);
  record.updatedAt = Date.now();
  properties.setProperty(key, JSON.stringify(record));
  return record;
}

// ─────────────────────────────────────────────────────────────
//  HELPERS
// ─────────────────────────────────────────────────────────────

// Apps Script calls are slowest when the same Sheet table is downloaded more
// than once in a single request. Keep a request-local read-through cache only;
// every write invalidates that table's object rows, and the cache is discarded
// before the HTTP request returns. Approval still begins from a fresh execution
// and therefore never trusts stock cached by an earlier request.
var REQUEST_SHEET_READ_CACHE = null;

function withRequestSheetReadCache(work) {
  const isRoot = REQUEST_SHEET_READ_CACHE === null;
  if (isRoot) REQUEST_SHEET_READ_CACHE = { objects: {}, headers: {} };
  try {
    return work();
  } finally {
    if (isRoot) REQUEST_SHEET_READ_CACHE = null;
  }
}

function invalidateRequestSheetObjects(name) {
  if (REQUEST_SHEET_READ_CACHE) delete REQUEST_SHEET_READ_CACHE.objects[name];
}

function sheetHeaders(name, sheet) {
  if (REQUEST_SHEET_READ_CACHE && Object.prototype.hasOwnProperty.call(REQUEST_SHEET_READ_CACHE.headers, name)) {
    return REQUEST_SHEET_READ_CACHE.headers[name];
  }
  const target = sheet || SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!target) throw new Error("Sheet not found: " + name);
  const headers = target.getRange(1, 1, 1, target.getLastColumn()).getValues()[0].map(h => String(h).trim());
  if (REQUEST_SHEET_READ_CACHE) REQUEST_SHEET_READ_CACHE.headers[name] = headers;
  return headers;
}

function requireSheetColumns(name, requiredColumns) {
  const headers = sheetHeaders(name);
  const missing = requiredColumns.filter(column => !headers.includes(column));
  if (missing.length) throw new Error("Column not found: " + missing.join(", ") + " in " + name);
}

function sheetToObjects(name) {
  if (REQUEST_SHEET_READ_CACHE && Object.prototype.hasOwnProperty.call(REQUEST_SHEET_READ_CACHE.objects, name)) {
    return REQUEST_SHEET_READ_CACHE.objects[name];
  }
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) throw new Error("Sheet not found: " + name);
  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(h => String(h).trim());
  if (REQUEST_SHEET_READ_CACHE) REQUEST_SHEET_READ_CACHE.headers[name] = headers;
  const objects = data.length < 2 ? [] : data.slice(1)
    .filter(row => row.some(c => c !== "" && c !== null && c !== undefined))
    .map(row => {
      const obj = {};
      headers.forEach((h, i) => { obj[h] = row[i] === undefined ? "" : row[i]; });
      return obj;
    });
  if (REQUEST_SHEET_READ_CACHE) REQUEST_SHEET_READ_CACHE.objects[name] = objects;
  return objects;
}

function appendRow(name, obj) {
  const sheet   = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) throw new Error("Sheet not found: " + name);
  const headers = sheetHeaders(name, sheet);
  sheet.appendRow(headers.map(h => (obj[h] !== undefined ? obj[h] : "")));
  invalidateRequestSheetObjects(name);
}

function updateRow(name, rowNumber, updates) {
  const sheet   = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) throw new Error("Sheet not found: " + name);
  const headers = sheetHeaders(name, sheet);
  // State fields are commit markers and must be written after their metadata.
  // Readers may run while a write lock is held, so this ordering prevents them
  // seeing Approved/Dispatched before actor, timestamp and linked record fields.
  const stateFields = ["Status", "FulfilmentStatus"];
  Object.entries(updates).sort(([left], [right]) => {
    const leftState = stateFields.includes(left) ? 1 : 0;
    const rightState = stateFields.includes(right) ? 1 : 0;
    return leftState - rightState;
  }).forEach(([key, val]) => {
    const col = headers.indexOf(key);
    if (col === -1) throw new Error("Column not found: " + key + " in " + name);
    sheet.getRange(rowNumber, col + 1).setValue(val);
  });
  invalidateRequestSheetObjects(name);
}

function now() {
  const d   = new Date();
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().replace("T"," ").substring(0,19);
}

function nextID(prefix) {
  const map = { MOV: SHEETS.MOV_HEADERS, ORD: SHEETS.SALES_ORDERS, CNT: SHEETS.STOCK_COUNTS, TKT: SHEETS.SUPPORT_TICKETS, PO: SHEETS.PURCHASE_ORDERS, SHIP: SHEETS.FBA_SHIPMENTS };
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(map[prefix]);
  const lr = sheet.getLastRow();
  if (lr < 2) {
    const firstID = prefix + "-001";
    recordWriteCheckpoint(prefix, firstID, "ID_ALLOCATED");
    return firstID;
  }
  const ids = sheet.getRange(2, 1, lr - 1, 1).getValues().flat()
    .filter(v => String(v).startsWith(prefix + "-"))
    .map(v => parseInt(String(v).split("-").pop()) || 0);
  const next = prefix + "-" + String(ids.length > 0 ? Math.max(...ids) + 1 : 1).padStart(3,"0");
  recordWriteCheckpoint(prefix, next, "ID_ALLOCATED");
  return next;
}

function findStaffByEmail(email) {
  if (!email) return null;
  const wanted = normaliseEmail(email);
  return sheetToObjects(SHEETS.STAFF).find(s => normaliseEmail(s.Email) === wanted) || null;
}

// Compatibility helper for any internal/manual caller. The second argument is
// now a session token, never a PIN.
function requireStaff(email, sessionToken) {
  const staff = requireSession(sessionToken);
  if (email && normaliseEmail(email) !== normaliseEmail(staff.Email)) {
    throw new Error("Unauthorised: session identity mismatch");
  }
  return staff;
}

function requireRole(staff, allowed) {
  // Founder and Co-Founder always pass because they have full operational access.
  if (["Founder","Co-Founder"].includes(staff.Role)) return;
  if (!allowed.includes(staff.Role))
    throw new Error(`Role '${staff.Role}' not permitted. Allowed: ${allowed.join(", ")}`);
}

function requireFields(obj, fields) {
  const missing = fields.filter(f => obj[f] === undefined || obj[f] === null || obj[f] === "");
  if (missing.length) throw new Error("Missing fields: " + missing.join(", "));
}

function checkFeatureGate(movType, role) {
  const map = {
    "Opening Balance – WH":  "OPENING_BALANCE",
    "Opening Balance – FBA": "OPENING_BALANCE",
    "Stock In":                    "STOCK_IN",
    "FBA Dispatch":                "FBA_DISPATCH",
    "FBA Receipt":                 "FBA_RECEIPT",
    "Website – WH Ship":     "WEBSITE_WH_SHIP",
    "Website – FBA Ship":    "WEBSITE_FBA_SHIP",
    "Flipkart Dispatch":           "FLIPKART_DISPATCH",
    "Firstcry Dispatch":           "FIRSTCRY_DISPATCH",
    "Returns – to WH":       "RETURNS_TO_WH",
    "Returns – Damaged":     "RETURNS_DAMAGED",
    "Damage":                      "DAMAGE",
    "Samples":                     "SAMPLES",
    "Stock Adjustment":            "STOCK_AUDIT",
  };
  const key = map[movType];
  if (!key) return;
  const feat = sheetToObjects(SHEETS.FEATURE_SETTINGS).find(f => f.FeatureKey === key);
  if (!feat) return;
  if (String(feat.Enabled).toUpperCase() !== "TRUE") throw new Error("Feature disabled: " + movType);
  const allowed = (feat.AllowedRoles || "").split(",").map(s => s.trim());
  if (!allowed.includes(role) && role !== "Founder" && role !== "Co-Founder")
    throw new Error(`Role '${role}' not allowed for '${movType}'`);
}

function writeLog(module, ref, staff, desc, requestId) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.CHANGE_LOG);
  if (!sheet) return;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const lr   = sheet.getLastRow();
  const next = lr < 2 ? 1 : lr;
  const fullDesc = desc + " [" + ref + "]" + (requestId ? " [rid:" + requestId + "]" : "");
  sheet.appendRow(headers.map(h => ({
    ChangeID:          next,
    ChangeDate:        now(),
    Version:           "3.0",
    Module:            module,
    ChangeDescription: fullDesc,
    ChangedBy:         staff ? staff.Email : "",
    TestResult:        "",
    RollbackNotes:     "",
  }[h] ?? "")));
}

function operationalErrorKey(errorId) {
  return OPERATIONS_CONFIG.ERROR_PROPERTY_PREFIX + String(errorId);
}

function cleanupOperationalErrors() {
  const properties = authProperties();
  const all = properties.getProperties();
  const cutoff = Date.now() - OPERATIONS_CONFIG.ERROR_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const entries = Object.keys(all)
    .filter(key => key.startsWith(OPERATIONS_CONFIG.ERROR_PROPERTY_PREFIX))
    .map(key => ({ key: key, record: parseRequestRecord(all[key]) }))
    .sort((a, b) => Number(b.record && b.record.at || 0) - Number(a.record && a.record.at || 0));
  entries.forEach((entry, index) => {
    const expiredResolved = entry.record && entry.record.resolvedAt && Number(entry.record.at || 0) < cutoff;
    if (!entry.record || expiredResolved || index >= OPERATIONS_CONFIG.MAX_ERROR_RECORDS) properties.deleteProperty(entry.key);
  });
}

function recordOperationalError(error, action) {
  try {
    cleanupOperationalErrors();
    const errorId = "ERR-" + Utilities.getUuid();
    const record = {
      errorId: errorId,
      requestId: CURRENT_CORRELATION_ID || "",
      action: String(action || "unknown"),
      at: Date.now(),
      message: String(error && error.message || error).slice(0, 1000),
      stack: String(error && error.stack || "").slice(0, 3000),
      resolvedAt: 0,
      resolutionNotes: "",
    };
    authProperties().setProperty(operationalErrorKey(errorId), JSON.stringify(record));
    Logger.log("Operational error " + errorId + " request " + record.requestId + " action " + record.action + ": " + record.message);
    return errorId;
  } catch (loggingError) {
    Logger.log("Operational error logging failed: " + String(loggingError.message || loggingError));
    return "";
  }
}

function listOperationalErrors(includeResolved) {
  return Object.keys(authProperties().getProperties())
    .filter(key => key.startsWith(OPERATIONS_CONFIG.ERROR_PROPERTY_PREFIX))
    .map(key => parseRequestRecord(authProperties().getProperty(key)))
    .filter(record => record && (includeResolved === true || !record.resolvedAt))
    .sort((a, b) => Number(b.at || 0) - Number(a.at || 0));
}

function resolveOperationalError(errorId, resolutionNotes) {
  if (!String(resolutionNotes || "").trim()) throw new Error("resolutionNotes are required.");
  const key = operationalErrorKey(errorId);
  const record = parseRequestRecord(authProperties().getProperty(key));
  if (!record) throw new Error("Operational error not found: " + errorId);
  record.resolvedAt = Date.now();
  record.resolutionNotes = String(resolutionNotes).slice(0, 1000);
  authProperties().setProperty(key, JSON.stringify(record));
  return record;
}

function isExpectedClientError(message) {
  return /^(Unauthorised|Unauthorized|Forbidden|Missing fields|Invalid |Unknown |Not enough stock|Not enough warehouse stock|Approval would create negative stock|Approve the linked FBA Dispatch|Stock changed|Shipment status is evidence-driven|Already |Only |Cannot |Maker-checker|Feature disabled|Role |Request ID collision|Recovery required|Cancelled|PIN confirmation|Temporarily locked|This file is too large|Operational file not found|freebieLines must|Manual FBA freebie|Every manual freebie)/i.test(String(message || ""));
}

function safeClientErrorMessage(error) {
  const message = String(error && error.message || error || "Request failed.");
  if (/Sheet not found|Column not found|DriveApp|PropertiesService|Service invoked|Exception:| at [A-Za-z0-9_$.]+\s*\(/i.test(message)) {
    return "The request could not be completed safely.";
  }
  if (/^Unauthorised/i.test(message)) return "Unauthorised: session invalid or expired.";
  if (message === "Forbidden: Opening Balance can only be entered by the Founder.") return message;
  if (/^Forbidden/i.test(message)) return "Forbidden: action not permitted.";
  return message.slice(0, 500);
}

function operationalErrorResponse(error, action) {
  const message = String(error && error.message || error || "Request failed.");
  const expected = isExpectedClientError(message);
  const errorId = expected ? "" : recordOperationalError(error, action);
  const details = expected ? {
    errorType: String(error && error.errorType || "BUSINESS_RULE"),
    retryable: error && typeof error.retryable === "boolean" ? error.retryable : false,
    requestStatus: String(error && error.requestStatus || ""),
  } : {
    errorType: "OPERATIONAL",
    retryable: false,
    requestStatus: String(error && error.requestStatus || ""),
  };
  return err(expected ? safeClientErrorMessage(error) : "The request could not be completed safely.", errorId, details);
}

function baselineAuditDuplicateValues(rows, field) {
  const counts = {};
  rows.forEach(row => {
    const value = String(row[field] == null ? "" : row[field]).trim();
    if (value) counts[value] = (counts[value] || 0) + 1;
  });
  return Object.keys(counts)
    .filter(value => counts[value] > 1)
    .sort()
    .map(value => ({ value: value, count: counts[value] }));
}

function baselineAuditBoolean(value) {
  return value === true || value === 1 || /^(true|yes|1)$/i.test(String(value || "").trim());
}

function baselineAuditIssue(id, issue, extra) {
  return Object.assign({ id: String(id || ""), issue: issue }, extra || {});
}

// Founder-only, read-only Phase 2 baseline proof. This intentionally reuses
// getStockFromRows so the audit and the staff inventory dashboard cannot drift
// into separate stock calculations. It performs no append/update/property write.
function getInventoryBaselineAudit(staff) {
  requireRole(staff, ["Founder"]);
  const products = sheetToObjects(SHEETS.PRODUCTS);
  const locations = sheetToObjects(SHEETS.LOCATIONS);
  const headers = sheetToObjects(SHEETS.MOV_HEADERS);
  const lines = sheetToObjects(SHEETS.MOV_LINES);
  const counts = sheetToObjects(SHEETS.STOCK_COUNTS);
  const shipments = sheetToObjects(SHEETS.FBA_SHIPMENTS);
  const shipmentLines = sheetToObjects(SHEETS.FBA_SHIPMENT_LINES);
  const snapshots = sheetToObjects(SHEETS.FBA_LEDGER_SNAPSHOTS);
  const stockBalances = getStockFromRows({}, headers, lines)
    .map(row => ({
      productID: String(row.ProductID || ""),
      locationID: String(row.LocationID || ""),
      quantity: parseFloat(row.Quantity) || 0,
    }))
    .sort((left, right) => (left.locationID + "|" + left.productID).localeCompare(right.locationID + "|" + right.productID));

  const productById = {};
  const locationById = {};
  const headerById = {};
  const shipmentById = {};
  products.forEach(row => { if (row.ProductID) productById[String(row.ProductID)] = row; });
  locations.forEach(row => { if (row.LocationID) locationById[String(row.LocationID)] = row; });
  headers.forEach(row => { if (row.MovementID && !headerById[String(row.MovementID)]) headerById[String(row.MovementID)] = row; });
  shipments.forEach(row => { if (row.ShipmentID && !shipmentById[String(row.ShipmentID)]) shipmentById[String(row.ShipmentID)] = row; });

  const knownEndpoints = Object.assign({}, locationById);
  VIRTUAL_LOCATIONS.forEach(locationID => { knownEndpoints[locationID] = { LocationID: locationID }; });
  const movementStatuses = ["Draft", "Approved", "Rejected", "Reversed"];
  const countStatuses = ["Pending", "Approved", "Rejected", "Resolved", "Superseded"];
  const shipmentStatuses = ["Working", "Shipped", "In Transit", "Receiving", "Received"];
  const masterDataIssues = [];
  products.forEach(row => {
    if (!String(row.ProductID || "").trim()) masterDataIssues.push(baselineAuditIssue("", "PRODUCT_ID_MISSING"));
    if (!["Active", "Archived"].includes(String(row.Status || ""))) masterDataIssues.push(baselineAuditIssue(row.ProductID, "PRODUCT_STATUS_INVALID", { status: String(row.Status || "") }));
  });
  locations.forEach(row => {
    if (!String(row.LocationID || "").trim()) masterDataIssues.push(baselineAuditIssue("", "LOCATION_ID_MISSING"));
    if (!["Active", "Archived"].includes(String(row.Status || ""))) masterDataIssues.push(baselineAuditIssue(row.LocationID, "LOCATION_STATUS_INVALID", { status: String(row.Status || "") }));
  });
  const approvedHeaderIds = {};
  headers.forEach(row => { if (String(row.Status) === "Approved" && String(row.MovementType) !== "Reversal") approvedHeaderIds[String(row.MovementID)] = true; });

  const orphanMovementLines = [];
  const invalidMovementLines = [];
  const knownHistoricalExceptions = [];
  const trackingExceptions = [];
  const approvedLinesMissingUnitCost = [];
  lines.forEach(row => {
    const lineID = row.MovementLineID;
    const header = headerById[String(row.MovementID || "")];
    const product = productById[String(row.ProductID || "")];
    if (!header) orphanMovementLines.push(baselineAuditIssue(lineID, "MOVEMENT_HEADER_MISSING", { movementID: String(row.MovementID || "") }));
    if (!product) {
      const headerStatus = String((header && header.Status) || "");
      if (header && ["Rejected", "Reversed"].includes(headerStatus)) {
        knownHistoricalExceptions.push(baselineAuditIssue(lineID, "NON_POSTING_PRODUCT_MISSING", {
          movementID: String(row.MovementID || ""),
          movementStatus: headerStatus,
          productID: String(row.ProductID || ""),
        }));
      } else {
        orphanMovementLines.push(baselineAuditIssue(lineID, "PRODUCT_MISSING", { productID: String(row.ProductID || "") }));
      }
    }
    const quantity = parseFloat(row.Quantity);
    if (!isFinite(quantity) || quantity <= 0) invalidMovementLines.push(baselineAuditIssue(lineID, "QUANTITY_NOT_POSITIVE"));
    if (approvedHeaderIds[String(row.MovementID || "")]) {
      const unitCost = parseFloat(row.UnitCost);
      if (!isFinite(unitCost) || unitCost <= 0) approvedLinesMissingUnitCost.push(String(lineID || ""));
      if (product) {
        const missing = [];
        if (baselineAuditBoolean(product.TrackBatch) && !String(row.BatchNumber || "").trim()) missing.push("BATCH");
        if (baselineAuditBoolean(product.TrackExpiry) && !String(row.ExpiryDate || "").trim()) missing.push("EXPIRY");
        if (missing.length) trackingExceptions.push(baselineAuditIssue(lineID, "TRACKING_FIELDS_MISSING", { productID: String(row.ProductID || ""), missing: missing }));
      }
    }
  });

  const invalidMovementHeaders = [];
  headers.forEach(row => {
    const movementID = row.MovementID;
    if (!movementStatuses.includes(String(row.Status || ""))) invalidMovementHeaders.push(baselineAuditIssue(movementID, "STATUS_INVALID", { status: String(row.Status || "") }));
    if (!knownEndpoints[String(row.SourceLocationID || "")]) invalidMovementHeaders.push(baselineAuditIssue(movementID, "SOURCE_LOCATION_UNKNOWN", { locationID: String(row.SourceLocationID || "") }));
    if (!knownEndpoints[String(row.DestinationLocationID || "")]) invalidMovementHeaders.push(baselineAuditIssue(movementID, "DESTINATION_LOCATION_UNKNOWN", { locationID: String(row.DestinationLocationID || "") }));
    if (row.AmazonShipmentID && !shipmentById[String(row.AmazonShipmentID)]) invalidMovementHeaders.push(baselineAuditIssue(movementID, "FBA_SHIPMENT_UNKNOWN", { shipmentID: String(row.AmazonShipmentID) }));
  });

  const stockCountIssues = [];
  counts.forEach(row => {
    const countID = row.CountID;
    if (!productById[String(row.ProductID || "")]) stockCountIssues.push(baselineAuditIssue(countID, "PRODUCT_MISSING", { productID: String(row.ProductID || "") }));
    if (!locationById[String(row.LocationID || "")]) stockCountIssues.push(baselineAuditIssue(countID, "LOCATION_MISSING", { locationID: String(row.LocationID || "") }));
    if (!countStatuses.includes(String(row.Status || ""))) stockCountIssues.push(baselineAuditIssue(countID, "STATUS_INVALID", { status: String(row.Status || "") }));
    const systemQty = parseFloat(row.SystemQty);
    const physicalQty = parseFloat(row.PhysicalQty);
    const difference = parseFloat(row.Difference);
    if (![systemQty, physicalQty, difference].every(isFinite)) stockCountIssues.push(baselineAuditIssue(countID, "QUANTITY_INVALID"));
    else if (Math.abs((physicalQty - systemQty) - difference) > 0.000001) stockCountIssues.push(baselineAuditIssue(countID, "DIFFERENCE_MISMATCH"));
  });

  const shipmentIssues = [];
  shipments.forEach(row => {
    if (!shipmentStatuses.includes(String(row.Status || ""))) shipmentIssues.push(baselineAuditIssue(row.ShipmentID, "STATUS_INVALID", { status: String(row.Status || "") }));
    const destinationFCSource = String(row.DestinationFC || "").trim();
    const destinationFC = normalizeFbaDestinationFC(destinationFCSource);
    if (!destinationFCSource) shipmentIssues.push(baselineAuditIssue(row.ShipmentID, "DESTINATION_FC_MISSING"));
    else if (!/^[A-Z0-9]{3,10}$/.test(destinationFC)) shipmentIssues.push(baselineAuditIssue(row.ShipmentID, "DESTINATION_FC_INVALID", { destinationFC: destinationFCSource }));
  });
  shipmentLines.forEach(row => {
    if (!shipmentById[String(row.ShipmentID || "")]) shipmentIssues.push(baselineAuditIssue(row.ShipmentLineID, "SHIPMENT_HEADER_MISSING", { shipmentID: String(row.ShipmentID || "") }));
    if (!productById[String(row.ProductID || "")]) shipmentIssues.push(baselineAuditIssue(row.ShipmentLineID, "PRODUCT_MISSING", { productID: String(row.ProductID || "") }));
    const expectedQty = parseFloat(row.ExpectedQty);
    if (!isFinite(expectedQty) || expectedQty <= 0) shipmentIssues.push(baselineAuditIssue(row.ShipmentLineID, "EXPECTED_QUANTITY_NOT_POSITIVE"));
  });

  const snapshotIssues = [];
  snapshots.forEach(row => {
    if (!String(row.SnapshotID || "").trim()) snapshotIssues.push(baselineAuditIssue("", "SNAPSHOT_ID_MISSING"));
    if (!productById[String(row.ProductID || "")]) snapshotIssues.push(baselineAuditIssue(row.SnapshotID, "PRODUCT_MISSING", { productID: String(row.ProductID || "") }));
    const quantity = parseFloat(row.Qty);
    if (!isFinite(quantity) || quantity < 0) snapshotIssues.push(baselineAuditIssue(row.SnapshotID, "QUANTITY_INVALID"));
  });

  const duplicateKeys = {
    productIDs: baselineAuditDuplicateValues(products, "ProductID"),
    productSKUs: baselineAuditDuplicateValues(products, "SKU"),
    locationIDs: baselineAuditDuplicateValues(locations, "LocationID"),
    movementIDs: baselineAuditDuplicateValues(headers, "MovementID"),
    movementLineIDs: baselineAuditDuplicateValues(lines, "MovementLineID"),
    countIDs: baselineAuditDuplicateValues(counts, "CountID"),
    shipmentIDs: baselineAuditDuplicateValues(shipments, "ShipmentID"),
    amazonReferences: baselineAuditDuplicateValues(shipments, "AmazonReferenceID"),
    shipmentLineIDs: baselineAuditDuplicateValues(shipmentLines, "ShipmentLineID"),
    snapshotIDs: baselineAuditDuplicateValues(snapshots, "SnapshotID"),
  };
  const duplicateCount = Object.keys(duplicateKeys).reduce((sum, key) => sum + duplicateKeys[key].length, 0);
  const negativeBalances = stockBalances.filter(row => row.quantity < 0);
  const totalsByLocation = {};
  stockBalances.forEach(row => { totalsByLocation[row.locationID] = (totalsByLocation[row.locationID] || 0) + row.quantity; });
  const statusCounts = rows => rows.reduce((result, row) => {
    const status = String(row.Status || "(blank)");
    result[status] = (result[status] || 0) + 1;
    return result;
  }, {});
  const exceptionCounts = {
    duplicateKeys: duplicateCount,
    negativeBalances: negativeBalances.length,
    masterDataIssues: masterDataIssues.length,
    orphanMovementLines: orphanMovementLines.length,
    invalidMovementHeaders: invalidMovementHeaders.length,
    invalidMovementLines: invalidMovementLines.length,
    stockCountIssues: stockCountIssues.length,
    shipmentIssues: shipmentIssues.length,
    snapshotIssues: snapshotIssues.length,
    knownHistoricalExceptions: knownHistoricalExceptions.length,
    approvedLinesMissingUnitCost: approvedLinesMissingUnitCost.length,
    trackingExceptions: trackingExceptions.length,
  };
  const blockingExceptionCount = duplicateCount + negativeBalances.length + masterDataIssues.length + orphanMovementLines.length + invalidMovementHeaders.length + invalidMovementLines.length + stockCountIssues.length + shipmentIssues.length + snapshotIssues.length;
  const knownDataQualityExceptionCount = knownHistoricalExceptions.length + approvedLinesMissingUnitCost.length + trackingExceptions.length;

  return {
    auditVersion: "phase2-inventory-baseline-v1.1",
    generatedAt: now(),
    writesPerformed: 0,
    status: blockingExceptionCount
      ? "attention"
      : (knownDataQualityExceptionCount ? "baseline-valid-with-known-data-quality-exceptions" : "ok"),
    rowCounts: {
      products: products.length,
      locations: locations.length,
      movementHeaders: headers.length,
      movementLines: lines.length,
      stockCounts: counts.length,
      fbaShipments: shipments.length,
      fbaShipmentLines: shipmentLines.length,
      fbaLedgerSnapshots: snapshots.length,
    },
    statusCounts: {
      movements: statusCounts(headers),
      stockCounts: statusCounts(counts),
      fbaShipments: statusCounts(shipments),
    },
    stock: {
      balanceCount: stockBalances.length,
      totalsByLocation: totalsByLocation,
      balances: stockBalances,
      negativeBalances: negativeBalances,
    },
    duplicateKeys: duplicateKeys,
    masterDataIssues: masterDataIssues,
    orphanMovementLines: orphanMovementLines,
    invalidMovementHeaders: invalidMovementHeaders,
    invalidMovementLines: invalidMovementLines,
    stockCountIssues: stockCountIssues,
    shipmentIssues: shipmentIssues,
    snapshotIssues: snapshotIssues,
    knownHistoricalExceptions: knownHistoricalExceptions,
    approvedLinesMissingUnitCost: approvedLinesMissingUnitCost.sort(),
    trackingExceptions: trackingExceptions,
    exceptionCounts: exceptionCounts,
    blockingExceptionCount: blockingExceptionCount,
  };
}

function getSystemHealth(staff) {
  requireRole(staff, ["Founder", "Co-Founder"]);
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const missingSheets = Object.keys(SHEETS)
    .map(key => SHEETS[key])
    .filter(name => !spreadsheet.getSheetByName(name));
  let driveRootAvailable = false;
  try { driveRootAvailable = !!getInventoryErpRoot(); } catch (e) { driveRootAvailable = false; }
  const recovery = listWriteRecoveryRecords();
  const errors = listOperationalErrors(false);
  const environment = operationalEnvironment();
  const notificationRecipientCount = operationalNotificationRecipients().length;
  const staffAccessMismatches = staff.Role === "Founder" ? listStaffAccessMismatches() : [];
  return {
    service: "Syoat ERP",
    version: OPERATIONS_CONFIG.VERSION,
    status: missingSheets.length || recovery.length || errors.length || staffAccessMismatches.length ? "attention" : "ok",
    checkedAt: now(),
    missingSheets: missingSheets,
    driveRootAvailable: driveRootAvailable,
    environment: environment,
    notificationsEnabled: notificationRecipientCount > 0,
    notificationRecipientCount: notificationRecipientCount,
    recoveryRequired: recovery.map(record => ({ requestId: record.requestId, action: record.action, status: record.status, updatedAt: record.updatedAt })),
    unresolvedErrors: errors.slice(0, 10).map(record => ({ errorId: record.errorId, requestId: record.requestId, action: record.action, at: record.at })),
    staffAccessMismatches: staffAccessMismatches,
  };
}

function listStaffAccessMismatches() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet.getSheetByName(SHEETS.STAFF) || !spreadsheet.getSheetByName(SHEETS.APP_LOGINS)) return [];
  const staffRows = sheetToObjects(SHEETS.STAFF);
  const loginRows = sheetToObjects(SHEETS.APP_LOGINS);
  const staffByEmail = {};
  const loginsByEmail = {};
  const activeLoginsByEmail = {};
  staffRows.forEach(staff => {
    const email = normaliseEmail(staff.Email);
    if (email && !staffByEmail[email]) staffByEmail[email] = staff;
  });
  loginRows.forEach(login => {
    const email = normaliseEmail(login.Email);
    if (!email) return;
    if (!loginsByEmail[email]) loginsByEmail[email] = [];
    loginsByEmail[email].push(login);
    if (String(login.Status).trim().toLowerCase() === "active") {
      if (!activeLoginsByEmail[email]) activeLoginsByEmail[email] = [];
      activeLoginsByEmail[email].push(login);
    }
  });

  const mismatches = [];
  staffRows.forEach(staff => {
    const email = normaliseEmail(staff.Email);
    const staffActive = String(staff.Status).trim().toLowerCase() === "active";
    if (!email || !staffActive) return;
    const activeLogins = activeLoginsByEmail[email] || [];
    if (!isSupportedRole(staff.Role)) {
      mismatches.push({ staffId: String(staff.StaffID || ""), name: staffDisplayName(staff, "Unknown staff"), issue: "UNSUPPORTED_STAFF_ROLE" });
    }
    if (!activeLogins.length) {
      const explicitDenial = (loginsByEmail[email] || []).some(login => isIntentionalLoginDenial(login.Status));
      if (explicitDenial) return;
      mismatches.push({ staffId: String(staff.StaffID || ""), name: staffDisplayName(staff, "Unknown staff"), issue: "LOGIN_MISSING_OR_INACTIVE" });
      return;
    }
    if (activeLogins.length > 1) {
      mismatches.push({ staffId: String(staff.StaffID || ""), name: staffDisplayName(staff, "Unknown staff"), issue: "DUPLICATE_ACTIVE_LOGIN" });
    }
    if (String(activeLogins[0].Role || "") !== String(staff.Role || "")) {
      mismatches.push({ staffId: String(staff.StaffID || ""), name: staffDisplayName(staff, "Unknown staff"), issue: "LOGIN_ROLE_DIFFERS" });
    }
  });
  Object.keys(activeLoginsByEmail).forEach(email => {
    const staff = staffByEmail[email];
    if (!staff) {
      const login = activeLoginsByEmail[email][0];
      mismatches.push({ staffId: "", name: String(login.Name || "Unknown login"), issue: "STAFF_MISSING" });
    } else if (String(staff.Status).trim().toLowerCase() !== "active") {
      mismatches.push({ staffId: String(staff.StaffID || ""), name: staffDisplayName(staff, activeLoginsByEmail[email][0].Name || "Unknown staff"), issue: "STAFF_INACTIVE" });
    }
  });
  return mismatches;
}

// ─────────────────────────────────────────────────────────────
//  RESPONSE HELPERS
// ─────────────────────────────────────────────────────────────

function ok(data) {
  const serverDurationMs = CURRENT_REQUEST_STARTED_AT ? Math.max(0, Date.now() - CURRENT_REQUEST_STARTED_AT) : 0;
  return ContentService
    .createTextOutput(JSON.stringify({ success: true, data: data, requestId: CURRENT_CORRELATION_ID || "", serverDurationMs: serverDurationMs, ts: now() }))
    .setMimeType(ContentService.MimeType.JSON);
}

function err(msg, errorId, details) {
  const serverDurationMs = CURRENT_REQUEST_STARTED_AT ? Math.max(0, Date.now() - CURRENT_REQUEST_STARTED_AT) : 0;
  const safeDetails = details || {};
  return ContentService
    .createTextOutput(JSON.stringify({
      success: false,
      error: msg,
      requestId: CURRENT_CORRELATION_ID || "",
      errorId: errorId || "",
      errorType: String(safeDetails.errorType || ""),
      retryable: safeDetails.retryable === true,
      requestStatus: String(safeDetails.requestStatus || ""),
      serverDurationMs: serverDurationMs,
      ts: now(),
    }))
    .setMimeType(ContentService.MimeType.JSON);
}

// ── Quick tests from the Apps Script editor ──
function _testPing()     { Logger.log(JSON.stringify({ ping: "ok", ts: now() })); }
function _testProducts() { Logger.log(JSON.stringify(getProducts({}))); }
function _testStock()    { Logger.log(JSON.stringify(getStock({}))); }
