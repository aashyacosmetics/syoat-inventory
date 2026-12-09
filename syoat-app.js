// ─────────────────────────────────────────────────────────────
//  Hide loading splash once this script executes
// ─────────────────────────────────────────────────────────────
(function() {
  var splash = document.getElementById('splash');
  if (splash) {
    splash.style.transition = 'opacity 0.3s ease';
    splash.style.opacity = '0';
    setTimeout(function() { if (splash) splash.style.display = 'none'; }, 320);
  }
})();

// ─────────────────────────────────────────────────────────────
//  Logo — reference by filename (lives in same folder as index.html)
// ─────────────────────────────────────────────────────────────
const SYOAT_LOGO = "syoat-logo.png";
// Keep this identical to the ?v= cache-buster in index.html — it is printed on
// the login screen and in the console, so a stale value mislabels every
// troubleshooting screenshot. (Was left at 20260712-live5 until 2026-08-06.)
const BUILD_VERSION = "20261208-fba-shipment-line-mapping.1";
try { console.log("%cSyoat ERP — build " + BUILD_VERSION, "color:#bd5d38;font-weight:bold;font-size:14px"); } catch (e) {}

// ─────────────────────────────────────────────────────────────
//  ErrorBoundary — catches React crashes gracefully
//  Shows a friendly card instead of a blank white page
// ─────────────────────────────────────────────────────────────
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error: error };
  }
  componentDidCatch(error, info) {
    console.error("Syoat ERP — unhandled error:", error, info);
  }
  render() {
    if (this.state.hasError) {
      return React.createElement("div", {
        style: {
          display: "flex", flexDirection: "column", alignItems: "center",
          justifyContent: "center", minHeight: "100vh", background: "#efe4d2",
          fontFamily: "Plus Jakarta Sans, system-ui", padding: "24px", gap: "16px"
        }
      },
        React.createElement("img", { src: SYOAT_LOGO, alt: "Syoat", style: { width: 80, opacity: 0.6 } }),
        React.createElement("h2", { style: { color: "#2c211a", margin: 0 } }, "Something went wrong"),
        React.createElement("p", { style: { color: "#6f6152", textAlign: "center", maxWidth: 360, margin: 0 } },
          "The app hit an unexpected error. Refresh the page to restart. If the problem persists, contact Lalith."
        ),
        React.createElement("p", { style: { color: "#bd5d38", fontSize: 12, maxWidth: 480, wordBreak: "break-all" } },
          this.state.error ? this.state.error.message : "Unknown error"
        ),
        React.createElement("button", {
          onClick: () => window.location.reload(),
          style: {
            background: "#bd5d38", color: "#fff", border: "none",
            borderRadius: 8, padding: "10px 24px", cursor: "pointer", fontWeight: 600
          }
        }, "Refresh App")
      );
    }
    return this.props.children;
  }
}

const API = String((window.SYOAT_CONFIG && window.SYOAT_CONFIG.apiUrl) || "").trim();
const APP_ENVIRONMENT = String((window.SYOAT_CONFIG && window.SYOAT_CONFIG.environment) || "production").trim().toLowerCase();
const IS_STAGING = APP_ENVIRONMENT === "staging";
if (!API || API === "REPLACE_WITH_APPS_SCRIPT_WEB_APP_URL") {
  console.error("Syoat ERP runtime-config.js is missing a valid apiUrl.");
}

// ─────────────────────────────────────────────────────────────
//  STAFF — public picker metadata only; authentication remains server-side
// ─────────────────────────────────────────────────────────────
// Staff are loaded live from App_Logins. There is deliberately no offline
// identity cache or fallback account because this is a business access point.
// What each role can CREATE
const CAN_CREATE_TYPES = {
  Founder: ["Opening Balance – WH", "Opening Balance – FBA", "Stock In", "FBA Dispatch", "FBA Receipt", "Website – WH Ship", "Website – FBA Ship", "Flipkart Dispatch", "Firstcry Dispatch", "Returns – to WH", "Returns – Damaged", "Damage", "Samples"],
  "Co-Founder": ["Stock In", "FBA Dispatch", "FBA Receipt", "Website – WH Ship", "Website – FBA Ship", "Flipkart Dispatch", "Firstcry Dispatch", "Returns – to WH", "Returns – Damaged", "Damage", "Samples"],
  Admin: ["Stock In", "FBA Dispatch", "FBA Receipt", "Website – WH Ship", "Website – FBA Ship", "Flipkart Dispatch", "Firstcry Dispatch", "Returns – to WH", "Returns – Damaged", "Damage", "Samples"],
  Manager: ["Stock In", "FBA Dispatch", "FBA Receipt", "Website – WH Ship", "Website – FBA Ship", "Flipkart Dispatch", "Firstcry Dispatch", "Returns – to WH", "Returns – Damaged", "Damage", "Samples"],
  // Warehouse Manager (added 2026-07-19): treated as Manager-tier — same movement-type
  // access as Manager. Update here if scope should differ.
  "Warehouse Manager": ["Stock In", "FBA Dispatch", "FBA Receipt", "Website – WH Ship", "Website – FBA Ship", "Flipkart Dispatch", "Firstcry Dispatch", "Returns – to WH", "Returns – Damaged", "Damage", "Samples"],
  // v3.4 (2026-07-19): Operations Manager (Sravanthi) does no warehouse/Amazon work —
  // scoped to Support Tickets only. No movement types creatable.
  "Operations Manager": [],
  // Warehouse ships from WH only — cannot touch FBA stock
  Warehouse: ["Stock In", "FBA Dispatch", "Website – WH Ship", "Flipkart Dispatch", "Firstcry Dispatch", "Returns – to WH", "Returns – Damaged", "Damage", "Samples"],
  // Alias (2026-07-19): Zubedha's App_Logins.Role now reads "Warehouse Operator" — same access as Warehouse.
  "Warehouse Operator": ["Stock In", "FBA Dispatch", "Website – WH Ship", "Flipkart Dispatch", "Firstcry Dispatch", "Returns – to WH", "Returns – Damaged", "Damage", "Samples"],
  Accounts: []
};

// ─────────────────────────────────────────────────────────────
//  API helpers — v3: retry + requestId idempotency
// ─────────────────────────────────────────────────────────────

// Generate a unique requestId for every write (idempotency)
function genRequestId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// Compact, browser-memory-only signature used to stop an unchanged form from
// sending the same rejected command again. This is not a security hash and is
// never persisted or logged.
function clientPayloadSignature(value) {
  var text = JSON.stringify(value || {});
  var hash = 2166136261;
  for (var i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return text.length + ":" + (hash >>> 0).toString(36);
}

// The PIN is exchanged once for a temporary opaque server session. The token is
// memory-only: refresh/close/logout requires a new PIN login, and neither PIN nor
// token is written to localStorage/sessionStorage.
var CURRENT_SESSION_TOKEN = "";
var _sessionExpiredHandler = null;

function hasCapability(user, capability) {
  return !!(user && Array.isArray(user.capabilities) && user.capabilities.includes(capability));
}

// Compatibility flags are derived once from server-issued capabilities. Older
// components can keep using user.canCreate/canApprove/etc. without maintaining
// a second browser-side role matrix.
function decorateSessionUser(user) {
  var u = Object.assign({}, user || {});
  u.capabilities = Array.isArray(u.capabilities) ? u.capabilities.slice() : [];
  u.canCreate = hasCapability(u, "inventory.movements.create");
  u.canApprove = hasCapability(u, "inventory.movements.approve");
  u.canReverse = hasCapability(u, "inventory.movements.reverse");
  u.canViewAll = hasCapability(u, "inventory.movements.viewAll");
  return u;
}

function registerSessionExpiredHandler(handler) {
  _sessionExpiredHandler = handler;
}

function isAuthErrorMessage(message) {
  return /^(Unauthorised|Unauthorized|Session expired)/i.test(String(message || ""));
}

function handleSessionExpired(message) {
  CURRENT_SESSION_TOKEN = "";
  clearSessionUser();
  if (_sessionExpiredHandler) _sessionExpiredHandler(message || "Session expired. Log in again.");
}

function loadSessionUser() {
  try { sessionStorage.removeItem("syoat_session_user"); } catch (e) {}
  return null;
}
function saveSessionUser(u) {
  // Deliberately not persisted. Kept as a no-op while the React call site is
  // migrated incrementally.
}
function clearSessionUser() {
  try { sessionStorage.removeItem("syoat_session_user"); } catch (e) {}
}

// Per-action PIN re-confirmation (requested 2026-07-19): Lalith wants an explicit
// "enter your PIN" popup before every submit/approve/reject/reverse — not just
// the silent server-side check added in Step 0. Rather than editing every one of
// the ~20 places that call apiWrite/apiWritePost, the prompt is wired in once,
// inside those two functions themselves, via a small Promise-based bridge to a
// single <PinConfirmModal> mounted once at the app root.
var _pinConfirmResolve = null;
var _pinConfirmSetState = null;
function _registerPinConfirmUI(setState) { _pinConfirmSetState = setState; }
function requestPinConfirm(label) {
  // Fail closed if the confirmation UI is unavailable. A business write must
  // never silently bypass the explicit PIN re-confirmation policy.
  if (!_pinConfirmSetState) return Promise.reject(new Error("PIN confirmation is unavailable. Reload and try again."));
  return new Promise(function (resolve) {
    _pinConfirmResolve = resolve;
    _pinConfirmSetState({ show: true, label: label });
  });
}
const PIN_ACTION_LABELS = {
  createMovement: "record this movement",
  approveMovement: "approve this movement",
  rejectMovement: "reject this movement",
  reverseMovement: "reverse this movement",
  editMovement: "save these changes",
  createSalesOrder: "create this order",
  dispatchSalesOrder: "dispatch this order",
  createStockCount: "submit this stock count",
  approveStockCount: "approve this stock count",
  rejectStockCount: "reject this stock count",
  editStockCount: "save this stock count",
  assembleCombo: "assemble this combo",
  createFbaReconciliation: "sync Amazon FBA stock",
  reviewFbaVariance: "save this FBA variance review",
  resolveFbaVariance: "resolve this FBA variance evidence",
  createSupportTicket: "create this ticket",
  updateSupportTicket: "update this ticket",
  createPurchaseOrder: "create this purchase order",
  approvePurchaseOrder: "approve this purchase order",
  rejectPurchaseOrder: "reject this purchase order",
  closePurchaseOrder: "close this purchase order",
  createFbaShipment: "create this FBA shipment",
  updateFbaShipmentStatus: "update this shipment's status",
  linkMovementToShipment: "link this movement to a shipment",
};

// In-memory timing contains action names and durations only. It deliberately
// excludes request bodies, PINs, session tokens, identities and business data.
var CLIENT_PERFORMANCE = {};

function recordClientPerformance(action, totalMs, serverMs, succeeded) {
  var safeAction = /^[A-Za-z][A-Za-z0-9._:-]{0,79}$/.test(String(action || "")) ? String(action) : "unknown";
  var current = CLIENT_PERFORMANCE[safeAction] || { action: safeAction, count: 0, successCount: 0, failureCount: 0, totalMs: 0, maxMs: 0, serverTotalMs: 0 };
  current.count += 1;
  current.successCount += succeeded ? 1 : 0;
  current.failureCount += succeeded ? 0 : 1;
  current.totalMs += Math.max(0, Number(totalMs) || 0);
  current.maxMs = Math.max(current.maxMs, Math.max(0, Number(totalMs) || 0));
  current.serverTotalMs += Math.max(0, Number(serverMs) || 0);
  CLIENT_PERFORMANCE[safeAction] = current;
}

function getClientPerformanceSummary() {
  var actions = Object.keys(CLIENT_PERFORMANCE).sort().map(function(action) {
    var item = CLIENT_PERFORMANCE[action];
    return {
      action: action,
      count: item.count,
      successCount: item.successCount,
      failureCount: item.failureCount,
      averageMs: item.count ? Math.round(item.totalMs / item.count) : 0,
      maxMs: Math.round(item.maxMs),
      serverAverageMs: item.count ? Math.round(item.serverTotalMs / item.count) : 0
    };
  });
  var count = actions.reduce(function(total, item) { return total + item.count; }, 0);
  var weightedTotal = actions.reduce(function(total, item) { return total + item.averageMs * item.count; }, 0);
  return {
    scope: "current browser session",
    count: count,
    averageMs: count ? Math.round(weightedTotal / count) : 0,
    maxMs: actions.reduce(function(maximum, item) { return Math.max(maximum, item.maxMs); }, 0),
    failures: actions.reduce(function(total, item) { return total + item.failureCount; }, 0),
    actions: actions
  };
}

function slowestPerformanceActions(summary) {
  return (summary && Array.isArray(summary.actions) ? summary.actions : [])
    .slice()
    .sort(function(left, right) { return right.averageMs - left.averageMs; })
    .slice(0, 3)
    .map(function(item) { return item.action + " " + item.averageMs + " ms"; })
    .join(" · ");
}

// Retry with exponential backoff — 3 attempts, 1.2s / 2.4s gaps
async function fetchWithRetry(url, options, retries, metricAction) {
  retries = retries || 3;
  var lastErr;
  var requestStartedAt = Date.now();
  for (var attempt = 1; attempt <= retries; attempt++) {
    try {
      var resp = await fetch(url, Object.assign({ redirect: "follow" }, options || {}));
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      var d = await resp.json();
      if (d.success === false) {
        var reference = d.errorId || (d.requestStatus === "FAILED_REVIEW_REQUIRED" ? d.requestId : "");
        var apiError = new Error((d.error || "API error") + (reference ? " Reference: " + reference : ""));
        apiError.isApiError = true;
        apiError.requestId = d.requestId || "";
        apiError.errorId = d.errorId || "";
        apiError.errorType = d.errorType || "";
        apiError.retryable = d.retryable === true;
        apiError.requestStatus = d.requestStatus || "";
        apiError.serverDurationMs = d.serverDurationMs || 0;
        throw apiError;
      }
      recordClientPerformance(metricAction, Date.now() - requestStartedAt, d.serverDurationMs, true);
      return d.data;
    } catch (e) {
      lastErr = e;
      if (isAuthErrorMessage(e && e.message)) {
        handleSessionExpired(e.message);
        recordClientPerformance(metricAction, Date.now() - requestStartedAt, e.serverDurationMs, false);
        throw e;
      }
      // Permission denials are authoritative and must not be retried.
      if (/^Forbidden:/i.test(String(e && e.message || ""))) {
        recordClientPerformance(metricAction, Date.now() - requestStartedAt, e.serverDurationMs, false);
        throw e;
      }
      // A parsed API rejection is authoritative. Retrying the same write cannot
      // repair a business rule and used to replace the useful validation message
      // with a misleading recovery warning on the second automatic attempt.
      if (e && e.isApiError) {
        recordClientPerformance(metricAction, Date.now() - requestStartedAt, e.serverDurationMs, false);
        throw e;
      }
      if (attempt < retries) {
        await new Promise(function(r) { setTimeout(r, attempt * 1200); });
      }
    }
  }
  recordClientPerformance(metricAction, Date.now() - requestStartedAt, lastErr && lastErr.serverDurationMs, false);
  throw lastErr;
}

// Public GET is restricted to the safe pre-login staff picker and health ping.
async function apiPublic(action, params) {
  if (action !== "getAppLogins" && action !== "ping") throw new Error("Public action not allowed: " + action);
  if (!API) throw new Error("API URL is not configured.");
  params = params || {};
  var qs = new URLSearchParams(Object.assign({ action: action }, params)).toString();
  return fetchWithRetry(API + "?" + qs, undefined, undefined, action);
}

// Authenticated reads use POST so the memory-only session token never appears
// in browser history, proxy logs, or a query string.
async function api(action, params) {
  if (!API) throw new Error("API URL is not configured.");
  params = params || {};
  if (!CURRENT_SESSION_TOKEN) throw new Error("Session expired. Log in again.");
  var body = Object.assign({}, params, { action: action, sessionToken: CURRENT_SESSION_TOKEN });
  return fetchWithRetry(API, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(body)
  }, undefined, action);
}

// All writes use POST and authenticate with the temporary session token. The PIN
// is separately re-confirmed by the modal and is never attached to this command.
async function apiWrite(action, email, payload) {
  var confirmed = await requestPinConfirm(PIN_ACTION_LABELS[action] || "this action");
  if (!confirmed) throw new Error("Cancelled — PIN not confirmed.");
  if (!CURRENT_SESSION_TOKEN) throw new Error("Session expired. Log in again.");
  var enriched = Object.assign({}, payload, {
    action: action,
    email: email,
    requestId: genRequestId(),
    sessionToken: CURRENT_SESSION_TOKEN
  });
  return fetchWithRetry(API, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(enriched)
  }, undefined, action);
}

// Large attachment writes use the same authenticated POST transport.
async function apiWritePost(action, email, payload) {
  return apiWrite(action, email, payload);
}

async function apiLogin(email, pin, userAgent) {
  if (!API) throw new Error("API URL is not configured.");
  return fetchWithRetry(API, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action: "login", email: email, pin: pin, userAgent: userAgent || "" })
  }, undefined, "login");
}

async function apiConfirmPin(pin) {
  if (!CURRENT_SESSION_TOKEN) return { ok: false, reason: "Session expired" };
  return fetchWithRetry(API, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action: "confirmPin", sessionToken: CURRENT_SESSION_TOKEN, pin: pin })
  }, undefined, "confirmPin");
}

async function apiLogout() {
  var token = CURRENT_SESSION_TOKEN;
  CURRENT_SESSION_TOKEN = "";
  if (!token) return;
  return fetchWithRetry(API, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action: "logout", sessionToken: token })
  }, 1, "logout");
}

// ─────────────────────────────────────────────────────────────
//  Constants
// ─────────────────────────────────────────────────────────────
// Alert thresholds loaded dynamically from Products sheet (ReorderLevel column)
// This is the fallback if the sheet value is missing
const ALERT_FALLBACK = 100;
// Maximum attachments per movement. Enforced in three places that must agree:
// handleFiles() (Gallery / Document / fallback camera / drag-drop / "+" tile),
// GeoCameraModal's `remaining` prop, and submit()'s final slice as a backstop.
// The Apps Script has its own matching slice in saveAttachmentsToDrive().
const MAX_ATTACH = 4;
const SRC_DST = {
  "Opening Balance – WH": {
    src: "MAIN_WH",
    dst: "MAIN_WH"
  },
  "Opening Balance – FBA": {
    src: "AMAZON_FBA",
    dst: "AMAZON_FBA"
  },
  "Stock In": {
    src: "SUPPLIER",
    dst: "MAIN_WH"
  },
  "FBA Dispatch": {
    src: "MAIN_WH",
    dst: "FBA_TRANSIT"
  },
  "FBA Receipt": {
    src: "FBA_TRANSIT",
    dst: "FBA_ACCEPTED"
  },
  "Website – WH Ship": {
    src: "MAIN_WH",
    dst: "WEBSITE_SALES"
  },
  "Website – FBA Ship": {
    src: "AMAZON_FBA",
    dst: "WEBSITE_SALES"
  },
  "Flipkart Dispatch": {
    src: "MAIN_WH",
    dst: "FLIPKART_SALES"
  },
  "Firstcry Dispatch": {
    src: "MAIN_WH",
    dst: "FIRSTCRY_SALES"
  },
  "Samples": {
    src: "MAIN_WH",
    dst: "SAMPLES"
  },
  "Damage": {
    src: "MAIN_WH",
    dst: "DAMAGE"
  },
  "Returns – to WH": {
    src: "CUSTOMER",
    dst: "MAIN_WH"
  },
  "Returns – Damaged": {
    src: "CUSTOMER",
    dst: "DAMAGE"
  }
};

// Friendly display names for the dropdown + history. DISPLAY ONLY — the stored
// MovementType value stays the key on the left, so history and all logic are unchanged.
const TYPE_LABEL = {
  "Opening Balance – WH":  "Opening Balance — Warehouse",
  "Opening Balance – FBA": "Opening Balance — Amazon FBA",
  "Stock In":              "Stock In — Supplier → Warehouse",
  "FBA Dispatch":          "Send to Amazon FBA — WH → FBA",
  "FBA Receipt":           "Clear FBA Transit — Amazon evidence",
  "Website – WH Ship":     "Website Order — ship from Warehouse",
  "Website – FBA Ship":    "Website Order — ship from Amazon FBA",
  "Flipkart Dispatch":     "Flipkart Order — WH → Flipkart",
  "Firstcry Dispatch":     "Firstcry Order — WH → Firstcry",
  "Samples":               "Samples / Office Use — WH → Samples",
  "Damage":                "Damage in Warehouse — WH → Damage",
  "Returns – to WH":       "Return → back to Warehouse (good stock)",
  "Returns – Damaged":     "Return → mark Damaged (unsellable)"
};

// Category tabs for the Record Movement form. Types are grouped by the task the
// user is doing. A tab only appears if the user's role has ≥1 type in it, so
// Warehouse roles see the movement groups permitted by their operational scope.
// The 'types' are stored MovementType keys — display uses TYPE_LABEL.
const TYPE_GROUPS = [
  { key: "receive", label: "📥 Receive",         types: ["Stock In", "FBA Receipt"] },
  { key: "ship",    label: "📤 Ship Orders",     types: ["FBA Dispatch", "Website – WH Ship", "Website – FBA Ship", "Flipkart Dispatch", "Firstcry Dispatch"] },
  { key: "returns", label: "↩️ Returns",          types: ["Returns – to WH", "Returns – Damaged"] },
  { key: "adjust",  label: "🗑️ Damage / Samples", types: ["Damage", "Samples"] },
  { key: "setup",   label: "⚙️ Setup",           types: ["Opening Balance – WH", "Opening Balance – FBA"] }
];
const LOC_LABEL = {
  MAIN_WH: "Main Warehouse",
  AMAZON_FBA: "Amazon FBA",
  FBA_TRANSIT: "FBA Transit",
  FBA_ACCEPTED: "Cleared from Transit",
  RETURNS: "Returns Hold",
  DAMAGE: "Damage",
  WEBSITE_SALES: "Website Sales",
  FLIPKART_SALES: "Flipkart Sales",
  FIRSTCRY_SALES: "Firstcry Sales",
  SAMPLES: "Samples"
};

// Locations that hold physical, sellable stock (shown on dashboard)
const STOCK_LOCATIONS = ["MAIN_WH", "AMAZON_FBA", "FBA_TRANSIT", "RETURNS"];
// Locations that are outbound sinks (consumed stock — shown in analytics only)
const SALES_LOCATIONS = ["WEBSITE_SALES", "FLIPKART_SALES", "FIRSTCRY_SALES", "SAMPLES", "DAMAGE"];
// Virtual pass-through (ignored in stock calc)
const VIRTUAL_LOCATIONS = ["SUPPLIER", "CUSTOMER"];
const ROLE_COLOR = {
  Founder: "#8b1a1a",
  "Co-Founder": "#1a3a6b",
  Admin: "#2c211a",
  Manager: "#a97b52",
  "Warehouse Manager": "#a97b52",
  "Operations Manager": "#a97b52",
  Warehouse: "#bd5d38",
  "Warehouse Operator": "#bd5d38",
  Accounts: "#a89680"
};
function statusOf(qty, at) {
  if (qty <= 0) return "oos";
  if (qty <= at * 0.4) return "critical";
  if (qty <= at) return "low";
  return "ok";
}
const SC = {
  ok: "#5f7a4f",
  low: "#c2872f",
  critical: "#b23a2e",
  oos: "#8a6d3b"
};
const SL = {
  ok: "✅ OK",
  low: "⚠️ Low",
  critical: "🔴 Critical",
  oos: "🚫 Out of Stock"
};
const SC2 = {
  Draft: "#f59e0b",
  Approved: "#5f7a4f",
  Reversed: "#64748b"
};
function tsAgo(d) {
  if (!d) return "";
  const m = Math.floor((Date.now() - new Date(d)) / 60000);
  if (m < 60) return m + "m ago";
  if (m < 1440) return Math.floor(m / 60) + "h ago";
  return Math.floor(m / 1440) + "d ago";
}

// ─────────────────────────────────────────────────────────────
//  Shared styles
// ─────────────────────────────────────────────────────────────
const card = {
  background: "#fdf9f1",
  border: "1px solid #e7d9c4",
  borderRadius: 14,
  padding: "16px 18px",
  boxShadow: "0 2px 8px rgba(60,40,20,0.06)"
};
const inp = {
  width: "100%",
  background: "#efe4d2",
  border: "1px solid #e0d2bd",
  borderRadius: 8,
  padding: "9px 12px",
  color: "#2c211a",
  fontSize: 13,
  outline: "none",
  boxSizing: "border-box"
};
const lbl = {
  display: "block",
  color: "#a89680",
  fontSize: 11,
  fontWeight: 700,
  marginBottom: 4,
  textTransform: "uppercase",
  letterSpacing: 0.5
};
const btnS = (c = "#6366f1") => ({
  background: c,
  border: "none",
  borderRadius: 8,
  color: "#fff",
  padding: "9px 18px",
  cursor: "pointer",
  fontWeight: 700,
  fontSize: 13
});
const ghost = {
  background: "transparent",
  border: "1px solid #e0d2bd",
  borderRadius: 8,
  color: "#6f6152",
  padding: "7px 13px",
  cursor: "pointer",
  fontSize: 13,
  fontWeight: 600
};
function Badge({
  status
}) {
  const c = SC[status];
  return /*#__PURE__*/React.createElement("span", {
    style: {
      background: c + "20",
      color: c,
      border: `1px solid ${c}40`,
      borderRadius: 6,
      padding: "2px 7px",
      fontSize: 11,
      fontWeight: 700
    }
  }, SL[status]);
}

// Shared by LoginScreen and PinConfirmModal (2026-07-20): returns the typed digit
// "0".."9" for a keydown event, or null if it wasn't a digit press. Checks e.key
// first (covers the top-row digits, and numpad digits when NumLock is on — most
// browsers already normalize those to "0".."9"). Falls back to e.code's physical
// "Numpad0".."Numpad9" value, which some laptops/OS combos report even when
// NumLock is off or toggled via an Fn-key emulation that e.key doesn't reflect —
// that's the gap that made numpad entry silently not work before this fix.
function pinDigitFromKeyEvent(e) {
  if (e.key >= "0" && e.key <= "9") return e.key;
  if (e.code && e.code.indexOf("Numpad") === 0) {
    const ch = e.code.slice(6);
    if (ch >= "0" && ch <= "9") return ch;
  }
  return null;
}

// ─────────────────────────────────────────────────────────────
//  LOGIN SCREEN
// ─────────────────────────────────────────────────────────────
function LoginScreen({
  onLogin,
  staffDB,
  staffLoadError,
  staffSource
}) {
  const [selected, setSelected] = React.useState(null);
  const [pin, setPin] = React.useState("");
  const [error, setError] = React.useState("");
  const [shake, setShake] = React.useState(false);
  const [checking, setChecking] = React.useState(false);
  const [dropVal, setDropVal] = React.useState("");
  const ROLE_ICON = {
    Founder: "🌟",
    "Co-Founder": "💎",
    Admin: "🛡️",
    Manager: "📋",
    "Warehouse Manager": "🏭",
    "Operations Manager": "🧭",
    Warehouse: "📦",
    "Warehouse Operator": "📦",
    Accounts: "🧾"
  };
  function selectStaff(s) {
    setSelected(s);
    setPin("");
    setError("");
  }
  function handleDropChange(e) {
    const val = e.target.value;
    setDropVal(val);
    if (val) {
      const found = staffDB.find(s => s.email === val);
      if (found) selectStaff(found);
    }
  }
  function handlePinKey(digit) {
    if (pin.length >= 4) return;
    const newPin = pin + digit;
    setPin(newPin);
    if (newPin.length === 4) {
      setTimeout(() => checkPin(newPin), 150);
    }
  }
  // POST the PIN once and retain only the returned opaque session token in
  // memory. The readable PIN is discarded as soon as this function returns.
  async function checkPin(enteredPin) {
    const ua = (typeof navigator !== "undefined" && navigator.userAgent) ? navigator.userAgent : "";
    setChecking(true);
    setError("");
    try {
      const login = await apiLogin(selected.email, String(enteredPin), ua);
      setChecking(false);
      if (login && login.ok && login.sessionToken) {
        CURRENT_SESSION_TOKEN = String(login.sessionToken);
        onLogin(Object.assign({}, selected, login.user || {}));
      } else {
        setShake(true);
        setError(login && login.reason === "Temporarily locked"
          ? "Too many attempts. Try again after the temporary lock expires."
          : "Wrong PIN or inactive account. Try again.");
        setPin("");
        setTimeout(() => setShake(false), 500);
      }
    } catch (e) {
      setChecking(false);
      setShake(true);
      setError("Couldn't reach the server. Check your connection and try again.");
      setPin("");
      setTimeout(() => setShake(false), 500);
    }
  }
  function clearPin() {
    setPin("");
    setError("");
  }
  // Desktop: let the PIN also be typed on a physical keyboard or numeric keypad
  // (NumLock on sends the same "0".."9" e.key values as the top-row digits), not
  // just clicked on the on-screen pad. Placed above the early return so hook order
  // stays identical whether or not a staff member has been picked yet.
  React.useEffect(() => {
    if (!selected) return;
    function onKey(e) {
      var d = pinDigitFromKeyEvent(e);
      if (d !== null) {
        handlePinKey(d);
      } else if (e.key === "Backspace" || e.key === "Delete") {
        clearPin();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, pin]);
  if (!selected) {
    return /*#__PURE__*/React.createElement("div", {
      style: {
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        background: "#efe4d2"
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        marginBottom: 36,
        textAlign: "center"
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        margin: "0 auto 16px",
        background: "#fff",
        borderRadius: 16,
        width: 140,
        height: 76,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 10,
        boxShadow: "0 4px 20px rgba(90,138,94,0.15)"
      }
    }, /*#__PURE__*/React.createElement("img", {
      src: SYOAT_LOGO,
      alt: "Syoat",
      style: {
        width: 110,
        height: "auto",
        display: "block",
        filter: "brightness(0) saturate(100%) invert(27%) sepia(30%) saturate(600%) hue-rotate(90deg) brightness(85%)"
      }
    })), /*#__PURE__*/React.createElement("div", {
      style: {
        fontWeight: 900,
        fontSize: 22,
        letterSpacing: -0.5,
        color: "#2c211a"
      }
    }, IS_STAGING ? "Inventory ERP — STAGING" : "Inventory ERP"), IS_STAGING && /*#__PURE__*/React.createElement("div", {
      style: {
        display: "inline-block",
        marginTop: 8,
        padding: "4px 10px",
        borderRadius: 20,
        background: "#7c3aed",
        color: "#fff",
        fontSize: 10,
        fontWeight: 800,
        letterSpacing: "0.12em"
      }
    }, "PRIVATE TEST ENVIRONMENT"), /*#__PURE__*/React.createElement("div", {
      style: {
        color: "#a89680",
        fontSize: 13,
        marginTop: 6
      }
    }, "Aashya Cosmetics · Hyderabad")), /*#__PURE__*/React.createElement("div", {
      style: {
        background: "#fdf9f1",
        border: "1px solid #e0d2bd",
        borderRadius: 16,
        padding: 28,
        width: "100%",
        maxWidth: 360
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        color: "#6f6152",
        fontSize: 12,
        fontWeight: 700,
        textTransform: "uppercase",
        letterSpacing: 0.8,
        marginBottom: 10
      }
    }, "Who are you?"), staffLoadError && /*#__PURE__*/React.createElement("div", {
      style: {
        background: "#fff3cd",
        border: "1px solid #ffc107",
        borderRadius: 8,
        padding: "8px 12px",
        fontSize: 12,
        color: "#856404",
        marginBottom: 10,
        lineHeight: 1.5
      }
    }, /*#__PURE__*/React.createElement("strong", null, "⚠️ Staff list unavailable"), /*#__PURE__*/React.createElement("br", null), staffLoadError), /*#__PURE__*/React.createElement("div", {
      style: {
        position: "relative"
      }
    }, /*#__PURE__*/React.createElement("select", {
      value: dropVal,
      onChange: handleDropChange,
      style: {
        width: "100%",
        background: "#efe4d2",
        border: "1px solid #e0d2bd",
        borderRadius: 10,
        padding: "12px 44px 12px 14px",
        color: dropVal ? "#2c211a" : "#475569",
        fontSize: 14,
        fontWeight: 600,
        outline: "none",
        cursor: "pointer",
        appearance: "none",
        WebkitAppearance: "none"
      }
    }, /*#__PURE__*/React.createElement("option", {
      value: "",
      disabled: true
    }, "Select your name…"), staffDB.map(s => /*#__PURE__*/React.createElement("option", {
      key: s.email,
      value: s.email
    }, ROLE_ICON[s.role], "  ", s.name, " — ", s.role))), /*#__PURE__*/React.createElement("div", {
      style: {
        position: "absolute",
        right: 14,
        top: "50%",
        transform: "translateY(-50%)",
        color: "#a89680",
        pointerEvents: "none",
        fontSize: 12
      }
    }, "▼")), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11,
        color: staffSource === "sheet" ? "#6b9e6b" : "#bd5d38",
        marginTop: 6,
        marginBottom: 2,
        textAlign: "right"
      }
    }, (staffSource === "sheet"
      ? "✓ " + staffDB.length + " staff from sheet"
      : "⚠ server unavailable — login disabled") + " · build " + BUILD_VERSION
    ), /*#__PURE__*/React.createElement("div", {
      style: {
        marginTop: 16,
        color: "#c8b9a3",
        fontSize: 12,
        textAlign: "center"
      }
    }, "You'll enter your PIN on the next screen")));
  }

  // PIN entry
  const dots = [0, 1, 2, 3];
  return /*#__PURE__*/React.createElement("div", {
    style: {
      minHeight: "100vh",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      padding: 24,
      background: "#efe4d2"
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: () => setSelected(null),
    style: {
      position: "absolute",
      top: 20,
      left: 20,
      ...ghost,
      padding: "6px 12px",
      fontSize: 12
    }
  }, "← Back"), /*#__PURE__*/React.createElement("div", {
    style: {
      textAlign: "center",
      marginBottom: 32
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      background: ROLE_COLOR[selected.role] + "20",
      border: `1px solid ${ROLE_COLOR[selected.role]}40`,
      borderRadius: 16,
      width: 64,
      height: 64,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      fontSize: 28,
      margin: "0 auto 14px"
    }
  }, {
    Founder: "🌟",
    "Co-Founder": "💎",
    Admin: "🛡️",
    Manager: "📋",
    "Warehouse Manager": "🏭",
    "Operations Manager": "🧭",
    Warehouse: "📦",
    "Warehouse Operator": "📦",
    Accounts: "🧾"
  }[selected.role]), /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 800,
      fontSize: 18
    }
  }, "Hi, ", selected.name.split(" ")[0], "!"), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 13,
      marginTop: 4
    }
  }, "Enter your 4-digit PIN")), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 16,
      marginBottom: 16,
      animation: shake ? "shake 0.4s ease" : "none"
    }
  }, dots.map(i => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      width: 16,
      height: 16,
      borderRadius: "50%",
      background: i < pin.length ? "#6366f1" : "#e0d2bd",
      border: "2px solid " + (i < pin.length ? "#6366f1" : "#475569"),
      transition: "background 0.1s"
    }
  }))), checking && /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 12,
      marginBottom: 14
    }
  }, "Checking…"), error && /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#f87171",
      fontSize: 12,
      marginBottom: 14
    }
  }, error), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: "repeat(3,72px)",
      gap: 12,
      userSelect: "none"
    }
  }, [1, 2, 3, 4, 5, 6, 7, 8, 9, "", 0, "⌫"].map((d, i) => {
    if (d === "") return /*#__PURE__*/React.createElement("div", {
      key: i
    });
    const isDel = d === "⌫";
    return /*#__PURE__*/React.createElement("button", {
      key: i,
      onClick: () => isDel ? clearPin() : handlePinKey(String(d)),
      style: {
        width: 72,
        height: 72,
        borderRadius: 12,
        fontSize: isDel ? 22 : 20,
        fontWeight: 700,
        background: isDel ? "#e8e0d4" : "#fdf9f1",
        border: "1px solid #e0d2bd",
        color: isDel ? "#a89680" : "#2c211a",
        cursor: "pointer",
        transition: "background 0.1s"
      },
      onMouseEnter: e => e.currentTarget.style.background = "#e8e0d4",
      onMouseLeave: e => e.currentTarget.style.background = isDel ? "#e8e0d4" : "#faf6f0"
    }, d);
  })), /*#__PURE__*/React.createElement("style", null, `@keyframes shake {
        0%,100%{transform:translateX(0)} 20%{transform:translateX(-8px)}
        40%{transform:translateX(8px)} 60%{transform:translateX(-5px)} 80%{transform:translateX(5px)}
      }`));
}

// ─────────────────────────────────────────────────────────────
//  PENDING APPROVALS BANNER
// ─────────────────────────────────────────────────────────────
function parseAttachments(docFile) {
  if (!docFile) return [];
  const s = String(docFile);
  function fileIdFrom(value) {
    if (!value) return "";
    if (typeof value === "object" && value.fileId) return String(value.fileId);
    var text = String(value);
    var query = text.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
    if (query) return query[1];
    var path = text.match(/\/d\/([A-Za-z0-9_-]{10,})/);
    return path ? path[1] : "";
  }
  function normalize(value, index) {
    if (typeof value === "string" && value.startsWith("data:")) {
      return { key: "inline-" + index, inlineData: value, name: "Legacy attachment", mimeType: value.slice(5, value.indexOf(";")) || "image/jpeg" };
    }
    var fileId = fileIdFrom(value);
    if (!fileId) return null; // never render unauthenticated remote URLs
    return {
      key: fileId,
      fileId: fileId,
      name: (value && typeof value === "object" && value.name) || "Private attachment",
      mimeType: (value && typeof value === "object" && value.mimeType) || "",
    };
  }
  if (s.startsWith("data:") || fileIdFrom(s)) return [normalize(s, 0)].filter(Boolean);
  if (s.startsWith("[")) {
    try {
      const arr = JSON.parse(s);
      if (Array.isArray(arr)) return arr.map(normalize).filter(Boolean).slice(0, MAX_ATTACH);
    } catch (e) { /* fall through */ }
  }
  return [];
}

function ProtectedAttachment({ attachment, movementID, size, onOpen }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const dimension = size || 64;
  async function openFile() {
    if (attachment.inlineData) {
      onOpen({ url: attachment.inlineData, mimeType: attachment.mimeType, name: attachment.name });
      return;
    }
    setBusy(true);
    setError("");
    try {
      const file = await api("getOperationalFile", { movementID: movementID, fileId: attachment.fileId, requestId: genRequestId() });
      onOpen({ url: file.dataUrl, mimeType: file.mimeType, name: file.name });
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  }
  const inlineImage = attachment.inlineData && String(attachment.mimeType || "").startsWith("image/");
  return /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: openFile,
    title: error || attachment.name,
    style: { cursor: busy ? "wait" : "pointer", position: "relative", borderRadius: 8, overflow: "hidden", border: "2px solid #bd5d38", width: dimension, height: dimension, flexShrink: 0, padding: 0, background: "#fdf9f1", color: error ? "#b23a2e" : "#6f6152" }
  }, inlineImage ? /*#__PURE__*/React.createElement("img", {
    src: attachment.inlineData, alt: attachment.name, style: { width: "100%", height: "100%", objectFit: "cover", display: "block" }
  }) : /*#__PURE__*/React.createElement("span", {
    style: { display: "flex", height: "100%", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 3, fontSize: dimension > 70 ? 11 : 9, fontWeight: 700 }
  }, busy ? "…" : error ? "Retry" : "🔒", /*#__PURE__*/React.createElement("span", null, String(attachment.mimeType || "").includes("pdf") ? "PDF" : "View")));
}

function FileLightbox({ file, onClose }) {
  if (!file) return null;
  const isImage = String(file.mimeType || "").startsWith("image/");
  return /*#__PURE__*/React.createElement("div", {
    onClick: onClose,
    style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.92)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", cursor: "zoom-out", padding: 20 }
  }, isImage ? /*#__PURE__*/React.createElement("img", {
    src: file.url, alt: file.name || "Operational attachment", onClick: e => e.stopPropagation(),
    style: { maxWidth: "95vw", maxHeight: "88vh", objectFit: "contain", borderRadius: 8, boxShadow: "0 4px 40px rgba(0,0,0,0.6)" }
  }) : /*#__PURE__*/React.createElement("iframe", {
    src: file.url, title: file.name || "Operational attachment", onClick: e => e.stopPropagation(),
    style: { width: "92vw", height: "88vh", border: "none", borderRadius: 8, background: "#fff" }
  }), /*#__PURE__*/React.createElement("button", {
    onClick: onClose, style: { position: "absolute", top: 14, right: 18, color: "#fff", fontSize: 32, cursor: "pointer", fontWeight: 700, lineHeight: 1, background: "none", border: "none" }
  }, "×"));
}

function PendingBanner({
  drafts,
  user,
  products,
  onApprove,
  onApproveAll,
  onEdit,
  onReject
}) {
  const [busy, setBusy] = React.useState(null);
  const [busyAll, setBusyAll] = React.useState(false);
  const [viewImg, setViewImg] = React.useState(null); // authenticated in-memory file payload
  const [rejectTarget, setRejectTarget] = React.useState(null); // movementID with reject-reason box open
  const [rejectReason, setRejectReason] = React.useState("");
  const [rejectBusy, setRejectBusy] = React.useState(null);
  if (!drafts || drafts.length === 0) return null;
  if (!user.canApprove) {
    return /*#__PURE__*/React.createElement("div", {
      style: {
        background: "#bd5d3810",
        border: "1px solid #bd5d3840",
        borderRadius: 12,
        padding: "12px 16px",
        margin: "14px 0"
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        color: "#bd5d38",
        fontWeight: 700,
        fontSize: 13
      }
    }, "⚠️ ", drafts.length, " movement", drafts.length > 1 ? "s" : "", " pending approval"), /*#__PURE__*/React.createElement("div", {
      style: {
        color: "#92400e",
        fontSize: 12,
        marginTop: 3
      }
    }, "An authorized approver needs to approve before stock updates."));
  }
  async function approveOne(movID) {
    setBusy(movID);
    await onApprove(movID);
    setBusy(null);
  }
  async function approveAll() {
    setBusyAll(true);
    await onApproveAll();
    setBusyAll(false);
  }
  async function confirmReject() {
    if (!rejectTarget) return;
    setRejectBusy(rejectTarget);
    await onReject(rejectTarget, rejectReason);
    setRejectBusy(null);
    setRejectTarget(null);
    setRejectReason("");
  }
  const lightbox = /*#__PURE__*/React.createElement(FileLightbox, { file: viewImg, onClose: () => setViewImg(null) });
  return /*#__PURE__*/React.createElement(React.Fragment, null, lightbox, /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#bd5d3810",
      border: "1px solid #bd5d3840",
      borderRadius: 12,
      padding: "14px 18px",
      margin: "14px 0"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      flexWrap: "wrap",
      gap: 10,
      marginBottom: 12
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#bd5d38",
      fontWeight: 800,
      fontSize: 13
    }
  }, "⚠️ ", drafts.length, " movement", drafts.length > 1 ? "s" : "", " waiting for your approval"), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#92400e",
      fontSize: 12,
      marginTop: 2
    }
  }, "Stock will NOT update until approved")), drafts.length > 1 && /*#__PURE__*/React.createElement("button", {
    onClick: approveAll,
    disabled: busyAll,
    style: {
      ...btnS("#f59e0b"),
      padding: "7px 16px",
      fontSize: 12,
      opacity: busyAll ? 0.6 : 1
    }
  }, busyAll ? "Approving…" : `✅ Approve All ${drafts.length}`)), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gap: 8
    }
  }, drafts.map(m => {
    const atts = parseAttachments(m.DocumentFile);
    const thumbs = atts.map((attachment, i) => /*#__PURE__*/React.createElement(ProtectedAttachment, {
      key: attachment.key || i, attachment: attachment, movementID: m.MovementID, size: 90, onOpen: setViewImg
    }));
    const pdfBadge = m.Notes && m.Notes.includes("attachment(s)") && atts.length === 0 ? /*#__PURE__*/React.createElement("div", {
      style: { background: "#bd5d3812", border: "1px solid #bd5d3840", borderRadius: 8, padding: "8px 12px", fontSize: 11, color: "#bd5d38", fontWeight: 600 }
    }, "📄 PDF invoice attached — filename in notes") : null;
    const rejectBox = rejectTarget === m.MovementID ? /*#__PURE__*/React.createElement("div", {
      style: { marginTop: 8, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }
    }, /*#__PURE__*/React.createElement("input", {
      value: rejectReason,
      onChange: e => setRejectReason(e.target.value),
      placeholder: "Reason for rejecting (optional)",
      style: { flex: 1, minWidth: 160, borderRadius: 7, border: "1px solid #e0d2bd", padding: "6px 10px", fontSize: 12, fontFamily: "inherit" }
    }), /*#__PURE__*/React.createElement("button", {
      onClick: confirmReject,
      disabled: rejectBusy === m.MovementID,
      style: { ...btnS("#ef4444"), padding: "6px 12px", fontSize: 11, opacity: rejectBusy === m.MovementID ? 0.6 : 1 }
    }, rejectBusy === m.MovementID ? "…" : "Confirm Reject"), /*#__PURE__*/React.createElement("button", {
      onClick: () => { setRejectTarget(null); setRejectReason(""); },
      style: { ...ghost, padding: "6px 12px", fontSize: 11 }
    }, "Cancel")) : null;
    return /*#__PURE__*/React.createElement("div", {
      key: m.MovementID,
      style: {
        background: "#efe4d2",
        borderRadius: 10,
        padding: "10px 14px",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 8
      }
    }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        gap: 7,
        alignItems: "center",
        marginBottom: 3,
        flexWrap: "wrap"
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        color: "#2c211a",
        fontWeight: 700,
        fontSize: 13
      }
    }, m.MovementID), /*#__PURE__*/React.createElement("span", {
      style: {
        background: "#bd5d3818",
        color: "#bd5d38",
        border: "1px solid #bd5d3840",
        borderRadius: 5,
        padding: "1px 6px",
        fontSize: 11,
        fontWeight: 700
      }
    }, "Draft"), /*#__PURE__*/React.createElement("span", {
      style: {
        color: "#a89680",
        fontSize: 12
      }
    }, TYPE_LABEL[m.MovementType] || m.MovementType)), /*#__PURE__*/React.createElement("div", {
      style: {
        color: "#a89680",
        fontSize: 12
      }
    }, LOC_LABEL[m.SourceLocationID] || m.SourceLocationID, " → ", LOC_LABEL[m.DestinationLocationID] || m.DestinationLocationID, m.Notes ? " · " + m.Notes : "", " · by " + (m.EnteredByEmail || "").split("@")[0]), m.lines && m.lines.length > 0 && /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        gap: 5,
        flexWrap: "wrap",
        marginTop: 5
      }
    }, m.lines.map(l => /*#__PURE__*/React.createElement("span", {
      key: l.MovementLineID,
      style: {
        background: "#fdf9f1",
        borderRadius: 5,
        padding: "2px 8px",
        fontSize: 11,
        color: "#6f6152"
      }
    }, (products && products.find(p => p.ProductID === l.ProductID) ? products.find(p => p.ProductID === l.ProductID).ProductName : l.ProductID), " × ", l.Quantity))), rejectBox), /*#__PURE__*/React.createElement("div", {
      style: { marginTop: 8, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }
    }, thumbs, pdfBadge, /*#__PURE__*/React.createElement("button", {
      onClick: () => onEdit(m),
      style: { background: "none", border: "1px solid #a97b52", color: "#a97b52", borderRadius: 7, padding: "6px 13px", fontSize: 12, cursor: "pointer", fontWeight: 600, whiteSpace: "nowrap" }
    }, "✏️ Edit"), /*#__PURE__*/React.createElement("button", {
      onClick: () => { setRejectTarget(m.MovementID); setRejectReason(""); },
      style: { background: "none", border: "1px solid #ef4444", color: "#ef4444", borderRadius: 7, padding: "6px 13px", fontSize: 12, cursor: "pointer", fontWeight: 600, whiteSpace: "nowrap" }
    }, "✖ Reject"), /*#__PURE__*/React.createElement("button", {
      onClick: () => approveOne(m.MovementID),
      disabled: busy === m.MovementID,
      style: {
        ...btnS("#5f7a4f"),
        padding: "7px 16px",
        fontSize: 12,
        opacity: busy === m.MovementID ? 0.6 : 1,
        whiteSpace: "nowrap"
      }
    }, busy === m.MovementID ? "Approving…" : "✅ Approve")));
  }))));
}

// ─────────────────────────────────────────────────────────────
//  MOVEMENT CREATE MODAL
// ─────────────────────────────────────────────────────────────
function MovEditModal({
  movement,
  products,
  user,
  onClose,
  onDone
}) {
  const [lines, setLines] = React.useState(
    (movement.lines || []).map(l => ({ pid: l.ProductID, qty: String(l.Quantity ?? ""), cost: l.UnitCost != null ? String(l.UnitCost) : "" }))
  );
  const [refNo, setRefNo] = React.useState(movement.ReferenceNumber || "");
  const [carrier, setCarrier] = React.useState(movement.CarrierTrackingNumber || "");
  const [notes, setNotes] = React.useState((movement.Notes || "").replace(/\s*\[\d+ attachment\(s\):[^\]]*\]/, "").trim());
  const [images, setImages] = React.useState([]); // newly added photos this session — replaces old ones if any added
  const [compressing, setCompressing] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const existingAtts = parseAttachments(movement.DocumentFile);

  function compressToTarget(file, callback) {
    if (!file.type.startsWith("image/")) {
      const r = new FileReader();
      r.onload = e => callback(e.target.result, file.size, file.type);
      r.onerror = () => callback(null, 0, file.type);
      r.readAsDataURL(file);
      return;
    }
    const r = new FileReader();
    r.onload = e => {
      const img = new Image();
      img.onload = () => {
        const MAX_BYTES = 900 * 1024;
        const canvas = document.createElement("canvas");
        let w = img.width, h = img.height;
        const MAX_DIM = 2048;
        if (w > MAX_DIM || h > MAX_DIM) { const s = Math.min(MAX_DIM/w, MAX_DIM/h); w=Math.round(w*s); h=Math.round(h*s); }
        canvas.width = w; canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        let q = 0.92;
        let dataUrl = canvas.toDataURL("image/jpeg", q);
        while (dataUrl.length * 0.75 > MAX_BYTES && q > 0.45) {
          q = Math.round((q - 0.05) * 100) / 100;
          dataUrl = canvas.toDataURL("image/jpeg", q);
        }
        callback(dataUrl, Math.round(dataUrl.length * 0.75), "image/jpeg");
      };
      // A corrupt or unsupported image used to leave `compressing` permanently
      // above zero, which disables Submit for the rest of the session.
      img.onerror = () => callback(null, 0, file.type);
      img.src = e.target.result;
    };
    r.onerror = () => callback(null, 0, file.type);
    r.readAsDataURL(file);
  }
  function handleFiles(files) {
    // See the note on MovModal.handleFiles — same ceiling, same reason.
    var room = MAX_ATTACH - images.length - compressing;
    var skipped = 0;
    var accepted = [];
    Array.from(files).forEach(file => {
      if (!file.type.startsWith("image/") && file.type !== "application/pdf") return;
      if (room <= 0) { skipped++; return; }
      room--;
      accepted.push(file);
    });
    // Compression is async and finishes out of order — a 12 MB photo picked first
    // would otherwise land after a small one picked second. Each result is written
    // into a fixed slot and the batch is appended in one go, so attachments keep
    // the order they were selected in. A file that cannot be read resolves to null
    // and is dropped, rather than leaving `compressing` stuck above zero and the
    // Submit button disabled forever.
    if (accepted.length) {
      var results = new Array(accepted.length);
      var finished = 0;
      setCompressing(n => n + accepted.length);
      accepted.forEach(function (file, i) {
        compressToTarget(file, function (dataUrl, finalBytes, finalType) {
          if (dataUrl) results[i] = { name: file.name, dataUrl: dataUrl, type: finalType, size: (finalBytes / 1024).toFixed(1) + " KB" };
          finished++;
          setCompressing(n => Math.max(0, n - 1));
          if (finished === accepted.length) {
            var usable = results.filter(Boolean);
            if (usable.length) setImages(prev => prev.concat(usable));
          }
        });
      });
    }
    if (skipped > 0) setErr("Maximum " + MAX_ATTACH + " photos — " + skipped + " file(s) were not added.");
  }
  function removeImage(i) {
    setImages(imgs => imgs.filter((_, j) => j !== i));
  }
  const addLine = () => setLines(l => [...l, { pid: products[0]?.ProductID || "", qty: "", cost: "" }]);
  const remLine = i => setLines(l => l.filter((_, j) => j !== i));
  const setLine = (i, k, v) => setLines(l => l.map((x, j) => j === i ? { ...x, [k]: v } : x));

  async function submit() {
    if (lines.some(l => !l.qty || isNaN(Number(l.qty)) || Number(l.qty) <= 0)) {
      setErr("Every line needs a quantity greater than 0.");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      let uploads = [];
      if (images.length > 0) {
        const imgFiles = images.filter(i => i.dataUrl && i.dataUrl.startsWith("data:image")).slice(0, MAX_ATTACH);
        function makeUpload(dataUrl) {
          return new Promise(resolve => {
            const img = new Image();
            img.onload = () => {
              const canvas = document.createElement("canvas");
              const MAX = 1600;
              let w = img.width, h = img.height;
              if (w > MAX || h > MAX) { const s = Math.min(MAX/w, MAX/h); w=Math.round(w*s); h=Math.round(h*s); }
              canvas.width = w; canvas.height = h;
              canvas.getContext("2d").drawImage(img, 0, 0, w, h);
              resolve(canvas.toDataURL("image/jpeg", 0.82));
            };
            img.onerror = () => resolve(null);
            img.src = dataUrl;
          });
        }
        uploads = (await Promise.all(imgFiles.map(f => makeUpload(f.dataUrl)))).filter(Boolean);
      }
      const finalNotes = (notes ? notes + " " : "") + (images.length > 0 ? `[${images.length} attachment(s): ${images.map(i => i.name).join(", ")}]` : "");
      const payload = {
        movementID: movement.MovementID,
        referenceNumber: refNo,
        carrierTrackingNumber: carrier,
        notes: finalNotes,
        lines: lines.map(l => ({ productID: l.pid, quantity: Number(l.qty), unitCost: Number(l.cost) || "" }))
      };
      if (uploads.length) payload.attachmentImages = uploads;
      // Photo attachments can exceed the GET URL-length budget — use POST when present.
      const res = uploads.length
        ? await apiWritePost("editMovement", user.email, payload)
        : await apiWrite("editMovement", user.email, payload);
      onDone(`✅ ${res.movementID} updated`);
      onClose();
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  }

  return /*#__PURE__*/React.createElement("div", {
    style: { position: "fixed", inset: 0, background: "rgba(60,40,20,0.55)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 300, padding: 16 }
  }, /*#__PURE__*/React.createElement("div", {
    style: { background: "#fefcf9", borderRadius: 16, padding: 22, width: 500, maxWidth: "100%", border: "1px solid #e0d2bd", maxHeight: "90vh", overflowY: "auto" }
  },
    /*#__PURE__*/React.createElement("div", {
      style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }
    },
      /*#__PURE__*/React.createElement("div", { style: { color: "#2c211a", fontWeight: 800, fontSize: 15 } }, "✏️ Edit ", movement.MovementID),
      /*#__PURE__*/React.createElement("button", { onClick: onClose, style: { background: "none", border: "none", color: "#a89680", fontSize: 22, cursor: "pointer" } }, "×")
    ),
    /*#__PURE__*/React.createElement("div", {
      style: { background: "#efe4d2", borderRadius: 8, padding: "8px 12px", fontSize: 12, color: "#4a7a4e", fontWeight: 600, marginBottom: 12 }
    }, TYPE_LABEL[movement.MovementType] || movement.MovementType, " · ", LOC_LABEL[movement.SourceLocationID] || movement.SourceLocationID, " → ", LOC_LABEL[movement.DestinationLocationID] || movement.DestinationLocationID),
    err && /*#__PURE__*/React.createElement("div", { style: { color: "#ef4444", fontSize: 12, marginBottom: 10 } }, err),
    /*#__PURE__*/React.createElement("div", { style: { display: "grid", gap: 10 } },
      lines.map((line, i) => /*#__PURE__*/React.createElement("div", {
        key: i,
        style: { display: "flex", gap: 8, alignItems: "center" }
      },
        /*#__PURE__*/React.createElement("select", {
          value: line.pid,
          onChange: e => setLine(i, "pid", e.target.value),
          style: { ...inp, flex: 2 }
        }, products.map(p => /*#__PURE__*/React.createElement("option", { key: p.ProductID, value: p.ProductID }, p.ProductName))),
        /*#__PURE__*/React.createElement("input", {
          type: "number",
          value: line.qty,
          onChange: e => setLine(i, "qty", e.target.value),
          placeholder: "Qty",
          style: { ...inp, flex: 1 }
        }),
        lines.length > 1 && /*#__PURE__*/React.createElement("button", {
          onClick: () => remLine(i),
          style: { background: "none", border: "none", color: "#ef4444", fontSize: 18, cursor: "pointer" }
        }, "×")
      )),
      /*#__PURE__*/React.createElement("button", {
        onClick: addLine,
        style: { ...ghost, padding: "6px 12px", fontSize: 12, justifySelf: "start" }
      }, "+ Add product line"),
      /*#__PURE__*/React.createElement("div", null,
        /*#__PURE__*/React.createElement("label", { style: lbl }, "Reference No."),
        /*#__PURE__*/React.createElement("input", { value: refNo, onChange: e => setRefNo(e.target.value), style: inp })
      ),
      /*#__PURE__*/React.createElement("div", null,
        /*#__PURE__*/React.createElement("label", { style: lbl }, "Notes"),
        /*#__PURE__*/React.createElement("textarea", { value: notes, onChange: e => setNotes(e.target.value), rows: 2, style: { ...inp, fontFamily: "inherit", resize: "vertical" } })
      ),
      existingAtts.length > 0 && images.length === 0 && /*#__PURE__*/React.createElement("div", {
        style: { fontSize: 11, color: "#a89680" }
      }, "This draft already has ", existingAtts.length, " photo(s) attached. Adding a new photo below will replace them."),
      /*#__PURE__*/React.createElement("div", null,
        /*#__PURE__*/React.createElement("label", { style: lbl }, "Replace photo (optional)"),
        /*#__PURE__*/React.createElement("input", {
          type: "file",
          accept: "image/*",
          multiple: true,
          onChange: e => { handleFiles(e.target.files); e.target.value = ""; }
        }),
        images.length > 0 && /*#__PURE__*/React.createElement("div", {
          style: { display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }
        }, images.map((img, i) => /*#__PURE__*/React.createElement("div", {
          key: i,
          style: { position: "relative", width: 56, height: 56, borderRadius: 6, overflow: "hidden", border: "1px solid #e0d2bd" }
        },
          /*#__PURE__*/React.createElement("img", { src: img.dataUrl, style: { width: "100%", height: "100%", objectFit: "cover" } }),
          /*#__PURE__*/React.createElement("div", {
            onClick: () => removeImage(i),
            style: { position: "absolute", top: 0, right: 0, background: "rgba(0,0,0,0.6)", color: "#fff", fontSize: 11, padding: "0 4px", cursor: "pointer" }
          }, "×")
        )))
      )
    ),
    /*#__PURE__*/React.createElement("div", {
      style: { display: "flex", gap: 10, marginTop: 18 }
    },
      /*#__PURE__*/React.createElement("button", { onClick: onClose, style: { ...ghost, flex: 1 } }, "Cancel"),
      /*#__PURE__*/React.createElement("button", {
        onClick: submit,
        disabled: busy || compressing > 0,
        style: { ...btnS("#a97b52"), flex: 2, opacity: (busy || compressing > 0) ? 0.6 : 1 }
      }, busy ? "Saving…" : compressing > 0 ? "Processing image…" : "Save Changes")
    )
  ));
}

// ─────────────────────────────────────────────────────────────
//  GEO-TAGGED CAMERA — live viewfinder, burns GPS + address + time
//  onto the photo at the moment of capture (2026-07-20)
// ─────────────────────────────────────────────────────────────
// Multi-shot (2026-08-06): the modal used to close itself after a single frame,
// so photographing four sides of a damaged carton meant reopening the camera
// four times and re-acquiring GPS each time. It now stays open until Done,
// keeps the stream alive between frames, and enforces the 4-attachment limit
// visibly instead of silently slicing the array at submit. `remaining` is how
// many more this movement can still take (4 minus what is already attached).
function GeoCameraModal({ onClose, onDone, onFallback, remaining }) {
  var _shots = React.useState([]), shots = _shots[0], setShots = _shots[1];
  // Shots are held here and handed to the parent only on Done (2026-08-06), so
  // `remaining` is a fixed budget for the session and subtracting shots.length is
  // correct. This is what makes the top × a real cancel rather than a second Done.
  var left = Math.max(0, (remaining == null ? MAX_ATTACH : remaining) - shots.length);
  const videoRef = React.useRef(null);
  const streamRef = React.useRef(null);
  const [ready, setReady] = React.useState(false);
  const [camError, setCamError] = React.useState("");
  const [coords, setCoords] = React.useState(null); // {lat, lon, accuracy}
  const [address, setAddress] = React.useState("");
  const [geoStatus, setGeoStatus] = React.useState("locating"); // locating | ok | denied | unavailable
  const [now, setNow] = React.useState(new Date());
  const [capturing, setCapturing] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    let geoWatchId = null;
    let lastGeo = { lat: null, lon: null };
    // `ideal` rather than `exact` — a device that cannot do 1920x1080 degrades to
    // its best available instead of failing outright. Without any width/height
    // hint some phones hand back 720p, which is thin for reading an invoice.
    navigator.mediaDevices?.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false
    })
      .then(stream => {
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = stream;
        // Wait for the stream to actually produce a frame before arming the
        // shutter. setReady(true) used to fire the instant play() was called, so a
        // fast tap could reach capture() while video.videoWidth was still 0 — the
        // `|| 1280` fallback below then drew an empty canvas: a blank photo with a
        // perfectly good overlay burned onto it.
        if (videoRef.current) {
          var v = videoRef.current;
          v.srcObject = stream;
          v.onloadedmetadata = function () { v.play().catch(function () {}); };
          v.oncanplay = function () { if (!cancelled) setReady(true); };
          v.play().catch(function () {});
        }
      })
      .catch(err => setCamError(err && err.message ? err.message : "Camera unavailable"));

    // watchPosition, not getCurrentPosition (2026-08-06): now that the camera
    // stays open for several shots, a single fix meant photo 4 carried photo 1's
    // coordinates even if the operator had walked to another bay. maximumAge is
    // short so a stale fix is not silently reused either.
    if (navigator.geolocation) {
      geoWatchId = navigator.geolocation.watchPosition(
        pos => {
          if (cancelled) return;
          const lat = pos.coords.latitude, lon = pos.coords.longitude, accuracy = pos.coords.accuracy;
          setCoords({ lat, lon, accuracy });
          setGeoStatus("ok");
          // Re-geocode on the first fix, then only after a real move (~55 m).
          // Nominatim's policy is 1 request/second; distance-throttling keeps us
          // far under it even while walking around the warehouse.
          const moved = lastGeo.lat === null ||
            Math.abs(lat - lastGeo.lat) > 0.0005 || Math.abs(lon - lastGeo.lon) > 0.0005;
          if (!moved) return;
          lastGeo = { lat: lat, lon: lon };
          fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=18&addressdetails=0`)
            .then(r => r.json())
            .then(d => { if (!cancelled && d && d.display_name) setAddress(d.display_name); })
            .catch(() => {});
        },
        () => { if (!cancelled) setGeoStatus("denied"); },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
      );
    } else {
      setGeoStatus("unavailable");
    }

    const clock = setInterval(() => setNow(new Date()), 1000);
    return () => {
      cancelled = true;
      clearInterval(clock);
      if (geoWatchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(geoWatchId);
      if (streamRef.current) streamRef.current.getTracks().forEach(t => t.stop());
    };
  }, []);

  function stopStream() {
    if (streamRef.current) streamRef.current.getTracks().forEach(t => t.stop());
  }

  function dtLine(d) {
    return d.toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" }) +
      " " + d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  }

  function capture() {
    const video = videoRef.current;
    // videoWidth is the authoritative "there is a frame" signal — belt and braces
    // alongside `ready`, since a track can drop mid-session.
    if (!video || !ready || left <= 0 || !video.videoWidth) return;
    setCapturing(true);
    const MAX_DIM = 2048;
    let w = video.videoWidth || 1280, h = video.videoHeight || 720;
    if (w > MAX_DIM || h > MAX_DIM) {
      const s = Math.min(MAX_DIM / w, MAX_DIM / h);
      w = Math.round(w * s); h = Math.round(h * s);
    }
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, w, h);

    // Overlay bar
    const barH = Math.round(h * 0.17);
    ctx.fillStyle = "rgba(18,14,10,0.64)";
    ctx.fillRect(0, h - barH, w, barH);
    ctx.fillStyle = "#4ade80";
    const pinR = Math.max(4, Math.round(w * 0.006));
    ctx.beginPath();
    ctx.arc(Math.round(w * 0.035), h - barH + pinR + 8, pinR, 0, Math.PI * 2);
    ctx.fill();

    const pad = Math.round(w * 0.025);
    const baseFont = Math.max(13, Math.round(w / 40));
    ctx.fillStyle = "#ffffff";
    ctx.font = `700 ${baseFont}px Arial, sans-serif`;
    const addrText = address ? (address.length > 70 ? address.slice(0, 67) + "…" : address) : "Address unavailable";
    ctx.fillText(addrText, pad, h - barH + baseFont + 8);

    ctx.font = `400 ${Math.round(baseFont * 0.82)}px Arial, sans-serif`;
    ctx.fillStyle = "#e7e0d4";
    const coordText = coords
      ? `Lat ${coords.lat.toFixed(5)}°  Long ${coords.lon.toFixed(5)}°  (±${Math.round(coords.accuracy)}m)`
      : "Location unavailable";
    ctx.fillText(coordText, pad, h - barH + baseFont * 2 + 12);

    const captureTime = new Date();
    ctx.fillText(dtLine(captureTime), pad, h - barH + baseFont * 3 + 16);

    ctx.font = `700 ${Math.round(baseFont * 0.7)}px Arial, sans-serif`;
    ctx.fillStyle = "#bd5d38";
    ctx.textAlign = "right";
    ctx.fillText("Syoat ERP", w - pad, h - barH + baseFont * 0.9 + 4);
    ctx.textAlign = "left";

    const MAX_BYTES = 900 * 1024;
    let q = 0.9;
    let dataUrl = canvas.toDataURL("image/jpeg", q);
    while (dataUrl.length * 0.75 > MAX_BYTES && q > 0.45) {
      q = Math.round((q - 0.05) * 100) / 100;
      dataUrl = canvas.toDataURL("image/jpeg", q);
    }
    var shot = {
      name: `geo_${Date.now()}.jpg`,
      dataUrl,
      type: "image/jpeg",
      size: (Math.round(dataUrl.length * 0.75) / 1024).toFixed(1) + " KB",
      // Tells MovModal.submit to upload this as-is. The overlay is already burned
      // in and the frame is already compressed here, so a second pass through
      // makeUpload would only soften the address text for no size benefit.
      geo: true
    };
    setShots(function (s) { return s.concat([shot]); });
    // Stream deliberately left running — the next shot should be instant.
    setCapturing(false);
  }

  // Done — commit the session's shots to the movement.
  function commit() {
    stopStream();
    if (shots.length && onDone) onDone(shots);
    else onClose();
  }
  // × — a genuine cancel. Previously this kept every photo, because each frame had
  // already been pushed to the parent as it was taken.
  function discard() {
    if (shots.length && !window.confirm("Discard " + shots.length + " photo(s) and close the camera?")) return;
    stopStream();
    onClose();
  }

  return /*#__PURE__*/React.createElement("div", {
    style: { position: "fixed", inset: 0, background: "#000", zIndex: 500, display: "flex", flexDirection: "column" }
  },
    /*#__PURE__*/React.createElement("div", {
      style: { position: "absolute", top: 0, left: 0, right: 0, display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 16px", zIndex: 2, background: "linear-gradient(rgba(0,0,0,0.55),transparent)" }
    },
      /*#__PURE__*/React.createElement("div", { style: { color: "#fff", fontSize: 13, fontWeight: 700 } }, "📍 Geo-tagged Photo"),
      /*#__PURE__*/React.createElement("button", {
        onClick: discard,
        style: { background: "rgba(255,255,255,0.15)", border: "none", color: "#fff", fontSize: 20, width: 32, height: 32, borderRadius: 16, cursor: "pointer" }
      }, "×")
    ),
    !camError && /*#__PURE__*/React.createElement("video", {
      ref: videoRef,
      autoPlay: true,
      playsInline: true,
      muted: true,
      style: { flex: 1, width: "100%", objectFit: "cover", background: "#111" }
    }),
    camError && /*#__PURE__*/React.createElement("div", {
      style: { flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", color: "#fff", padding: 24, textAlign: "center", gap: 14 }
    },
      /*#__PURE__*/React.createElement("div", { style: { fontSize: 14 } }, "⚠️ Live camera unavailable: ", camError),
      /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#bbb" } }, "You can still use your phone's regular camera — the photo just won't be geo-tagged in the picture itself."),
      /*#__PURE__*/React.createElement("button", {
        onClick: () => { discard(); onFallback && onFallback(); },
        style: { background: "#a97b52", border: "none", color: "#fff", padding: "10px 18px", borderRadius: 8, cursor: "pointer", fontWeight: 700 }
      }, "Use Regular Camera Instead")
    ),
    !camError && ready && /*#__PURE__*/React.createElement("div", {
      style: { position: "absolute", left: 0, right: 0, bottom: 108, padding: "10px 16px", background: "linear-gradient(transparent, rgba(0,0,0,0.6))", color: "#fff", fontSize: 11, zIndex: 2 }
    },
      /*#__PURE__*/React.createElement("div", { style: { fontWeight: 700, marginBottom: 3 } },
        geoStatus === "locating" ? "📍 Getting your location…" :
        geoStatus === "denied" ? "📍 Location permission denied — photo will still save without a geotag." :
        geoStatus === "unavailable" ? "📍 Location not supported on this device." :
        (address || "📍 Location found")
      ),
      coords && /*#__PURE__*/React.createElement("div", { style: { color: "#cfc7b8" } },
        `Lat ${coords.lat.toFixed(5)}°  Long ${coords.lon.toFixed(5)}°`
      ),
      /*#__PURE__*/React.createElement("div", { style: { color: "#cfc7b8", marginTop: 2 } }, dtLine(now))
    ),
    !camError && /*#__PURE__*/React.createElement("div", {
      style: { position: "absolute", left: 0, right: 0, bottom: 0, padding: "12px 16px 22px", background: "rgba(0,0,0,0.42)", zIndex: 2 }
    },
      shots.length > 0 && /*#__PURE__*/React.createElement("div", {
        style: { display: "flex", gap: 6, marginBottom: 10, overflowX: "auto" }
      }, shots.map(function (s, i) {
        return /*#__PURE__*/React.createElement("img", {
          key: i, src: s.dataUrl,
          style: { width: 42, height: 42, objectFit: "cover", borderRadius: 6, border: "1px solid rgba(255,255,255,0.5)", flexShrink: 0 }
        });
      })),
      /*#__PURE__*/React.createElement("div", {
        style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }
      },
        /*#__PURE__*/React.createElement("div", { style: { color: "#e7e0d4", fontSize: 11, width: 78 } },
          left > 0 ? shots.length + " taken · " + left + " left" : "Limit reached (4)"),
        /*#__PURE__*/React.createElement("button", {
          onClick: capture,
          disabled: !ready || capturing || left <= 0,
          title: left <= 0 ? "Maximum 4 attachments per movement" : "Take photo",
          style: {
            width: 68, height: 68, borderRadius: 34, background: "#fff",
            border: "4px solid rgba(255,255,255,0.4)",
            cursor: (ready && left > 0) ? "pointer" : "default",
            opacity: (capturing || left <= 0) ? 0.4 : 1
          }
        }),
        /*#__PURE__*/React.createElement("button", {
          onClick: commit,
          style: {
            width: 78, background: "none", border: "1px solid rgba(255,255,255,0.55)",
            color: "#fff", borderRadius: 9, padding: "9px 0", fontSize: 12.5, fontWeight: 700, cursor: "pointer"
          }
        }, shots.length > 0 ? "Done (" + shots.length + ")" : "Cancel")
      )
    )
  );
}

function MovModal({
  products,
  stock,
  user,
  purchaseOrders,
  onClose,
  onDone
}) {
  // Opening Balance is reserved for the Founder as a migration/setup action.
  const TOP_LEVEL_ONLY = ["Opening Balance – WH", "Opening Balance – FBA"];
  const canCreateOpeningBalance = hasCapability(user, "inventory.openingBalance.create");
  const allAllowed = CAN_CREATE_TYPES[user.role] || [];
  const allowedTypes = allAllowed.filter(t => canCreateOpeningBalance || !TOP_LEVEL_ONLY.includes(t));
  const [type, setType] = React.useState(allowedTypes[0] || "");
  const availGroups = TYPE_GROUPS
    .map(g => ({ key: g.key, label: g.label, types: g.types.filter(t => allowedTypes.includes(t)) }))
    .filter(g => g.types.length > 0);
  const groupKeyOf = t => { const g = availGroups.find(x => x.types.includes(t)); return g ? g.key : (availGroups[0] ? availGroups[0].key : ""); };
  const [category, setCategory] = React.useState(groupKeyOf(allowedTypes[0] || ""));
  const activeGroup = availGroups.find(g => g.key === category) || availGroups[0] || { types: [] };
  const [refNo, setRefNo] = React.useState("");
  const [carrier, setCarrier] = React.useState("");
  const [destFC, setDestFC] = React.useState("");
  const [notes, setNotes] = React.useState("");
  // Controlled reason-codes (v3.3): replaces free-text-only "why" for the movement
  // types where it matters most for accountability, so it's analyzable later, not
  // just readable one record at a time. Free-text Notes stays as additional detail.
  const REASON_TYPES = {
    "Damage":            ["Expired", "Broken in transit", "Warehouse mishandling", "Manufacturing defect", "Other"],
    "Returns – Damaged":  ["Customer damaged", "Damaged in transit back", "Quality issue", "Other"],
    "Returns – to WH":    ["Wrong item ordered", "Customer changed mind", "Size/fit issue", "Duplicate order", "Damaged/defective", "Other"],
  };
  const [reasonCode, setReasonCode] = React.useState("");
  // Optional link to an Approved Purchase Order — only shown/sent for Stock In,
  // so received-vs-ordered quantities can be tracked back to the PO (Module B).
  const [purchaseOrderID, setPurchaseOrderID] = React.useState("");
  const openPOs = (purchaseOrders || []).filter(po => po.Status === "Approved");
  // Staff receive only the minimum shipment information needed for the selected
  // movement: remaining plan quantities for Dispatch, or Approved dispatched-
  // not-received quantities for Receipt. The full Amazon module remains hidden.
  const [fbaShipmentOptions, setFbaShipmentOptions] = React.useState(null);
  const [fbaShipmentError, setFbaShipmentError] = React.useState("");
  const [fbaShipmentID, setFbaShipmentID] = React.useState("");
  React.useEffect(() => {
    const linkedFbaMovement = type === "FBA Dispatch" || type === "FBA Receipt";
    if (!linkedFbaMovement) {
      setFbaShipmentID("");
      setFreebieLines([]);
      return;
    }
    if (type !== "FBA Dispatch") setFreebieLines([]);
    const firstSellable = products.find(product => product.ItemType !== "Freebie");
    setLines(rows => rows.map(row => {
      const selected = products.find(product => product.ProductID === row.pid);
      return selected && selected.ItemType === "Freebie"
        ? { ...row, pid: firstSellable?.ProductID || "" }
        : row;
    }));
    let alive = true;
    setFbaShipmentOptions(null);
    setFbaShipmentError("");
    const shipmentRequest = type === "FBA Receipt"
      ? api("getFbaReceiptShipmentOptions")
      : api("getFbaDispatchShipmentOptions");
    shipmentRequest.then(rows => {
      if (alive) setFbaShipmentOptions(Array.isArray(rows) ? rows : []);
    }).catch(e => {
      if (alive) {
        setFbaShipmentOptions([]);
        setFbaShipmentError(e.message);
      }
    });
    return () => { alive = false; };
  }, [type]);
  const selectedFbaShipment = (fbaShipmentOptions || []).find(shipment => shipment.shipmentID === fbaShipmentID) || null;
  const selectedFbaProductIDs = selectedFbaShipment ? new Set(selectedFbaShipment.lines.map(line => line.productID)) : null;
  const selectableMovementProducts = products.filter(product => {
    if ((type === "FBA Dispatch" || type === "FBA Receipt") && selectedFbaProductIDs) {
      return selectedFbaProductIDs.has(product.ProductID);
    }
    return type !== "FBA Dispatch" && type !== "FBA Receipt" ? true : product.ItemType !== "Freebie";
  });
  const freebieProducts = products.filter(product => product.Status === "Active" && product.ItemType === "Freebie");
  const [freebieLines, setFreebieLines] = React.useState([]);
  const [lines, setLines] = React.useState([{
    pid: selectableMovementProducts[0]?.ProductID || "",
    qty: "",
    cost: ""
  }]);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const lastRejectedSubmissionRef = React.useRef(null);
  const [images, setImages] = React.useState([]); // { name, dataUrl, type }
  const [compressing, setCompressing] = React.useState(0); // tracks in-flight image compressions
  const fileInputRef = React.useRef(null);
  const cameraInputRef = React.useRef(null);
  const [showGeoCamera, setShowGeoCamera] = React.useState(false);
  // Slots already claimed, counting files still compressing.
  const atLimit = (images.length + compressing) >= MAX_ATTACH;
  const sd = SRC_DST[type] || {
    src: "",
    dst: ""
  };
  // Compress image to <1MB at best quality using canvas
  function compressToTarget(file, callback) {
    if (!file.type.startsWith("image/")) {
      // PDF — read as-is, no compression
      const r = new FileReader();
      r.onload = e => callback(e.target.result, file.size, file.type);
      r.onerror = () => callback(null, 0, file.type);
      r.readAsDataURL(file);
      return;
    }
    const r = new FileReader();
    r.onload = e => {
      const img = new Image();
      img.onload = () => {
        const MAX_BYTES = 900 * 1024; // target <1MB (900KB to be safe)
        const canvas = document.createElement("canvas");
        // Scale down if wider/taller than 2048px
        let w = img.width, h = img.height;
        const MAX_DIM = 2048;
        if (w > MAX_DIM || h > MAX_DIM) {
          const s = Math.min(MAX_DIM / w, MAX_DIM / h);
          w = Math.round(w * s);
          h = Math.round(h * s);
        }
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        // Start at quality 0.92 and step down until under limit
        let q = 0.92;
        let dataUrl = canvas.toDataURL("image/jpeg", q);
        while (dataUrl.length * 0.75 > MAX_BYTES && q > 0.45) {
          q = Math.round((q - 0.05) * 100) / 100;
          dataUrl = canvas.toDataURL("image/jpeg", q);
        }
        callback(dataUrl, Math.round(dataUrl.length * 0.75), "image/jpeg");
      };
      // A corrupt or unsupported image used to leave `compressing` permanently
      // above zero, which disables Submit for the rest of the session.
      img.onerror = () => callback(null, 0, file.type);
      img.src = e.target.result;
    };
    r.onerror = () => callback(null, 0, file.type);
    r.readAsDataURL(file);
  }
  function handleFiles(files) {
    // 2026-08-06: single choke point for every non-camera route in — Gallery,
    // Document, the regular-camera fallback, drag-and-drop and the "+" tile.
    // Without this the extras were accepted, shown as thumbnails, counted in the
    // notes ("[6 attachment(s): ...]") and then silently discarded by submit()'s
    // .slice(MAX_ATTACH) — the same quiet data loss the geo camera used to have.
    // images.length + compressing = slots already claimed, including files still
    // being compressed from an earlier selection. `room` is decremented
    // synchronously so a multi-file selection is counted correctly.
    var room = MAX_ATTACH - images.length - compressing;
    var skipped = 0, tooBig = 0;
    var accepted = [];
    Array.from(files).forEach(file => {
      if (!file.type.startsWith("image/") && file.type !== "application/pdf") return;
      // PDFs are sent uncompressed (base64 inflates them ~33%), so cap them
      // rather than let a huge invoice stall the submit on warehouse mobile data.
      if (file.type === "application/pdf" && file.size > 2 * 1024 * 1024) { tooBig++; return; }
      if (room <= 0) { skipped++; return; }
      room--;
      accepted.push(file);
    });
    // Compression is async and finishes out of order — a 12 MB photo picked first
    // would otherwise land after a small one picked second. Each result is written
    // into a fixed slot and the batch is appended in one go, so attachments keep
    // the order they were selected in. A file that cannot be read resolves to null
    // and is dropped, rather than leaving `compressing` stuck above zero and the
    // Submit button disabled forever.
    if (accepted.length) {
      var results = new Array(accepted.length);
      var finished = 0;
      setCompressing(n => n + accepted.length); // block submit until all resolve
      accepted.forEach(function (file, i) {
        compressToTarget(file, function (dataUrl, finalBytes, finalType) {
          if (dataUrl) results[i] = { name: file.name, dataUrl: dataUrl, type: finalType, size: (finalBytes / 1024).toFixed(1) + " KB" };
          finished++;
          setCompressing(n => Math.max(0, n - 1));
          if (finished === accepted.length) {
            var usable = results.filter(Boolean);
            if (usable.length) setImages(prev => prev.concat(usable));
            if (usable.length < accepted.length) setErr((accepted.length - usable.length) + " file(s) could not be read and were skipped.");
          }
        });
      });
    }
    var notes = [];
    if (tooBig > 0)  notes.push(tooBig + " PDF(s) over 2 MB — photograph the invoice instead, or compress it");
    if (skipped > 0) notes.push("maximum " + MAX_ATTACH + " attachments — " + skipped + " file(s) not added");
    if (notes.length) setErr(notes.join(". ") + ".");
  }
  function removeImage(i) {
    setImages(imgs => imgs.filter((_, j) => j !== i));
  }
  const addLine = () => setLines(currentLines => {
    const nextProduct = selectableMovementProducts.find(product =>
      !currentLines.some(line => line.pid === product.ProductID)
    ) || selectableMovementProducts[0];
    return [...currentLines, {
      pid: nextProduct?.ProductID || "",
      qty: "",
      cost: ""
    }];
  });
  const remLine = i => setLines(l => l.filter((_, j) => j !== i));
  const setLine = (i, k, v) => setLines(l => l.map((x, j) => j === i ? {
    ...x,
    [k]: v
  } : x));
  const addFreebieLine = () => setFreebieLines(rows => {
    const next = freebieProducts.find(product => !rows.some(row => row.pid === product.ProductID));
    return rows.concat([{
      pid: next?.ProductID || freebieProducts[0]?.ProductID || "",
      qty: ""
    }]);
  });
  const removeFreebieLine = i => setFreebieLines(rows => rows.filter((_, j) => j !== i));
  const setFreebieLine = (i, k, v) => setFreebieLines(rows => rows.map((row, j) => j === i ? {
    ...row,
    [k]: v
  } : row));
  async function submit() {
    if (!type) {
      setErr("Select a movement type.");
      return;
    }
    if (lines.some(l => !l.qty || isNaN(Number(l.qty)) || Number(l.qty) <= 0)) {
      setErr("Every line needs a quantity greater than 0.");
      return;
    }
    if (REASON_TYPES[type] && !reasonCode) {
      setErr("Select a reason.");
      return;
    }
    if ((type === "FBA Dispatch" || type === "FBA Receipt") && !fbaShipmentID) {
      setErr(type === "FBA Receipt"
        ? "Select a dispatched FBA shipment with units still to receive."
        : "Select the open FBA shipment for this dispatch.");
      return;
    }
    if ((type === "FBA Dispatch" || type === "FBA Receipt") && !refNo.trim()) {
      setErr("Enter the Amazon Shipment ID in Reference No.");
      return;
    }
    if ((type === "FBA Dispatch" || type === "FBA Receipt") &&
        (!selectedFbaProductIDs || lines.some(line => !selectedFbaProductIDs.has(line.pid)))) {
      setErr("A product line no longer matches the selected FBA shipment. Re-select the shipment and product lines before submitting.");
      return;
    }
    if (type === "FBA Dispatch" && freebieLines.some(line => !line.pid || !line.qty || isNaN(Number(line.qty)) || Number(line.qty) <= 0 || !Number.isInteger(Number(line.qty)))) {
      setErr("Every manual freebie line needs a product and whole-number quantity greater than 0.");
      return;
    }
    if (type === "FBA Dispatch" && new Set(freebieLines.map(line => line.pid)).size !== freebieLines.length) {
      setErr("Add each freebie product only once; increase its quantity instead of adding a duplicate line.");
      return;
    }
    let submissionSignature = "";
    setBusy(true);
    setErr("");
    try {
      // Build a small thumbnail (≤30KB each) for every attached photo — up to 4 —
      // so the approver can see all of them, not just the first one.
      // 2026-08-06: PDFs used to be accepted by the picker, counted in the
      // notes ("[1 attachment(s): invoice.pdf]") and then dropped here, because
      // this filter only kept data:image. Supplier invoices are usually PDFs, so
      // they now ride through uncompressed while photos still get resized.
      const picked   = images.filter(i => i.dataUrl && (i.dataUrl.startsWith("data:image") || i.dataUrl.startsWith("data:application/pdf"))).slice(0, MAX_ATTACH);
      function makeUpload(dataUrl) {
        return new Promise(resolve => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement("canvas");
            const MAX = 1600;
            let w = img.width, h = img.height;
            if (w > MAX || h > MAX) { const s = Math.min(MAX/w, MAX/h); w=Math.round(w*s); h=Math.round(h*s); }
            canvas.width = w; canvas.height = h;
            canvas.getContext("2d").drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL("image/jpeg", 0.82));
          };
          img.onerror = () => resolve(null);
          img.src = dataUrl;
        });
      }
      // Order-preserving: each attachment is resolved in the order the user added
      // it. Geo-camera frames and PDFs pass through untouched; gallery and native
      // camera photos still get resized, since those arrive at full device size.
      const uploads = (await Promise.all(picked.map(function (f) {
        if (f.dataUrl.startsWith("data:application/pdf")) return f.dataUrl;
        if (f.geo) return f.dataUrl;
        return makeUpload(f.dataUrl);
      }))).filter(Boolean);
      const hasImgs = uploads.length > 0;
      const reasonPrefix = reasonCode ? `Reason: ${reasonCode} | ` : "";
      const finalNotes = reasonPrefix + (notes ? notes + " " : "") + (images.length > 0 ? `[${images.length} attachment(s): ${images.map(i => i.name).join(", ")}]` : "");
      const movPayload = {
        movementType: type,
        sourceLocationID: sd.src,
        destinationLocationID: sd.dst,
        referenceNumber: refNo,
        amazonShipmentID: (type === "FBA Dispatch" || type === "FBA Receipt") ? fbaShipmentID : "",
        carrierTrackingNumber: carrier,
        amazonDestinationFC: (type === "FBA Dispatch" || type === "FBA Receipt") ? destFC : "",
        notes: finalNotes,
        purchaseOrderID: type === "Stock In" ? purchaseOrderID : "",
        attachmentImages: uploads,
        freebieLines: type === "FBA Dispatch" ? freebieLines.map(line => ({
          productID: line.pid,
          quantity: Number(line.qty)
        })) : [],
        lines: lines.map(l => ({
          productID: l.pid,
          quantity: Number(l.qty),
          unitCost: Number(l.cost) || ""
        }))
      };
      submissionSignature = clientPayloadSignature(movPayload);
      if (lastRejectedSubmissionRef.current && lastRejectedSubmissionRef.current.signature === submissionSignature) {
        setErr(lastRejectedSubmissionRef.current.message + " Change the movement details before submitting again.");
        setBusy(false);
        return;
      }
      // Photo attachments can exceed the GET URL-length budget — use POST when present.
      const res = hasImgs
        ? await apiWritePost("createMovement", user.email, movPayload)
        : await apiWrite("createMovement", user.email, movPayload);
      const freebieMessage = res.freebieMovementID ? ` · ${res.freebieMovementID} manual freebies saved as a separate Draft` : "";
      const nextStep = type === "FBA Dispatch" && res.freebieMovementID
        ? (user.canApprove ? " — approve the FBA Dispatch first, then its freebie Draft" : " — a Manager will approve them in that order")
        : (user.canApprove ? " — ready for approval" : " — a Manager will approve it");
      onDone(`✅ ${res.movementID} saved as Draft${freebieMessage}${nextStep}`);
      onClose();
    } catch (e) {
      if (e && e.errorType === "VALIDATION" && submissionSignature) {
        lastRejectedSubmissionRef.current = {
          signature: submissionSignature,
          message: e.message
        };
      }
      setErr(e.message);
    }
    setBusy(false);
  }
  return /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: {
      position: "fixed",
      inset: 0,
      background: "rgba(60,40,20,0.55)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      zIndex: 200,
      padding: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#fefcf9",
      borderRadius: 16,
      padding: 22,
      width: 500,
      maxWidth: "100%",
      border: "1px solid #e0d2bd",
      maxHeight: "90vh",
      overflowY: "auto"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#2c211a",
      fontWeight: 800,
      fontSize: 15
    }
  }, "📋 Record Movement"), /*#__PURE__*/React.createElement("button", {
    onClick: onClose,
    style: {
      background: "none",
      border: "none",
      color: "#a89680",
      fontSize: 22,
      cursor: "pointer"
    }
  }, "×")), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gap: 12
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "Movement Type"), /*#__PURE__*/React.createElement("div", {
    style: { display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }
  }, availGroups.map(g => /*#__PURE__*/React.createElement("button", {
    key: g.key,
    onClick: () => { setCategory(g.key); setType(g.types[0]); },
    style: {
      padding: "6px 10px", borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: "pointer",
      border: "1px solid " + (category === g.key ? "#a97b52" : "#d8dcc8"),
      background: category === g.key ? "#a97b52" : "#fff",
      color: category === g.key ? "#fff" : "#5a6b5b"
    }
  }, g.label))), /*#__PURE__*/React.createElement("div", {
    style: { display: "grid", gap: 6 }
  }, activeGroup.types.map(t => /*#__PURE__*/React.createElement("button", {
    key: t,
    onClick: () => setType(t),
    style: {
      textAlign: "left", padding: "10px 12px", borderRadius: 9, fontSize: 13, cursor: "pointer",
      border: "1px solid " + (type === t ? "#a97b52" : "#d8dcc8"),
      background: type === t ? "#eaf5f5" : "#fff",
      color: "#2c211a", fontWeight: type === t ? 700 : 500
    }
  }, TYPE_LABEL[t] || t)))), type && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#efe4d2",
      borderRadius: 8,
      padding: "8px 12px",
      fontSize: 12,
      display: "flex",
      gap: 8,
      alignItems: "center"
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: "#4a7a4e",
      fontWeight: 600
    }
  }, LOC_LABEL[sd.src] || sd.src), /*#__PURE__*/React.createElement("span", {
    style: {
      color: "#a89680"
    }
  }, "→"), /*#__PURE__*/React.createElement("span", {
    style: {
      color: "#4ade80",
      fontWeight: 600
    }
  }, LOC_LABEL[sd.dst] || sd.dst)), type === "FBA Receipt" && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#edf7ed",
      border: "1px solid #b8d8b8",
      borderRadius: 8,
      padding: "8px 12px",
      marginTop: -2,
      fontSize: 11,
      color: "#37613c"
    }
  }, "This clears the Amazon-located quantity from FBA Transit. It is not displayed as accepted stock or added to Amazon FBA. Amazon FBA remains controlled only by the latest dated Inventory Ledger upload."), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: "1fr 1fr",
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#efe4d2",
      borderRadius: 8,
      padding: "8px 12px"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 11,
      fontWeight: 700,
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginBottom: 2
    }
  }, "Entered By"), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#2c211a",
      fontWeight: 700,
      fontSize: 13
    }
  }, user.name), /*#__PURE__*/React.createElement("div", {
    style: {
      color: ROLE_COLOR[user.role],
      fontSize: 11
    }
  }, user.role)), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, (type === "FBA Dispatch" || type === "FBA Receipt") ? "Amazon Shipment ID / Reference *" : "Reference No."), /*#__PURE__*/React.createElement("input", {
    value: refNo,
    onChange: e => setRefNo(e.target.value),
    readOnly: (type === "FBA Dispatch" || type === "FBA Receipt") && !!(selectedFbaShipment && selectedFbaShipment.amazonReferenceID),
    placeholder: (type === "FBA Dispatch" || type === "FBA Receipt") ? "Exact Amazon Shipment ID" : "Invoice / Order ID",
    style: { ...inp, background: (type === "FBA Dispatch" || type === "FBA Receipt") && selectedFbaShipment && selectedFbaShipment.amazonReferenceID ? "#f5ecdc" : inp.background }
  }))), (type === "FBA Dispatch" || type === "FBA Receipt") && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, type === "FBA Receipt" ? "Dispatched FBA Shipment *" : "Open FBA Shipment *"), /*#__PURE__*/React.createElement("select", {
    value: fbaShipmentID,
    onChange: e => {
      const shipmentID = e.target.value;
      setFbaShipmentID(shipmentID);
      const shipment = (fbaShipmentOptions || []).find(row => row.shipmentID === shipmentID);
      setDestFC(shipment ? shipment.destinationFC : "");
      setRefNo(shipment ? shipment.amazonReferenceID || "" : "");
      if (shipment && shipment.lines && shipment.lines.length) {
        const first = shipment.lines[0];
        const product = products.find(row => row.ProductID === first.productID);
        setLines([{ pid: first.productID, qty: "", cost: product && product.UnitCost ? product.UnitCost : "" }]);
      }
    },
    disabled: fbaShipmentOptions === null,
    style: inp
  }, [/*#__PURE__*/React.createElement("option", { key: "", value: "" }, fbaShipmentOptions === null ? "Loading shipments..." : "Select shipment...")].concat(
    (fbaShipmentOptions || []).map(shipment => /*#__PURE__*/React.createElement("option", { key: shipment.shipmentID, value: shipment.shipmentID }, (shipment.amazonReferenceID || shipment.shipmentID) + " · " + shipment.destinationFC + " · " + shipment.lines.reduce((sum, line) => sum + Number(line.remainingQty || 0), 0) + (type === "FBA Receipt" ? " dispatched units to receive" : " plan units remaining")))
  )), fbaShipmentError && /*#__PURE__*/React.createElement("div", { style: { color: "#b23a2e", fontSize: 11, marginTop: -8, marginBottom: 10 } }, fbaShipmentError), fbaShipmentOptions !== null && fbaShipmentOptions.length === 0 && !fbaShipmentError && /*#__PURE__*/React.createElement("div", { style: { color: "#b23a2e", fontSize: 11, marginTop: -8, marginBottom: 10 } }, type === "FBA Receipt" ? "No Approved dispatched quantity is waiting for receipt." : "No open shipment plan is available. Ask the Warehouse Manager to create one in Amazon FBA first."), selectedFbaShipment && /*#__PURE__*/React.createElement("div", { style: { background: "#f5ecdc", borderRadius: 8, padding: "8px 10px", fontSize: 11, color: "#6f6152", marginTop: -6, marginBottom: 10 } }, selectedFbaShipment.lines.map(line => line.productID + ": " + line.remainingQty + (type === "FBA Receipt" ? " dispatched-not-received" : " plan remaining")).join(" · "))), (type === "FBA Dispatch" || type === "Website – WH Ship" || type === "Website – FBA Ship" || type === "Flipkart Dispatch" || type === "Firstcry Dispatch") && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "Carrier / AWB"), /*#__PURE__*/React.createElement("input", {
    value: carrier,
    onChange: e => setCarrier(e.target.value),
    placeholder: "Delhivery / Blue Dart AWB",
    style: inp
  })), (type === "FBA Dispatch" || type === "FBA Receipt") && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "Destination FC"), /*#__PURE__*/React.createElement("input", {
    value: destFC,
    onChange: e => setDestFC(e.target.value),
    readOnly: type === "FBA Dispatch" || type === "FBA Receipt",
    placeholder: "e.g. HYD3 — check the shipment plan from Pushpa",
    style: { ...inp, background: (type === "FBA Dispatch" || type === "FBA Receipt") ? "#f5ecdc" : inp.background }
  })), type === "FBA Dispatch" && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#fff8e8",
      border: "1px solid #e7c98b",
      borderRadius: 12,
      padding: 12,
      marginBottom: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 5 }
  }, /*#__PURE__*/React.createElement("div", {
    style: { color: "#5b3a1f", fontWeight: 800, fontSize: 13 }
  }, "🎁 Optional Manual Freebies"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: addFreebieLine,
    disabled: freebieProducts.length === 0,
    style: { ...ghost, padding: "3px 9px", fontSize: 11, opacity: freebieProducts.length ? 1 : 0.45 }
  }, "+ Add Freebie")), /*#__PURE__*/React.createElement("div", {
    style: { color: "#7c6752", fontSize: 10, lineHeight: 1.45, marginBottom: freebieLines.length ? 10 : 0 }
  }, "Add only freebies physically packed with this shipment. Leave empty for none. They are saved as a separate Samples draft from Main Warehouse and never enter FBA Transit."), freebieProducts.length === 0 && /*#__PURE__*/React.createElement("div", {
    style: { color: "#b23a2e", fontSize: 10, marginTop: 8 }
  }, "No active Freebie products are configured. Ask the Founder to add the freebie product before recording it."), freebieLines.map((line, i) => {
    const available = stock
      ? stock.filter(row => row.ProductID === line.pid && row.LocationID === "MAIN_WH").reduce((sum, row) => sum + Number(row.Quantity || 0), 0)
      : null;
    return /*#__PURE__*/React.createElement("div", {
      key: i,
      style: { display: "grid", gridTemplateColumns: "minmax(0, 1fr) 78px 34px", gap: 7, alignItems: "end", marginTop: 8 }
    }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
      style: { ...lbl, fontSize: 9 }
    }, "Freebie product"), /*#__PURE__*/React.createElement("select", {
      value: line.pid,
      onChange: e => setFreebieLine(i, "pid", e.target.value),
      style: { ...inp, padding: "8px 9px", fontSize: 11, marginBottom: 0 }
    }, freebieProducts.map(product => /*#__PURE__*/React.createElement("option", {
      key: product.ProductID,
      value: product.ProductID
    }, product.ProductName, product.VariantName ? " (" + product.VariantName + ")" : ""))), /*#__PURE__*/React.createElement("div", {
      style: { color: available === 0 ? "#b23a2e" : "#7c6752", fontSize: 9, marginTop: 3 }
    }, "Available in WH: ", available === null ? "—" : available)), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
      style: { ...lbl, fontSize: 9 }
    }, "Qty"), /*#__PURE__*/React.createElement("input", {
      type: "number",
      min: "1",
      step: "1",
      value: line.qty,
      onChange: e => setFreebieLine(i, "qty", e.target.value),
      placeholder: "0",
      style: { ...inp, padding: "8px 5px", textAlign: "center", fontWeight: 800, marginBottom: 0 }
    })), /*#__PURE__*/React.createElement("button", {
      type: "button",
      onClick: () => removeFreebieLine(i),
      title: "Remove freebie line",
      style: { background: "#fff", border: "1px solid #e7d9c4", borderRadius: 8, height: 35, color: "#b23a2e", cursor: "pointer" }
    }, "✕"));
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 8
    }
  }, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "Product Lines"), /*#__PURE__*/React.createElement("button", {
    onClick: addLine,
    style: {
      ...ghost,
      padding: "3px 10px",
      fontSize: 12
    }
  }, "+ Add Line")), lines.map((line, i) => {
    const sourceTracksStock = STOCK_LOCATIONS.includes(sd.src) && sd.src !== sd.dst;
    const avail = sourceTracksStock && stock
      ? stock.filter(s => s.ProductID === line.pid && s.LocationID === sd.src).reduce((a, s) => a + Number(s.Quantity), 0)
      : null;
    const sourceLabel = LOC_LABEL[sd.src] || sd.src;
    const availColor = avail === 0 ? "#b23a2e" : avail !== null && avail < 50 ? "#bd5d38" : "#bd5d38";
    const availBg = avail === 0 ? "#b23a2e12" : avail !== null && avail < 50 ? "#bd5d3812" : "#bd5d3812";
    return /*#__PURE__*/React.createElement("div", {
      key: i,
      style: {
        background: "#f8f4ef",
        borderRadius: 12,
        padding: 12,
        marginBottom: 10,
        border: "1px solid #e7d9c4"
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        gap: 8,
        alignItems: "center",
        marginBottom: 10
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        flex: 1
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 10,
        fontWeight: 700,
        color: "#a89680",
        textTransform: "uppercase",
        letterSpacing: 0.5,
        marginBottom: 4
      }
    }, "Product"), /*#__PURE__*/React.createElement("select", {
      value: line.pid,
      onChange: e => {
        const newPid = e.target.value;
        const newProd = products.find(p => p.ProductID === newPid);
        setLine(i, "pid", newPid);
        if (newProd && newProd.UnitCost && !line.cost) {
          setLine(i, "cost", newProd.UnitCost);
        }
      },
      style: {
        ...inp,
        fontSize: 13,
        padding: "9px 12px",
        fontWeight: 600,
        background: "#fdf9f1"
      }
    }, selectableMovementProducts.map(p => /*#__PURE__*/React.createElement("option", {
      key: p.ProductID,
      value: p.ProductID
    }, p.ProductName, " (", p.VariantName, ")")))), /*#__PURE__*/React.createElement("button", {
      onClick: () => remLine(i),
      disabled: lines.length === 1,
      style: {
        marginTop: 20,
        background: "#fff",
        border: "1px solid #e7d9c4",
        borderRadius: 8,
        width: 36,
        height: 36,
        color: "#b23a2e",
        cursor: "pointer",
        fontSize: 16,
        flexShrink: 0,
        opacity: lines.length === 1 ? 0.3 : 1,
        display: "flex",
        alignItems: "center",
        justifyContent: "center"
      }
    }, "✕")), /*#__PURE__*/React.createElement("div", {
      style: {
        display: "grid",
        gridTemplateColumns: sourceTracksStock ? "1fr 1fr 1fr" : "1fr 1fr",
        gap: 8
      }
    }, sourceTracksStock && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 10,
        fontWeight: 700,
        color: "#a89680",
        textTransform: "uppercase",
        letterSpacing: 0.5,
        marginBottom: 4
      }
    }, "Available"), /*#__PURE__*/React.createElement("div", {
      style: {
        background: availBg,
        border: `1px solid ${availColor}30`,
        borderRadius: 8,
        padding: "8px 6px",
        textAlign: "center",
        minHeight: 40,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center"
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        fontWeight: 900,
        fontSize: 18,
        color: availColor,
        letterSpacing: -0.5,
        lineHeight: 1
      }
    }, avail !== null ? avail : "—"), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 9,
        color: "#a89680",
        marginTop: 2
      }
    }, sourceLabel))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 10,
        fontWeight: 700,
        color: "#a89680",
        textTransform: "uppercase",
        letterSpacing: 0.5,
        marginBottom: 4
      }
    }, "Qty"), /*#__PURE__*/React.createElement("input", {
      type: "number",
      min: "0",
      value: line.qty,
      onChange: e => setLine(i, "qty", e.target.value),
      style: {
        ...inp,
        textAlign: "center",
        fontWeight: 900,
        fontSize: 20,
        padding: "7px 4px",
        background: "#fdf9f1",
        height: 40
      },
      placeholder: "0"
    })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 10,
        fontWeight: 700,
        color: "#a89680",
        textTransform: "uppercase",
        letterSpacing: 0.5,
        marginBottom: 4
      }
    }, "Cost ₹"), /*#__PURE__*/React.createElement("input", {
      type: "number",
      min: "0",
      value: line.cost,
      onChange: e => setLine(i, "cost", e.target.value),
      style: {
        ...inp,
        textAlign: "center",
        fontSize: 14,
        fontWeight: 700,
        padding: "7px 4px",
        background: "#fdf9f1",
        height: 40
      },
      placeholder: "0"
    }))), avail !== null && avail > 0 && Number(line.qty) > avail && /*#__PURE__*/React.createElement("div", {
      style: {
        marginTop: 8,
        background: "#bd5d3812",
        border: "1px solid #bd5d3830",
        borderRadius: 6,
        padding: "5px 10px",
        fontSize: 11,
        color: "#bd5d38",
        fontWeight: 600
      }
    }, "⚠️ Qty ", line.qty, " exceeds available at ", sourceLabel, " (", avail, " units)"), avail === 0 && Number(line.qty) > 0 && /*#__PURE__*/React.createElement("div", {
      style: {
        marginTop: 8,
        background: "#b23a2e12",
        border: "1px solid #b23a2e30",
        borderRadius: 6,
        padding: "5px 10px",
        fontSize: 11,
        color: "#b23a2e",
        fontWeight: 600
      }
    }, "🚫 No stock available at ", sourceLabel));
  })), REASON_TYPES[type] && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "Reason *"), /*#__PURE__*/React.createElement("select", {
    value: reasonCode,
    onChange: e => setReasonCode(e.target.value),
    style: inp
  }, [/*#__PURE__*/React.createElement("option", { key: "", value: "" }, "Select a reason...")].concat(
    REASON_TYPES[type].map(r => /*#__PURE__*/React.createElement("option", { key: r, value: r }, r))
  ))), type === "Stock In" && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "Link to Purchase Order (optional)"), /*#__PURE__*/React.createElement("select", {
    value: purchaseOrderID,
    onChange: e => setPurchaseOrderID(e.target.value),
    style: inp
  }, [/*#__PURE__*/React.createElement("option", { key: "", value: "" }, "— No linked PO —")].concat(
    openPOs.map(po => /*#__PURE__*/React.createElement("option", { key: po.POID, value: po.POID }, po.POID + " · ₹" + (Math.round(parseFloat(po.GrandTotal) || 0)).toLocaleString("en-IN")))
  ))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "Notes"), /*#__PURE__*/React.createElement("input", {
    value: notes,
    onChange: e => setNotes(e.target.value),
    placeholder: "Optional notes...",
    style: inp
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "📎 Attachments (Invoice / Label / Photos)"), /*#__PURE__*/React.createElement("input", {
    ref: fileInputRef,
    type: "file",
    accept: "image/*,application/pdf",
    multiple: true,
    style: {
      display: "none"
    },
    onChange: e => handleFiles(e.target.files)
  }), /*#__PURE__*/React.createElement("input", {
    ref: cameraInputRef,
    type: "file",
    accept: "image/*",
    capture: "environment",
    style: {
      display: "none"
    },
    onChange: e => handleFiles(e.target.files)
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: "repeat(3,1fr)",
      gap: 8,
      marginBottom: 10
    }
  }, [{
    icon: "📷",
    label: "Camera",
    ref: cameraInputRef,
    color: "#bd5d38",
    sub: "Take photo",
    action: "geocam"
  }, {
    icon: "🖼️",
    label: "Gallery",
    ref: fileInputRef,
    color: "#a97b52",
    sub: "From phone/PC"
  }, {
    icon: "📄",
    label: "Document",
    ref: fileInputRef,
    color: "#bd5d38",
    sub: "Invoice / PDF"
  }].map(btn => /*#__PURE__*/React.createElement("button", {
    key: btn.label,
    onClick: () => btn.action === "geocam" ? setShowGeoCamera(true) : (btn.ref.current && btn.ref.current.click()),
    type: "button",
    disabled: atLimit,
    title: atLimit ? "Maximum " + MAX_ATTACH + " attachments per movement" : "",
    style: {
      background: btn.color + "12",
      border: `1px solid ${btn.color}30`,
      borderRadius: 10,
      padding: "10px 6px",
      opacity: atLimit ? 0.45 : 1,
      cursor: atLimit ? "not-allowed" : "pointer",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: 4
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 22
    }
  }, btn.icon), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      fontWeight: 700,
      color: btn.color
    }
  }, btn.label), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 10,
      color: "#a89680"
    }
  }, btn.sub)))), /*#__PURE__*/React.createElement("div", {
    onDragOver: e => {
      e.preventDefault();
      e.currentTarget.style.borderColor = "#bd5d38";
    },
    onDragLeave: e => {
      e.currentTarget.style.borderColor = "#e0d2bd";
    },
    onDrop: e => {
      e.preventDefault();
      e.currentTarget.style.borderColor = "#e0d2bd";
      handleFiles(e.dataTransfer.files);
    },
    onClick: () => fileInputRef.current && fileInputRef.current.click(),
    style: {
      border: "2px dashed #e0d2bd",
      borderRadius: 10,
      padding: "14px",
      textAlign: "center",
      cursor: "pointer",
      transition: "border-color 0.2s",
      marginBottom: images.length > 0 ? 10 : 0
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: "#a89680"
    }
  }, "or drag & drop files here")), images.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: "repeat(auto-fill,minmax(90px,1fr))",
      gap: 8
    }
  }, images.map((img, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      position: "relative",
      borderRadius: 8,
      overflow: "hidden",
      border: "1px solid #e0d2bd",
      background: "#faf8f4"
    }
  }, img.type.startsWith("image/") ? /*#__PURE__*/React.createElement("img", {
    src: img.dataUrl,
    alt: img.name,
    style: {
      width: "100%",
      height: 80,
      objectFit: "cover",
      display: "block"
    }
  }) : /*#__PURE__*/React.createElement("div", {
    style: {
      width: "100%",
      height: 80,
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      background: "#f0ebe2"
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 24
    }
  }, "📄"), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 9,
      color: "#a89680",
      marginTop: 2,
      padding: "0 4px",
      textAlign: "center",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      maxWidth: "100%"
    }
  }, img.name)), /*#__PURE__*/React.createElement("div", {
    style: {
      position: "absolute",
      bottom: 0,
      left: 0,
      right: 0,
      background: "rgba(60,40,20,0.7)",
      padding: "2px 4px",
      fontSize: 9,
      color: "#fff",
      textAlign: "center"
    }
  }, img.size), /*#__PURE__*/React.createElement("button", {
    onClick: () => removeImage(i),
    type: "button",
    style: {
      position: "absolute",
      top: 3,
      right: 3,
      background: "rgba(220,38,38,0.85)",
      border: "none",
      borderRadius: "50%",
      width: 18,
      height: 18,
      color: "#fff",
      cursor: "pointer",
      fontSize: 11,
      lineHeight: "18px",
      textAlign: "center",
      padding: 0
    }
  }, "×"))), /*#__PURE__*/React.createElement("button", {
    onClick: () => fileInputRef.current && fileInputRef.current.click(),
    type: "button",
    disabled: atLimit,
    style: {
      height: 80,
      borderRadius: 8,
      opacity: atLimit ? 0.4 : 1,
      border: "2px dashed #e0d2bd",
      background: "transparent",
      color: "#a89680",
      fontSize: 22,
      cursor: "pointer"
    }
  }, "+")), images.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 6,
      fontSize: 11,
      color: "#a89680"
    }
  }, images.length, " of ", MAX_ATTACH, " attached", atLimit ? " · limit reached" : "", " · names are saved in the movement notes")), err && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#ef444420",
      border: "1px solid #ef444460",
      borderRadius: 8,
      padding: "10px 13px",
      color: "#fca5a5",
      fontSize: 13
    }
  }, "❌ ", err)), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 10,
      marginTop: 18
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: onClose,
    style: {
      ...ghost,
      flex: 1
    }
  }, "Cancel"), /*#__PURE__*/React.createElement("button", {
    onClick: submit,
    disabled: busy || compressing > 0,
    style: {
      ...btnS(),
      flex: 2,
      opacity: busy || compressing > 0 ? 0.7 : 1
    }
  }, busy ? "Saving…" : compressing > 0 ? "Processing image…" : "Record Movement")))), showGeoCamera && /*#__PURE__*/React.createElement(GeoCameraModal, {
    onClose: () => setShowGeoCamera(false),
    onDone: imgs => { setImages(prev => prev.concat(imgs)); setShowGeoCamera(false); },
    remaining: Math.max(0, MAX_ATTACH - images.length - compressing),
    onFallback: () => { cameraInputRef.current && cameraInputRef.current.click(); }
  }));
}

// ─────────────────────────────────────────────────────────────
//  MOVEMENTS LIST MODAL
// ─────────────────────────────────────────────────────────────
function MovListModal({
  user,
  onClose,
  onApproveSuccess,
  staffDB,
  products,
  supportTickets
}) {
  const [movs, setMovs] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(null);
  const [msg, setMsg] = React.useState("");
  const [pageLimit, setPageLimit] = React.useState(10);
  const [hasMore, setHasMore] = React.useState(false);
  const [reverseModal, setReverseModal] = React.useState(null); // movementID to reverse
  const [reverseReason, setReverseReason] = React.useState("");
  const [reverseBusy, setReverseBusy] = React.useState(false);
  const [viewImg, setViewImg] = React.useState(null); // authenticated in-memory file payload
  const [productFilter, setProductFilter] = React.useState(""); // ProductID or "" for all
  const load = React.useCallback(async lim => {
    setLoading(true);
    try {
      const all = await api("getMovements", {
        includeLines: "true",
        limit: String(lim || pageLimit)
      });
      const filtered = user.canViewAll ? all : all.filter(m => m.EnteredByEmail === user.email);
      setMovs(filtered);
      setHasMore(filtered.length >= (lim || pageLimit));
    } catch (e) {
      setMsg("❌ " + e.message);
    }
    setLoading(false);
  }, [user, pageLimit]);
  React.useEffect(() => {
    load(pageLimit);
  }, [load, pageLimit]);
  async function approve(movID) {
    if (!user.canApprove) {
      setMsg("❌ Your role cannot approve movements.");
      return;
    }
    setBusy(movID);
    try {
      await apiWrite("approveMovement", user.email, {
        movementID: movID
      });
      setMsg("✅ Approved " + movID);
      load();
      if (onApproveSuccess) onApproveSuccess();
    } catch (e) {
      setMsg("❌ " + e.message);
    }
    setBusy(null);
  }
  async function reverse(movID, reason) {
    if (!user.canReverse) { setMsg("❌ Your role cannot reverse movements."); return; }
    if (!reason.trim()) { setMsg("❌ Please enter a reason for the reversal."); return; }
    setReverseBusy(true);
    try {
      const res = await apiWrite("reverseMovement", user.email, { movementID: movID, reason: reason.trim() });
      setMsg("✅ Reversed " + movID + " → " + res.reversalMovementID);
      setReverseModal(null);
      setReverseReason("");
      load();
      if (onApproveSuccess) onApproveSuccess();
    } catch (e) {
      setMsg("❌ " + e.message);
    }
    setReverseBusy(false);
  }
  const displayMovs = productFilter ? movs.filter(m => m.lines && m.lines.some(l => l.ProductID === productFilter)) : movs;
  const lightbox = /*#__PURE__*/React.createElement(FileLightbox, { file: viewImg, onClose: () => setViewImg(null) });
  return /*#__PURE__*/React.createElement(React.Fragment, null, lightbox, /*#__PURE__*/React.createElement("div", {
    style: {
      position: "fixed",
      inset: 0,
      background: "rgba(60,40,20,0.55)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      zIndex: 200,
      padding: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#fefcf9",
      borderRadius: 16,
      width: 660,
      maxWidth: "100%",
      maxHeight: "90vh",
      display: "flex",
      flexDirection: "column",
      border: "1px solid #e0d2bd"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: "14px 18px",
      borderBottom: "1px solid #e7d9c4",
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 10,
      flexWrap: "wrap"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#2c211a",
      fontWeight: 800,
      fontSize: 15
    }
  }, "📋 ", user.canViewAll ? "All Movements" : "My Movements"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8,
      alignItems: "center",
      flexWrap: "wrap"
    }
  }, /*#__PURE__*/React.createElement("select", {
    value: productFilter,
    onChange: e => setProductFilter(e.target.value),
    style: { borderRadius: 7, border: "1px solid #e0d2bd", padding: "6px 8px", fontSize: 12, color: "#2c211a", background: "#faf6f0", maxWidth: 150 }
  }, /*#__PURE__*/React.createElement("option", { value: "" }, "All products"), (products || []).map(p => /*#__PURE__*/React.createElement("option", { key: p.ProductID, value: p.ProductID }, p.ProductName))), /*#__PURE__*/React.createElement("button", {
    onClick: load,
    style: {
      ...ghost,
      padding: "6px 11px"
    }
  }, "⟳"), /*#__PURE__*/React.createElement("button", {
    onClick: onClose,
    style: {
      background: "none",
      border: "none",
      color: "#a89680",
      fontSize: 22,
      cursor: "pointer"
    }
  }, "×"))), msg && /*#__PURE__*/React.createElement("div", {
    style: {
      padding: "9px 18px",
      background: msg.startsWith("❌") ? "#ef444420" : "#5f7a4f20",
      color: msg.startsWith("❌") ? "#fca5a5" : "#4ade80",
      fontSize: 13,
      borderBottom: "1px solid #e7d9c4"
    }
  }, msg), /*#__PURE__*/React.createElement("div", {
    style: {
      overflowY: "auto",
      flex: 1
    }
  }, loading ? /*#__PURE__*/React.createElement("div", {
    style: {
      padding: 40,
      textAlign: "center",
      color: "#a89680"
    }
  }, "Loading…") : displayMovs.length === 0 ? /*#__PURE__*/React.createElement("div", {
    style: {
      padding: 40,
      textAlign: "center",
      color: "#a89680"
    }
  }, "No movements found.") : displayMovs.map(m => /*#__PURE__*/React.createElement("div", {
    key: m.MovementID,
    style: {
      borderBottom: "1px solid #e7d9c4",
      padding: "13px 18px"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "flex-start",
      gap: 10,
      flexWrap: "wrap"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      flex: 1,
      minWidth: 200
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 7,
      alignItems: "center",
      marginBottom: 4,
      flexWrap: "wrap"
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: "#2c211a",
      fontWeight: 700,
      fontSize: 13
    }
  }, m.MovementID), /*#__PURE__*/React.createElement("span", {
    style: {
      background: SC2[m.Status] + "20",
      color: SC2[m.Status],
      border: `1px solid ${SC2[m.Status]}40`,
      borderRadius: 5,
      padding: "1px 7px",
      fontSize: 11,
      fontWeight: 700
    }
  }, m.Status), /*#__PURE__*/React.createElement("span", {
    style: {
      color: "#a89680",
      fontSize: 12
    }
  }, TYPE_LABEL[m.MovementType] || m.MovementType)), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 12,
      marginBottom: 4
    }
  }, LOC_LABEL[m.SourceLocationID] || m.SourceLocationID, " → ", LOC_LABEL[m.DestinationLocationID] || m.DestinationLocationID, m.ReferenceNumber ? " · " + m.ReferenceNumber : "", " · by " + (m.EnteredByEmail || "").split("@")[0] + (m.MovementDateTime ? " · " + String(m.MovementDateTime).slice(0, 16).replace("T", " ") : "")), m.lines && m.lines.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 5,
      flexWrap: "wrap"
    }
  }, m.lines.map(l => /*#__PURE__*/React.createElement("span", {
    key: l.MovementLineID,
    style: {
      background: "#efe4d2",
      borderRadius: 5,
      padding: "2px 7px",
      fontSize: 11,
      color: "#6f6152"
    }
  }, (products || []).find(p => p.ProductID === l.ProductID)?.ProductName || l.ProductID, " × ", l.Quantity)))),
  (function(){
    var linkedTicket = (supportTickets || []).find(function(t){ return t.LinkedMovementID === m.MovementID; });
    return linkedTicket && /*#__PURE__*/React.createElement("div", {
      style: { marginTop: 4, fontSize: 11, fontWeight: 700, color: TICKET_STATUS_COLOR[linkedTicket.Status] || "#a89680" }
    }, "🎫 " + linkedTicket.TicketID + " · " + linkedTicket.CustomerName + " (" + linkedTicket.Status + ")");
  })(),
  parseAttachments(m.DocumentFile).map((attachment, i) => /*#__PURE__*/React.createElement(ProtectedAttachment, {
    key: attachment.key || i, attachment: attachment, movementID: m.MovementID, size: 64, onOpen: setViewImg
  })),
  m.Notes && m.Notes.includes("attachment(s)") && parseAttachments(m.DocumentFile).length === 0 && /*#__PURE__*/React.createElement("span", {
    style: { fontSize: 10, color: "#bd5d38", fontWeight: 600, marginTop: 4 }
  }, "📄 PDF"),
  m.Status === "Draft" && user.canApprove && /*#__PURE__*/React.createElement("button", {
    onClick: () => approve(m.MovementID),
    disabled: busy === m.MovementID,
    style: {
      ...btnS("#5f7a4f"),
      padding: "6px 13px",
      fontSize: 12,
      opacity: busy === m.MovementID ? 0.6 : 1
    }
  }, busy === m.MovementID ? "…" : "Approve"), m.Status === "Draft" && !user.canApprove && /*#__PURE__*/React.createElement("span", {
    style: {
      color: "#a89680",
      fontSize: 11
    }
  }, "Awaiting approval"),
  m.Status === "Approved" && user.canReverse && /*#__PURE__*/React.createElement("button", {
    onClick: () => { setReverseModal(m.MovementID); setReverseReason(""); setMsg(""); },
    style: {
      background: "none",
      border: "1px solid #bd5d38",
      color: "#bd5d38",
      borderRadius: 7,
      padding: "5px 11px",
      fontSize: 11,
      cursor: "pointer",
      fontWeight: 600
    }
  }, "↩ Reverse"))))), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: "12px 18px",
      borderTop: "1px solid #e7d9c4",
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      background: "#faf6f0"
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: "#a89680"
    }
  }, "Showing ", displayMovs.length, productFilter ? " filtered" : " latest", " movements"), hasMore && /*#__PURE__*/React.createElement("button", {
    onClick: () => {
      const newLimit = pageLimit + 10;
      setPageLimit(newLimit);
      load(newLimit);
    },
    style: {
      background: "transparent",
      border: "1px solid #e0d2bd",
      borderRadius: 7,
      padding: "5px 14px",
      fontSize: 12,
      color: "#bd5d38",
      fontWeight: 700,
      cursor: "pointer"
    }
  }, "Load 10 more ↓"), !hasMore && movs.length > 0 && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      color: "#c8b9a3"
    }
  }, "All movements loaded")),
  reverseModal && React.createElement("div", {
    style: { position:"fixed", inset:0, background:"rgba(60,40,20,0.6)", display:"flex", alignItems:"center", justifyContent:"center", zIndex:300, padding:16 }
  }, React.createElement("div", {
    style: { background:"#fefcf9", borderRadius:16, padding:28, width:400, maxWidth:"100%", border:"1px solid #e0d2bd" }
  },
    React.createElement("div", { style:{ fontWeight:800, fontSize:16, color:"#bd5d38", marginBottom:6 } }, "↩ Reverse Movement"),
    React.createElement("div", { style:{ fontSize:13, color:"#6f6152", marginBottom:16 } },
      "You are about to reverse ", React.createElement("strong", null, reverseModal),
      ". This creates an equal and opposite approved movement, restoring the original stock. This action cannot be undone."
    ),
    React.createElement("div", { style:{ fontSize:12, fontWeight:700, color:"#2c211a", marginBottom:6 } }, "Reason for reversal *"),
    React.createElement("textarea", {
      value: reverseReason,
      onChange: e => setReverseReason(e.target.value),
      placeholder: "e.g. Entered wrong product, wrong quantity, duplicate entry...",
      rows: 3,
      style: { width:"100%", borderRadius:8, border:"1px solid #e0d2bd", padding:"9px 12px", fontSize:13, fontFamily:"inherit", resize:"vertical", background:"#faf8f4", color:"#2c211a" }
    }),
    React.createElement("div", { style:{ display:"flex", gap:10, marginTop:16, justifyContent:"flex-end" } },
      React.createElement("button", {
        onClick: () => { setReverseModal(null); setReverseReason(""); },
        style: { ...ghost, padding:"9px 18px" }
      }, "Cancel"),
      React.createElement("button", {
        onClick: () => reverse(reverseModal, reverseReason),
        disabled: reverseBusy || !reverseReason.trim(),
        style: { background: reverseBusy || !reverseReason.trim() ? "#ccc" : "#bd5d38", color:"#fff", border:"none", borderRadius:9, padding:"9px 20px", fontWeight:700, cursor: reverseBusy || !reverseReason.trim() ? "not-allowed" : "pointer", fontSize:13 }
      }, reverseBusy ? "Reversing…" : "Confirm Reversal")
    )
  )))));
}

// ─────────────────────────────────────────────────────────────
//  STOCK COUNT / CYCLE COUNT MODAL
// ─────────────────────────────────────────────────────────────
const FBA_VARIANCE_REASON_FE = "FBA Report Variance Review";
const FBA_VARIANCE_CLASSIFICATIONS_FE = [{
  value: "sale_timing",
  label: "Sale timing",
  help: "Amazon shipped units before the ERP movement history caught up."
}, {
  value: "receipt",
  label: "Receipt",
  help: "Amazon received units that still need shipment or receipt evidence."
}, {
  value: "damage",
  label: "Damage or loss",
  help: "Amazon reported damaged, lost or otherwise unavailable inventory."
}, {
  value: "removal",
  label: "Removal order",
  help: "Units are being removed or returned from Amazon."
}, {
  value: "unexplained",
  label: "Unexplained",
  help: "The difference needs more evidence before any stock correction."
}];
const FBA_VARIANCE_RESOLUTIONS_FE = [{
  value: "evidence_confirmed",
  label: "Evidence confirmed",
  help: "Close this evidence row because the reviewed external or operational evidence explains the difference."
}, {
  value: "superseded",
  label: "Superseded by later evidence",
  help: "Close this older row because a later identified report or evidence record replaces it."
}];

function isFbaVarianceCount(count) {
  if (!count) return false;
  return count.Reason === FBA_VARIANCE_REASON_FE || count.Reason === "FBA Ledger Reconcile" || /^FBA report\s+\d{4}-\d{2}-\d{2}\b/.test(String(count.Notes || ""));
}

function parseFbaVarianceReview(notes) {
  var match = String(notes || "").match(/\|\s*FBA_REVIEW:(\{.*\})(?=\s*\|\s*FBA_RESOLUTION:|\s*$)/);
  if (!match) return null;
  try { return JSON.parse(match[1]); } catch (e) { return null; }
}

function parseFbaVarianceResolution(notes) {
  var match = String(notes || "").match(/\|\s*FBA_RESOLUTION:(\{.*\})\s*$/);
  if (!match) return null;
  try { return JSON.parse(match[1]); } catch (e) { return null; }
}

function fbaVarianceBatch(count) {
  var notes = String(count && count.Notes || "");
  var current = notes.match(/^FBA report\s+(\d{4}-\d{2}-\d{2})\s+\|\s+import:([A-Za-z0-9_-]+)/);
  if (current) return { key: current[1] + "|" + current[2], reportDate: current[1] };
  var legacy = notes.match(/^FBA Ledger\s+(\S+)/);
  if (legacy) return { key: "legacy|" + legacy[1], reportDate: legacy[1] };
  return null;
}

function FbaVarianceReviewModal({ count, products, user, onClose, onDone }) {
  const product = (products || []).find(p => p.ProductID === count.ProductID);
  const existing = parseFbaVarianceReview(count.Notes) || {};
  const [classification, setClassification] = React.useState(existing.classification || "");
  const [reviewNote, setReviewNote] = React.useState(existing.reviewNote || "");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const selected = FBA_VARIANCE_CLASSIFICATIONS_FE.find(x => x.value === classification);
  const diff = Number(count.Difference) || 0;

  async function submit() {
    if (!classification) { setErr("Choose why this Amazon difference occurred."); return; }
    if (reviewNote.trim().length < 3) { setErr("Add a short evidence note or reference."); return; }
    setBusy(true);
    setErr("");
    try {
      const result = await apiWrite("reviewFbaVariance", user.email, {
        countID: count.CountID,
        classification: classification,
        reviewNote: reviewNote.trim()
      });
      onDone("✅ " + count.CountID + " classified as " + result.classificationLabel + ". Stock was not changed.");
      onClose();
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  }

  return /*#__PURE__*/React.createElement("div", {
    style: { position: "fixed", inset: 0, background: "rgba(60,40,20,0.55)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 320, padding: 16 }
  }, /*#__PURE__*/React.createElement("div", {
    style: { background: "#fefcf9", borderRadius: 16, padding: 22, width: 520, maxWidth: "100%", border: "1px solid #e0d2bd", maxHeight: "90vh", overflowY: "auto" }
  }, /*#__PURE__*/React.createElement("div", {
    style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }
  }, /*#__PURE__*/React.createElement("div", { style: { fontWeight: 800, fontSize: 16, color: "#2c211a" } }, "Review FBA Variance"), /*#__PURE__*/React.createElement("button", {
    onClick: onClose, disabled: busy, style: { background: "none", border: "none", color: "#a89680", fontSize: 22, cursor: "pointer" }
  }, "×")), /*#__PURE__*/React.createElement("div", {
    style: { background: "#f5ecdc", border: "1px solid #e7d9c4", borderRadius: 12, padding: 13, marginBottom: 14 }
  }, /*#__PURE__*/React.createElement("div", { style: { fontWeight: 700, color: "#2c211a", marginBottom: 4 } }, count.CountID, " · ", product ? product.ProductName : count.ProductID), /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#6f6152" } }, "ERP ", count.SystemQty, " · Amazon report ", count.PhysicalQty, " · Difference ", diff > 0 ? "+" + diff : diff)), /*#__PURE__*/React.createElement("div", {
    style: { background: "#f4e7c8", border: "1px solid #e8d09a", borderRadius: 10, padding: "10px 12px", marginBottom: 14, fontSize: 12, color: "#6b5326", lineHeight: 1.5 }
  }, "Classification records the reason only. It does not approve a count or change FBA stock."), /*#__PURE__*/React.createElement("label", { style: lbl }, "Classification *"), /*#__PURE__*/React.createElement("select", {
    value: classification, onChange: e => setClassification(e.target.value), style: inp
  }, /*#__PURE__*/React.createElement("option", { value: "" }, "Select a reason…"), FBA_VARIANCE_CLASSIFICATIONS_FE.map(x => /*#__PURE__*/React.createElement("option", { key: x.value, value: x.value }, x.label))), selected && /*#__PURE__*/React.createElement("div", {
    style: { color: "#6f6152", fontSize: 11.5, margin: "6px 0 12px", lineHeight: 1.45 }
  }, selected.help), /*#__PURE__*/React.createElement("label", { style: lbl }, "Evidence note or reference *"), /*#__PURE__*/React.createElement("textarea", {
    value: reviewNote, onChange: e => setReviewNote(e.target.value), maxLength: 500, rows: 4,
    placeholder: "Example: Amazon removal order ID, shipment ID, case reference or what was checked",
    style: { ...inp, resize: "vertical", lineHeight: 1.45 }
  }), /*#__PURE__*/React.createElement("div", { style: { fontSize: 10.5, color: "#a89680", textAlign: "right", marginTop: 3 } }, reviewNote.length, "/500"), err && /*#__PURE__*/React.createElement("div", {
    style: { background: "#f3dcd5", border: "1px solid #e3b7ad", borderRadius: 10, padding: "9px 11px", color: "#b23a2e", fontSize: 12, marginTop: 10 }
  }, err), /*#__PURE__*/React.createElement("div", {
    style: { display: "grid", gridTemplateColumns: "1fr 2fr", gap: 10, marginTop: 16 }
  }, /*#__PURE__*/React.createElement("button", { onClick: onClose, disabled: busy, style: { ...ghost, padding: 11 } }, "Cancel"), /*#__PURE__*/React.createElement("button", { onClick: submit, disabled: busy, style: { ...btnS("#2a201a"), padding: 11, cursor: busy ? "wait" : "pointer", opacity: busy ? 0.7 : 1 } }, busy ? "Saving…" : existing.classification ? "Update Review" : "Save Review"))));
}

function FbaVarianceResolutionModal({ count, products, user, onClose, onDone }) {
  const product = (products || []).find(p => p.ProductID === count.ProductID);
  const review = parseFbaVarianceReview(count.Notes) || {};
  const [resolution, setResolution] = React.useState("evidence_confirmed");
  const [evidenceReference, setEvidenceReference] = React.useState("");
  const [resolutionNote, setResolutionNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const selected = FBA_VARIANCE_RESOLUTIONS_FE.find(x => x.value === resolution);
  const diff = Number(count.Difference) || 0;

  async function submit() {
    if (!resolution) { setErr("Choose how this evidence row should be closed."); return; }
    if (evidenceReference.trim().length < 3) { setErr("Add the shipment, report, case, removal, movement or later-count reference."); return; }
    if (resolutionNote.trim().length < 3) { setErr("Add a short checker note explaining the evidence."); return; }
    setBusy(true);
    setErr("");
    try {
      const result = await apiWrite("resolveFbaVariance", user.email, {
        countID: count.CountID,
        resolution: resolution,
        evidenceReference: evidenceReference.trim(),
        resolutionNote: resolutionNote.trim(),
        reviewedAt: review.reviewedAt,
        reviewClassification: review.classification,
        reviewNote: review.reviewNote
      });
      onDone("✅ " + count.CountID + " " + result.status.toLowerCase() + ". Stock was not changed.");
      onClose();
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  }

  return /*#__PURE__*/React.createElement("div", {
    style: { position: "fixed", inset: 0, background: "rgba(60,40,20,0.55)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 321, padding: 16 }
  }, /*#__PURE__*/React.createElement("div", {
    style: { background: "#fefcf9", borderRadius: 16, padding: 22, width: 540, maxWidth: "100%", border: "1px solid #e0d2bd", maxHeight: "90vh", overflowY: "auto" }
  }, /*#__PURE__*/React.createElement("div", {
    style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }
  }, /*#__PURE__*/React.createElement("div", { style: { fontWeight: 800, fontSize: 16, color: "#2c211a" } }, "Resolve FBA Variance Evidence"), /*#__PURE__*/React.createElement("button", {
    onClick: onClose, disabled: busy, style: { background: "none", border: "none", color: "#a89680", fontSize: 22, cursor: "pointer" }
  }, "×")), /*#__PURE__*/React.createElement("div", {
    style: { background: "#f5ecdc", border: "1px solid #e7d9c4", borderRadius: 12, padding: 13, marginBottom: 12 }
  }, /*#__PURE__*/React.createElement("div", { style: { fontWeight: 700, color: "#2c211a", marginBottom: 4 } }, count.CountID, " · ", product ? product.ProductName : count.ProductID), /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#6f6152" } }, "ERP ", count.SystemQty, " · Amazon report ", count.PhysicalQty, " · Difference ", diff > 0 ? "+" + diff : diff), /*#__PURE__*/React.createElement("div", { style: { fontSize: 11.5, color: "#6b5326", marginTop: 7, lineHeight: 1.45 } }, "Maker review: ", review.classificationLabel || review.classification, " · ", review.reviewNote)), /*#__PURE__*/React.createElement("div", {
    style: { background: "#e9f4e7", border: "1px solid #b9d8b5", borderRadius: 10, padding: "10px 12px", marginBottom: 14, fontSize: 12, color: "#355c3a", lineHeight: 1.5 }
  }, "Checker resolution closes or supersedes this evidence row only. It never changes stock or creates an adjustment movement."), /*#__PURE__*/React.createElement("label", { style: lbl }, "Resolution *"), /*#__PURE__*/React.createElement("select", {
    value: resolution, onChange: e => setResolution(e.target.value), style: inp
  }, FBA_VARIANCE_RESOLUTIONS_FE.map(x => /*#__PURE__*/React.createElement("option", { key: x.value, value: x.value }, x.label))), selected && /*#__PURE__*/React.createElement("div", {
    style: { color: "#6f6152", fontSize: 11.5, margin: "6px 0 12px", lineHeight: 1.45 }
  }, selected.help), /*#__PURE__*/React.createElement("label", { style: lbl }, "Evidence reference *"), /*#__PURE__*/React.createElement("input", {
    value: evidenceReference, onChange: e => setEvidenceReference(e.target.value), maxLength: 160,
    placeholder: "Shipment, report/import, case, removal, movement or later count ID", style: inp
  }), /*#__PURE__*/React.createElement("label", { style: { ...lbl, marginTop: 12 } }, "Checker note *"), /*#__PURE__*/React.createElement("textarea", {
    value: resolutionNote, onChange: e => setResolutionNote(e.target.value), maxLength: 500, rows: 4,
    placeholder: "Explain what evidence was checked and why this row can close without a stock change",
    style: { ...inp, resize: "vertical", lineHeight: 1.45 }
  }), err && /*#__PURE__*/React.createElement("div", {
    style: { background: "#f3dcd5", border: "1px solid #e3b7ad", borderRadius: 10, padding: "9px 11px", color: "#b23a2e", fontSize: 12, marginTop: 10 }
  }, err), /*#__PURE__*/React.createElement("div", {
    style: { display: "grid", gridTemplateColumns: "1fr 2fr", gap: 10, marginTop: 16 }
  }, /*#__PURE__*/React.createElement("button", { onClick: onClose, disabled: busy, style: { ...ghost, padding: 11 } }, "Cancel"), /*#__PURE__*/React.createElement("button", { onClick: submit, disabled: busy, style: { ...btnS("#4a7c59"), padding: 11, cursor: busy ? "wait" : "pointer", opacity: busy ? 0.7 : 1 } }, busy ? "Resolving…" : "Confirm Checker Resolution"))));
}

function StockCountModal({
  products,
  stock,
  user,
  onClose,
  onDone
}) {
  const [pid, setPid] = React.useState(products[0]?.ProductID || "");
  const [locID, setLocID] = React.useState("MAIN_WH");
  const [physical, setPhysical] = React.useState("");
  const [reason, setReason] = React.useState("Cycle Count");
  const [notes, setNotes] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const REASONS = ["Cycle Count", "Annual Stock Take", "Damaged Recount", "Location Transfer Check", "Audit", "Other"];
  const PHYSICAL_LOCS = Object.entries(LOC_LABEL).filter(([k]) => STOCK_LOCATIONS.includes(k));

  // Compute current system stock for selected product + location
  const systemQty = stock ? stock.filter(s => s.ProductID === pid && s.LocationID === locID).reduce((a, s) => a + Number(s.Quantity), 0) : 0;
  const physNum = parseFloat(physical);
  const diff = !isNaN(physNum) ? physNum - systemQty : null;
  async function submit() {
    if (!physical || isNaN(physNum) || physNum < 0) {
      setErr("Enter a valid physical count (0 or more).");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const res = await apiWrite("createStockCount", user.email, {
        locationID: locID,
        productID: pid,
        physicalQty: physNum,
        reason,
        notes
      });
      onDone(`✅ Count ${res.countID} created · diff: ${diff >= 0 ? "+" : ""}${diff} · pending Manager approval`);
      onClose();
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  }
  const diffColor = diff === null ? "#a89680" : diff === 0 ? "#bd5d38" : diff > 0 ? "#a97b52" : "#b23a2e";
  const MODAL_STYLE = {
    position: "fixed",
    inset: 0,
    background: "rgba(60,40,20,0.55)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 200,
    padding: 16
  };
  const BOX_STYLE = {
    background: "#fefcf9",
    borderRadius: 16,
    padding: 22,
    width: 460,
    maxWidth: "100%",
    border: "1px solid #e0d2bd",
    maxHeight: "90vh",
    overflowY: "auto"
  };
  return /*#__PURE__*/React.createElement("div", {
    style: MODAL_STYLE
  }, /*#__PURE__*/React.createElement("div", {
    style: BOX_STYLE
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 800,
      fontSize: 15,
      color: "#2c211a"
    }
  }, "🔢 New Stock Count"), /*#__PURE__*/React.createElement("button", {
    onClick: onClose,
    style: {
      background: "none",
      border: "none",
      color: "#a89680",
      fontSize: 22,
      cursor: "pointer"
    }
  }, "×")), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gap: 12
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "Product to Count"), /*#__PURE__*/React.createElement("select", {
    value: pid,
    onChange: e => setPid(e.target.value),
    style: inp
  }, products.map(p => /*#__PURE__*/React.createElement("option", {
    key: p.ProductID,
    value: p.ProductID
  }, p.ProductName, " (", p.VariantName, ")")))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "Location"), /*#__PURE__*/React.createElement("select", {
    value: locID,
    onChange: e => setLocID(e.target.value),
    style: inp
  }, PHYSICAL_LOCS.map(([k, v]) => /*#__PURE__*/React.createElement("option", {
    key: k,
    value: k
  }, v)))), /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#f8f4ef",
      borderRadius: 12,
      padding: 14,
      border: "1px solid #e7d9c4"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: "1fr 1fr 1fr",
      gap: 10,
      textAlign: "center"
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      fontWeight: 700,
      color: "#a89680",
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginBottom: 6
    }
  }, "System Stock"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 900,
      fontSize: 28,
      color: "#2c211a",
      letterSpacing: -1
    }
  }, systemQty), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: "#a89680",
      marginTop: 2
    }
  }, "calculated")), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      fontWeight: 700,
      color: "#a89680",
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginBottom: 6
    }
  }, "Physical Count"), /*#__PURE__*/React.createElement("input", {
    type: "number",
    min: "0",
    value: physical,
    onChange: e => setPhysical(e.target.value),
    style: {
      ...inp,
      textAlign: "center",
      fontWeight: 900,
      fontSize: 28,
      letterSpacing: -1,
      padding: "4px",
      height: 48,
      background: "#fff",
      border: "2px solid #bd5d38"
    },
    placeholder: "0",
    autoFocus: true
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: "#a89680",
      marginTop: 2
    }
  }, "enter here")), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      fontWeight: 700,
      color: "#a89680",
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginBottom: 6
    }
  }, "Difference"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 900,
      fontSize: 28,
      color: diffColor,
      letterSpacing: -1
    }
  }, diff === null ? "—" : diff >= 0 ? "+" + diff : diff), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: diffColor,
      marginTop: 2
    }
  }, diff === null ? "" : diff === 0 ? "✅ Match" : diff > 0 ? "⬆ Surplus" : "⬇ Shortage")))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "Reason for Count"), /*#__PURE__*/React.createElement("select", {
    value: reason,
    onChange: e => setReason(e.target.value),
    style: inp
  }, REASONS.map(r => /*#__PURE__*/React.createElement("option", {
    key: r
  }, r)))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "Notes (optional)"), /*#__PURE__*/React.createElement("input", {
    value: notes,
    onChange: e => setNotes(e.target.value),
    placeholder: "e.g. found 2 damaged, counted twice...",
    style: inp
  })), /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#bd5d3810",
      border: "1px solid #bd5d3830",
      borderRadius: 8,
      padding: "8px 12px",
      fontSize: 12,
      color: "#bd5d38"
    }
  }, "ℹ️ This count will be saved as ", /*#__PURE__*/React.createElement("b", null, "Pending"), ". An authorized approver must approve it before any stock adjustment is created."), err && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#b23a2e12",
      border: "1px solid #b23a2e40",
      borderRadius: 8,
      padding: "10px 13px",
      color: "#b23a2e",
      fontSize: 13
    }
  }, "❌ ", err)), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 10,
      marginTop: 18
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: onClose,
    style: {
      ...ghost,
      flex: 1
    }
  }, "Cancel"), /*#__PURE__*/React.createElement("button", {
    onClick: submit,
    disabled: busy || !physical,
    style: {
      ...btnS(),
      flex: 2,
      opacity: busy || !physical ? 0.6 : 1
    }
  }, busy ? "Saving Count…" : "Submit Count"))));
}

// ─────────────────────────────────────────────────────────────
//  MODULE A: SUPPORT / RETURNS TICKETS MODAL
//  Create/resolve access is supplied by the authenticated server session.
//  Simple lifecycle, no stock impact: Open → In Progress → Resolved → Closed.
// ─────────────────────────────────────────────────────────────
const SUPPORT_REASONS = ["Product Damaged on Arrival", "Wrong Item Received", "Missing Item", "Quality Issue", "Size / Fit Issue", "Delayed Delivery", "Refund Request", "Exchange Request", "General Inquiry", "Other"];
const TICKET_STATUSES = ["Open", "In Progress", "Resolved", "Closed"];
const TICKET_STATUS_COLOR = { "Open": "#b23a2e", "In Progress": "#a97b52", "Resolved": "#4a7c59", "Closed": "#a89680" };

// v3.6: a ticket links to the order that was actually shipped to the customer (most Support
// queries are about a new order, before or after delivery) — plus Return-type movements for
// tickets opened after a physical return. Website – FBA Ship and FBA Dispatch are deliberately
// excluded. Keep in sync with TICKET_LINKABLE_MOVEMENT_TYPES in AppScript.
const TICKET_LINKABLE_MOVEMENT_TYPES_FE = ["Website – WH Ship", "Flipkart Dispatch", "Firstcry Dispatch", "Returns – to WH", "Returns – Damaged", "Damage"];
const TICKET_LINK_OTHER = "__OTHER__";

function SupportModal({ tickets, products, returnMovements, user, onClose, onDone, reload }) {
  const canManage = hasCapability(user, "support.tickets.create") || hasCapability(user, "support.tickets.update");
  const [view, setView] = React.useState("list");
  const [customerName, setCustomerName] = React.useState("");
  const [contactInfo, setContactInfo] = React.useState("");
  const [channel, setChannel] = React.useState("Website");
  const [pid, setPid] = React.useState("");
  const [reasonCode, setReasonCode] = React.useState(SUPPORT_REASONS[0]);
  const [description, setDescription] = React.useState("");
  const [linkedMovementID, setLinkedMovementID] = React.useState("");
  const [otherRef, setOtherRef] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const [updatingID, setUpdatingID] = React.useState(null);
  const [resolutionDrafts, setResolutionDrafts] = React.useState({});
  const draftFor = t => resolutionDrafts[t.TicketID] !== undefined ? resolutionDrafts[t.TicketID] : (t.Resolution || "");
  const [linkDrafts, setLinkDrafts] = React.useState({});
  const linkDraftFor = t => linkDrafts[t.TicketID] !== undefined ? linkDrafts[t.TicketID] : (t.LinkedMovementID || "");
  const [linkOtherDrafts, setLinkOtherDrafts] = React.useState({});
  const movLabel = mv => mv.MovementID + " — " + (TYPE_LABEL[mv.MovementType] || mv.MovementType) + (mv.ReferenceNumber ? " (" + mv.ReferenceNumber + ")" : "");

  async function saveLink(t, movementID, otherText) {
    setUpdatingID(t.TicketID); setErr("");
    try {
      if (movementID === TICKET_LINK_OTHER) {
        const ref = (otherText || "").trim();
        if (!ref) { setErr("Type the order reference before saving."); setUpdatingID(null); return; }
        await apiWrite("updateSupportTicket", user.email, {
          ticketID: t.TicketID, linkedMovementID: "",
          notes: ((t.Notes || "") + " | Order ref (not in list): " + ref).trim()
        });
        onDone(`✅ ${t.TicketID} — order ref saved as a note`);
      } else {
        await apiWrite("updateSupportTicket", user.email, { ticketID: t.TicketID, linkedMovementID: movementID });
        onDone(movementID ? `✅ ${t.TicketID} linked to ${movementID}` : `✅ ${t.TicketID} link cleared`);
      }
      // Clear local drafts so the dropdown/button reflect the freshly-saved server
      // state on reload, instead of still showing "Other" as a pending/unsaved choice.
      setLinkDrafts(function(d){ var n = Object.assign({}, d); delete n[t.TicketID]; return n; });
      setLinkOtherDrafts(function(d){ var n = Object.assign({}, d); delete n[t.TicketID]; return n; });
      reload();
    } catch (e) { setErr(e.message); }
    setUpdatingID(null);
  }

  async function submit() {
    if (!customerName.trim() || !description.trim()) { setErr("Customer name and description are required."); return; }
    if (linkedMovementID === TICKET_LINK_OTHER && !otherRef.trim()) { setErr("Type the order reference, or clear the Linked Movement field."); return; }
    setBusy(true); setErr("");
    try {
      const isOther = linkedMovementID === TICKET_LINK_OTHER;
      const res = await apiWrite("createSupportTicket", user.email, {
        customerName: customerName.trim(), contactInfo, channel, productID: pid,
        reasonCode, description: description.trim(),
        linkedMovementID: isOther ? "" : linkedMovementID,
        notes: isOther ? "Order ref (not in list): " + otherRef.trim() : ""
      });
      onDone(`✅ Ticket ${res.ticketID} created`);
      reload();
      setView("list");
      setCustomerName(""); setContactInfo(""); setPid(""); setDescription(""); setLinkedMovementID(""); setOtherRef("");
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }

  async function updateStatus(ticketID, status, resolution) {
    setUpdatingID(ticketID); setErr("");
    try {
      await apiWrite("updateSupportTicket", user.email, { ticketID, status, resolution: (resolution || "").trim() });
      onDone(`✅ ${ticketID} → ${status}`);
      reload();
    } catch (e) { setErr(e.message); }
    setUpdatingID(null);
  }

  const MODAL_STYLE = { position: "fixed", inset: 0, background: "rgba(60,40,20,0.55)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 200, padding: 16 };
  const BOX_STYLE = { background: "#fefcf9", borderRadius: 16, padding: 22, width: 520, maxWidth: "100%", border: "1px solid #e0d2bd", maxHeight: "90vh", overflowY: "auto" };

  return /*#__PURE__*/React.createElement("div", { style: MODAL_STYLE },
    /*#__PURE__*/React.createElement("div", { style: BOX_STYLE },
      /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 } },
        /*#__PURE__*/React.createElement("div", { style: { fontWeight: 800, fontSize: 15, color: "#2c211a" } }, "🎫 Support Tickets"),
        /*#__PURE__*/React.createElement("button", { onClick: onClose, style: { background: "none", border: "none", color: "#a89680", fontSize: 22, cursor: "pointer" } }, "×")
      ),
      err && /*#__PURE__*/React.createElement("div", { style: { background: "#fbeae7", color: "#b23a2e", padding: "8px 12px", borderRadius: 8, fontSize: 12, marginBottom: 12 } }, err),
      view === "list"
        ? /*#__PURE__*/React.createElement("div", null,
            canManage && /*#__PURE__*/React.createElement("button", { onClick: () => setView("new"), style: { ...btnS(), width: "100%", marginBottom: 14 } }, "+ New Ticket"),
            tickets.length === 0
              ? /*#__PURE__*/React.createElement("div", { style: { textAlign: "center", color: "#a89680", fontSize: 13, padding: "20px 0" } }, "No tickets yet.")
              : /*#__PURE__*/React.createElement("div", { style: { display: "grid", gap: 10 } },
                  tickets.map(t => {
                    const prod = products.find(p => p.ProductID === t.ProductID);
                    return /*#__PURE__*/React.createElement("div", { key: t.TicketID, style: { border: "1px solid #e7d9c4", borderRadius: 12, padding: 12, background: "#f8f4ef" } },
                      /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "flex-start" } },
                        /*#__PURE__*/React.createElement("div", null,
                          /*#__PURE__*/React.createElement("div", { style: { fontWeight: 700, fontSize: 13, color: "#2c211a" } }, t.TicketID + " · " + t.CustomerName),
                          /*#__PURE__*/React.createElement("div", { style: { fontSize: 11, color: "#a89680", marginTop: 2 } }, t.ReasonCode + (prod ? " · " + prod.ProductName : "") + (t.Channel ? " · " + t.Channel : ""))
                        ),
                        /*#__PURE__*/React.createElement("span", { style: { fontSize: 10, fontWeight: 700, color: "#fff", background: TICKET_STATUS_COLOR[t.Status] || "#a89680", padding: "3px 8px", borderRadius: 20 } }, t.Status)
                      ),
                      /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#5a4a3a", marginTop: 8 } }, t.Description),
                      !canManage && t.LinkedMovementID && /*#__PURE__*/React.createElement("div", { style: { fontSize: 11, color: "#a89680", marginTop: 4 } }, "Linked movement: " + t.LinkedMovementID),
                      t.Resolution && /*#__PURE__*/React.createElement("div", { style: { fontSize: 11, color: "#4a7c59", marginTop: 4 } }, "Resolution: " + t.Resolution),
                      canManage && /*#__PURE__*/React.createElement("div", { style: { marginTop: 8 } },
                        /*#__PURE__*/React.createElement("div", { style: { display: "flex", gap: 6, alignItems: "center" } },
                          /*#__PURE__*/React.createElement("select", {
                            value: linkDraftFor(t),
                            onChange: e => setLinkDrafts(function(d){ var n = Object.assign({}, d); n[t.TicketID] = e.target.value; return n; }),
                            style: { ...inp, marginBottom: 0, flex: 1, fontSize: 11, padding: "6px 8px" }
                          },
                            /*#__PURE__*/React.createElement("option", { value: "" }, "— No linked movement —"),
                            returnMovements.map(mv => /*#__PURE__*/React.createElement("option", { key: mv.MovementID, value: mv.MovementID }, movLabel(mv))),
                            /*#__PURE__*/React.createElement("option", { value: TICKET_LINK_OTHER }, "🔧 Other / not listed (order didn't appear)")
                          ),
                          /*#__PURE__*/React.createElement("button", {
                            disabled: updatingID === t.TicketID || (linkDraftFor(t) === (t.LinkedMovementID || "")),
                            onClick: () => saveLink(t, linkDraftFor(t), linkOtherDrafts[t.TicketID]),
                            style: { ...ghost, fontSize: 11, padding: "6px 10px", whiteSpace: "nowrap", opacity: (updatingID === t.TicketID || linkDraftFor(t) === (t.LinkedMovementID || "")) ? 0.5 : 1 }
                          }, "🔗 Save Link")
                        ),
                        linkDraftFor(t) === TICKET_LINK_OTHER && /*#__PURE__*/React.createElement("input", {
                          value: linkOtherDrafts[t.TicketID] || "",
                          onChange: e => setLinkOtherDrafts(function(d){ var n = Object.assign({}, d); n[t.TicketID] = e.target.value; return n; }),
                          placeholder: "Type the order/Amazon order ID reference",
                          style: { ...inp, marginTop: 6, marginBottom: 0, fontSize: 11, padding: "6px 8px" }
                        })
                      ),
                      canManage && t.Status !== "Closed" && /*#__PURE__*/React.createElement("textarea", {
                        value: draftFor(t),
                        onChange: e => setResolutionDrafts(function(d){ var n = Object.assign({}, d); n[t.TicketID] = e.target.value; return n; }),
                        placeholder: "Resolution notes (what did you do for the customer?)",
                        style: { ...inp, minHeight: 44, fontSize: 12, marginTop: 8 }
                      }),
                      canManage && t.Status !== "Closed" && /*#__PURE__*/React.createElement("div", { style: { display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" } },
                        TICKET_STATUSES.filter(s => s !== t.Status).map(s =>
                          /*#__PURE__*/React.createElement("button", {
                            key: s, disabled: updatingID === t.TicketID, onClick: () => updateStatus(t.TicketID, s, draftFor(t)),
                            style: { ...ghost, fontSize: 11, padding: "5px 10px", opacity: updatingID === t.TicketID ? 0.5 : 1 }
                          }, "→ " + s)
                        )
                      )
                    );
                  })
                )
          )
        : /*#__PURE__*/React.createElement("div", { style: { display: "grid", gap: 12 } },
            /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", { style: lbl }, "Customer Name"),
              /*#__PURE__*/React.createElement("input", { value: customerName, onChange: e => setCustomerName(e.target.value), style: inp, placeholder: "Customer name" })),
            /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", { style: lbl }, "Contact Info (phone/email)"),
              /*#__PURE__*/React.createElement("input", { value: contactInfo, onChange: e => setContactInfo(e.target.value), style: inp, placeholder: "Optional" })),
            /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", { style: lbl }, "Channel"),
              /*#__PURE__*/React.createElement("select", { value: channel, onChange: e => setChannel(e.target.value), style: inp },
                ["Website", "Amazon", "Flipkart", "Firstcry", "Phone", "Email", "Instagram", "WhatsApp", "Other"].map(c => /*#__PURE__*/React.createElement("option", { key: c, value: c }, c)))),
            /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", { style: lbl }, "Product (optional)"),
              /*#__PURE__*/React.createElement("select", { value: pid, onChange: e => setPid(e.target.value), style: inp },
                /*#__PURE__*/React.createElement("option", { value: "" }, "— None —"),
                products.map(p => /*#__PURE__*/React.createElement("option", { key: p.ProductID, value: p.ProductID }, p.ProductName, " (", p.VariantName, ")")))),
            /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", { style: lbl }, "Reason"),
              /*#__PURE__*/React.createElement("select", { value: reasonCode, onChange: e => setReasonCode(e.target.value), style: inp },
                SUPPORT_REASONS.map(r => /*#__PURE__*/React.createElement("option", { key: r, value: r }, r)))),
            /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", { style: lbl }, "Description"),
              /*#__PURE__*/React.createElement("textarea", { value: description, onChange: e => setDescription(e.target.value), style: { ...inp, minHeight: 70 }, placeholder: "What happened?" })),
            /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", { style: lbl }, "Linked Order / Movement (optional)"),
              /*#__PURE__*/React.createElement("select", { value: linkedMovementID, onChange: e => setLinkedMovementID(e.target.value), style: inp },
                /*#__PURE__*/React.createElement("option", { value: "" }, "— None yet (link it later once recorded) —"),
                returnMovements.map(mv => /*#__PURE__*/React.createElement("option", { key: mv.MovementID, value: mv.MovementID }, movLabel(mv))),
                /*#__PURE__*/React.createElement("option", { value: TICKET_LINK_OTHER }, "🔧 Other / not listed (e.g. Amazon order)")
              ),
              linkedMovementID === TICKET_LINK_OTHER && /*#__PURE__*/React.createElement("input", {
                value: otherRef, onChange: e => setOtherRef(e.target.value), style: { ...inp, marginTop: 6 },
                placeholder: "Type the order/Amazon order ID reference"
              })),
            /*#__PURE__*/React.createElement("div", { style: { display: "flex", gap: 10 } },
              /*#__PURE__*/React.createElement("button", { onClick: () => setView("list"), style: { ...ghost, flex: 1 } }, "Cancel"),
              /*#__PURE__*/React.createElement("button", {
                onClick: submit, disabled: busy || !customerName.trim() || !description.trim(),
                style: { ...btnS(), flex: 2, opacity: busy || !customerName.trim() || !description.trim() ? 0.6 : 1 }
              }, busy ? "Saving…" : "Submit Ticket")
            )
          )
    )
  );
}

// ─────────────────────────────────────────────────────────────
//  MODULE B: PURCHASING / SUPPLIER PO MODAL (2026-07-19)
//  Roles revised 2026-07-19; browser actions now use server capabilities.
//  Create and approve are now two separate tiers:
//    - Create:  Founder, Co-Founder, Warehouse Manager (Pushpanjali creates POs)
//    - Approve/Reject/Close: Founder, Co-Founder only — a PO commits real
//      money, so Warehouse Manager creates but can't sign off on her own.
//  Tab visibility follows the server-issued purchasing.orders.view capability:
//  only Founder, Co-Founder, Warehouse Manager, and Warehouse Operator (Zubedha,
//  view-only — she needs to see what's expected when linking a Stock In to a PO)
//  see the Purchasing tab at all. Admin, Manager, Accounts, Operations Manager
//  no longer see it.
// ─────────────────────────────────────────────────────────────
const PO_STATUS_COLOR = { "Draft": "#a97b52", "Approved": "#4a7c59", "Rejected": "#b23a2e", "Closed": "#a89680" };
// Fixed company header + boilerplate terms — matches the existing Aashya
// Cosmetics PO template exactly (Lalith's choice: fixed, not editable per PO).
const PO_COMPANY = {
  name: "AASHYA COSMETICS",
  address: "5th Floor, Plot No 1181, Vahini Nilayam, Venkatramana Colony, Opp: Parajay Megapolise\nKukatpally, Medchel Malkajgiri DistricT, 500 072.",
  phone: "7207902277",
  gstin: "36ACDFA1128L1ZK",
  deliveryContactName: "Zubedha",
  deliveryContactPhone: "9154836650 / 7207902277",
};
const PO_TERMS = [
  "Payment Terms: Advance payment of 50% will be made along with PO and balance amount in 30 days or after delivery of goods at our warehouse.",
  "All the remaining terms are as per agreement.",
  "Please note that GSTR1 should be filed regularly on time.",
  "GST Compliance Policy : In case of non-payment of GST or non-filing of GST returns, the company will withhold the tax component of the invoice amount payable to Vendor. Further, the company also reserves the right to recover the amount along with Interest & Penalty (if any) from the Vendor for which the input credit on the GST could not be availed by the company.",
  "COA's for all the Ingredients & Products has to provided along with the Invoice at the time of Delivery.",
  "Without COA stocks will not be accepted & Balance Payment can't be processed for the same.",
  "Delivery : Within 30 days from the date of PO.",
  "Product should be delivered on highest quality standards in all aspects.",
  "Material will be rejected if it is not complying to the quality standards.",
  "Stocks have to be Billed and Delivered at our premises as per details provided in PO.",
];

function PurchasingModal({ purchaseOrders, suppliers, products, user, onClose, onDone, reload }) {
  const canCreate = hasCapability(user, "purchasing.orders.create");
  const canApprove = hasCapability(user, "purchasing.orders.approve");
  const canManage = canCreate || canApprove; // used only for shared list-view chrome, not for gating individual buttons below
  const [view, setView] = React.useState("list");
  const [printingPO, setPrintingPO] = React.useState(null);
  const [supplierID, setSupplierID] = React.useState("");
  const [expectedDeliveryDate, setExpectedDeliveryDate] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const emptyLine = () => ({ productID: "", hsnCode: "", boxSize: "", packSize: "", packType: "", qty: "", uom: "NUM", rate: "", mrp: "", gstPercent: "", cgst: "", sgst: "", igst: "" });
  const [lines, setLines] = React.useState([emptyLine()]);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const [updatingID, setUpdatingID] = React.useState(null);

  function supplierName(id) { const s = suppliers.find(x => x.SupplierID === id); return s ? s.SupplierName : id; }
  function fmt(n) { return (Math.round((parseFloat(n) || 0) * 100) / 100).toLocaleString("en-IN"); }

  function updateLine(idx, field, val) {
    setLines(function (ls) {
      var copy = ls.slice();
      var line = Object.assign({}, copy[idx]);
      line[field] = val;
      if (field === "productID") {
        var p = products.find(function (x) { return x.ProductID === val; });
        if (p) {
          line.hsnCode = p.HSNCode || "";
          line.boxSize = p.DefaultBoxSize || "";
          line.packSize = p.DefaultPackSize || "";
          line.uom = p.DefaultUOM || "NUM";
          line.mrp = p.MRP || "";
          if (!line.rate) line.rate = p.UnitCost || "";
        }
      }
      copy[idx] = line;
      return copy;
    });
  }
  function addLine() { setLines(function (ls) { return ls.concat([emptyLine()]); }); }
  function removeLine(idx) { setLines(function (ls) { return ls.filter(function (_, i) { return i !== idx; }); }); }

  function lineCalc(l) {
    var qty = parseFloat(l.qty) || 0, rate = parseFloat(l.rate) || 0;
    var assessable = qty * rate;
    var cgst = parseFloat(l.cgst) || 0, sgst = parseFloat(l.sgst) || 0, igst = parseFloat(l.igst) || 0;
    return { assessable: assessable, gst: cgst + sgst + igst, amount: assessable + cgst + sgst + igst };
  }
  var totals = lines.reduce(function (a, l) { var c = lineCalc(l); return { amount: a.amount + c.assessable, gst: a.gst + c.gst, grand: a.grand + c.amount }; }, { amount: 0, gst: 0, grand: 0 });

  async function submit() {
    if (!supplierID) { setErr("Pick a supplier."); return; }
    var validLines = lines.filter(function (l) { return l.productID && parseFloat(l.qty) > 0 && parseFloat(l.rate) > 0; });
    if (!validLines.length) { setErr("Add at least one line with a product, quantity, and rate."); return; }
    setBusy(true); setErr("");
    try {
      var res = await apiWrite("createPurchaseOrder", user.email, {
        supplierID: supplierID,
        expectedDeliveryDate: expectedDeliveryDate,
        notes: notes,
        lines: validLines.map(function (l) {
          return {
            productID: l.productID, hsnCode: l.hsnCode, boxSize: l.boxSize, packSize: l.packSize, packType: l.packType,
            qty: parseFloat(l.qty) || 0, uom: l.uom || "NUM", rate: parseFloat(l.rate) || 0, mrp: l.mrp,
            gstPercent: parseFloat(l.gstPercent) || 0, cgst: parseFloat(l.cgst) || 0, sgst: parseFloat(l.sgst) || 0, igst: parseFloat(l.igst) || 0,
          };
        }),
      });
      onDone("✅ " + res.poID + " created as Draft — needs approval");
      reload();
      setView("list");
      setSupplierID(""); setExpectedDeliveryDate(""); setNotes(""); setLines([emptyLine()]);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }

  async function approve(poID) {
    setUpdatingID(poID); setErr("");
    try { await apiWrite("approvePurchaseOrder", user.email, { poID: poID }); onDone("✅ " + poID + " approved"); reload(); }
    catch (e) { setErr(e.message); }
    setUpdatingID(null);
  }
  async function reject(poID) {
    var reason = window.prompt("Reason for rejecting this PO (optional):") || "";
    setUpdatingID(poID); setErr("");
    try { await apiWrite("rejectPurchaseOrder", user.email, { poID: poID, reason: reason.trim() }); onDone("🚫 " + poID + " rejected"); reload(); }
    catch (e) { setErr(e.message); }
    setUpdatingID(null);
  }
  async function closePO(poID) {
    var reason = window.prompt("Note for closing this PO (optional):") || "";
    setUpdatingID(poID); setErr("");
    try { await apiWrite("closePurchaseOrder", user.email, { poID: poID, reason: reason.trim() }); onDone("✅ " + poID + " closed"); reload(); }
    catch (e) { setErr(e.message); }
    setUpdatingID(null);
  }

  const MODAL_STYLE = { position: "fixed", inset: 0, background: "rgba(60,40,20,0.55)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 200, padding: 16 };
  const BOX_STYLE = { background: "#fefcf9", borderRadius: 16, padding: 22, width: 640, maxWidth: "100%", border: "1px solid #e0d2bd", maxHeight: "90vh", overflowY: "auto" };

  if (view === "print" && printingPO) {
    var po = printingPO;
    var td = { border: "1px solid #ccc", padding: "4px 5px" };
    var byRate = {};
    (po.lines || []).forEach(function (l) {
      var r = parseFloat(l.GSTPercent) || 0;
      byRate[r] = byRate[r] || { taxable: 0, cgst: 0, sgst: 0, igst: 0 };
      byRate[r].taxable += parseFloat(l.TaxableValue) || 0;
      byRate[r].cgst += parseFloat(l.CGST) || 0;
      byRate[r].sgst += parseFloat(l.SGST) || 0;
      byRate[r].igst += parseFloat(l.IGST) || 0;
    });
    var sup = suppliers.find(function (s) { return s.SupplierID === po.SupplierID; }) || {};
    return /*#__PURE__*/React.createElement("div", { style: { position: "fixed", inset: 0, background: "#fff", zIndex: 600, overflowY: "auto", padding: 24 } },
      /*#__PURE__*/React.createElement("style", null, "@media print { .po-no-print { display: none !important; } }"),
      /*#__PURE__*/React.createElement("div", { className: "po-no-print", style: { display: "flex", gap: 10, marginBottom: 16 } },
        /*#__PURE__*/React.createElement("button", { onClick: function () { setView("list"); setPrintingPO(null); }, style: { ...ghost, padding: "8px 16px" } }, "← Back"),
        /*#__PURE__*/React.createElement("button", { onClick: function () { window.print(); }, style: { ...btnS(), padding: "8px 16px" } }, "🖨 Print / Save PDF")
      ),
      /*#__PURE__*/React.createElement("div", { style: { maxWidth: 800, margin: "0 auto", fontSize: 12, color: "#111", fontFamily: "Arial, sans-serif" } },
        /*#__PURE__*/React.createElement("div", { style: { textAlign: "center", fontWeight: 700, fontSize: 15, marginBottom: 2 } }, PO_COMPANY.name),
        /*#__PURE__*/React.createElement("div", { style: { textAlign: "center", whiteSpace: "pre-line", fontSize: 11 } }, PO_COMPANY.address),
        /*#__PURE__*/React.createElement("div", { style: { textAlign: "center", fontSize: 11 } }, "Ph.No: " + PO_COMPANY.phone + "  ·  GSTIN No: " + PO_COMPANY.gstin),
        /*#__PURE__*/React.createElement("div", { style: { textAlign: "center", fontWeight: 700, background: "#eee", padding: "4px 0", margin: "10px 0" } }, "Purchase Order"),
        /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between", marginBottom: 10 } },
          /*#__PURE__*/React.createElement("div", null, "Purchase Order No: " + po.POID),
          /*#__PURE__*/React.createElement("div", null, "Order Date: " + String(po.PODateTime || "").slice(0, 10))
        ),
        /*#__PURE__*/React.createElement("div", { style: { display: "flex", gap: 20, marginBottom: 12, borderTop: "1px solid #999", borderBottom: "1px solid #999", padding: "8px 0" } },
          /*#__PURE__*/React.createElement("div", { style: { flex: 1 } },
            /*#__PURE__*/React.createElement("div", { style: { fontWeight: 700, marginBottom: 3 } }, "Partner Details"),
            /*#__PURE__*/React.createElement("div", null, "Name: " + (sup.SupplierName || po.SupplierID)),
            sup.GSTIN && /*#__PURE__*/React.createElement("div", null, "GSTIN No: " + sup.GSTIN),
            sup.Address && /*#__PURE__*/React.createElement("div", null, "Address: " + sup.Address),
            sup.ContactName && /*#__PURE__*/React.createElement("div", null, "Contact Name: " + sup.ContactName),
            sup.ContactPhone && /*#__PURE__*/React.createElement("div", null, "Contact Phone: " + sup.ContactPhone)
          ),
          /*#__PURE__*/React.createElement("div", { style: { flex: 1 } },
            /*#__PURE__*/React.createElement("div", { style: { fontWeight: 700, marginBottom: 3 } }, "Delivery Address"),
            /*#__PURE__*/React.createElement("div", null, "Name: " + PO_COMPANY.name),
            /*#__PURE__*/React.createElement("div", { style: { whiteSpace: "pre-line" } }, "Location Address: " + PO_COMPANY.address),
            /*#__PURE__*/React.createElement("div", null, "Contact Name: " + PO_COMPANY.deliveryContactName),
            /*#__PURE__*/React.createElement("div", null, "Contact Phone: " + PO_COMPANY.deliveryContactPhone)
          )
        ),
        /*#__PURE__*/React.createElement("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: 10.5, marginBottom: 10 } },
          /*#__PURE__*/React.createElement("thead", null, /*#__PURE__*/React.createElement("tr", { style: { background: "#eee" } },
            ["S.No", "Product", "HSN", "Box Size", "Pack Size", "Qty", "UOM", "Rate", "MRP", "Taxable Value", "GST%", "CGST", "SGST", "IGST", "Amount"].map(function (h) {
              return /*#__PURE__*/React.createElement("th", { key: h, style: Object.assign({}, td, { textAlign: "left" }) }, h);
            })
          )),
          /*#__PURE__*/React.createElement("tbody", null, (po.lines || []).map(function (l, i) {
            var p = products.find(function (x) { return x.ProductID === l.ProductID; });
            return /*#__PURE__*/React.createElement("tr", { key: l.POLineID || i },
              /*#__PURE__*/React.createElement("td", { style: td }, i + 1),
              /*#__PURE__*/React.createElement("td", { style: td }, (p ? p.ProductName : l.ProductID)),
              /*#__PURE__*/React.createElement("td", { style: td }, l.HSNCode),
              /*#__PURE__*/React.createElement("td", { style: td }, l.BoxSize),
              /*#__PURE__*/React.createElement("td", { style: td }, l.PackSize),
              /*#__PURE__*/React.createElement("td", { style: td }, l.Qty),
              /*#__PURE__*/React.createElement("td", { style: td }, l.UOM),
              /*#__PURE__*/React.createElement("td", { style: td }, fmt(l.Rate)),
              /*#__PURE__*/React.createElement("td", { style: td }, l.MRP || "-"),
              /*#__PURE__*/React.createElement("td", { style: td }, fmt(l.TaxableValue)),
              /*#__PURE__*/React.createElement("td", { style: td }, l.GSTPercent + "%"),
              /*#__PURE__*/React.createElement("td", { style: td }, fmt(l.CGST)),
              /*#__PURE__*/React.createElement("td", { style: td }, fmt(l.SGST)),
              /*#__PURE__*/React.createElement("td", { style: td }, fmt(l.IGST)),
              /*#__PURE__*/React.createElement("td", { style: td }, fmt(l.Amount))
            );
          }))
        ),
        /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "flex-end", gap: 30, marginBottom: 14, fontSize: 12 } },
          /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", null, "Total Amount: ₹" + fmt(po.TotalAmount)), /*#__PURE__*/React.createElement("div", null, "Total GST: ₹" + fmt(po.TotalGST)), /*#__PURE__*/React.createElement("div", { style: { fontWeight: 700 } }, "Grand Total: ₹" + fmt(po.GrandTotal)))
        ),
        /*#__PURE__*/React.createElement("div", { style: { fontWeight: 700, marginBottom: 4 } }, "GST Breakup"),
        /*#__PURE__*/React.createElement("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: 10.5, marginBottom: 14 } },
          /*#__PURE__*/React.createElement("thead", null, /*#__PURE__*/React.createElement("tr", { style: { background: "#eee" } },
            ["Rate", "Taxable Value", "CGST", "SGST", "IGST", "Total"].map(function (h) { return /*#__PURE__*/React.createElement("th", { key: h, style: Object.assign({}, td, { textAlign: "left" }) }, h); })
          )),
          /*#__PURE__*/React.createElement("tbody", null, Object.keys(byRate).map(function (r) {
            var b = byRate[r];
            return /*#__PURE__*/React.createElement("tr", { key: r },
              /*#__PURE__*/React.createElement("td", { style: td }, r + "%"),
              /*#__PURE__*/React.createElement("td", { style: td }, fmt(b.taxable)),
              /*#__PURE__*/React.createElement("td", { style: td }, fmt(b.cgst)),
              /*#__PURE__*/React.createElement("td", { style: td }, fmt(b.sgst)),
              /*#__PURE__*/React.createElement("td", { style: td }, fmt(b.igst)),
              /*#__PURE__*/React.createElement("td", { style: td }, fmt(b.cgst + b.sgst + b.igst))
            );
          }))
        ),
        /*#__PURE__*/React.createElement("div", { style: { fontWeight: 700, marginBottom: 4 } }, "Terms & Conditions"),
        PO_TERMS.map(function (t, i) { return /*#__PURE__*/React.createElement("div", { key: i, style: { marginBottom: 3 } }, (i + 1) + ". " + t); })
      )
    );
  }

  return /*#__PURE__*/React.createElement("div", { style: MODAL_STYLE },
    /*#__PURE__*/React.createElement("div", { style: BOX_STYLE },
      /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 } },
        /*#__PURE__*/React.createElement("div", { style: { fontWeight: 800, fontSize: 15, color: "#2c211a" } }, "🧾 Purchase Orders"),
        /*#__PURE__*/React.createElement("button", { onClick: onClose, style: { background: "none", border: "none", color: "#a89680", fontSize: 22, cursor: "pointer" } }, "×")
      ),
      err && /*#__PURE__*/React.createElement("div", { style: { background: "#fbeae7", color: "#b23a2e", padding: "8px 12px", borderRadius: 8, fontSize: 12, marginBottom: 12 } }, err),
      view === "list"
        ? /*#__PURE__*/React.createElement("div", null,
            canCreate && /*#__PURE__*/React.createElement("button", { onClick: () => setView("new"), style: { ...btnS(), width: "100%", marginBottom: 14 } }, "+ New Purchase Order"),
            purchaseOrders.length === 0
              ? /*#__PURE__*/React.createElement("div", { style: { textAlign: "center", color: "#a89680", fontSize: 13, padding: "20px 0" } }, "No purchase orders yet.")
              : /*#__PURE__*/React.createElement("div", { style: { display: "grid", gap: 10 } },
                  purchaseOrders.map(po => {
                    return /*#__PURE__*/React.createElement("div", { key: po.POID, style: { border: "1px solid #e7d9c4", borderRadius: 12, padding: 12, background: "#f8f4ef" } },
                      /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "flex-start" } },
                        /*#__PURE__*/React.createElement("div", null,
                          /*#__PURE__*/React.createElement("div", { style: { fontWeight: 700, fontSize: 13, color: "#2c211a" } }, po.POID + " · " + supplierName(po.SupplierID)),
                          /*#__PURE__*/React.createElement("div", { style: { fontSize: 11, color: "#a89680", marginTop: 2 } }, "₹" + fmt(po.GrandTotal) + (po.ExpectedDeliveryDate ? " · expected " + po.ExpectedDeliveryDate : ""))
                        ),
                        /*#__PURE__*/React.createElement("span", { style: { fontSize: 10, fontWeight: 700, color: "#fff", background: PO_STATUS_COLOR[po.Status] || "#a89680", padding: "3px 8px", borderRadius: 20 } }, po.Status)
                      ),
                      (po.lines || []).length > 0 && /*#__PURE__*/React.createElement("div", { style: { marginTop: 8, display: "grid", gap: 3 } },
                        po.lines.map(l => {
                          var p = products.find(x => x.ProductID === l.ProductID);
                          var recv = parseFloat(l.ReceivedQty) || 0, ord = parseFloat(l.Qty) || 0;
                          var ok = recv >= ord;
                          return /*#__PURE__*/React.createElement("div", { key: l.POLineID, style: { fontSize: 11, color: "#5a4a3a", display: "flex", justifyContent: "space-between" } },
                            /*#__PURE__*/React.createElement("span", null, (p ? p.ProductName : l.ProductID)),
                            /*#__PURE__*/React.createElement("span", { style: { fontWeight: 700, color: ok ? "#4a7c59" : (recv > 0 ? "#a97b52" : "#a89680") } }, recv + " / " + ord)
                          );
                        })
                      ),
                      (po.Status === "Draft" && po.CreatedByEmail === user.email && !canApprove) && /*#__PURE__*/React.createElement("div", { style: { fontSize: 10.5, color: "#a97b52", marginTop: 6 } }, "Created by you — waiting on Founder/Co-Founder to approve."),
                      /*#__PURE__*/React.createElement("div", { style: { display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" } },
                        /*#__PURE__*/React.createElement("button", { onClick: () => { setPrintingPO(po); setView("print"); }, style: { ...ghost, fontSize: 11, padding: "5px 10px" } }, "🖨 Print"),
                        canApprove && po.Status === "Draft" && /*#__PURE__*/React.createElement("button", { disabled: updatingID === po.POID, onClick: () => approve(po.POID), style: { ...btnS("#4a7c59"), fontSize: 11, padding: "5px 10px" } }, "✅ Approve"),
                        canApprove && po.Status === "Draft" && /*#__PURE__*/React.createElement("button", { disabled: updatingID === po.POID, onClick: () => reject(po.POID), style: { ...ghost, fontSize: 11, padding: "5px 10px", color: "#b23a2e" } }, "🚫 Reject"),
                        canApprove && po.Status === "Approved" && /*#__PURE__*/React.createElement("button", { disabled: updatingID === po.POID, onClick: () => closePO(po.POID), style: { ...ghost, fontSize: 11, padding: "5px 10px" } }, "Close PO")
                      )
                    );
                  })
                )
          )
        : /*#__PURE__*/React.createElement("div", { style: { display: "grid", gap: 12 } },
            /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", { style: lbl }, "Supplier"),
              /*#__PURE__*/React.createElement("select", { value: supplierID, onChange: e => setSupplierID(e.target.value), style: inp },
                /*#__PURE__*/React.createElement("option", { value: "" }, "— Select supplier —"),
                suppliers.map(s => /*#__PURE__*/React.createElement("option", { key: s.SupplierID, value: s.SupplierID }, s.SupplierName)))),
            /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", { style: lbl }, "Expected Delivery Date"),
              /*#__PURE__*/React.createElement("input", { type: "date", value: expectedDeliveryDate, onChange: e => setExpectedDeliveryDate(e.target.value), style: inp })),
            /*#__PURE__*/React.createElement("div", null,
              /*#__PURE__*/React.createElement("label", { style: lbl }, "Line Items"),
              lines.map((l, idx) => /*#__PURE__*/React.createElement("div", { key: idx, style: { border: "1px solid #e7d9c4", borderRadius: 10, padding: 10, marginBottom: 8, background: "#f8f4ef" } },
                /*#__PURE__*/React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1fr auto", gap: 6, marginBottom: 6 } },
                  /*#__PURE__*/React.createElement("select", { value: l.productID, onChange: e => updateLine(idx, "productID", e.target.value), style: { ...inp, marginBottom: 0 } },
                    /*#__PURE__*/React.createElement("option", { value: "" }, "— Select product —"),
                    products.map(p => /*#__PURE__*/React.createElement("option", { key: p.ProductID, value: p.ProductID }, p.ProductName, " (", p.VariantName, ")"))),
                  lines.length > 1 && /*#__PURE__*/React.createElement("button", { onClick: () => removeLine(idx), style: { ...ghost, padding: "6px 10px", fontSize: 11 } }, "✕")
                ),
                /*#__PURE__*/React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, marginBottom: 6 } },
                  /*#__PURE__*/React.createElement("input", { placeholder: "HSN", value: l.hsnCode, onChange: e => updateLine(idx, "hsnCode", e.target.value), style: { ...inp, marginBottom: 0, fontSize: 12 } }),
                  /*#__PURE__*/React.createElement("input", { placeholder: "Box Size", value: l.boxSize, onChange: e => updateLine(idx, "boxSize", e.target.value), style: { ...inp, marginBottom: 0, fontSize: 12 } }),
                  /*#__PURE__*/React.createElement("input", { placeholder: "Pack Size", value: l.packSize, onChange: e => updateLine(idx, "packSize", e.target.value), style: { ...inp, marginBottom: 0, fontSize: 12 } })
                ),
                /*#__PURE__*/React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, marginBottom: 6 } },
                  /*#__PURE__*/React.createElement("input", { type: "number", placeholder: "Qty", value: l.qty, onChange: e => updateLine(idx, "qty", e.target.value), style: { ...inp, marginBottom: 0, fontSize: 12 } }),
                  /*#__PURE__*/React.createElement("input", { placeholder: "UOM", value: l.uom, onChange: e => updateLine(idx, "uom", e.target.value), style: { ...inp, marginBottom: 0, fontSize: 12 } }),
                  /*#__PURE__*/React.createElement("input", { type: "number", placeholder: "Rate", value: l.rate, onChange: e => updateLine(idx, "rate", e.target.value), style: { ...inp, marginBottom: 0, fontSize: 12 } })
                ),
                /*#__PURE__*/React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 6 } },
                  /*#__PURE__*/React.createElement("input", { type: "number", placeholder: "GST %", value: l.gstPercent, onChange: e => updateLine(idx, "gstPercent", e.target.value), style: { ...inp, marginBottom: 0, fontSize: 12 } }),
                  /*#__PURE__*/React.createElement("input", { type: "number", placeholder: "CGST ₹", value: l.cgst, onChange: e => updateLine(idx, "cgst", e.target.value), style: { ...inp, marginBottom: 0, fontSize: 12 } }),
                  /*#__PURE__*/React.createElement("input", { type: "number", placeholder: "SGST ₹", value: l.sgst, onChange: e => updateLine(idx, "sgst", e.target.value), style: { ...inp, marginBottom: 0, fontSize: 12 } }),
                  /*#__PURE__*/React.createElement("input", { type: "number", placeholder: "IGST ₹", value: l.igst, onChange: e => updateLine(idx, "igst", e.target.value), style: { ...inp, marginBottom: 0, fontSize: 12 } })
                ),
                /*#__PURE__*/React.createElement("div", { style: { textAlign: "right", fontSize: 11, color: "#a89680", marginTop: 4 } }, "Amount: ₹" + fmt(lineCalc(l).amount))
              )),
              /*#__PURE__*/React.createElement("button", { onClick: addLine, style: { ...ghost, width: "100%", fontSize: 12, padding: "8px" } }, "+ Add Line")
            ),
            /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", { style: lbl }, "Notes (optional)"),
              /*#__PURE__*/React.createElement("textarea", { value: notes, onChange: e => setNotes(e.target.value), style: { ...inp, minHeight: 50 } })),
            /*#__PURE__*/React.createElement("div", { style: { background: "#f5ecdc", borderRadius: 10, padding: 10, fontSize: 12.5 } },
              /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between" } }, /*#__PURE__*/React.createElement("span", null, "Total Amount"), /*#__PURE__*/React.createElement("span", null, "₹" + fmt(totals.amount))),
              /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between" } }, /*#__PURE__*/React.createElement("span", null, "Total GST"), /*#__PURE__*/React.createElement("span", null, "₹" + fmt(totals.gst))),
              /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between", fontWeight: 700, marginTop: 4 } }, /*#__PURE__*/React.createElement("span", null, "Grand Total"), /*#__PURE__*/React.createElement("span", null, "₹" + fmt(totals.grand)))
            ),
            /*#__PURE__*/React.createElement("div", { style: { display: "flex", gap: 10 } },
              /*#__PURE__*/React.createElement("button", { onClick: () => setView("list"), style: { ...ghost, flex: 1 } }, "Cancel"),
              /*#__PURE__*/React.createElement("button", { onClick: submit, disabled: busy, style: { ...btnS(), flex: 2, opacity: busy ? 0.6 : 1 } }, busy ? "Saving…" : "Submit PO")
            )
          )
    )
  );
}

// ─────────────────────────────────────────────────────────────
//  AMAZON IMPORT TAB v2
//  Handles: FBA Inventory Event Detail Report (CSV)
//  One upload → Stock Count + FBA Shipments + Damage
// ─────────────────────────────────────────────────────────────
function AssembleComboModal({
  products,
  stock,
  user,
  onClose,
  onDone
}) {
  const [bom, setBom] = React.useState(null);
  const [loadErr, setLoadErr] = React.useState("");
  const [comboID, setComboID] = React.useState("");
  const [qty, setQty] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");

  React.useEffect(() => {
    let alive = true;
    api("getComboBOM").then(rows => {
      if (!alive) return;
      const list = Array.isArray(rows) ? rows : [];
      setBom(list);
      const ids = Array.from(new Set(list.map(r => String(r.ComboProductID))));
      if (ids.length) setComboID(ids[0]);
    }).catch(e => { if (alive) setLoadErr(e.message); });
    return () => { alive = false; };
  }, []);

  const nameOf = pid => { const p = products.find(x => x.ProductID === pid); return p ? p.ProductName : pid; };
  const onHandWH = pid => stock ? stock.filter(s => s.ProductID === pid && s.LocationID === "MAIN_WH").reduce((a, s) => a + Number(s.Quantity), 0) : 0;

  const comboIDs = bom ? Array.from(new Set(bom.map(r => String(r.ComboProductID)))) : [];
  const recipe = bom ? bom.filter(r => String(r.ComboProductID) === comboID && Number(r.Qty) > 0) : [];
  const nQty = parseFloat(qty);
  const perUnitBuildable = recipe.length ? Math.min.apply(null, recipe.map(r => Math.floor(onHandWH(r.ComponentProductID) / Number(r.Qty)))) : 0;

  async function submit() {
    if (!comboID) { setErr("Pick a combo to assemble."); return; }
    if (!qty || isNaN(nQty) || nQty <= 0) { setErr("Enter a quantity greater than 0."); return; }
    const short = recipe.filter(r => onHandWH(r.ComponentProductID) < nQty * Number(r.Qty));
    if (short.length) { setErr("Not enough parts in Main Warehouse: " + short.map(r => nameOf(r.ComponentProductID)).join(", ")); return; }
    setBusy(true);
    setErr("");
    try {
      const res = await apiWrite("assembleCombo", user.email, { comboProductID: comboID, quantity: nQty });
      onDone("✅ " + res.movementID + " — assemble " + nQty + " × " + nameOf(comboID) + " saved as Draft" + (user.canApprove ? " — approve it on the dashboard" : " — a Manager will approve it"));
      onClose();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }

  const MODAL_STYLE = { position: "fixed", inset: 0, background: "rgba(60,40,20,0.55)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 200, padding: 16 };
  const BOX_STYLE = { background: "#fefcf9", borderRadius: 16, padding: 22, width: 460, maxWidth: "100%", border: "1px solid #e0d2bd", maxHeight: "90vh", overflowY: "auto" };
  const LBL = { fontSize: 12, fontWeight: 700, color: "#5a6b5b", marginBottom: 4, display: "block" };
  const INP = { width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid #ccd3c4", fontSize: 14, marginBottom: 14, boxSizing: "border-box" };

  return /*#__PURE__*/React.createElement("div", { style: MODAL_STYLE }, /*#__PURE__*/React.createElement("div", { style: BOX_STYLE }, /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 } }, /*#__PURE__*/React.createElement("div", { style: { fontSize: 18, fontWeight: 800, color: "#2c211a" } }, "🧩 Assemble Combo"), /*#__PURE__*/React.createElement("button", { onClick: onClose, style: { background: "none", border: "none", fontSize: 22, cursor: "pointer", color: "#a89680" } }, "×")), loadErr ? /*#__PURE__*/React.createElement("div", { style: { color: "#b23a2e", fontSize: 13 } }, "Couldn't load recipes: " + loadErr) : bom === null ? /*#__PURE__*/React.createElement("div", { style: { color: "#a89680", fontSize: 13, padding: "10px 0" } }, "Loading recipes…") : comboIDs.length === 0 ? /*#__PURE__*/React.createElement("div", { style: { color: "#a89680", fontSize: 13, padding: "10px 0" } }, "No combos found. Add rows to the Combo_BOM sheet first.") : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("label", { style: LBL }, "Combo to build"), /*#__PURE__*/React.createElement("select", { value: comboID, onChange: e => setComboID(e.target.value), style: INP }, comboIDs.map(id => /*#__PURE__*/React.createElement("option", { key: id, value: id }, nameOf(id) + " (" + id + ")"))), /*#__PURE__*/React.createElement("label", { style: LBL }, "Quantity to assemble"), /*#__PURE__*/React.createElement("input", { type: "number", min: "1", value: qty, onChange: e => setQty(e.target.value), placeholder: "e.g. 20", style: INP }), /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#bd5d38", marginTop: -8, marginBottom: 14 } }, "Buildable now from parts: " + perUnitBuildable), /*#__PURE__*/React.createElement("div", { style: { background: "#f4f1ea", borderRadius: 10, padding: "10px 12px", marginBottom: 14 } }, /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, fontWeight: 700, color: "#5a6b5b", marginBottom: 6 } }, "Will consume from Main Warehouse:"), recipe.map(r => {
    const need = (nQty > 0 ? nQty : 0) * Number(r.Qty);
    const have = onHandWH(r.ComponentProductID);
    const okStock = have >= need;
    return /*#__PURE__*/React.createElement("div", { key: r.ComponentProductID, style: { display: "flex", justifyContent: "space-between", fontSize: 13, padding: "2px 0", color: okStock ? "#2c211a" : "#b23a2e" } }, /*#__PURE__*/React.createElement("span", null, nameOf(r.ComponentProductID) + " × " + Number(r.Qty) + "/unit"), /*#__PURE__*/React.createElement("span", null, "need " + need + " · have " + have));
  })), err && /*#__PURE__*/React.createElement("div", { style: { color: "#b23a2e", fontSize: 13, marginBottom: 10 } }, err), /*#__PURE__*/React.createElement("div", { style: { display: "flex", gap: 10, justifyContent: "flex-end" } }, /*#__PURE__*/React.createElement("button", { onClick: onClose, style: { padding: "9px 18px", borderRadius: 9, border: "1px solid #ccd3c4", background: "#fff", cursor: "pointer", fontSize: 14 } }, "Cancel"), /*#__PURE__*/React.createElement("button", { onClick: submit, disabled: busy, style: { padding: "9px 20px", borderRadius: 9, border: "none", background: busy ? "#a89680" : "#6d5ae6", color: "#fff", cursor: busy ? "default" : "pointer", fontSize: 14, fontWeight: 700 } }, busy ? "Saving…" : "Assemble")))));
}

var FC_REGIONS = { DEL4: "Delhi NCR", DEL5: "Delhi NCR", DED4: "Delhi NCR", BOM5: "Maharashtra", PNQ3: "Maharashtra", BOM7: "Maharashtra", NAX1: "Maharashtra", HYD3: "Hyderabad", HYD8: "Hyderabad", BLR7: "Karnataka", BLR8: "Karnataka", SBLL: "Karnataka", CJB1: "Tamil Nadu", MAA4: "Tamil Nadu" };
var REGION_ORDER = ["Delhi NCR", "Maharashtra", "Hyderabad", "Karnataka", "Tamil Nadu", "Other"];
function regionOf(fc) { return FC_REGIONS[fc] || "Other"; }

// FBA Shipment tracking (Module C, 2026-07-19): sit-alongside tracking layer
// over FBA Dispatch/FBA Receipt movements. Same roles as who already sees
// this Amazon tab today — no new role decisions needed.
const FBA_SHIPMENT_STATUS_COLOR = { "Working": "#a97b52", "Shipped": "#6d5ae6", "In Transit": "#4a7c9e", "Receiving": "#b7793e", "Received": "#4a7c59" };
// Undoing a link is a correction, not routine — Founder/Co-Founder only, same
// higher bar as Reversal. Pushpanjali (Warehouse Manager) can link but not unlink.

function FbaReconcileTab(props) {
  var products = props.products, stock = props.stock, user = props.user, notify = props.notify;
  var TRANSIT_DAYS = 12, TARGET_DAYS = 30;
  var _sub = React.useState("upload"), sub = _sub[0], setSub = _sub[1];
  var _s = React.useState("upload"), step = _s[0], setStep = _s[1];
  var _p = React.useState([]), preview = _p[0], setPreview = _p[1];
  var _u = React.useState([]), unmapped = _u[0], setUnmapped = _u[1];
  var _av = React.useState([]), ignoredAvee = _av[0], setIgnoredAvee = _av[1];
  var _d = React.useState(""), reportDate = _d[0], setReportDate = _d[1];
  var _sup = React.useState(null), sameDateImport = _sup[0], setSameDateImport = _sup[1];
  var _e = React.useState(""), error = _e[0], setError = _e[1];
  var _b = React.useState(false), busy = _b[0], setBusy = _b[1];
  var _o = React.useState(false), drag = _o[0], setDrag = _o[1];
  // Latest ledger state is reconstructed from the authenticated backend
  // snapshot history. Browser-local state must never claim that a production
  // report is current, missing or imported.
  var _lg = React.useState(null), ledger = _lg[0], setLedger = _lg[1];
  var fileRef = React.useRef(null);
  var payloadRef = React.useRef(null);

  // --- FBA Shipments state (Module C) ---
  var _shp = React.useState(null), shipments = _shp[0], setShipments = _shp[1]; // null = not loaded yet
  var _shpErr = React.useState(""), shpErr = _shpErr[0], setShpErr = _shpErr[1];
  var _shpBusy = React.useState(false), shpBusy = _shpBusy[0], setShpBusy = _shpBusy[1];
  var _shpForm = React.useState(false), shpFormOpen = _shpForm[0], setShpFormOpen = _shpForm[1];
  var _shpAmazonRef = React.useState(""), shpAmazonRef = _shpAmazonRef[0], setShpAmazonRef = _shpAmazonRef[1];
  var _shpFC = React.useState(""), shpFC = _shpFC[0], setShpFC = _shpFC[1];
  var _shpEDD = React.useState(""), shpEDD = _shpEDD[0], setShpEDD = _shpEDD[1];
  var _shpLines = React.useState([{ productID: "", expectedQty: "" }]), shpLines = _shpLines[0], setShpLines = _shpLines[1];
  var _linkFor = React.useState(null), linkForShipment = _linkFor[0], setLinkForShipment = _linkFor[1]; // ShipmentID currently picking a movement for
  var _unlinkedMovs = React.useState(null), unlinkedMovs = _unlinkedMovs[0], setUnlinkedMovs = _unlinkedMovs[1];
  var canManageShipments = hasCapability(user, "amazon.shipments.create") || hasCapability(user, "amazon.shipments.update");
  var canUnlinkShipment = hasCapability(user, "amazon.shipments.unlinkMovement");

  // --- Locations–FC / Analytics visual redesign (2026-07-24, approved via
  // mockup) --- Mobile: dropdown cards per product, collapsed by default.
  // Desktop: separate matrix/grid layouts. Both DOM trees mount; index.html's
  // .syoat-mobile-only/.syoat-desktop-only CSS decides which one shows.
  var _fcExp = React.useState({}), fcExpanded = _fcExp[0], setFcExpanded = _fcExp[1];
  function toggleFcExpand(pid) { setFcExpanded(function (m) { var c = { ...m }; c[pid] = !c[pid]; return c; }); }
  var _anDesk = React.useState(null), analyticsDesktopSel = _anDesk[0], setAnalyticsDesktopSel = _anDesk[1];
  var _anMob = React.useState({}), analyticsMobExp = _anMob[0], setAnalyticsMobExp = _anMob[1];
  function toggleAnMob(k) { setAnalyticsMobExp(function (m) { var c = { ...m }; c[k] = !c[k]; return c; }); }
  function fcCellStatus(qty, demand) {
    if (demand <= 0) return { key: "healthy", bg: "#c0dd97", fg: "#27500a" };
    if (qty < demand * TRANSIT_DAYS) return { key: "low", bg: "#f7c1c1", fg: "#791f1f" };
    if (qty < demand * TARGET_DAYS) return { key: "watch", bg: "#facd90", fg: "#633806" };
    return { key: "healthy", bg: "#c0dd97", fg: "#27500a" };
  }

  // --- Amazon Analytics state (2026-07-24) ---
  // Scoped to FBA Dispatch/Receipt movements + ledger-reconciliation Stock_Counts
  // rows, fetched by TYPE rather than reusing the main Analytics tab's capped
  // 500-movements-of-any-type fetch — same reasoning as the openLinkPicker fix:
  // a broad, type-agnostic cap can silently drop older FBA-specific records on
  // a busy day.
  var _amzMovs = React.useState(null), amzMovs = _amzMovs[0], setAmzMovs = _amzMovs[1];
  var _amzErr = React.useState(""), amzErr = _amzErr[0], setAmzErr = _amzErr[1];
  var _reconCounts = React.useState(null), reconCounts = _reconCounts[0], setReconCounts = _reconCounts[1];

  async function loadAmazonAnalytics() {
    setAmzErr("");
    try {
      var dispatch = await api("getMovements", { movementType: "FBA Dispatch", includeLines: "true", limit: "500" });
      var receipt  = await api("getMovements", { movementType: "FBA Receipt",  includeLines: "true", limit: "500" });
      var merged = (Array.isArray(dispatch) ? dispatch : []).concat(Array.isArray(receipt) ? receipt : []);
      setAmzMovs(merged.filter(function (m) { return m.Status === "Approved"; }));
    } catch (e) { setAmzErr(e.message); setAmzMovs([]); }
    try {
      var counts = await api("getStockCounts", { locationId: "AMAZON_FBA" });
      setReconCounts((Array.isArray(counts) ? counts : []).filter(isFbaVarianceCount));
    } catch (e) { setReconCounts([]); }
  }

  // --- Dated ledger history (2026-07-24) -------------------------------
  // Uploads are irregular, often weekly — this is a set of report-cutoff
  // snapshots, never a daily series. The backend returns only the active batch
  // for each report cutoff, so a corrected same-date upload never stacks with
  // the evidence it superseded. Preserved older rows remain server-side audit
  // history. `prevWeekQty` compares the prior distinct cutoff.
  var _ledgerHist = React.useState(null), ledgerHistory = _ledgerHist[0], setLedgerHistory = _ledgerHist[1];
  async function loadLedgerHistory() {
    try {
      var rows = await api("getFbaLedgerSnapshots", {});
      rows = Array.isArray(rows) ? rows : [];
      setLedgerHistory(rows);
      var dates = {};
      rows.forEach(function (row) { dates[ledgerDate(row.ReportDate)] = true; });
      var latestDate = Object.keys(dates).filter(Boolean).sort().pop() || "";
      var byProduct = {};
      rows.filter(function (row) { return ledgerDate(row.ReportDate) === latestDate; }).forEach(function (row) {
        var pid = row.ProductID;
        if (!pid) return;
        var product = (products || []).find(function (item) { return item.ProductID === pid; }) || {};
        if (!byProduct[pid]) byProduct[pid] = { productID: pid, name: product.ProductName || pid, fnsku: product.FNSKU || "", total: 0, sold: 0, perFC: [] };
        var qty = Number(row.Qty) || 0, sold = Number(row.Sold) || 0;
        byProduct[pid].total += qty;
        byProduct[pid].sold += sold;
        byProduct[pid].perFC.push({ fc: row.FC, qty: qty, sold: sold });
      });
      setLedger(latestDate ? { reportDate: latestDate, reportDays: 1, products: Object.keys(byProduct).map(function (pid) { return byProduct[pid]; }) } : null);
    } catch (e) { setLedgerHistory([]); }
  }
  // Sheets stores FBA_Ledger_Snapshots.ReportDate as a real date, not text, so
  // the API returns an ISO timestamp taken at IST midnight — 2026-07-26 arrives
  // as "2026-07-25T18:30:00.000Z". Slicing that string alone would display the
  // wrong day, so shift back into IST before taking the date part. A plain
  // "YYYY-MM-DD" value passes straight through, in case the column is ever
  // reformatted as text. Every read of ReportDate goes through this, so the
  // keys used for comparison and for display can never drift apart.
  function ledgerDate(v) {
    var s = String(v == null ? "" : v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    var d = new Date(s);
    if (isNaN(d.getTime())) return s;
    return new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  }
  function ledgerHistoryDates() {
    var set = {};
    (ledgerHistory || []).forEach(function (r) { set[ledgerDate(r.ReportDate)] = true; });
    return Object.keys(set).sort();
  }
  function prevWeekQty(productID, fc) {
    var dates = ledgerHistoryDates();
    if (dates.length < 2) return null;
    var prevDate = dates[dates.length - 2]; // second-most-recent cutoff
    var row = (ledgerHistory || []).find(function (r) { return r.ProductID === productID && r.FC === fc && ledgerDate(r.ReportDate) === prevDate; });
    return row ? { qty: parseFloat(row.Qty) || 0, date: prevDate } : null;
  }
  function deltaChip(curQty, prev) {
    if (!prev) return /*#__PURE__*/React.createElement("span", { style: { fontSize: 9.5, color: "#c8b9a3" } }, "no prior week");
    var d = curQty - prev.qty;
    var c = d > 0 ? "#5f7a4f" : d < 0 ? "#b23a2e" : "#a89680";
    var arrow = d > 0 ? "▲" : d < 0 ? "▼" : "→";
    return /*#__PURE__*/React.createElement("span", { style: { fontSize: 9.5, fontWeight: 700, color: c } }, arrow + " " + (d > 0 ? "+" : "") + d + " vs " + prev.date);
  }

  async function loadShipments() {
    setShpErr("");
    try {
      var data = await api("getFbaShipments", { includeLines: "true" });
      setShipments(Array.isArray(data) ? data : []);
    } catch (e) { setShpErr(e.message); }
  }

  async function submitShipment() {
    setShpBusy(true);
    try {
      var lines = shpLines.filter(function (l) { return l.productID && l.expectedQty; }).map(function (l) { return { productID: l.productID, expectedQty: l.expectedQty }; });
      var amazonReferenceID = String(shpAmazonRef || "").trim().toUpperCase();
      if (!amazonReferenceID) throw new Error("Amazon Shipment ID / Reference is required.");
      if (!shpFC) throw new Error("Destination FC is required.");
      if (!lines.length) throw new Error("Add at least one product line with an expected quantity.");
      var freebieLine = lines.find(function (line) {
        var product = (products || []).find(function (item) { return item.ProductID === line.productID; });
        return product && String(product.ItemType || "").trim().toLowerCase() === "freebie";
      });
      if (freebieLine) throw new Error("Freebies are not shipment-plan lines. Add the actual packed freebie later in the FBA Dispatch screen; it will be saved as a separate Samples draft.");
      await apiWrite("createFbaShipment", user.email, { amazonReferenceID: amazonReferenceID, destinationFC: shpFC, expectedDeliveryDate: shpEDD, lines: lines });
      notify("✅ Shipment created");
      setShpFormOpen(false); setShpAmazonRef(""); setShpFC(""); setShpEDD(""); setShpLines([{ productID: "", expectedQty: "" }]);
      loadShipments();
    } catch (e) { notify("❌ " + e.message); }
    setShpBusy(false);
  }

  async function openLinkPicker(shipmentID) {
    setLinkForShipment(shipmentID);
    setUnlinkedMovs(null);
    try {
      // Fetch each FBA type separately with lines included, rather than one
      // getMovements({}) call across all types — that call caps at the most
      // recent 100 movements of ANY type, which could silently drop an older
      // FBA movement on a busy day. Also pulls product lines + destination FC
      // so the picker shows enough to actually tell shipments apart, instead
      // of just a bare MovementID + date.
      var _dispatch = await api("getMovements", { movementType: "FBA Dispatch", includeLines: "true", limit: "200" });
      var _receipt  = await api("getMovements", { movementType: "FBA Receipt",  includeLines: "true", limit: "200" });
      var all = (Array.isArray(_dispatch) ? _dispatch : []).concat(Array.isArray(_receipt) ? _receipt : []);
      var candidates = all.filter(function (m) {
        return m.Status === "Approved" && !m.AmazonShipmentID;
      });
      candidates.sort(function (a, b) { return _idNumFE(b.MovementID) - _idNumFE(a.MovementID); });
      setUnlinkedMovs(candidates);
    } catch (e) { setUnlinkedMovs([]); notify("❌ " + e.message); }
  }

  async function linkMovement(movementID) {
    setShpBusy(true);
    try {
      await apiWrite("linkMovementToShipment", user.email, { movementID: movementID, shipmentID: linkForShipment });
      notify("✅ Linked " + movementID + " to " + linkForShipment);
      setLinkForShipment(null); setUnlinkedMovs(null);
      loadShipments();
    } catch (e) { notify("❌ " + e.message); }
    setShpBusy(false);
  }

  async function unlinkMovement(movementID, shipmentID) {
    var reason = window.prompt("Reason for unlinking " + movementID + " from " + shipmentID + " (required):");
    if (!reason || !reason.trim()) { if (reason !== null) notify("❌ A reason is required to unlink."); return; }
    setShpBusy(true);
    try {
      await apiWrite("unlinkMovementFromShipment", user.email, { movementID: movementID, reason: reason.trim() });
      notify("✅ Unlinked " + movementID + " from " + shipmentID);
      loadShipments();
    } catch (e) { notify("❌ " + e.message); }
    setShpBusy(false);
  }

  function nameOfProduct(pid) { var p = (products || []).find(function (x) { return x.ProductID === pid; }); return p ? p.ProductName : pid; }
  function _idNumFE(v) { var m = String(v == null ? "" : v).match(/(\d+)\s*$/); return m ? parseInt(m[1], 10) : 0; }
  // Shared header treatment (2026-07-24 visual pass) so all 5 sub-tabs read
  // as one consistent module instead of each having grown its own header style.
  function sectionHead(icon, title, subtitle) {
    return /*#__PURE__*/React.createElement("div", { style: { marginBottom: 10 } },
      /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 16, fontWeight: 600, color: "#2c211a" } }, icon + " " + title),
      subtitle && /*#__PURE__*/React.createElement("div", { style: { fontSize: 11.5, color: "#a89680", marginTop: 1 } }, subtitle));
  }

  React.useEffect(function () {
    if (sub === "shipments" && shipments === null) loadShipments();
    // Analytics needs shipment data too (shipment plan accuracy), plus its own
    // movement/reconciliation data — load whichever piece isn't loaded yet.
    if (sub === "analytics") {
      if (shipments === null) loadShipments();
      if (amzMovs === null) loadAmazonAnalytics();
    }
    // Locations–FC, Recommendations, and Analytics all need dated ledger
    // history for their prior-snapshot deltas/trend.
    if ((sub === "upload" || sub === "fc" || sub === "reco" || sub === "analytics") && ledgerHistory === null) loadLedgerHistory();
  }, [sub]);

  function splitCSV(line) { var out = [], cur = "", q = false; for (var i = 0; i < line.length; i++) { var c = line[i]; if (c === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (c === "," && !q) { out.push(cur); cur = ""; } else cur += c; } out.push(cur); return out; }
  function fbaStockOf(pid) { var t = 0; (stock || []).forEach(function (s) { if (s.ProductID === pid && s.LocationID === "AMAZON_FBA") t += Number(s.Quantity) || 0; }); return t; }
  var AVEE_FBA_IDENTIFIERS = { B0CZP73V3Y: true, X0020QXF2F: true };
  function isAveeFbaRow(asin, fnsku, title, brand) {
    var identities = [asin, fnsku].map(function (value) { return String(value || "").trim().toUpperCase(); });
    if (identities.some(function (value) { return !!AVEE_FBA_IDENTIFIERS[value]; })) return true;
    return /(^|[^A-Z0-9])AVEE(?:\s+KIDS)?([^A-Z0-9]|$)/i.test([title, brand].join(" "));
  }

  function handleFile(file) {
    if (!file) return;
    setError("");
    var reader = new FileReader();
    reader.onload = function (e) {
      try {
        var text = e.target.result;
        var lines = text.split(/\r?\n/).filter(function (l) { return l.trim(); });
        if (!lines.length) { setError("That file is empty."); return; }
        var isTab = lines[0].indexOf("\t") !== -1 && lines[0].indexOf(",") === -1;
        var pl = isTab ? function (l) { return l.split("\t").map(function (x) { return x.replace(/^"|"$/g, "").trim(); }); } : function (l) { return splitCSV(l).map(function (x) { return x.replace(/^"|"$/g, "").trim(); }); };
        var header = pl(lines[0]), H = {};
        header.forEach(function (h, i) { H[h.toLowerCase()] = i; });
        if (H["amazon-order-id"] !== undefined) { setError("This is the All Orders report. Please upload Inventory Ledger — Summary view."); return; }
        var hasEnd = H["ending warehouse balance"] !== undefined, hasDisp = H["disposition"] !== undefined, hasAsin = H["asin"] !== undefined;
        if (H["event type"] !== undefined && !hasEnd) { setError("This is the Ledger Detailed view. Switch to the Summary view and download again."); return; }
        if (!(hasEnd && hasDisp && hasAsin)) { setError("Unrecognised file. Upload Inventory Ledger — Summary (needs ASIN, Disposition, Ending Warehouse Balance)."); return; }
        var iAsin = H["asin"], iFnsku = H["fnsku"], iTitle = H["title"] !== undefined ? H["title"] : H["product name"], iBrand = H["brand"], iDisp = H["disposition"], iEnd = H["ending warehouse balance"], iDate = H["date"], iLoc = H["location"], iShip = H["customer shipments"];
        function normaliseReportDate(raw) {
          var value = String(raw || "").trim();
          var iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
          if (iso) return iso[1] + "-" + iso[2] + "-" + iso[3];
          var us = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
          if (us) return us[3] + "-" + ("0" + us[1]).slice(-2) + "-" + ("0" + us[2]).slice(-2);
          var parsed = new Date(value);
          return isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0, 10);
        }
        var parsedRows = [], datesSet = {}, dateSeen = "", ignoredAveeByAsin = {};
        for (var r = 1; r < lines.length; r++) {
          var c = pl(lines[r]);
          if (String(c[iDisp]).toUpperCase() !== "SELLABLE") continue;
          var a = c[iAsin]; if (!a) continue;
          var fnsku = iFnsku !== undefined ? c[iFnsku] : "";
          var title = iTitle !== undefined ? c[iTitle] : "";
          var brand = iBrand !== undefined ? c[iBrand] : "";
          if (isAveeFbaRow(a, fnsku, title, brand)) { ignoredAveeByAsin[a] = true; continue; }
          var fc = (iLoc !== undefined && c[iLoc]) ? c[iLoc] : "FBA";
          var end = parseFloat(c[iEnd]) || 0;
          var ship = (iShip !== undefined) ? Math.abs(parseFloat(c[iShip]) || 0) : 0;
          var rowDate = iDate !== undefined ? normaliseReportDate(c[iDate]) : "";
          if (rowDate) datesSet[rowDate] = 1;
          parsedRows.push({ asin: a, fc: fc, ending: end, shipped: ship, date: rowDate });
        }
        var reportDates = Object.keys(datesSet).sort();
        dateSeen = reportDates.length ? reportDates[reportDates.length - 1] : "";
        var asinQty = {}, endFC = {}, shipTot = {}, shipFC = {};
        parsedRows.forEach(function (row) {
          // Customer shipments are a period flow, but ending warehouse balance
          // is a point-in-time value. For a multi-date Summary report, using
          // every ending balance would multiply current stock; keep only the
          // newest report date while retaining the full-period shipped total.
          shipTot[row.asin] = (shipTot[row.asin] || 0) + row.shipped;
          shipFC[row.asin] = shipFC[row.asin] || {}; shipFC[row.asin][row.fc] = (shipFC[row.asin][row.fc] || 0) + row.shipped;
          if (dateSeen && row.date !== dateSeen) return;
          asinQty[row.asin] = (asinQty[row.asin] || 0) + row.ending;
          endFC[row.asin] = endFC[row.asin] || {}; endFC[row.asin][row.fc] = (endFC[row.asin][row.fc] || 0) + row.ending;
        });
        var a2p = {}; (products || []).forEach(function (p) { if (p.AmazonASIN) a2p[String(p.AmazonASIN).trim()] = p; });
        var mapped = [], unm = [], snapProducts = [];
        Object.keys(asinQty).forEach(function (a) {
          var p = a2p[a];
          if (!p) { unm.push({ asin: a, qty: asinQty[a] }); return; }
          var sys = fbaStockOf(p.ProductID);
          mapped.push({ productID: p.ProductID, name: p.ProductName, asin: a, sys: sys, ledger: asinQty[a], delta: asinQty[a] - sys });
          var perFC = Object.keys(endFC[a] || {}).map(function (fc) { return { fc: fc, qty: endFC[a][fc], sold: (shipFC[a] && shipFC[a][fc]) || 0 }; }).filter(function (x) { return x.qty !== 0 || x.sold !== 0; }).sort(function (x, y) { return y.qty - x.qty; });
          snapProducts.push({ productID: p.ProductID, name: p.ProductName, fnsku: p.FNSKU || "", total: asinQty[a], sold: shipTot[a] || 0, perFC: perFC });
        });
        mapped.sort(function (x, y) { return Math.abs(y.delta) - Math.abs(x.delta); });
        if (!mapped.length) {
          if (Object.keys(ignoredAveeByAsin).length) setError("This report contains only Avee inventory. Avee is excluded from Syoat and nothing was imported.");
          else setError("No Syoat products matched by ASIN. Check the AmazonASIN column in your Products sheet.");
          return;
        }
        var rd = dateSeen;
        var reportDays = Math.max(1, Object.keys(datesSet).length);
        var snapshot = { reportDate: rd, reportDays: reportDays, savedAt: new Date().toISOString().slice(0, 16).replace("T", " "), products: snapProducts };
        setLedger(snapshot);
        payloadRef.current = { text: text, name: file.name, mime: isTab ? "text/plain" : "text/csv" };
        var activeSameDateRow = (ledgerHistory || []).find(function (row) { return ledgerDate(row.ReportDate) === rd && row.ImportKey; });
        setSameDateImport(activeSameDateRow ? { importKey: activeSameDateRow.ImportKey, reportDate: rd } : null);
        setReportDate(rd); setPreview(mapped); setUnmapped(unm); setIgnoredAvee(Object.keys(ignoredAveeByAsin).sort()); setStep("preview");
      } catch (err) { setError("Couldn't read the file: " + err.message); }
    };
    reader.readAsText(file);
  }
  function confirmImport() {
    if (sameDateImport && !window.confirm("Replace the active " + reportDate + " snapshot with this corrected file? The earlier upload will remain in audit history, only unresolved evidence will be superseded, and stock will not change.")) return;
    setBusy(true);
    (async function () {
      try {
        var items = preview.filter(function (x) { return x.delta !== 0; }).map(function (x) { return { productID: x.productID, ledgerQty: x.ledger }; });
        // Flatten the FULL per-product-per-FC breakdown (not just the delta
        // products) so week-over-week history has every FC's real number for
        // this dated upload, not only the ones that happened to need an
        // adjustment. Source: the same `ledger` state Locations–FC/Recommendations
        // already read from.
        var fcSnapshot = [];
        (ledger && ledger.products || []).forEach(function (p) {
          (p.perFC || []).forEach(function (fc) {
            fcSnapshot.push({ productID: p.productID, fc: fc.fc, qty: fc.qty, sold: fc.sold });
          });
        });
        // A "perfectly matched" week (no adjustments needed) must NOT skip
        // saving this week's history row — only skip the whole call if there's
        // truly nothing to send at all (no deltas AND no FC breakdown, e.g. an
        // empty/corrupt parse).
        if (!items.length && !fcSnapshot.length) { notify("✅ FBA already matches the ledger — nothing to adjust."); resetUp(); if (props.onCountCreated) props.onCountCreated(); return; }
        var fp = payloadRef.current || {};
        var res = await apiWritePost("createFbaReconciliation", user.email, { items: items, fileText: fp.text, fileName: fp.name, fileMime: fp.mime, reportDate: reportDate, fcSnapshot: fcSnapshot, supersedeImportKey: sameDateImport ? sameDateImport.importKey : "" });
        notify("✅ Report saved. " + (res.pendingReviewCount != null ? res.pendingReviewCount : items.length) + " variance(s) need review; stock was not changed." + (res.supersededReviewCount ? " " + res.supersededReviewCount + " unresolved row(s) from the earlier same-date upload were superseded." : "") + (res.ignoredAveeRows ? " " + res.ignoredAveeRows + " Avee row(s) were ignored." : "") + (res.ledgerArchived ? " Ledger archived privately in Drive." : ""));
        await loadLedgerHistory();
        resetUp(); if (props.onCountCreated) props.onCountCreated();
      } catch (e) { notify("❌ " + e.message); }
      setBusy(false);
    })();
  }
  function resetUp() { setStep("upload"); setPreview([]); setUnmapped([]); setIgnoredAvee([]); setSameDateImport(null); setError(""); setBusy(false); if (fileRef.current) fileRef.current.value = ""; }

  // Freshness chip: uploads are irregular, often weekly. The gap between the
  // latest report cutoff and today is a meaningful, always-visible signal.
  var daysSinceUpload = null;
  if (ledger && ledger.reportDate) {
    var _rd = new Date(ledger.reportDate);
    if (!isNaN(_rd.getTime())) daysSinceUpload = Math.floor((Date.now() - _rd.getTime()) / 86400000);
  }
  var freshChip = daysSinceUpload === null
    ? /*#__PURE__*/React.createElement("span", { style: { fontSize: 10, color: "#c9b49a" } }, "No ledger uploaded yet")
    : /*#__PURE__*/React.createElement("span", { style: { fontSize: 10, fontWeight: 700, color: daysSinceUpload > 8 ? "#f0a882" : "#c9e6b4", background: daysSinceUpload > 8 ? "#5a3a24" : "#2f4a30", padding: "3px 9px", borderRadius: 20 } }, daysSinceUpload > 8 ? "⚠️ " + daysSinceUpload + "d since last FBA upload" : daysSinceUpload + "d since last FBA upload");
  var hero = /*#__PURE__*/React.createElement("div", { style: { background: "linear-gradient(140deg,#241b14,#463017)", borderRadius: 18, padding: "18px", marginBottom: 14, color: "#f2e7d5" } }, /*#__PURE__*/React.createElement("div", { style: { display: "flex", alignItems: "center", gap: 12 } }, /*#__PURE__*/React.createElement("div", { style: { width: 46, height: 46, borderRadius: 12, background: "#fff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 } }, /*#__PURE__*/React.createElement(AmazonIcon, { size: 32, color: "#241b14" })), /*#__PURE__*/React.createElement("div", { style: { flex: 1, minWidth: 0 } }, /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 21, fontWeight: 600 } }, "Amazon FBA"), /*#__PURE__*/React.createElement("div", { style: { fontSize: 11, color: "#c9b49a", marginTop: 1 } }, "Dated ledger · FC stock · shipments · analytics"))), /*#__PURE__*/React.createElement("div", { style: { marginTop: 12, display: "flex", justifyContent: "flex-end" } }, freshChip));

  var SUBS = [{ k: "upload", l: "⬆️ Upload" }, { k: "fc", l: "🏬 Locations – FC" }, { k: "reco", l: "📦 Recommendations" }, { k: "shipments", l: "🚢 Shipments" }, { k: "analytics", l: "📊 Analytics" }];
  var subnav = /*#__PURE__*/React.createElement("div", { style: { display: "flex", background: "#f5ecdc", border: "1px solid #e7d9c4", borderRadius: 13, padding: 4, gap: 3, marginBottom: 14 } }, SUBS.map(function (x) { var on = sub === x.k; return /*#__PURE__*/React.createElement("button", { key: x.k, onClick: function () { setSub(x.k); }, style: { flex: 1, border: "none", background: on ? "#2a201a" : "transparent", color: on ? "#f4ead8" : "#6f6152", padding: "9px 4px", borderRadius: 9, fontSize: 11.5, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", boxShadow: on ? "0 1px 4px rgba(0,0,0,0.15)" : "none" } }, x.l); }));

  var guide = /*#__PURE__*/React.createElement("div", { style: { ...card, padding: 14, marginBottom: 14 } }, /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 16, fontWeight: 600, marginBottom: 6 } }, "📋 How to pull this report"), /*#__PURE__*/React.createElement("div", { style: { fontSize: 12.5, color: "#6f6152", lineHeight: 1.7 } }, "Seller Central → Reports → Fulfilment → ", /*#__PURE__*/React.createElement("b", null, "Inventory Ledger"), " → View: ", /*#__PURE__*/React.createElement("b", null, "Summary"), " → latest date → Download (CSV or TXT)."), /*#__PURE__*/React.createElement("div", { style: { marginTop: 8, fontSize: 11.5, color: "#5f7a4f", fontWeight: 600 } }, "✅ Right file: Inventory Ledger — Summary"), /*#__PURE__*/React.createElement("div", { style: { fontSize: 11.5, color: "#b23a2e", fontWeight: 600 } }, "❌ Not the Detailed view · Not All Orders · Not Manage Inventory"));

  function uploadTab() {
    if (step === "preview") {
      var totAdj = preview.filter(function (x) { return x.delta !== 0; }).length;
      return /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", margin: "2px 2px 10px" } }, /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 18, fontWeight: 600 } }, "Reconcile preview"), /*#__PURE__*/React.createElement("div", { style: { fontSize: 11.5, color: "#a89680" } }, reportDate ? "Ledger date " + reportDate : "")), sameDateImport && /*#__PURE__*/React.createElement("div", { style: { background: "#f4e7c8", border: "1px solid #e8d09a", borderRadius: 12, padding: "11px 13px", marginBottom: 10, fontSize: 11.5, color: "#6b5326", lineHeight: 1.5 } }, /*#__PURE__*/React.createElement("b", null, "Corrected same-date report: "), "The earlier upload stays in audit history. This file becomes the active snapshot and only unresolved earlier evidence is superseded. Stock does not change."), /*#__PURE__*/React.createElement("div", { style: { ...card, padding: "6px 14px 10px" } }, /*#__PURE__*/React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1.6fr .7fr .7fr .7fr", gap: 6, padding: "9px 0", borderBottom: "1px solid #e7d9c4", fontSize: 10, letterSpacing: "0.05em", textTransform: "uppercase", color: "#a89680", fontWeight: 700 } }, /*#__PURE__*/React.createElement("span", null, "Product"), /*#__PURE__*/React.createElement("span", { style: { textAlign: "center" } }, "System"), /*#__PURE__*/React.createElement("span", { style: { textAlign: "center" } }, "Ledger"), /*#__PURE__*/React.createElement("span", { style: { textAlign: "center" } }, "Δ")), preview.map(function (x) { var dc = x.delta === 0 ? "#a89680" : x.delta > 0 ? "#5f7a4f" : "#b23a2e"; return /*#__PURE__*/React.createElement("div", { key: x.productID, style: { display: "grid", gridTemplateColumns: "1.6fr .7fr .7fr .7fr", gap: 6, alignItems: "center", padding: "9px 0", borderBottom: "1px solid #f0ebe2", fontSize: 12.5 } }, /*#__PURE__*/React.createElement("span", { style: { fontWeight: 600, color: "#2c211a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, (x.name || x.productID).replace("Syoat ", "")), /*#__PURE__*/React.createElement("span", { style: { textAlign: "center", fontFamily: "Fraunces,serif", fontWeight: 600, color: "#6f6152" } }, x.sys), /*#__PURE__*/React.createElement("span", { style: { textAlign: "center", fontFamily: "Fraunces,serif", fontWeight: 600 } }, x.ledger), /*#__PURE__*/React.createElement("span", { style: { textAlign: "center", fontFamily: "Fraunces,serif", fontWeight: 700, color: dc } }, x.delta > 0 ? "+" + x.delta : x.delta)); })), ignoredAvee.length > 0 && /*#__PURE__*/React.createElement("div", { style: { background: "#edf4e8", border: "1px solid #c7d8bb", borderRadius: 12, padding: "10px 13px", marginTop: 10, fontSize: 11.5, color: "#49613d" } }, /*#__PURE__*/React.createElement("b", null, "Avee excluded: "), ignoredAvee.length + " ASIN(s) were ignored and are not included in Syoat counts, FC stock or analytics."), unmapped.length > 0 && /*#__PURE__*/React.createElement("div", { style: { background: "#f4e7c8", border: "1px solid #e8d09a", borderRadius: 12, padding: "10px 13px", marginTop: 10, fontSize: 11.5, color: "#6b5326" } }, /*#__PURE__*/React.createElement("b", null, "⚠️ " + unmapped.length + " unmapped Syoat ASIN(s) — not adjusted: "), unmapped.map(function (u) { return u.asin + " (" + u.qty + ")"; }).join(", ")), /*#__PURE__*/React.createElement("div", { style: { fontSize: 11.5, color: "#6f6152", margin: "12px 2px" } }, totAdj + " product(s) will get a pending Amazon evidence row. This does not change stock."), /*#__PURE__*/React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1fr 2fr", gap: 10 } }, /*#__PURE__*/React.createElement("button", { onClick: resetUp, disabled: busy, style: { border: "1px solid #e0d2bd", background: "transparent", color: "#6f6152", borderRadius: 12, padding: "12px", fontSize: 13, fontWeight: 600, cursor: "pointer" } }, "Cancel"), /*#__PURE__*/React.createElement("button", { onClick: confirmImport, disabled: busy, style: { border: "none", background: busy ? "#c8b9a3" : "#2a201a", color: "#f4ead8", borderRadius: 12, padding: "12px", fontSize: 13, fontWeight: 700, cursor: busy ? "wait" : "pointer" } }, busy ? "Saving…" : sameDateImport ? "Confirm · replace same-date snapshot" : "Confirm · create " + totAdj + " evidence row(s)")));
    }
    return /*#__PURE__*/React.createElement("div", null, sectionHead("⬆️", "Upload FBA Inventory Ledger", "Irregular dated snapshot — often weekly, with no fixed upload day"), guide, /*#__PURE__*/React.createElement("div", { onDragOver: function (e) { e.preventDefault(); setDrag(true); }, onDragLeave: function () { setDrag(false); }, onDrop: function (e) { e.preventDefault(); setDrag(false); if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]); }, onClick: function () { if (fileRef.current) fileRef.current.click(); }, style: { border: "2px dashed " + (drag ? "#bd5d38" : "#e0d2bd"), borderRadius: 16, padding: "40px 20px", textAlign: "center", cursor: "pointer", background: drag ? "#bd5d3808" : "#f5ecdc" } }, /*#__PURE__*/React.createElement("input", { ref: fileRef, type: "file", accept: ".csv,.txt,.tsv", style: { display: "none" }, onChange: function (e) { handleFile(e.target.files[0]); } }), /*#__PURE__*/React.createElement("div", { style: { fontSize: 34 } }, "⬆️"), /*#__PURE__*/React.createElement("div", { style: { fontWeight: 700, fontSize: 15, color: "#2c211a", marginTop: 8 } }, "Choose Ledger file or drop here"), /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#a89680", marginTop: 4 } }, "CSV or TXT · nothing changes until you confirm the preview")), error && /*#__PURE__*/React.createElement("div", { style: { background: "#f3dcd5", border: "1px solid #e3b7ad", borderRadius: 12, padding: "12px 15px", marginTop: 12, fontSize: 12.5, color: "#b23a2e", fontWeight: 600 } }, "❌ " + error));
  }

  function emptyLedger(msg) { return /*#__PURE__*/React.createElement("div", { style: { ...card, textAlign: "center", padding: 30, color: "#a89680", fontSize: 13 } }, /*#__PURE__*/React.createElement("div", { style: { fontSize: 26, marginBottom: 8 } }, "🏬"), msg, /*#__PURE__*/React.createElement("button", { onClick: function () { setSub("upload"); }, style: { display: "block", margin: "14px auto 0", border: "none", background: "#2a201a", color: "#f4ead8", borderRadius: 11, padding: "9px 18px", fontSize: 12.5, fontWeight: 700, cursor: "pointer" } }, "Go to Upload")); }

  function fcTab() {
    if (!ledger || !ledger.products || !ledger.products.length) return emptyLedger("Upload a ledger first to see fulfilment-centre stock.");
    var days = ledger.reportDays || 1;
    // Per-product demand/status computed once, shared by both mobile and
    // desktop renders below — same classification recoTab already uses
    // (TRANSIT_DAYS/TARGET_DAYS thresholds), so "low" here means the same
    // thing "Ship now" means on the Recommendations sub-tab.
    var rows = ledger.products.slice().sort(function (a, b) { return b.total - a.total; }).map(function (p) {
      var V = p.sold / days;
      var N = p.perFC.length || 1;
      var evenShare = V / N;
      var fcsWithStatus = p.perFC.map(function (fc) {
        var demand = Math.max(fc.sold / days, evenShare);
        return { fc: fc.fc, qty: fc.qty, sold: fc.sold, region: regionOf(fc.fc), status: fcCellStatus(fc.qty, demand) };
      });
      var lowCount = fcsWithStatus.filter(function (x) { return x.status.key === "low"; }).length;
      var summary = V <= 0 ? { t: "No recent sales", c: "#a89680" } : lowCount > 0 ? { t: lowCount + " of " + fcsWithStatus.length + " centres low", c: "#b23a2e" } : { t: "All centres healthy", c: "#5f7a4f" };
      return { p: p, fcsWithStatus: fcsWithStatus, summary: summary };
    });

    // Union of every FC code across all products, ordered by region then
    // code — gives the desktop matrix a stable, consistent column set even
    // if one product's ledger rows skip an FC another product has.
    var allFC = {};
    rows.forEach(function (r) { r.fcsWithStatus.forEach(function (x) { allFC[x.fc] = x.region; }); });
    var fcCols = Object.keys(allFC).sort(function (a, b) {
      var ra = REGION_ORDER.indexOf(allFC[a]), rb = REGION_ORDER.indexOf(allFC[b]);
      return ra !== rb ? ra - rb : a.localeCompare(b);
    });
    var regionSpans = []; // [{region, count}] in fcCols order, for the two-tier header
    fcCols.forEach(function (fc) {
      var r = allFC[fc];
      var last = regionSpans[regionSpans.length - 1];
      if (last && last.region === r) last.count++; else regionSpans.push({ region: r, count: 1 });
    });

    var head = sectionHead("🏬", "Fulfilment-Centre Stock", "From the " + (ledger.reportDate || "latest") + " dated upload (" + days + "-day report)");

    // ---- Mobile: dropdown cards, collapsed by default ----
    var mobile = /*#__PURE__*/React.createElement("div", { className: "syoat-mobile-only" }, rows.map(function (r) {
      var open = !!fcExpanded[r.p.productID];
      var byReg = {};
      r.fcsWithStatus.forEach(function (x) { (byReg[x.region] = byReg[x.region] || []).push(x); });
      return /*#__PURE__*/React.createElement("div", { key: r.p.productID, style: { ...card, marginBottom: 10, overflow: "hidden" } },
        /*#__PURE__*/React.createElement("div", { onClick: function () { toggleFcExpand(r.p.productID); }, style: { padding: "12px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer" } },
          /*#__PURE__*/React.createElement("div", { style: { minWidth: 0 } },
            /*#__PURE__*/React.createElement("div", { style: { fontSize: 13.5, fontWeight: 700, color: "#2c211a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, (r.p.name || r.p.productID).replace("Syoat ", "")),
            /*#__PURE__*/React.createElement("div", { style: { fontSize: 11, color: r.summary.c, marginTop: 2, fontWeight: 600 } }, r.summary.t)),
          /*#__PURE__*/React.createElement("div", { style: { display: "flex", alignItems: "center", gap: 9, flexShrink: 0 } },
            /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 17, fontWeight: 600, color: "#2c211a" } }, r.p.total),
            /*#__PURE__*/React.createElement("span", { style: { fontSize: 12, color: "#a89680", display: "inline-block", transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s" } }, "▾"))),
        open && /*#__PURE__*/React.createElement("div", { style: { padding: "0 14px 14px" } },
          REGION_ORDER.filter(function (rg) { return byReg[rg]; }).map(function (rg) {
            return /*#__PURE__*/React.createElement("div", { key: rg, style: { marginBottom: 6 } },
              /*#__PURE__*/React.createElement("div", { style: { fontSize: 9.5, fontWeight: 700, color: "#a89680", textTransform: "uppercase", letterSpacing: "0.04em", margin: "4px 0" } }, rg),
              /*#__PURE__*/React.createElement("div", { style: { display: "flex", flexWrap: "wrap", gap: 5 } }, byReg[rg].map(function (x) {
                return /*#__PURE__*/React.createElement("span", { key: x.fc, style: { background: x.status.bg, color: x.status.fg, fontSize: 11, fontWeight: 600, padding: "4px 8px", borderRadius: 7 } }, x.fc + " " + x.qty);
              })));
          }),
          /*#__PURE__*/React.createElement("div", { style: { display: "flex", gap: 10, marginTop: 8, paddingTop: 8, borderTop: "1px solid #e7d9c4", fontSize: 9.5, color: "#a89680" } },
            /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("span", { style: { display: "inline-block", width: 7, height: 7, borderRadius: 2, background: "#f7c1c1", marginRight: 3 } }), "low"),
            /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("span", { style: { display: "inline-block", width: 7, height: 7, borderRadius: 2, background: "#facd90", marginRight: 3 } }), "watch"),
            /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("span", { style: { display: "inline-block", width: 7, height: 7, borderRadius: 2, background: "#c0dd97", marginRight: 3 } }), "healthy"))));
    }));

    // ---- Desktop: full matrix, every FC as a column ----
    var desktop = /*#__PURE__*/React.createElement("div", { className: "syoat-desktop-only" },
      /*#__PURE__*/React.createElement("div", { style: { overflowX: "auto", ...card, padding: 0 } },
        /*#__PURE__*/React.createElement("table", { style: { borderCollapse: "collapse", fontSize: 12, width: "100%" } },
          /*#__PURE__*/React.createElement("thead", null,
            /*#__PURE__*/React.createElement("tr", null,
              /*#__PURE__*/React.createElement("td", { style: { padding: "6px 12px", background: "#f5ecdc" } }),
              regionSpans.map(function (rs, i) { return /*#__PURE__*/React.createElement("td", { key: i, colSpan: rs.count, style: { padding: "5px 8px", background: "#f5ecdc", fontSize: 9.5, fontWeight: 700, color: "#a89680", textTransform: "uppercase", letterSpacing: "0.04em", textAlign: "center" } }, rs.region); }),
              /*#__PURE__*/React.createElement("td", { style: { padding: "5px 8px", background: "#f5ecdc" } })),
            /*#__PURE__*/React.createElement("tr", { style: { borderBottom: "1px solid #e7d9c4" } },
              /*#__PURE__*/React.createElement("td", { style: { padding: "8px 12px", fontWeight: 700, color: "#2c211a" } }, "Product"),
              fcCols.map(function (fc) { return /*#__PURE__*/React.createElement("td", { key: fc, style: { padding: "8px", textAlign: "center", color: "#a89680", fontWeight: 600 } }, fc); }),
              /*#__PURE__*/React.createElement("td", { style: { padding: "8px 12px", textAlign: "right", fontWeight: 700, color: "#2c211a" } }, "Total"))),
          /*#__PURE__*/React.createElement("tbody", null, rows.map(function (r, ri) {
            var byFC = {};
            r.fcsWithStatus.forEach(function (x) { byFC[x.fc] = x; });
            return /*#__PURE__*/React.createElement("tr", { key: r.p.productID, style: { borderBottom: ri < rows.length - 1 ? "1px solid #f0ebe2" : "none" } },
              /*#__PURE__*/React.createElement("td", { style: { padding: "8px 12px", fontWeight: 600, color: "#2c211a", whiteSpace: "nowrap" } }, (r.p.name || r.p.productID).replace("Syoat ", "")),
              fcCols.map(function (fc) {
                var x = byFC[fc];
                return /*#__PURE__*/React.createElement("td", { key: fc, style: { textAlign: "center", padding: "8px 4px", background: x ? x.status.bg : "transparent", color: x ? x.status.fg : "#c8b9a3", fontWeight: 600 } }, x ? x.qty : "–");
              }),
              /*#__PURE__*/React.createElement("td", { style: { padding: "8px 12px", textAlign: "right", fontWeight: 700, color: "#2c211a" } }, r.p.total));
          })))),
      /*#__PURE__*/React.createElement("div", { style: { display: "flex", gap: 12, marginTop: 8, fontSize: 10.5, color: "#a89680" } },
        /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("span", { style: { display: "inline-block", width: 8, height: 8, borderRadius: 2, background: "#f7c1c1", marginRight: 4 } }), "low"),
        /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("span", { style: { display: "inline-block", width: 8, height: 8, borderRadius: 2, background: "#facd90", marginRight: 4 } }), "watch"),
        /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("span", { style: { display: "inline-block", width: 8, height: 8, borderRadius: 2, background: "#c0dd97", marginRight: 4 } }), "healthy")));

    return /*#__PURE__*/React.createElement("div", null, head, mobile, desktop);
  }

  function recoTab() {
    if (!ledger || !ledger.products || !ledger.products.length) return emptyLedger("Upload a ledger first to get shipment recommendations.");
    var days = ledger.reportDays || 1;
    var rows = ledger.products.map(function (p) {
      var isCombo = String(p.productID).indexOf("PRD-C") === 0;
      var carton = isCombo ? 10 : 36;
      var V = p.sold / days;
      var N = p.perFC.length || 1;
      var evenShare = V / N;
      var cover = V > 0 ? p.total / V : Infinity;
      var needs = [];
      p.perFC.forEach(function (fc) {
        var demand = Math.max(fc.sold / days, evenShare);
        if (demand <= 0) return;
        if (fc.qty < demand * TRANSIT_DAYS) {
          var need = Math.max(0, Math.round(demand * TARGET_DAYS) - fc.qty);
          if (need > 0) needs.push({ fc: fc.fc, region: regionOf(fc.fc), stock: fc.qty, need: need });
        }
      });
      var rawTotal = needs.reduce(function (a, x) { return a + x.need; }, 0);
      var shipTotal = Math.round(rawTotal / carton) * carton;
      var alloc = [];
      if (shipTotal > 0 && rawTotal > 0) {
        needs.forEach(function (x) { alloc.push({ fc: x.fc, region: x.region, stock: x.stock, units: Math.round(shipTotal * x.need / rawTotal) }); });
        alloc = alloc.filter(function (a) { return a.units > 0; });
        var sum = alloc.reduce(function (a, x) { return a + x.units; }, 0);
        if (alloc.length && sum !== shipTotal) { alloc.sort(function (a, b) { return b.units - a.units; }); alloc[0].units += (shipTotal - sum); if (alloc[0].units < 0) alloc[0].units = 0; }
      }
      var regAlloc = {};
      alloc.forEach(function (a) { (regAlloc[a.region] = regAlloc[a.region] || []).push(a); });
      var status = V <= 0 ? "idle" : shipTotal > 0 ? "ship" : "ok";
      return { p: p, V: V, cover: cover, shipTotal: shipTotal, carton: carton, isCombo: isCombo, regAlloc: regAlloc, status: status };
    }).sort(function (a, b) { return b.shipTotal - a.shipTotal || a.cover - b.cover; });
    var SC = { ship: { c: "#b23a2e", bg: "#f3dcd5", t: "Ship now" }, ok: { c: "#5f7a4f", bg: "#e2e8d3", t: "Healthy" }, idle: { c: "#a89680", bg: "#eee6d9", t: "No sales" } };
    return /*#__PURE__*/React.createElement("div", null,
      sectionHead("📦", "Restock Recommendations", "Advisory only — nothing here writes anything until you plan a shipment"),
      /*#__PURE__*/React.createElement("div", { style: { background: "#f5ecdc", border: "1px solid #e7d9c4", borderRadius: 12, padding: "10px 13px", marginBottom: 12, fontSize: 11.5, color: "#6f6152", lineHeight: 1.6 } }, "Each centre is checked on its own cover (over " + days + "-day sales). Refill any FC below ", /*#__PURE__*/React.createElement("b", null, TRANSIT_DAYS + " days"), ", up to ", /*#__PURE__*/React.createElement("b", null, TARGET_DAYS + " days"), ". Totals rounded to whole cartons — ", /*#__PURE__*/React.createElement("b", null, "36 singles · 10 combos"), "."),
      rows.map(function (r) {
        var sc = SC[r.status];
        return /*#__PURE__*/React.createElement("div", { key: r.p.productID, style: { ...card, padding: 13, marginBottom: 11 } },
          /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 } }, /*#__PURE__*/React.createElement("div", { style: { minWidth: 0 } }, /*#__PURE__*/React.createElement("div", { style: { fontSize: 13.5, fontWeight: 700, color: "#2c211a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, (r.p.name || r.p.productID).replace("Syoat ", "")), /*#__PURE__*/React.createElement("div", { style: { fontSize: 10, color: "#a89680", marginTop: 1 } }, "FNSKU " + (r.p.fnsku || "—") + " · " + (r.isCombo ? "combo · 10/carton" : "single · 36/carton"))), /*#__PURE__*/React.createElement("span", { style: { background: sc.bg, color: sc.c, fontSize: 10, fontWeight: 700, padding: "3px 9px", borderRadius: 20, whiteSpace: "nowrap", flexShrink: 0 } }, sc.t)),
          /*#__PURE__*/React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginTop: 11 } }, [{ v: r.p.total, t: "At FBA" }, { v: r.V > 0 ? r.V.toFixed(1) + "/d" : "0", t: "Sales rate" }, { v: r.cover === Infinity ? "∞" : Math.round(r.cover) + "d", t: "Days cover" }].map(function (m) { return /*#__PURE__*/React.createElement("div", { key: m.t, style: { background: "#f5ecdc", borderRadius: 10, padding: "8px 6px", textAlign: "center" } }, /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 17, fontWeight: 600, color: "#2c211a" } }, m.v), /*#__PURE__*/React.createElement("div", { style: { fontSize: 9, color: "#a89680", textTransform: "uppercase", letterSpacing: "0.05em", marginTop: 2 } }, m.t)); })),
          r.shipTotal > 0
            ? /*#__PURE__*/React.createElement("div", null,
                /*#__PURE__*/React.createElement("div", { style: { marginTop: 11, background: "#2a201a", color: "#f4ead8", borderRadius: 11, padding: "10px 13px", display: "flex", justifyContent: "space-between", alignItems: "center" } }, /*#__PURE__*/React.createElement("span", { style: { fontSize: 12, fontWeight: 600 } }, "📦 Ship → FBA · " + (r.shipTotal / r.carton) + " carton" + (r.shipTotal / r.carton > 1 ? "s" : "")), /*#__PURE__*/React.createElement("span", { style: { fontFamily: "Fraunces,serif", fontSize: 18, fontWeight: 700, color: "#f0a882" } }, r.shipTotal + " units")),
                Object.keys(r.regAlloc).length > 0 && /*#__PURE__*/React.createElement("div", { style: { marginTop: 10 } },
                  /*#__PURE__*/React.createElement("div", { style: { fontSize: 10, fontWeight: 700, color: "#a89680", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 2 } }, "Low centres to refill"),
                  REGION_ORDER.filter(function (rg) { return r.regAlloc[rg]; }).map(function (rg) {
                    var list = r.regAlloc[rg];
                    var rtot = list.reduce(function (a, x) { return a + x.units; }, 0);
                    return /*#__PURE__*/React.createElement("div", { key: rg, style: { marginTop: 7 } },
                      /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between", fontSize: 10.5, fontWeight: 700, color: "#bd5d38", textTransform: "uppercase", letterSpacing: "0.05em" } }, /*#__PURE__*/React.createElement("span", null, rg), /*#__PURE__*/React.createElement("span", null, rtot + " u")),
                      list.map(function (a) {
                        var prev = prevWeekQty(r.p.productID, a.fc);
                        return /*#__PURE__*/React.createElement("div", { key: a.fc, style: { padding: "4px 0 4px 6px" } },
                          /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 } }, /*#__PURE__*/React.createElement("span", { style: { color: "#2c211a", fontWeight: 600 } }, a.fc + "  ·  now " + a.stock), /*#__PURE__*/React.createElement("span", { style: { fontFamily: "Fraunces,serif", fontWeight: 700, color: "#2c211a" } }, "send " + a.units)),
                          /*#__PURE__*/React.createElement("div", { style: { textAlign: "right", marginTop: 1 } }, deltaChip(a.stock, prev), prev && /*#__PURE__*/React.createElement("span", { style: { fontSize: 9, color: "#c8b9a3", marginLeft: 5 } }, prev.qty >= a.stock ? "— refill not yet reflected" : "— refill likely landed")));
                      }));
                  })))
            : /*#__PURE__*/React.createElement("div", { style: { marginTop: 11, fontSize: 11.5, color: "#5f7a4f", fontWeight: 600, textAlign: "center" } }, r.status === "idle" ? "No recent FBA sales — no shipment needed." : "✅ All centres above their minimum — no shipment needed."));
      }),
      /*#__PURE__*/React.createElement("div", { style: { fontSize: 10.5, color: "#a89680", margin: "4px 2px", lineHeight: 1.5 } }, "Note: totals are whole cartons; the split shows the low centres driving the refill. Amazon may reassign centres at Send-to-Amazon."));
  }

  function shipmentsTab() {
    return /*#__PURE__*/React.createElement("div", null,
      sectionHead("🚢", "Shipment Tracking", "Plan → approve and link the FBA Dispatch → record approved Amazon receipt evidence → status updates automatically. Dispatch and Receipt movements remain separate auditable records."),
      shpErr && /*#__PURE__*/React.createElement("div", { style: { background: "#fbeae7", color: "#b23a2e", padding: "8px 12px", borderRadius: 8, fontSize: 12, marginBottom: 12 } }, shpErr),
      canManageShipments && !shpFormOpen && /*#__PURE__*/React.createElement("button", { onClick: function () { setShpFormOpen(true); }, style: { ...btnS(), width: "100%", marginBottom: 14 } }, "+ New Shipment"),
      shpFormOpen && /*#__PURE__*/React.createElement("div", { style: { ...card, padding: 14, marginBottom: 14 } },
        /*#__PURE__*/React.createElement("div", { style: { fontWeight: 700, fontSize: 13, marginBottom: 10 } }, "New FBA Shipment"),
        /*#__PURE__*/React.createElement("label", { style: { fontSize: 11.5, fontWeight: 700, color: "#5a6b5b", display: "block", marginBottom: 3 } }, "Amazon Shipment ID / Reference"),
        /*#__PURE__*/React.createElement("input", { value: shpAmazonRef, onChange: function (e) { setShpAmazonRef(e.target.value.toUpperCase()); }, placeholder: "e.g. FBA15M...", autoCapitalize: "characters", style: { width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #ccd3c4", fontSize: 13, marginBottom: 10, boxSizing: "border-box" } }),
        /*#__PURE__*/React.createElement("label", { style: { fontSize: 11.5, fontWeight: 700, color: "#5a6b5b", display: "block", marginBottom: 3 } }, "Destination FC"),
        /*#__PURE__*/React.createElement("input", { value: shpFC, onChange: function (e) { setShpFC(e.target.value); }, placeholder: "e.g. HYD3", style: { width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #ccd3c4", fontSize: 13, marginBottom: 10, boxSizing: "border-box" } }),
        /*#__PURE__*/React.createElement("label", { style: { fontSize: 11.5, fontWeight: 700, color: "#5a6b5b", display: "block", marginBottom: 3 } }, "Expected delivery date (optional)"),
        /*#__PURE__*/React.createElement("input", { type: "date", value: shpEDD, onChange: function (e) { setShpEDD(e.target.value); }, style: { width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #ccd3c4", fontSize: 13, marginBottom: 10, boxSizing: "border-box" } }),
        /*#__PURE__*/React.createElement("div", { style: { fontSize: 11.5, fontWeight: 700, color: "#5a6b5b", marginBottom: 4 } }, "Product lines"),
        shpLines.map(function (line, idx) {
          return /*#__PURE__*/React.createElement("div", { key: idx, style: { display: "flex", gap: 6, marginBottom: 6 } },
            /*#__PURE__*/React.createElement("select", { value: line.productID, onChange: function (e) { var copy = shpLines.slice(); copy[idx] = { ...copy[idx], productID: e.target.value }; setShpLines(copy); }, style: { flex: 2, padding: "7px 8px", borderRadius: 8, border: "1px solid #ccd3c4", fontSize: 12.5 } },
              /*#__PURE__*/React.createElement("option", { value: "" }, "Select product…"),
              (products || []).filter(function (p) { return p.Status === "Active" && String(p.ItemType || "").trim().toLowerCase() !== "freebie"; }).map(function (p) { return /*#__PURE__*/React.createElement("option", { key: p.ProductID, value: p.ProductID }, p.ProductName); })),
            /*#__PURE__*/React.createElement("input", { type: "number", min: "1", value: line.expectedQty, onChange: function (e) { var copy = shpLines.slice(); copy[idx] = { ...copy[idx], expectedQty: e.target.value }; setShpLines(copy); }, placeholder: "Qty", style: { width: 70, padding: "7px 8px", borderRadius: 8, border: "1px solid #ccd3c4", fontSize: 12.5 } }),
            shpLines.length > 1 && /*#__PURE__*/React.createElement("button", { onClick: function () { setShpLines(shpLines.filter(function (_, i) { return i !== idx; })); }, style: { border: "none", background: "none", color: "#b23a2e", fontSize: 16, cursor: "pointer" } }, "×"));
        }),
        /*#__PURE__*/React.createElement("button", { onClick: function () { setShpLines(shpLines.concat([{ productID: "", expectedQty: "" }])); }, style: { ...ghost, fontSize: 11.5, padding: "5px 10px", marginBottom: 12 } }, "+ Add line"),
        /*#__PURE__*/React.createElement("div", { style: { display: "flex", gap: 8 } },
          /*#__PURE__*/React.createElement("button", { onClick: function () { setShpFormOpen(false); }, style: { ...ghost, flex: 1 } }, "Cancel"),
          /*#__PURE__*/React.createElement("button", { disabled: shpBusy, onClick: submitShipment, style: { ...btnS(), flex: 2, opacity: shpBusy ? 0.6 : 1 } }, shpBusy ? "Saving…" : "Create Shipment"))),
      linkForShipment && /*#__PURE__*/React.createElement("div", { style: { position: "fixed", inset: 0, background: "rgba(60,40,20,0.55)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 210, padding: 16 } },
        /*#__PURE__*/React.createElement("div", { style: { background: "#fefcf9", borderRadius: 16, padding: 20, width: 400, maxWidth: "100%", maxHeight: "80vh", overflowY: "auto" } },
          /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 } },
            /*#__PURE__*/React.createElement("div", { style: { fontWeight: 700, fontSize: 13 } }, "Link a movement to " + linkForShipment),
            /*#__PURE__*/React.createElement("button", { onClick: function () { setLinkForShipment(null); setUnlinkedMovs(null); }, style: { background: "none", border: "none", color: "#a89680", fontSize: 20, cursor: "pointer" } }, "×")),
          unlinkedMovs === null
            ? /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#a89680" } }, "Loading approved movements…")
            : unlinkedMovs.length === 0
              ? /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#a89680" } }, "No unlinked, Approved FBA Dispatch/Receipt movements found.")
              : /*#__PURE__*/React.createElement("div", { style: { display: "grid", gap: 6 } },
                  unlinkedMovs.map(function (m) {
                    var fc = m.AmazonDestinationFC || "";
                    var lineTxt = (m.lines || []).map(function (l) { return nameOfProduct(l.ProductID) + " ×" + l.Quantity; }).join(", ");
                    return /*#__PURE__*/React.createElement("button", { key: m.MovementID, disabled: shpBusy, onClick: function () { linkMovement(m.MovementID); }, style: { textAlign: "left", padding: "9px 10px", borderRadius: 8, border: "1px solid #e7d9c4", background: "#f8f4ef", cursor: "pointer", fontSize: 12 } },
                      /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "baseline" } },
                        /*#__PURE__*/React.createElement("span", { style: { fontWeight: 700 } }, m.MovementID + " · " + m.MovementType),
                        fc && /*#__PURE__*/React.createElement("span", { style: { fontSize: 10.5, fontWeight: 700, color: "#bd5d38" } }, "FC " + fc)),
                      /*#__PURE__*/React.createElement("div", { style: { color: "#5a4a3a", fontSize: 11, marginTop: 2 } }, lineTxt || "(no product lines)"),
                      /*#__PURE__*/React.createElement("div", { style: { color: "#a89680", fontSize: 10.5, marginTop: 2 } }, m.MovementDateTime + (m.CarrierTrackingNumber ? " · " + m.CarrierTrackingNumber : "")),
                      m.Notes && /*#__PURE__*/React.createElement("div", { style: { color: "#a89680", fontSize: 10.5, marginTop: 2, fontStyle: "italic" } }, m.Notes));
                  })))),
      shipments === null
        ? /*#__PURE__*/React.createElement("div", { style: { textAlign: "center", color: "#a89680", fontSize: 13, padding: "20px 0" } }, "Loading shipments…")
        : shipments.length === 0
          ? /*#__PURE__*/React.createElement("div", { style: { textAlign: "center", color: "#a89680", fontSize: 13, padding: "20px 0" } }, "No FBA shipments tracked yet.")
          : /*#__PURE__*/React.createElement("div", { style: { display: "grid", gap: 10 } },
              shipments.map(function (s) {
                return /*#__PURE__*/React.createElement("div", { key: s.ShipmentID, style: { border: "1px solid #e7d9c4", borderRadius: 12, padding: 12, background: "#f8f4ef" } },
                  /*#__PURE__*/React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "flex-start" } },
                    /*#__PURE__*/React.createElement("div", null,
                      /*#__PURE__*/React.createElement("div", { style: { fontWeight: 700, fontSize: 13, color: "#2c211a" } }, s.ShipmentID + " · " + s.DestinationFC),
                      s.AmazonReferenceID && /*#__PURE__*/React.createElement("div", { style: { fontSize: 11, color: "#5a6b5b", fontWeight: 700, marginTop: 2 } }, "Amazon reference " + s.AmazonReferenceID),
                      /*#__PURE__*/React.createElement("div", { style: { fontSize: 11, color: "#a89680", marginTop: 2 } }, (s.ExpectedDeliveryDate ? "expected " + s.ExpectedDeliveryDate : "") + (s.CarrierTrackingNumber ? " · " + s.CarrierTrackingNumber : ""))),
                    /*#__PURE__*/React.createElement("span", { style: { fontSize: 10, fontWeight: 700, color: "#fff", background: FBA_SHIPMENT_STATUS_COLOR[s.Status] || "#a89680", padding: "3px 8px", borderRadius: 20 } }, s.Status)),
                  (s.lines || []).length > 0 && /*#__PURE__*/React.createElement("div", { style: { marginTop: 8, display: "grid", gap: 3 } },
                    s.lines.map(function (l) {
                      var shipped = parseFloat(l.ShippedQty) || 0;
                      var received = parseFloat(l.ReceivedQty) || 0;
                      var ord = parseFloat(l.ExpectedQty) || 0;
                      var ok = shipped === ord && received === shipped;
                      return /*#__PURE__*/React.createElement("div", { key: l.ShipmentLineID, style: { fontSize: 11, color: "#5a4a3a", display: "flex", justifyContent: "space-between" } },
                        /*#__PURE__*/React.createElement("span", null, nameOfProduct(l.ProductID)),
                        /*#__PURE__*/React.createElement("span", { style: { fontWeight: 700, color: ok ? "#4a7c59" : ((shipped > 0 || received > 0) ? "#a97b52" : "#a89680") } }, "dispatch " + shipped + "/" + ord + " · receipt " + received + "/" + shipped));
                    })),
                  (s.excludedFreebiePlanLines || []).length > 0 && /*#__PURE__*/React.createElement("div", { style: { marginTop: 7, padding: "6px 8px", borderRadius: 8, background: "#fff4dc", color: "#8a5a16", fontSize: 10.5 } },
                    (s.excludedFreebiePlanLines || []).length + " preserved historical Freebie plan line(s) are excluded from dispatch, receipt and shipment closure. Record actual packed freebies only through the separate Samples draft on FBA Dispatch."),
                  s.Closure && /*#__PURE__*/React.createElement("div", { style: { marginTop: 8, padding: "7px 9px", borderRadius: 8, background: s.Closure.closureReady ? "#e9f4e8" : "#f2eadc", color: s.Closure.closureReady ? "#365f3d" : "#6f573e", fontSize: 10.5 } },
                    s.Closure.reason + " Status updates automatically from approved dispatch and receipt evidence."),
                  (s.linkedMovements || []).length > 0 && /*#__PURE__*/React.createElement("div", { style: { marginTop: 9, paddingTop: 8, borderTop: "1px solid #e7d9c4" } },
                    /*#__PURE__*/React.createElement("div", { style: { fontSize: 10, fontWeight: 700, color: "#a89680", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 4 } }, "Linked movements"),
                    s.linkedMovements.map(function (m) {
                      return /*#__PURE__*/React.createElement("div", { key: m.MovementID, style: { display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, color: "#5a4a3a", padding: "3px 0" } },
                        /*#__PURE__*/React.createElement("span", null, m.MovementID + " · " + m.MovementType + (m.AmazonDestinationFC ? " · FC " + m.AmazonDestinationFC : "") + (m.Status !== "Approved" ? " · " + m.Status : "")),
                        canUnlinkShipment && /*#__PURE__*/React.createElement("button", { disabled: shpBusy, onClick: function () { unlinkMovement(m.MovementID, s.ShipmentID); }, style: { border: "none", background: "none", color: "#b23a2e", fontSize: 10.5, fontWeight: 700, cursor: "pointer", textDecoration: "underline" } }, "Unlink"));
                    })),
                  canManageShipments && /*#__PURE__*/React.createElement("div", { style: { display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" } },
                    /*#__PURE__*/React.createElement("button", { onClick: function () { openLinkPicker(s.ShipmentID); }, style: { ...ghost, fontSize: 11, padding: "5px 10px" } }, "🔗 Link Movement")));
              })));
  }

  // Amazon Analytics (2026-07-24) — four panels, scoped narrowly to FBA data
  // rather than duplicating the main Analytics tab. See
  // Amazon_Module_Documentation.md Section 4e for the full spec and the known
  // constraint on panel 3 (no persisted ledger history, snapshot-only).
  function monthKey(dtStr) {
    var d = new Date(dtStr);
    if (isNaN(d.getTime())) return "Unknown";
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
  }
  function analyticsTab() {
    // --- Panel 1: FBA dispatch volume & trend ---------------------------
    var dispatchByMonth = {};
    var dispatchTotalAll = 0;
    (amzMovs || []).forEach(function (m) {
      if (m.MovementType !== "FBA Dispatch") return;
      var mk = monthKey(m.MovementDateTime);
      var sum = (m.lines || []).reduce(function (a, l) { return a + (parseFloat(l.Quantity) || 0); }, 0);
      dispatchByMonth[mk] = (dispatchByMonth[mk] || 0) + sum;
      dispatchTotalAll += sum;
    });
    var monthRows = Object.keys(dispatchByMonth).sort().slice(-6);
    var maxMonth = Math.max.apply(null, monthRows.map(function (k) { return dispatchByMonth[k]; }).concat([1]));
    var body1 = amzMovs === null
      ? /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#a89680" } }, "Loading…")
      : monthRows.length === 0
        ? /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#a89680" } }, "No approved FBA Dispatch movements yet.")
        : /*#__PURE__*/React.createElement("div", null,
            monthRows.map(function (mk) {
              var v = dispatchByMonth[mk];
              return /*#__PURE__*/React.createElement("div", { key: mk, style: { display: "flex", alignItems: "center", gap: 9, padding: "5px 0" } },
                /*#__PURE__*/React.createElement("span", { style: { fontSize: 11, fontWeight: 600, color: "#2c211a", width: 56, flexShrink: 0 } }, mk),
                /*#__PURE__*/React.createElement("div", { style: { flex: 1, height: 8, borderRadius: 5, background: "#f5ecdc", overflow: "hidden" } }, /*#__PURE__*/React.createElement("div", { style: { height: "100%", borderRadius: 5, width: Math.max(4, v / maxMonth * 100) + "%", background: "#bd5d38" } })),
                /*#__PURE__*/React.createElement("span", { style: { fontFamily: "Fraunces,serif", fontSize: 13, fontWeight: 700, width: 46, textAlign: "right" } }, v));
            }),
            /*#__PURE__*/React.createElement("div", { style: { fontSize: 10.5, color: "#a89680", marginTop: 8, paddingTop: 6, borderTop: "1px solid #e7d9c4" } }, "Total in window: " + dispatchTotalAll + " units"));
    var thisMonthVal = monthRows.length ? dispatchByMonth[monthRows[monthRows.length - 1]] : 0;
    var head1 = { icon: "🚚", label: "FBA dispatch volume", value: amzMovs === null ? "…" : thisMonthVal, sub: "units, this month", c: "#bd5d38" };

    // --- Panel 2: Shipment plan accuracy --------------------------------
    var shipRows = (shipments || []).filter(function (s) { return (s.lines || []).length > 0; });
    var totExp = 0, totAct = 0;
    var shipCards = shipRows.map(function (s) {
      var exp = 0, act = 0;
      (s.lines || []).forEach(function (l) {
        exp += parseFloat(l.ExpectedQty) || 0;
        act += Math.max(l.ShippedQty || 0, l.ReceivedQty || 0);
      });
      totExp += exp; totAct += act;
      var pct = exp > 0 ? Math.round(act / exp * 100) : 0;
      var pc = pct >= 100 ? "#4a7c59" : pct >= 50 ? "#a97b52" : "#b23a2e";
      return { s: s, exp: exp, act: act, pct: pct, pc: pc };
    }).sort(function (a, b) { return a.pct - b.pct; }).slice(0, 8);
    var overallPct = totExp > 0 ? Math.round(totAct / totExp * 100) : 0;
    var body2 = shipments === null
      ? /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#a89680" } }, "Loading…")
      : shipRows.length === 0
        ? /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#a89680" } }, "No shipments with product lines yet.")
        : /*#__PURE__*/React.createElement("div", null,
            /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, fontWeight: 700, color: "#2c211a", marginBottom: 8 } }, "Overall: " + totAct + " / " + totExp + " units (" + overallPct + "%)"),
            shipCards.map(function (x) {
              return /*#__PURE__*/React.createElement("div", { key: x.s.ShipmentID, style: { display: "flex", justifyContent: "space-between", alignItems: "center", padding: "5px 0", fontSize: 11.5 } },
                /*#__PURE__*/React.createElement("span", { style: { color: "#2c211a" } }, x.s.ShipmentID + " · " + x.s.DestinationFC + " · " + x.s.Status),
                /*#__PURE__*/React.createElement("span", { style: { fontWeight: 700, color: x.pc } }, x.act + "/" + x.exp + " (" + x.pct + "%)"));
            }),
            shipRows.length > 8 && /*#__PURE__*/React.createElement("div", { style: { fontSize: 10.5, color: "#a89680", marginTop: 6 } }, "Showing 8 lowest-accuracy of " + shipRows.length + " shipments."));
    var head2 = { icon: "🎯", label: "Shipment plan accuracy", value: shipments === null ? "…" : (shipRows.length === 0 ? "—" : overallPct + "%"), sub: shipRows.length === 0 ? "no shipments yet" : "average across " + shipRows.length + " shipment(s)", c: overallPct >= 90 ? "#5f7a4f" : overallPct >= 50 ? "#a97b52" : "#b23a2e" };

    // --- Panel 3: FBA stock health per FC — real snapshot-to-snapshot
    // trend, using FBA_Ledger_Snapshots history (2026-07-24) instead of the
    // single-snapshot view this shipped with earlier today. Uploads are
    // history, so each point below is one report cutoff, not a daily series.
    var healthCounts = { ship: 0, ok: 0, idle: 0 };
    if (ledger && ledger.products && ledger.products.length) {
      var days = ledger.reportDays || 1;
      ledger.products.forEach(function (p) {
        var V = p.sold / days;
        var lowFC = p.perFC.some(function (fc) { return (fc.qty || 0) < Math.max(fc.sold / days, V / (p.perFC.length || 1)) * TRANSIT_DAYS; });
        if (V <= 0) healthCounts.idle++; else if (lowFC) healthCounts.ship++; else healthCounts.ok++;
      });
    }
    var histDates = ledgerHistoryDates().slice(-6);
    var totalByDate = {};
    histDates.forEach(function (d) { totalByDate[d] = 0; });
    (ledgerHistory || []).forEach(function (r) { var _d = ledgerDate(r.ReportDate); if (totalByDate.hasOwnProperty(_d)) totalByDate[_d] += parseFloat(r.Qty) || 0; });
    var maxHist = Math.max.apply(null, histDates.map(function (d) { return totalByDate[d]; }).concat([1]));
    var body3 = !ledger || !ledger.products || !ledger.products.length
      ? /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#a89680" } }, "Upload a ledger to see stock health.")
      : /*#__PURE__*/React.createElement("div", null,
          /*#__PURE__*/React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: histDates.length >= 2 ? 12 : 0 } }, [
            { v: healthCounts.ship, t: "Need refill", c: "#b23a2e" },
            { v: healthCounts.ok, t: "Healthy", c: "#5f7a4f" },
            { v: healthCounts.idle, t: "No sales", c: "#a89680" },
          ].map(function (m) { return /*#__PURE__*/React.createElement("div", { key: m.t, style: { background: "#f5ecdc", borderRadius: 10, padding: "9px 6px", textAlign: "center" } }, /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 19, fontWeight: 700, color: m.c } }, m.v), /*#__PURE__*/React.createElement("div", { style: { fontSize: 9, color: "#a89680", textTransform: "uppercase", letterSpacing: "0.05em", marginTop: 2 } }, m.t)); })),
          histDates.length >= 2 && /*#__PURE__*/React.createElement("div", { style: { paddingTop: 10, borderTop: "1px solid #e7d9c4" } },
            histDates.map(function (d) {
              var v = totalByDate[d];
              return /*#__PURE__*/React.createElement("div", { key: d, style: { display: "flex", alignItems: "center", gap: 9, padding: "4px 0" } },
                /*#__PURE__*/React.createElement("span", { style: { fontSize: 10.5, fontWeight: 600, color: "#2c211a", width: 66, flexShrink: 0 } }, d),
                /*#__PURE__*/React.createElement("div", { style: { flex: 1, height: 7, borderRadius: 5, background: "#f5ecdc", overflow: "hidden" } }, /*#__PURE__*/React.createElement("div", { style: { height: "100%", borderRadius: 5, width: Math.max(4, v / maxHist * 100) + "%", background: "#a97b52" } })),
                /*#__PURE__*/React.createElement("span", { style: { fontFamily: "Fraunces,serif", fontSize: 12.5, fontWeight: 700, width: 50, textAlign: "right" } }, v));
            })),
          /*#__PURE__*/React.createElement("div", { style: { fontSize: 10.5, color: "#a89680", marginTop: 8 } }, "Ledger date " + (ledger.reportDate || "—") + (histDates.length < 2 ? ". Trend line appears once a second dated upload is recorded." : ".")));
    var head3 = { icon: "🏬", label: "FBA stock health", value: (!ledger || !ledger.products || !ledger.products.length) ? "—" : healthCounts.ship + " of " + (healthCounts.ship + healthCounts.ok + healthCounts.idle), sub: (!ledger || !ledger.products || !ledger.products.length) ? "upload a ledger" : "FCs need refill", c: healthCounts.ship > 0 ? "#b23a2e" : "#5f7a4f" };

    // --- Panel 4: latest imported-report variance ------------------------
    // Group by the immutable report import key, not by a generic count date.
    // This prevents older reconciliation rows from being mixed into the most
    // recent upload's drift and keeps Pending reviews distinct from adjustments.
    var reconByBatch = {};
    (reconCounts || []).forEach(function (c) {
      var batch = fbaVarianceBatch(c);
      if (!batch) return;
      var row = reconByBatch[batch.key] || { key: batch.key, reportDate: batch.reportDate, count: 0, classified: 0, drift: 0, lastCountAt: "" };
      row.count++;
      row.drift += Math.abs(parseFloat(c.Difference) || 0);
      if (parseFbaVarianceReview(c.Notes)) row.classified++;
      if (String(c.CountDateTime || "") > row.lastCountAt) row.lastCountAt = String(c.CountDateTime || "");
      reconByBatch[batch.key] = row;
    });
    var reconBatches = Object.keys(reconByBatch).map(function (key) { return reconByBatch[key]; }).sort(function (a, b) {
      return a.reportDate === b.reportDate ? a.lastCountAt.localeCompare(b.lastCountAt) : a.reportDate.localeCompare(b.reportDate);
    });
    var latestReportDate = ledger && ledger.reportDate ? String(ledger.reportDate).slice(0, 10) : "";
    var latestBatch = null;
    reconBatches.forEach(function (batch) {
      if (!latestReportDate || batch.reportDate === latestReportDate) latestBatch = batch;
    });
    if (!latestBatch && reconBatches.length) latestBatch = reconBatches[reconBatches.length - 1];
    var recentReconBatches = reconBatches.slice(-6);
    var body4 = reconCounts === null
      ? /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#a89680" } }, "Loading…")
      : recentReconBatches.length === 0
        ? /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#a89680" } }, "No ledger reconciliations recorded yet.")
        : /*#__PURE__*/React.createElement("div", null, recentReconBatches.map(function (r) {
            return /*#__PURE__*/React.createElement("div", { key: r.key, style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "5px 0", fontSize: 11.5 } },
              /*#__PURE__*/React.createElement("span", { style: { color: "#2c211a" } }, r.reportDate + " · " + r.count + " variance(s) · " + r.classified + " classified"),
              /*#__PURE__*/React.createElement("span", { style: { fontWeight: 700, color: r.drift > 0 ? "#bd5d38" : "#5f7a4f", whiteSpace: "nowrap" } }, r.drift + " units drift"));
          }));
    var latestDrift = latestBatch ? latestBatch.drift : null;
    var head4 = { icon: "🔄", label: "Latest report variance", value: reconCounts === null ? "…" : (latestDrift === null ? "—" : latestDrift), sub: latestDrift === null ? "no uploads yet" : "units drift, newest upload", c: latestDrift > 0 ? "#a97b52" : "#5f7a4f" };

    // ---- Assemble: mobile = 4 stacked dropdown cards; desktop = 2x2 compact
    // grid + one shared detail panel below (approved via mockup 2026-07-24) ----
    var kpis = [{ k: "dispatch", h: head1, b: body1 }, { k: "accuracy", h: head2, b: body2 }, { k: "health", h: head3, b: body3 }, { k: "recon", h: head4, b: body4 }];

    var mobile = /*#__PURE__*/React.createElement("div", { className: "syoat-mobile-only" }, kpis.map(function (kp) {
      var open = !!analyticsMobExp[kp.k];
      return /*#__PURE__*/React.createElement("div", { key: kp.k, style: { ...card, marginBottom: 8, overflow: "hidden" } },
        /*#__PURE__*/React.createElement("div", { onClick: function () { toggleAnMob(kp.k); }, style: { padding: "12px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer" } },
          /*#__PURE__*/React.createElement("div", { style: { display: "flex", alignItems: "center", gap: 10, minWidth: 0 } },
            /*#__PURE__*/React.createElement("span", { style: { fontSize: 17 } }, kp.h.icon),
            /*#__PURE__*/React.createElement("div", { style: { minWidth: 0 } },
              /*#__PURE__*/React.createElement("div", { style: { fontSize: 12.5, fontWeight: 700, color: "#2c211a" } }, kp.h.label),
              /*#__PURE__*/React.createElement("div", { style: { fontSize: 11, color: kp.h.c, fontWeight: 600, marginTop: 1 } }, kp.h.value + " " + kp.h.sub))),
          /*#__PURE__*/React.createElement("span", { style: { fontSize: 12, color: "#a89680", display: "inline-block", flexShrink: 0, transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s" } }, "▾")),
        open && /*#__PURE__*/React.createElement("div", { style: { padding: "0 14px 14px", borderTop: "1px solid #e7d9c4", marginTop: 0, paddingTop: 10 } }, kp.b));
    }));

    var selected = kpis.find(function (kp) { return kp.k === analyticsDesktopSel; });
    var desktop = /*#__PURE__*/React.createElement("div", { className: "syoat-desktop-only" },
      /*#__PURE__*/React.createElement("div", { style: { display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10, marginBottom: 10 } }, kpis.map(function (kp) {
        var on = analyticsDesktopSel === kp.k;
        return /*#__PURE__*/React.createElement("div", { key: kp.k, onClick: function () { setAnalyticsDesktopSel(kp.k); }, style: { ...card, padding: 14, cursor: "pointer", borderColor: on ? "#bd5d38" : "#e7d9c4", borderWidth: on ? 2 : 1 } },
          /*#__PURE__*/React.createElement("span", { style: { fontSize: 18 } }, kp.h.icon),
          /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 20, fontWeight: 600, color: kp.h.c, marginTop: 6 } }, kp.h.value),
          /*#__PURE__*/React.createElement("div", { style: { fontSize: 10.5, color: "#a89680", marginTop: 2 } }, kp.h.label + " — " + kp.h.sub));
      })),
      /*#__PURE__*/React.createElement("div", { style: { ...card, padding: 14, minHeight: 60 } },
        selected ? body(selected) : /*#__PURE__*/React.createElement("div", { style: { fontSize: 11.5, color: "#a89680" } }, "Click a card above to see its detail here.")));
    function body(kp) { return kp.b; }

    return /*#__PURE__*/React.createElement("div", null, mobile, desktop);
  }

  return /*#__PURE__*/React.createElement("div", null, hero, subnav, sub === "upload" ? uploadTab() : sub === "fc" ? fcTab() : sub === "shipments" ? shipmentsTab() : sub === "analytics" ? analyticsTab() : recoTab());
}

function AmazonImportTab({
  products,
  stock,
  user,
  notify,
  onCountCreated
}) {
  const [csvData, setCsvData] = React.useState(null);
  const [preview, setPreview] = React.useState([]);
  const [importing, setImporting] = React.useState(false);
  const [importLog, setImportLog] = React.useState([]);
  const [dragOver, setDragOver] = React.useState(false);
  const [reportDate, setReportDate] = React.useState("");
  const [manualDate, setManualDate] = React.useState("");
  const [importNote, setImportNote] = React.useState("");
  const [step, setStep] = React.useState("upload");
  const [importedDates, setImportedDates] = React.useState({}); // { "YYYY-MM-DD": true }
  const [showHistory, setShowHistory] = React.useState(false);
  const fileRef = React.useRef(null);
  const effectiveDate = manualDate || reportDate;

  // Load import history from storage on mount
  React.useEffect(() => {
    try {
      const _cached = localStorage.getItem("amazon_import_dates");
      if (_cached) setImportedDates(JSON.parse(_cached));
    } catch (e) {}
  }, []);

  // Save imported dates to storage
  async function saveImportedDate(dateStr) {
    if (!dateStr) return;
    try {
      const existing = {
        ...importedDates
      };
      const dateKey = normaliseDate(dateStr);
      if (!dateKey) return;
      if (!existing[dateKey]) {
        existing[dateKey] = new Date().toISOString().slice(0, 10);
        setImportedDates(existing);
        localStorage.setItem("amazon_import_dates", JSON.stringify(existing));
      }
    } catch (e) {}
  }

  // Convert any date format to YYYY-MM-DD
  function normaliseDate(d) {
    if (!d) return null;
    // MM/DD/YYYY → YYYY-MM-DD
    const mmddyyyy = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (mmddyyyy) return `${mmddyyyy[3]}-${mmddyyyy[1].padStart(2, "0")}-${mmddyyyy[2].padStart(2, "0")}`;
    // Already YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    return null;
  }
  function isDateImported(d) {
    const key = normaliseDate(d);
    return key ? !!importedDates[key] : false;
  }
  async function clearImportHistory() {
    setImportedDates({});
    try {
      localStorage.removeItem("amazon_import_dates");
    } catch (e) {}
  }
  function reset() {
    setCsvData(null);
    setPreview([]);
    setImportLog([]);
    setReportDate("");
    setManualDate("");
    setImportNote("");
    setStep("upload");
  }

  // ── Parse FBA Inventory Event Detail Report ──
  function parseFile(file) {
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const text = e.target.result;
        const lines = text.trim().split(/\r?\n/);
        const delim = lines[0].includes("\t") ? "\t" : ",";

        // Strip quotes
        const clean = s => s.replace(/^"|"$/g, "").trim();
        const headers = lines[0].split(delim).map(clean);
        const rows = lines.slice(1).filter(l => l.trim()).map(line => {
          const vals = line.split(delim).map(clean);
          const obj = {};
          headers.forEach((h, i) => {
            obj[h] = vals[i] || "";
          });
          return obj;
        });

        // Verify it's the right report
        if (!headers.includes("Ending Warehouse Balance") || !headers.includes("Disposition")) {
          notify("❌ Wrong file. Please upload the FBA Inventory Event Detail Report.");
          return;
        }

        // ── CORRECT AGGREGATION ──────────────────────────────
        // The report is a DAILY LEDGER per FC per ASIN.
        // Each row = one day × one FC × one disposition.
        //
        // CURRENT STOCK  = SUM of Ending Warehouse Balance
        //                  for the LATEST DATE at each FC
        //                  where Disposition = SELLABLE
        //
        // EVENTS (shipments, damage etc)
        //                = SUM across ALL dates and ALL FCs
        //                  (each day's events are unique)
        // ─────────────────────────────────────────────────

        // Step 1: collect all rows per ASIN
        const byAsin = {};
        rows.forEach(r => {
          const asin = r["ASIN"];
          const disp = r["Disposition"];
          if (!asin) return;
          if (!byAsin[asin]) byAsin[asin] = {
            asin,
            fnsku: r["FNSKU"],
            msku: r["MSKU"],
            title: r["Title"],
            // latest ending balance per FC (for current stock)
            latestEndingByFC: {},
            // { FC: { date, ending } }
            latestDamagedByFC: {},
            // events summed across all dates (each day unique)
            shipments: 0,
            returns_sellable: 0,
            returns_damaged: 0,
            damaged: 0,
            lost: 0,
            disposed: 0,
            receipts: 0,
            found: 0,
            allDates: new Set()
          };
          const fc = r["Location"] || "UNKNOWN";
          const date = r["Date"] || "";
          byAsin[asin].allDates.add(date);
          if (disp === "SELLABLE") {
            // Track latest ending balance per FC (always — for current stock)
            const cur = byAsin[asin].latestEndingByFC[fc];
            if (!cur || date >= cur.date) {
              byAsin[asin].latestEndingByFC[fc] = {
                date,
                ending: parseInt(r["Ending Warehouse Balance"] || 0)
              };
            }
            // Sum events — but SKIP the first date if it was in a previous upload
            // This prevents double-counting overlap dates
            const skipThisDate = date === firstDate && firstDateAlreadyImported;
            if (!skipThisDate) {
              byAsin[asin].shipments += parseInt(r["Customer Shipments"] || 0);
              byAsin[asin].returns_sellable += parseInt(r["Customer Returns"] || 0);
              byAsin[asin].damaged += parseInt(r["Damaged"] || 0);
              byAsin[asin].lost += parseInt(r["Lost"] || 0);
              byAsin[asin].disposed += parseInt(r["Disposed"] || 0);
              byAsin[asin].receipts += parseInt(r["Receipts"] || 0);
              byAsin[asin].found += parseInt(r["Found"] || 0);
            }
          } else if (disp === "WAREHOUSE_DAMAGED") {
            const cur = byAsin[asin].latestDamagedByFC[fc];
            if (!cur || date >= cur.date) {
              byAsin[asin].latestDamagedByFC[fc] = {
                date,
                ending: parseInt(r["Ending Warehouse Balance"] || 0)
              };
            }
            byAsin[asin].returns_damaged += parseInt(r["Customer Returns"] || 0);
          }
        });

        // Detect overlap: find the earliest date in this report
        const allDatesInReport = [...new Set(rows.map(r => r["Date"]).filter(Boolean))].sort();
        const firstDate = allDatesInReport[0]; // potential overlap date with previous upload
        const lastDate = allDatesInReport[allDatesInReport.length - 1];
        const firstDateKey = normaliseDate(firstDate);

        // Check if first date was already imported
        const firstDateAlreadyImported = firstDateKey && importedDates[firstDateKey];

        // Step 2: compute final totals from latest-per-FC data
        Object.values(byAsin).forEach(a => {
          // Current sellable stock = sum of latest ending balance at each FC
          a.sellable_ending = Object.values(a.latestEndingByFC).reduce((sum, fc) => sum + fc.ending, 0);

          // Current damaged ending at FBA
          a.damaged_ending = Object.values(a.latestDamagedByFC).reduce((sum, fc) => sum + fc.ending, 0);

          // Date range for display
          const dArr = [...a.allDates].sort();
          a.dateRange = dArr.length > 1 ? `${dArr[0]} – ${dArr[dArr.length - 1]}` : dArr[0] || "";
          a.latestDate = dArr[dArr.length - 1] || "";

          // FC breakdown for transparency
          a.fcBreakdown = Object.entries(a.latestEndingByFC).map(([fc, v]) => `${fc}:${v.ending}`).join(", ");
          delete a.latestEndingByFC;
          delete a.latestDamagedByFC;
          delete a.allDates;
        });

        // Detect report date
        const allDates = rows.map(r => r["Date"]).filter(Boolean).sort();
        setReportDate(allDates[allDates.length - 1] || "");

        // Match to Products sheet by ASIN or FNSKU
        const enriched = Object.values(byAsin).map(row => {
          const prod = products.find(p => p.AmazonASIN === row.asin || p.FNSKU === row.fnsku);

          // Calculate what actions to take
          const shipped = Math.abs(row.shipments); // shipments is negative in report
          const dmgTotal = Math.abs(row.damaged) + Math.abs(row.lost) + Math.abs(row.disposed) + row.returns_damaged;

          // Current FBA stock in our system
          const systemFBA = stock ? stock.filter(s => s.ProductID === prod?.ProductID && s.LocationID === "AMAZON_FBA").reduce((a, s) => a + Number(s.Quantity), 0) : 0;
          const stockDiff = row.sellable_ending - systemFBA;
          const actions = [];
          actions.push({
            type: "count",
            label: "Stock Count",
            color: "#bd5d38",
            detail: `Amazon has ${row.sellable_ending} sellable units · System shows ${systemFBA} · Diff ${stockDiff >= 0 ? "+" : ""}${stockDiff}`,
            qty: row.sellable_ending,
            skip: stockDiff === 0,
            skipReason: "✅ System matches Amazon — no count needed"
          });
          if (shipped > 0) actions.push({
            type: "shipped",
            label: "FBA Shipments",
            color: "#a97b52",
            detail: `${shipped} units shipped by Amazon to customers`,
            qty: shipped,
            skip: false
          });
          if (dmgTotal > 0) actions.push({
            type: "damage",
            label: "Damage / Loss",
            color: "#b23a2e",
            detail: `${dmgTotal} units (Damaged: ${row.damaged}, Lost: ${row.lost}, Disposed: ${row.disposed}, Dmg Returns: ${row.returns_damaged})`,
            qty: dmgTotal,
            skip: false
          });
          if (row.returns_sellable > 0) actions.push({
            type: "skip_return",
            label: "Sellable Returns",
            color: "#a89680",
            detail: `${row.returns_sellable} units returned as sellable — Amazon auto-restocks, nothing to do`,
            qty: row.returns_sellable,
            skip: true,
            skipReason: "⏭️ Auto-restocked by Amazon"
          });
          return {
            ...row,
            prod,
            systemFBA,
            stockDiff,
            actions
          };
        });
        setPreview(enriched);
        setCsvData(byAsin);
        // Pass overlap info for display
        setPreview(prev => prev.map(r => ({
          ...r,
          _overlapDate: firstDate,
          _overlapSkipped: firstDateAlreadyImported,
          _dateRange: allDatesInReport
        })));
        setStep("preview");
      } catch (ex) {
        notify("❌ Parse error: " + ex.message);
      }
    };
    reader.readAsText(file);
  }

  // ── Run Import ──
  async function runImport() {
    setImporting(true);
    const log = [];
    const dateRef = effectiveDate || new Date().toISOString().slice(0, 10);
    for (const row of preview) {
      if (!row.prod) {
        log.push({
          ok: false,
          asin: row.asin,
          msg: `❌ ASIN ${row.asin} not in Products sheet — skipped`
        });
        continue;
      }
      const pid = row.prod.ProductID;
      const name = row.prod.ProductName;

      // 1. Stock Count (skip if already matching)
      const countAction = row.actions.find(a => a.type === "count");
      if (countAction && !countAction.skip) {
        try {
          const res = await apiWrite("createStockCount", user.email, {
            locationID: "AMAZON_FBA",
            productID: pid,
            physicalQty: countAction.qty,
            reason: "FBA Inventory Report Upload",
            notes: `Report date: ${dateRef}. Amazon: ${countAction.qty} units, System: ${row.systemFBA}.${importNote ? " Note: " + importNote : ""}`
          });
          log.push({
            ok: true,
            asin: row.asin,
            msg: `📊 ${name} — Count ${res.countID} created (diff: ${row.stockDiff >= 0 ? "+" : ""}${row.stockDiff})`
          });
        } catch (e) {
          log.push({
            ok: false,
            asin: row.asin,
            msg: `❌ ${name} count failed: ${e.message}`
          });
        }
      } else if (countAction?.skip) {
        log.push({
          ok: true,
          asin: row.asin,
          msg: `✅ ${name} — Stock matches (${row.sellable_ending} units), no count needed`
        });
      }

      // 2. FBA Shipments → Website–FBA Ship movement
      const shipAction = row.actions.find(a => a.type === "shipped");
      if (shipAction) {
        try {
          const res = await apiWrite("createMovement", user.email, {
            movementType: "Website \u2013 FBA Ship",
            sourceLocationID: "AMAZON_FBA",
            destinationLocationID: "WEBSITE_SALES",
            referenceType: "FBA Inventory Report",
            referenceNumber: `FBA-SHIP-${dateRef}`,
            notes: `Amazon shipped ${shipAction.qty} units. Report: ${dateRef}.${importNote ? " Note: " + importNote : ""}`,
            lines: [{
              productID: pid,
              quantity: shipAction.qty
            }]
          });
          log.push({
            ok: true,
            asin: row.asin,
            msg: `🚚 ${name} — ${shipAction.qty} units FBA shipment recorded (${res.movementID})`
          });
        } catch (e) {
          log.push({
            ok: false,
            asin: row.asin,
            msg: `❌ ${name} shipment failed: ${e.message}`
          });
        }
      }

      // 3. Damage / Loss / Disposed
      const dmgAction = row.actions.find(a => a.type === "damage");
      if (dmgAction) {
        try {
          const res = await apiWrite("createMovement", user.email, {
            movementType: "Damage",
            sourceLocationID: "AMAZON_FBA",
            destinationLocationID: "DAMAGE",
            referenceType: "FBA Inventory Report",
            referenceNumber: `FBA-DMG-${dateRef}`,
            notes: `${dmgAction.detail}.${importNote ? " Note: " + importNote : ""}`,
            lines: [{
              productID: pid,
              quantity: dmgAction.qty
            }]
          });
          log.push({
            ok: true,
            asin: row.asin,
            msg: `⚠️ ${name} — ${dmgAction.qty} units Damage recorded (${res.movementID})`
          });
        } catch (e) {
          log.push({
            ok: false,
            asin: row.asin,
            msg: `❌ ${name} damage failed: ${e.message}`
          });
        }
      }

      // 4. Skipped sellable returns
      const skipReturn = row.actions.find(a => a.type === "skip_return");
      if (skipReturn) {
        log.push({
          ok: true,
          asin: row.asin,
          msg: `⏭️ ${name} — ${skipReturn.qty} sellable return(s) skipped (Amazon auto-restocked)`
        });
      }
    }
    setImportLog(log);
    setImporting(false);
    setStep("done");

    // Save ALL dates from this report to history
    // so future overlapping uploads can detect and skip them
    if (preview[0]?._dateRange) {
      for (const d of preview[0]._dateRange) {
        await saveImportedDate(d);
      }
    }
    const ok = log.filter(l => l.ok).length;
    const err = log.filter(l => !l.ok).length;
    notify(`✅ Import complete — ${ok} actions${err > 0 ? `, ${err} errors` : ""}`);
    onCountCreated();
  }

  // ── STATUS COLORS ──
  const diffColor = d => d === 0 ? "#bd5d38" : d > 0 ? "#a97b52" : "#b23a2e";
  const diffLabel = d => d === 0 ? "✅ Match" : d > 0 ? `⬆ +${d} surplus` : `⬇ ${d} shortage`;

  // ── RENDER ──
  return /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: { background: "linear-gradient(140deg,#241b14,#463017)", borderRadius: 18, padding: "18px", marginBottom: 16, color: "#f2e7d5", position: "relative", overflow: "hidden" }
  }, /*#__PURE__*/React.createElement("div", { style: { position: "absolute", right: -34, top: -34, width: 140, height: 140, borderRadius: "50%", background: "radial-gradient(circle,rgba(255,153,0,0.35),transparent 70%)" } }), /*#__PURE__*/React.createElement("div", { style: { display: "flex", alignItems: "center", gap: 12, position: "relative" } }, /*#__PURE__*/React.createElement("div", { style: { width: 46, height: 46, borderRadius: 12, background: "#fff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 } }, /*#__PURE__*/React.createElement(AmazonIcon, { size: 32, color: "#241b14" })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 21, fontWeight: 600 } }, "Amazon FBA"), /*#__PURE__*/React.createElement("div", { style: { fontSize: 11, color: "#c9b49a", marginTop: 1 } }, "Upload a Seller Central report to sync stock"))), /*#__PURE__*/React.createElement("div", { style: { display: "flex", gap: 10, marginTop: 15, position: "relative" } }, (function(){ var fba = (stock || []).reduce(function(a,x){ return a + (x.LocationID === "AMAZON_FBA" ? Number(x.Quantity || 0) : 0); }, 0); var tr = (stock || []).reduce(function(a,x){ return a + (x.LocationID === "FBA_TRANSIT" ? Number(x.Quantity || 0) : 0); }, 0); return [{ n: fba, l: "At FBA" }, { n: tr, l: "In Transit" }, { n: fba + tr, l: "FBA-side" }]; })().map(function(x){ return /*#__PURE__*/React.createElement("div", { key: x.l, style: { flex: 1, background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.13)", borderRadius: 12, padding: "9px 6px", textAlign: "center" } }, /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 22, fontWeight: 600 } }, x.n), /*#__PURE__*/React.createElement("div", { style: { fontSize: 9, letterSpacing: "0.08em", textTransform: "uppercase", color: "#c9b49a", fontWeight: 600, marginTop: 2 } }, x.l)); }))), /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#fdf9f1",
      border: "1px solid #e7d9c4",
      borderRadius: 14,
      padding: "14px 18px",
      marginBottom: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontFamily: "Fraunces,serif",
      fontWeight: 600,
      color: "#2c211a",
      fontSize: 16,
      marginBottom: 6
    }
  }, "📋 How to pull this report"), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#6f6152",
      fontSize: 13,
      lineHeight: 1.8
    }
  }, /*#__PURE__*/React.createElement("b", null, "How to download from Seller Central:"), /*#__PURE__*/React.createElement("br", null), "Reports → Fulfillment → Inventory → ", /*#__PURE__*/React.createElement("b", null, "Inventory Event Detail"), " → Select date range → Download"), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 10,
      display: "flex",
      gap: 8,
      flexWrap: "wrap"
    }
  }, [{
    icon: "📊",
    label: "Stock Count",
    desc: "Syncs FBA sellable qty"
  }, {
    icon: "🚚",
    label: "FBA Shipments",
    desc: "Records customer dispatches"
  }, {
    icon: "⚠️",
    label: "Damage / Loss",
    desc: "Records damaged/lost units"
  }, {
    icon: "⏭️",
    label: "Sellable Returns",
    desc: "Skipped — Amazon restocks"
  }].map(t => /*#__PURE__*/React.createElement("div", {
    key: t.label,
    style: {
      background: "#fdf9f1",
      border: "1px solid #e7d9c4",
      borderRadius: 8,
      padding: "6px 12px",
      display: "flex",
      gap: 6,
      alignItems: "center"
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 14
    }
  }, t.icon), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      fontWeight: 700,
      color: "#2c211a"
    }
  }, t.label), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: "#a89680"
    }
  }, t.desc)))))), step === "upload" && Object.keys(importedDates).length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#fdf9f1",
      border: "1px solid #e7d9c4",
      borderRadius: 12,
      padding: "12px 16px",
      marginBottom: 14
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: showHistory ? 10 : 0
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13,
      color: "#2c211a",
      fontWeight: 600
    }
  }, "📅 ", Object.keys(importedDates).length, " dates already imported", /*#__PURE__*/React.createElement("span", {
    style: {
      color: "#a89680",
      fontWeight: 400,
      fontSize: 12,
      marginLeft: 8
    }
  }, "(overlap dates will be auto-excluded)")), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: () => setShowHistory(h => !h),
    style: {
      ...ghost,
      fontSize: 11,
      padding: "3px 10px"
    }
  }, showHistory ? "Hide" : "View", " history"), /*#__PURE__*/React.createElement("button", {
    onClick: clearImportHistory,
    style: {
      ...ghost,
      fontSize: 11,
      padding: "3px 10px",
      color: "#b23a2e",
      borderColor: "#b23a2e40"
    }
  }, "Clear history"))), showHistory && /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexWrap: "wrap",
      gap: 6,
      marginTop: 6
    }
  }, Object.entries(importedDates).sort().map(([date, importedOn]) => /*#__PURE__*/React.createElement("div", {
    key: date,
    style: {
      background: "#f8f4ef",
      border: "1px solid #e7d9c4",
      borderRadius: 6,
      padding: "3px 10px",
      fontSize: 11,
      color: "#6f6152"
    }
  }, date, /*#__PURE__*/React.createElement("span", {
    style: {
      color: "#c8b9a3",
      marginLeft: 4
    }
  }, "(uploaded ", importedOn, ")"))))), step === "upload" && /*#__PURE__*/React.createElement("div", {
    onDragOver: e => {
      e.preventDefault();
      setDragOver(true);
    },
    onDragLeave: () => setDragOver(false),
    onDrop: e => {
      e.preventDefault();
      setDragOver(false);
      const f = e.dataTransfer.files[0];
      if (f) parseFile(f);
    },
    onClick: () => fileRef.current?.click(),
    style: {
      border: `2px dashed ${dragOver ? "#bd5d38" : "#e0d2bd"}`,
      borderRadius: 14,
      padding: "52px 24px",
      textAlign: "center",
      cursor: "pointer",
      background: dragOver ? "#bd5d3808" : "#fdf9f1",
      transition: "all 0.2s"
    }
  }, /*#__PURE__*/React.createElement("input", {
    ref: fileRef,
    type: "file",
    accept: ".csv,.txt,.tsv",
    style: {
      display: "none"
    },
    onChange: e => parseFile(e.target.files[0])
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 44,
      marginBottom: 14
    }
  }, "📂"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 800,
      fontSize: 16,
      color: "#2c211a",
      marginBottom: 8
    }
  }, "Drop your FBA Inventory Event Detail Report"), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 13,
      marginBottom: 20
    }
  }, "Accepts .csv or .txt · Tab or comma delimited"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "inline-block",
      background: "#bd5d38",
      color: "#fff",
      borderRadius: 9,
      padding: "10px 24px",
      fontSize: 14,
      fontWeight: 700
    }
  }, "Choose File")), step === "preview" && preview.length > 0 && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 14,
      flexWrap: "wrap",
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8,
      flexWrap: "wrap"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#bd5d3815",
      border: "1px solid #bd5d3830",
      borderRadius: 8,
      padding: "5px 14px",
      fontSize: 13,
      color: "#bd5d38",
      fontWeight: 700
    }
  }, preview.filter(r => r.prod).length, " ASINs matched"), preview.filter(r => !r.prod).length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#bd5d3815",
      border: "1px solid #bd5d3830",
      borderRadius: 8,
      padding: "5px 14px",
      fontSize: 13,
      color: "#bd5d38",
      fontWeight: 700
    }
  }, "⚠️ ", preview.filter(r => !r.prod).length, " ASINs not in Products sheet"), effectiveDate && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#a97b5215",
      border: "1px solid #a97b5230",
      borderRadius: 8,
      padding: "5px 14px",
      fontSize: 13,
      color: "#a97b52",
      fontWeight: 700
    }
  }, "📅 ", manualDate ? "Date set: " : "Report: ", effectiveDate), importNote && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#bd5d3815",
      border: "1px solid #bd5d3830",
      borderRadius: 8,
      padding: "5px 14px",
      fontSize: 13,
      color: "#bd5d38",
      fontWeight: 600,
      maxWidth: 300,
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap"
    }
  }, "📝 ", importNote)), /*#__PURE__*/React.createElement("button", {
    onClick: reset,
    style: {
      ...ghost,
      fontSize: 12,
      padding: "5px 12px"
    }
  }, "✕ Clear")), preview[0]?._overlapSkipped && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#bd5d3812",
      border: "1px solid #bd5d3840",
      borderRadius: 10,
      padding: "12px 16px",
      marginBottom: 14,
      display: "flex",
      gap: 10,
      alignItems: "flex-start"
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 18,
      flexShrink: 0
    }
  }, "✅"), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 700,
      color: "#2c211a",
      fontSize: 13,
      marginBottom: 3
    }
  }, "Overlap date handled automatically"), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#6f6152",
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("b", null, preview[0]._overlapDate), " was in your previous upload. Events on that date have been ", /*#__PURE__*/React.createElement("b", null, "excluded from this import"), " to prevent double-counting. Only stock counts use the ending balance — those are always safe to re-import."))), preview[0] && !preview[0]._overlapSkipped && preview[0]._overlapDate && importedDates[normaliseDate(preview[0]._overlapDate)] === undefined && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#bd5d3810",
      border: "1px solid #bd5d3830",
      borderRadius: 10,
      padding: "12px 16px",
      marginBottom: 14,
      display: "flex",
      gap: 10,
      alignItems: "flex-start"
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 18,
      flexShrink: 0
    }
  }, "ℹ️"), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#6f6152",
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("b", null, "First import detected."), " All dates including ", /*#__PURE__*/React.createElement("b", null, preview[0]._overlapDate), " will be imported. Future uploads overlapping this date will automatically skip its events.")), /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#fdf9f1",
      border: "1px solid #e7d9c4",
      borderRadius: 12,
      padding: "16px 18px",
      marginBottom: 14
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 700,
      color: "#2c211a",
      fontSize: 13,
      marginBottom: 12
    }
  }, "📅 Import Details"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: "1fr 2fr",
      gap: 12
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "Report Date"), /*#__PURE__*/React.createElement("input", {
    type: "date",
    value: manualDate || (reportDate ? (() => {
      // Convert MM/DD/YYYY to YYYY-MM-DD for input[type=date]
      const parts = reportDate.split("/");
      return parts.length === 3 ? `${parts[2]}-${parts[0].padStart(2, "0")}-${parts[1].padStart(2, "0")}` : reportDate;
    })() : ""),
    onChange: e => setManualDate(e.target.value),
    style: {
      ...inp,
      colorScheme: "light"
    }
  }), reportDate && !manualDate && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: "#a89680",
      marginTop: 3
    }
  }, "Auto-detected: ", reportDate)), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "Import Note (optional)"), /*#__PURE__*/React.createElement("input", {
    value: importNote,
    onChange: e => setImportNote(e.target.value),
    placeholder: "e.g. Week 25 FBA report, Prime Day prep stock, checked by Pushpanjali...",
    style: inp
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: "#a89680",
      marginTop: 3
    }
  }, "This note is saved with every count and movement created from this upload")))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gap: 12,
      marginBottom: 16
    }
  }, preview.map((row, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      background: "#fdf9f1",
      border: `1px solid ${row.prod ? "#e7d9c4" : "#bd5d3850"}`,
      borderRadius: 12,
      overflow: "hidden"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: "12px 16px",
      borderBottom: "1px solid #f0ebe2",
      display: "flex",
      justifyContent: "space-between",
      alignItems: "flex-start",
      flexWrap: "wrap",
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      flex: 1,
      minWidth: 200
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 800,
      color: "#2c211a",
      fontSize: 14,
      marginBottom: 2
    }
  }, row.prod ? row.prod.ProductName : row.title.slice(0, 50) + "…"), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 11
    }
  }, row.asin, " · ", row.fnsku, !row.prod && /*#__PURE__*/React.createElement("span", {
    style: {
      color: "#bd5d38",
      fontWeight: 600
    }
  }, " · ⚠️ Not in Products sheet")), row.fcBreakdown && /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#c8b9a3",
      fontSize: 10,
      marginTop: 2
    }
  }, "FC breakdown: ", row.fcBreakdown), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#c8b9a3",
      fontSize: 10,
      marginTop: 1
    }
  }, row.dateRange && `Report period: ${row.dateRange}`)), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 12,
      alignItems: "center",
      flexShrink: 0
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      textAlign: "center"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: "#a89680",
      marginBottom: 2
    }
  }, "AMAZON"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 900,
      fontSize: 22,
      color: "#2c211a",
      letterSpacing: -0.5
    }
  }, row.sellable_ending)), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#e0d2bd",
      fontSize: 18
    }
  }, "vs"), /*#__PURE__*/React.createElement("div", {
    style: {
      textAlign: "center"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: "#a89680",
      marginBottom: 2
    }
  }, "SYSTEM"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 900,
      fontSize: 22,
      color: "#2c211a",
      letterSpacing: -0.5
    }
  }, row.systemFBA)), /*#__PURE__*/React.createElement("div", {
    style: {
      background: diffColor(row.stockDiff) + "15",
      border: `1px solid ${diffColor(row.stockDiff)}40`,
      borderRadius: 8,
      padding: "6px 12px",
      textAlign: "center"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 900,
      fontSize: 18,
      color: diffColor(row.stockDiff)
    }
  }, row.stockDiff >= 0 ? "+" : "", row.stockDiff), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: diffColor(row.stockDiff),
      fontWeight: 600
    }
  }, diffLabel(row.stockDiff).split(" ")[0])))), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: "10px 16px",
      display: "flex",
      flexDirection: "column",
      gap: 6
    }
  }, row.actions.map((act, j) => /*#__PURE__*/React.createElement("div", {
    key: j,
    style: {
      display: "flex",
      alignItems: "center",
      gap: 10,
      opacity: act.skip ? 0.5 : 1
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      width: 8,
      height: 8,
      borderRadius: "50%",
      background: act.skip ? "#c8b9a3" : act.color,
      flexShrink: 0
    }
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      flex: 1
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      fontWeight: 700,
      color: act.skip ? "#a89680" : act.color,
      marginRight: 8
    }
  }, act.label), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: "#6f6152"
    }
  }, act.detail)), act.skip && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      color: "#a89680",
      fontStyle: "italic",
      whiteSpace: "nowrap"
    }
  }, act.skipReason))))))), /*#__PURE__*/React.createElement("div", {
    style: {
      position: "sticky",
      bottom: 0,
      background: "#efe4d2",
      padding: "14px 0",
      display: "flex",
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: reset,
    style: {
      ...ghost,
      flex: 1
    }
  }, "← Upload Different File"), /*#__PURE__*/React.createElement("button", {
    onClick: runImport,
    disabled: importing || preview.filter(r => r.prod).length === 0,
    style: {
      ...btnS("#bd5d38"),
      flex: 2,
      fontSize: 14,
      opacity: importing || preview.filter(r => r.prod).length === 0 ? 0.6 : 1
    }
  }, importing ? "Importing…" : `Import ${preview.filter(r => r.prod).length} ASINs into Sheet`))), step === "done" && importLog.length > 0 && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))",
      gap: 10,
      marginBottom: 16
    }
  }, [{
    label: "Stock Counts",
    count: importLog.filter(l => l.msg.includes("Count")).length,
    color: "#bd5d38",
    icon: "📊"
  }, {
    label: "FBA Shipments",
    count: importLog.filter(l => l.msg.includes("shipment")).length,
    color: "#a97b52",
    icon: "🚚"
  }, {
    label: "Damage",
    count: importLog.filter(l => l.msg.includes("Damage")).length,
    color: "#b23a2e",
    icon: "⚠️"
  }, {
    label: "Errors",
    count: importLog.filter(l => !l.ok).length,
    color: "#bd5d38",
    icon: "❌"
  }].map(s => /*#__PURE__*/React.createElement("div", {
    key: s.label,
    style: {
      background: "#fdf9f1",
      border: `1px solid ${s.color}30`,
      borderRadius: 10,
      padding: "12px 14px",
      textAlign: "center"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 20,
      marginBottom: 4
    }
  }, s.icon), /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 900,
      fontSize: 22,
      color: s.color
    }
  }, s.count), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: "#a89680",
      marginTop: 2
    }
  }, s.label)))), /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#fdf9f1",
      border: "1px solid #e7d9c4",
      borderRadius: 12,
      overflow: "hidden",
      marginBottom: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: "10px 16px",
      background: "#f8f4ef",
      borderBottom: "1px solid #e7d9c4"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 700,
      fontSize: 13,
      color: "#2c211a"
    }
  }, "Import Log"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: "#a89680",
      marginTop: 3,
      display: "flex",
      gap: 16
    }
  }, importLog[0] && /*#__PURE__*/React.createElement("span", null, "📅 ", effectiveDate || "Date not set"), importNote && /*#__PURE__*/React.createElement("span", null, "📝 ", importNote))), importLog.map((entry, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      padding: "9px 16px",
      borderBottom: i < importLog.length - 1 ? "1px solid #f0ebe2" : "none",
      fontSize: 13,
      color: entry.ok ? "#2c211a" : "#b23a2e",
      background: entry.ok ? "transparent" : "#b23a2e05"
    }
  }, entry.msg))), /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#bd5d3810",
      border: "1px solid #bd5d3830",
      borderRadius: 10,
      padding: "12px 16px",
      marginBottom: 16,
      fontSize: 13,
      color: "#6f6152"
    }
  }, /*#__PURE__*/React.createElement("b", {
    style: {
      color: "#bd5d38"
    }
  }, "Next step:"), " Go to ", /*#__PURE__*/React.createElement("b", null, "🔢 Stock Count"), " tab → Manager approves the stock counts → FBA stock updates automatically. FBA Shipment and Damage movements are saved as ", /*#__PURE__*/React.createElement("b", null, "Draft"), " — also need approval."), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: reset,
    style: {
      ...ghost,
      flex: 1
    }
  }, "Upload Another Report"), /*#__PURE__*/React.createElement("button", {
    onClick: onCountCreated,
    style: {
      ...btnS("#bd5d38"),
      flex: 2
    }
  }, "→ Go to Stock Count Tab"))), step === "preview" && preview.length === 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#fdf9f1",
      border: "1px solid #e7d9c4",
      borderRadius: 12,
      padding: 40,
      textAlign: "center"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 28,
      marginBottom: 8
    }
  }, "🔍"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 700,
      color: "#2c211a",
      marginBottom: 6
    }
  }, "No ASINs found"), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 13,
      marginBottom: 16
    }
  }, "Could not parse the file. Make sure you're uploading the", /*#__PURE__*/React.createElement("b", null, " FBA Inventory Event Detail Report"), "."), /*#__PURE__*/React.createElement("button", {
    onClick: reset,
    style: btnS()
  }, "Try Again")));
}

// ─────────────────────────────────────────────────────────────
//  EDIT STOCK COUNT MODAL
// ─────────────────────────────────────────────────────────────
function EditCountModal({
  count,
  products,
  stock,
  user,
  onClose,
  onDone
}) {
  const prod = products.find(p => p.ProductID === count.ProductID);
  const [physical, setPhysical] = React.useState(String(count.PhysicalQty ?? ""));
  const [reason, setReason] = React.useState(count.Reason || "Cycle Count");
  const [notes, setNotes] = React.useState(count.Notes || "");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const REASONS = ["Cycle Count", "Annual Stock Take", "Damaged Recount", "Location Transfer Check", "Audit", "FBA Inventory Report Upload", "Other"];

  // Live system qty for this product+location
  const systemQty = stock ? stock.filter(s => s.ProductID === count.ProductID && s.LocationID === count.LocationID).reduce((a, s) => a + Number(s.Quantity), 0) : Number(count.SystemQty) || 0;
  const physNum = parseFloat(physical);
  const newDiff = !isNaN(physNum) ? physNum - systemQty : null;
  const diffColor = newDiff === null ? "#a89680" : newDiff === 0 ? "#bd5d38" : newDiff > 0 ? "#a97b52" : "#b23a2e";
  async function submit() {
    if (!physical || isNaN(physNum) || physNum < 0) {
      setErr("Enter a valid physical count (0 or more).");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      // Create a NEW stock count replacing the old one
      // (Apps Script doesn't support UPDATE — we create corrected count)
      const res = await apiWrite("createStockCount", user.email, {
        locationID: count.LocationID,
        productID: count.ProductID,
        physicalQty: physNum,
        reason: reason,
        notes: `Corrected from ${count.PhysicalQty} to ${physNum}. ` + `Original: ${count.CountID}. ` + (notes ? notes : "")
      });
      onDone(`✅ Corrected count ${res.countID} created — approve to apply`);
      onClose();
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  }
  const MODAL_STYLE = {
    position: "fixed",
    inset: 0,
    background: "rgba(60,40,20,0.55)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 300,
    padding: 16
  };
  const BOX_STYLE = {
    background: "#fefcf9",
    borderRadius: 16,
    padding: 24,
    width: 460,
    maxWidth: "100%",
    border: "1px solid #e0d2bd",
    maxHeight: "90vh",
    overflowY: "auto"
  };
  return /*#__PURE__*/React.createElement("div", {
    style: MODAL_STYLE
  }, /*#__PURE__*/React.createElement("div", {
    style: BOX_STYLE
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 800,
      fontSize: 15,
      color: "#2c211a"
    }
  }, "✏️ Edit Stock Count"), /*#__PURE__*/React.createElement("button", {
    onClick: onClose,
    style: {
      background: "none",
      border: "none",
      color: "#a89680",
      fontSize: 22,
      cursor: "pointer"
    }
  }, "×")), /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#f8f4ef",
      border: "1px solid #e7d9c4",
      borderRadius: 10,
      padding: "10px 14px",
      marginBottom: 14
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 700,
      color: "#2c211a",
      fontSize: 13
    }
  }, prod ? prod.ProductName : count.ProductID), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 12,
      marginTop: 2
    }
  }, count.CountID, " · ", LOC_LABEL[count.LocationID] || count.LocationID, " · ", count.Reason), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#bd5d38",
      fontSize: 12,
      marginTop: 4,
      fontWeight: 600
    }
  }, "⚠️ Original physical count was: ", /*#__PURE__*/React.createElement("b", null, count.PhysicalQty), " · Diff was: ", count.diff >= 0 ? "+" : "", count.diff)), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gap: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#f8f4ef",
      borderRadius: 12,
      padding: 14,
      border: "1px solid #e7d9c4"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: "1fr 1fr 1fr",
      gap: 10,
      textAlign: "center"
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      fontWeight: 700,
      color: "#a89680",
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginBottom: 6
    }
  }, "System Stock"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 900,
      fontSize: 28,
      color: "#2c211a",
      letterSpacing: -1
    }
  }, systemQty), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: "#a89680",
      marginTop: 2
    }
  }, "calculated")), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      fontWeight: 700,
      color: "#a89680",
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginBottom: 6
    }
  }, "New Physical"), /*#__PURE__*/React.createElement("input", {
    type: "number",
    min: "0",
    value: physical,
    onChange: e => setPhysical(e.target.value),
    style: {
      ...inp,
      textAlign: "center",
      fontWeight: 900,
      fontSize: 28,
      letterSpacing: -1,
      padding: "4px",
      height: 48,
      background: "#fff",
      border: "2px solid #bd5d38"
    },
    placeholder: "0",
    autoFocus: true
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: "#a89680",
      marginTop: 2
    }
  }, "correct count")), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      fontWeight: 700,
      color: "#a89680",
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginBottom: 6
    }
  }, "New Diff"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 900,
      fontSize: 28,
      color: diffColor,
      letterSpacing: -1
    }
  }, newDiff === null ? "—" : newDiff >= 0 ? "+" + newDiff : newDiff), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: diffColor,
      marginTop: 2
    }
  }, newDiff === null ? "" : newDiff === 0 ? "✅ Match" : newDiff > 0 ? "⬆ Surplus" : "⬇ Shortage")))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "Reason"), /*#__PURE__*/React.createElement("select", {
    value: reason,
    onChange: e => setReason(e.target.value),
    style: inp
  }, REASONS.map(r => /*#__PURE__*/React.createElement("option", {
    key: r
  }, r)))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: lbl
  }, "Notes (why you're correcting)"), /*#__PURE__*/React.createElement("input", {
    value: notes,
    onChange: e => setNotes(e.target.value),
    placeholder: "e.g. Original entry had wrong qty, recount done...",
    style: inp
  })), /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#a97b5210",
      border: "1px solid #a97b5230",
      borderRadius: 8,
      padding: "8px 12px",
      fontSize: 12,
      color: "#a97b52"
    }
  }, "ℹ️ This creates a new corrected count (", count.CountID, " stays as-is). A Manager must approve the new count to apply the adjustment."), err && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#b23a2e12",
      border: "1px solid #b23a2e40",
      borderRadius: 8,
      padding: "10px 13px",
      color: "#b23a2e",
      fontSize: 13
    }
  }, "❌ ", err)), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 10,
      marginTop: 18
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: onClose,
    style: {
      ...ghost,
      flex: 1
    }
  }, "Cancel"), /*#__PURE__*/React.createElement("button", {
    onClick: submit,
    disabled: busy || !physical,
    style: {
      ...btnS("#a97b52"),
      flex: 2,
      opacity: busy || !physical ? 0.6 : 1
    }
  }, busy ? "Saving…" : "Save Corrected Count"))));
}

// ─────────────────────────────────────────────────────────────
//  MAIN APP
// ─────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────
//  Redesign helpers — Amazon smile icon, Home dashboard, Bottom nav
//  (added for warm-editorial redesign; all data/permission logic reused)
// ─────────────────────────────────────────────────────────────
function nextImgExt(e){
  var img = e.currentTarget;
  var base = img.getAttribute("data-base") || "";
  var exts = ["jpg","jpeg","webp","JPG","JPEG","PNG"];
  var i = parseInt(img.getAttribute("data-i") || "0", 10);
  if (base && i < exts.length) { img.setAttribute("data-i", String(i + 1)); img.src = base + "." + exts[i]; }
  else { img.style.display = "none"; }
}

function AmazonIcon(props) {
  var size = props.size || 20, color = props.color || "#2c211a";
  return /*#__PURE__*/React.createElement("svg", { width: size, height: size * 0.68, viewBox: "0 0 50 34" },
    /*#__PURE__*/React.createElement("text", { x: 25, y: 20, textAnchor: "middle", fontFamily: "Fraunces,serif", fontWeight: 700, fontSize: 21, fill: color }, "a"),
    /*#__PURE__*/React.createElement("path", { d: "M8 25 C 19 32, 31 32, 42 25", fill: "none", stroke: "#ff9900", strokeWidth: 3.4, strokeLinecap: "round" }),
    /*#__PURE__*/React.createElement("path", { d: "M39.5 26.2 l4 -2.2 -1 4.4 z", fill: "#ff9900" })
  );
}

function NavItems(user, showList, showSupportModal, showPurchasingModal, tab, pendingCount) {
  var items = [
    { k: "product", label: "Inventory", icon: "📦" },
    { k: "amazon", label: "Amazon", amazon: true },
    { k: "movements", label: "Movements", icon: "🔄" },
    { k: "approvals", label: "Approvals", icon: "✅", count: pendingCount || 0 },
    { k: "purchasing", label: "Purchasing", icon: "🧾" },
    { k: "support", label: "Support", icon: "🎫" },
    { k: "analytics", label: "Analytics", icon: "📊" }
  ];
  if (!hasCapability(user, "amazon.reconciliation.view")) items = items.filter(function(it){ return it.k !== "amazon"; });
  if (!hasCapability(user, "support.tickets.view")) items = items.filter(function(it){ return it.k !== "support"; });
  if (!hasCapability(user, "purchasing.orders.view")) items = items.filter(function(it){ return it.k !== "purchasing"; });
  if (!hasCapability(user, "inventory.movements.approve")) items = items.filter(function(it){ return it.k !== "approvals"; });
  var active = showList ? "movements" : (showSupportModal ? "support" : (showPurchasingModal ? "purchasing" : ((tab === "product" || tab === "location" || tab === "counts") ? "product" : tab)));
  return { items: items, active: active };
}

// Left nav — DESKTOP: pinned open sidebar (≥900px, via .syoat-sidebar CSS in index.html).
// MOBILE (2026-07-20): same component becomes a hamburger-triggered slide-in drawer with an
// overlay, replacing the old fixed bottom tab bar entirely — `open`/`onClose` only matter
// below 900px; desktop CSS forces the drawer permanently visible regardless of `open`.
function SideNav(props) {
  var tab = props.tab, setTab = props.setTab, user = props.user, showList = props.showList, open = props.open, onClose = props.onClose;
  var r = NavItems(user, showList, props.showSupportModal, props.showPurchasingModal, tab, props.pendingCount);
  var items = r.items, active = r.active;
  function go(it) {
    var handler = it.k === "movements" ? props.onMovements : it.k === "support" ? props.onSupport : it.k === "purchasing" ? props.onPurchasing : function(){ setTab(it.k); };
    handler();
    if (onClose) onClose();
  }
  return /*#__PURE__*/React.createElement(React.Fragment, null,
    /*#__PURE__*/React.createElement("div", {
      className: "syoat-sidebar-overlay" + (open ? " open" : ""),
      onClick: onClose
    }),
    /*#__PURE__*/React.createElement("div", { className: "syoat-sidebar" + (open ? " open" : "") },
      /*#__PURE__*/React.createElement("div", { style: { display: "flex", alignItems: "center", gap: 10, padding: "16px 16px 14px", borderBottom: "1px solid #e7d9c4" } },
        /*#__PURE__*/React.createElement("div", {
          style: { width: 38, height: 38, borderRadius: 11, background: "#fff", border: "1px solid #e7d9c4", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", flexShrink: 0 }
        }, /*#__PURE__*/React.createElement("img", { src: SYOAT_LOGO, alt: "Syoat", style: { width: "100%", height: "100%", objectFit: "contain", padding: 3 } })),
        /*#__PURE__*/React.createElement("div", { style: { flex: 1, minWidth: 0, fontFamily: "Fraunces,serif", fontSize: 16, fontWeight: 600, color: "#2c211a" } }, "Inventory ERP"),
        /*#__PURE__*/React.createElement("button", {
          className: "syoat-sidebar-close", onClick: onClose,
          style: { background: "none", border: "none", color: "#a89680", fontSize: 22, cursor: "pointer", lineHeight: 1, padding: 4 }
        }, "×")
      ),
      /*#__PURE__*/React.createElement("div", { style: { padding: "10px 10px", overflowY: "auto", flex: 1 } },
        items.map(function(it){
          var on = active === it.k;
          return /*#__PURE__*/React.createElement("button", {
            key: it.k,
            onClick: function(){ go(it); },
            style: { width: "100%", display: "flex", alignItems: "center", gap: 12, background: on ? "#2a201a" : "transparent", border: "none", borderRadius: 11, padding: "11px 12px", marginBottom: 3, cursor: "pointer", fontFamily: "inherit", textAlign: "left", position: "relative" }
          },
            /*#__PURE__*/React.createElement("span", { style: { position: "relative", display: "inline-flex" } },
              it.amazon
                ? /*#__PURE__*/React.createElement(AmazonIcon, { size: 19, color: on ? "#f4ead8" : "#2c211a" })
                : /*#__PURE__*/React.createElement("span", { style: { fontSize: 17, lineHeight: 1, filter: on ? "none" : "grayscale(1) opacity(0.6)" } }, it.icon),
              it.count > 0 && /*#__PURE__*/React.createElement("span", {
                style: { position: "absolute", top: -5, right: -8, background: "#bd5d38", color: "#fff", fontSize: 9, fontWeight: 700, borderRadius: 8, padding: "0 4px", lineHeight: "13px", minWidth: 13, textAlign: "center" }
              }, it.count)
            ),
            /*#__PURE__*/React.createElement("span", { style: { fontSize: 13.5, fontWeight: 700, color: on ? "#f4ead8" : "#4a3f34" } }, it.label)
          );
        })
      ),
      /*#__PURE__*/React.createElement("div", { style: { padding: "12px 16px 16px", borderTop: "1px solid #e7d9c4", fontSize: 11, color: "#a89680" } },
        user.name || "", " · ", user.role || ""
      )
    )
  );
}

// Re-entry PIN prompt shown before every current write action. Confirmation is
// performed by the server against the authenticated session; the browser never
// retains a readable PIN for local comparison.
function PinConfirmModal({ user }) {
  var _st = React.useState({ show: false, label: "" }), st = _st[0], setSt = _st[1];
  var _p = React.useState(""), pin = _p[0], setPin = _p[1];
  var _sh = React.useState(false), shake = _sh[0], setShake = _sh[1];
  var _ck = React.useState(false), checking = _ck[0], setChecking = _ck[1];
  React.useEffect(function () {
    _registerPinConfirmUI(setSt);
    return function () { _registerPinConfirmUI(null); };
  }, []);
  function finish(result) {
    setSt({ show: false, label: "" });
    setPin("");
    var r = _pinConfirmResolve;
    _pinConfirmResolve = null;
    if (r) r(result);
  }
  function digit(d) {
    if (pin.length >= 4) return;
    var np = pin + d;
    setPin(np);
    if (np.length === 4) {
      setTimeout(function () {
        function reject() {
          setShake(true); setPin("");
          setTimeout(function () { setShake(false); }, 500);
        }
        setChecking(true);
        apiConfirmPin(String(np)).then(function (result) {
          setChecking(false);
          if (result && result.ok) finish(true);
          else reject();
        }).catch(function () { setChecking(false); reject(); });
      }, 120);
    }
  }
  // Desktop: same physical-keyboard/NumLock-numpad support as LoginScreen, plus
  // Escape to cancel the confirmation (mirrors clicking the Cancel button below).
  React.useEffect(function () {
    if (!st.show) return;
    function onKey(e) {
      var d = pinDigitFromKeyEvent(e);
      if (d !== null) {
        digit(d);
      } else if (e.key === "Backspace" || e.key === "Delete") {
        setPin("");
      } else if (e.key === "Escape") {
        finish(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return function () { window.removeEventListener("keydown", onKey); };
  }, [st.show, pin]);
  if (!st.show) return null;
  var dots = [0, 1, 2, 3];
  return /*#__PURE__*/React.createElement("div", {
    style: { position: "fixed", inset: 0, background: "rgba(60,40,20,0.55)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 500, padding: 16 }
  }, /*#__PURE__*/React.createElement("div", {
    style: { ...card, width: "100%", maxWidth: 320, padding: 26, textAlign: "center" }
  },
    /*#__PURE__*/React.createElement("div", { style: { fontSize: 28, marginBottom: 6 } }, "🔒"),
    /*#__PURE__*/React.createElement("div", { style: { fontWeight: 800, fontSize: 16, color: "#2c211a", marginBottom: 4 } }, "Confirm with PIN"),
    /*#__PURE__*/React.createElement("div", { style: { color: "#a89680", fontSize: 12.5, marginBottom: 18 } }, checking ? "Checking…" : ("to " + st.label)),
    /*#__PURE__*/React.createElement("div", { style: { display: "flex", gap: 14, justifyContent: "center", marginBottom: 18, animation: shake ? "shake 0.4s ease" : "none" } },
      dots.map(function (i) {
        return /*#__PURE__*/React.createElement("div", {
          key: i,
          style: { width: 14, height: 14, borderRadius: "50%", background: i < pin.length ? "#6366f1" : "#e0d2bd", border: "2px solid " + (i < pin.length ? "#6366f1" : "#c8b9a3") }
        });
      })
    ),
    /*#__PURE__*/React.createElement("div", { style: { display: "grid", gridTemplateColumns: "repeat(3,64px)", gap: 10, justifyContent: "center", margin: "0 auto" } },
      [1, 2, 3, 4, 5, 6, 7, 8, 9, "", 0, "⌫"].map(function (d, i) {
        if (d === "") return /*#__PURE__*/React.createElement("div", { key: i });
        var isDel = d === "⌫";
        return /*#__PURE__*/React.createElement("button", {
          key: i,
          onClick: function () { isDel ? setPin("") : digit(String(d)); },
          style: { width: 64, height: 64, borderRadius: 12, fontSize: isDel ? 20 : 18, fontWeight: 700, background: isDel ? "#e8e0d4" : "#efe4d2", border: "1px solid #e0d2bd", color: isDel ? "#a89680" : "#2c211a", cursor: "pointer" }
        }, d);
      })
    ),
    /*#__PURE__*/React.createElement("button", {
      onClick: function () { finish(false); },
      style: { ...ghost, width: "100%", marginTop: 16, padding: "10px", borderRadius: 10, fontSize: 13, fontWeight: 700, color: "#6f6152" }
    }, "Cancel"),
    /*#__PURE__*/React.createElement("style", null, "@keyframes shake { 0%,100%{transform:translateX(0)} 20%{transform:translateX(-8px)} 40%{transform:translateX(8px)} 60%{transform:translateX(-5px)} 80%{transform:translateX(5px)} }")
  ));
}

function App() {
  const [user, setUser] = React.useState(loadSessionUser);
  const [products, setProducts] = React.useState([]);
  const [stock, setStock] = React.useState([]);
  const [drafts, setDrafts] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [tab, setTab] = React.useState("product"); // Home tab removed 2026-07-20 — Inventory is now the landing tab
  const [showSidebar, setShowSidebar] = React.useState(false); // mobile hamburger drawer (2026-07-20)
  const [showMov, setShowMov] = React.useState(false);
  const [showList, setShowList] = React.useState(false);
  const [editingMov, setEditingMov] = React.useState(null); // draft movement being edited, or null
  const [toast, setToast] = React.useState("");
  const [syncing, setSyncing] = React.useState(false);
  const [lastSync, setLastSync] = React.useState(null);
  const [alertThresholds, setAlertThresholds] = React.useState({}); // from Products.ReorderLevel
  const [staffDB, setStaffDB] = React.useState(null); // null = not yet loaded
  const [staffLoadError, setStaffLoadError] = React.useState(null);
  const [stockCounts, setStockCounts] = React.useState([]);
  const [showCountModal, setShowCountModal] = React.useState(false);
  const [showAssemble, setShowAssemble] = React.useState(false);
  const [countsLoading, setCountsLoading] = React.useState(false);
  const [editingCount, setEditingCount] = React.useState(null);
  const [reviewingFbaCount, setReviewingFbaCount] = React.useState(null);
  const [resolvingFbaCount, setResolvingFbaCount] = React.useState(null);
  const [showLowStockAlert, setShowLowStockAlert] = React.useState(false);
  const [lowStockItems, setLowStockItems] = React.useState([]);
  const [analyticsMovs, setAnalyticsMovs] = React.useState(null); // approved movs for analytics dispatch panel
  const [supportTickets, setSupportTickets] = React.useState([]);
  const [showSupportModal, setShowSupportModal] = React.useState(false);
  const [returnMovements, setReturnMovements] = React.useState([]);
  const [purchaseOrders, setPurchaseOrders] = React.useState([]);
  const [suppliers, setSuppliers] = React.useState([]);
  const [showPurchasingModal, setShowPurchasingModal] = React.useState(false);
  const [systemHealth, setSystemHealth] = React.useState(null);
  const notify = msg => {
    setToast(msg);
    setTimeout(() => setToast(""), 5000);
  };
  const buildLowStockAlerts = React.useCallback(function(productRows, stockRows) {
    const thresholds = {};
    productRows.forEach(function(product) {
      const level = parseInt(product.ReorderLevel);
      if (product.ProductID && !isNaN(level) && level > 0) thresholds[product.ProductID] = level;
    });

    const totals = {};
    const sellableLocations = ["MAIN_WH", "AMAZON_FBA", "FBA_TRANSIT"];
    stockRows.forEach(function(row) {
      if (!sellableLocations.includes(row.LocationID)) return;
      totals[row.ProductID] = (totals[row.ProductID] || 0) + (parseFloat(row.Quantity) || 0);
    });

    return productRows
      .filter(function(product) { return thresholds[product.ProductID] !== undefined; })
      .map(function(product) {
        const qty = totals[product.ProductID] || 0;
        const threshold = thresholds[product.ProductID];
        const pct = threshold > 0 ? Math.round((qty / threshold) * 100) : 0;
        let status = "ok";
        if (qty === 0) status = "oos";
        else if (pct <= 30) status = "critical";
        else if (pct <= 60) status = "low";
        return { ...product, totalQty: qty, threshold: threshold, pct: pct, status: status };
      })
      .filter(function(product) { return product.status !== "ok"; });
  }, []);
  React.useEffect(() => {
    registerSessionExpiredHandler(function(message) {
      setUser(null);
      setError(message || "Session expired. Log in again.");
      setToast("Session expired. Please log in again.");
    });
    return function() { registerSessionExpiredHandler(null); };
  }, []);
  const load = React.useCallback(async () => {
    setSyncing(true);
    try {
      const startup = await api("getInventoryBootstrap", { limit: "50" });
      const p = Array.isArray(startup.products) ? startup.products : [];
      const s = Array.isArray(startup.stock) ? startup.stock : [];
      const movs = Array.isArray(startup.movements) ? startup.movements : [];
      setProducts(p);
      setStock(s);
      setDrafts(movs.filter(m => m.Status === "Draft"));
      // Build alert thresholds from ReorderLevel column in Products sheet
      const alertMap = {};
      p.forEach(prod => {
        const lvl = parseInt(prod.ReorderLevel);
        if (prod.ProductID && !isNaN(lvl) && lvl > 0) {
          alertMap[prod.ProductID] = lvl;
        }
      });
      setAlertThresholds(alertMap);
      const lowStockAlerts = buildLowStockAlerts(p, s);
      setLowStockItems(lowStockAlerts);
      if (lowStockAlerts.length > 0) setShowLowStockAlert(true);
      setLastSync(new Date());
      setError("");
    } catch (e) {
      setError(e.message);
    }
    setLoading(false);
    setSyncing(false);
  }, []);

  // Load the safe staff picker from the server before login. Failure leaves the
  // picker empty; no identity data is accepted from offline browser storage.
  React.useEffect(() => {
    let done = false;
    const loginTimer = setTimeout(() => {
      if (!done) {
        done = true;
        setStaffDB([]);
        setStaffLoadError("Google Sheet is taking too long to respond. Refresh to retry.");
      }
    }, 12000);
    apiPublic("getAppLogins").then(data => {
      clearTimeout(loginTimer);
      if (Array.isArray(data) && data.length > 0) {
        setStaffDB(data);
        setStaffLoadError(null);
        done = true;
        return;
      }
      if (done) return;
      done = true;
      setStaffDB([]);
      if (data && data.error) {
        setStaffLoadError("Sheet error: " + data.error);
      } else {
        setStaffLoadError("App_Logins has no active staff with a supported role.");
      }
    }).catch(err => {
      if (done) return;
      done = true;
      clearTimeout(loginTimer);
      setStaffDB([]);
      setStaffLoadError("API error: " + (err && err.message ? err.message : String(err)));
    });
  }, [buildLowStockAlerts]);
  React.useEffect(() => {
    if (!user) return;
    load();
  }, [user]);
  // Secondary modules load only when opened. Keeping them out of the login
  // path makes inventory usable sooner and avoids competing Sheet reads.
  React.useEffect(() => {
    if (!user || tab !== "counts") return;
    loadCounts();
  }, [user, tab]);
  React.useEffect(() => {
    if (!user || !showMov || !hasCapability(user, "purchasing.orders.view")) return;
    loadPurchaseOrders();
  }, [user, showMov]);
  React.useEffect(() => {
    if (!user || !showList || !hasCapability(user, "support.tickets.view")) return;
    loadTickets();
  }, [user, showList]);
  React.useEffect(() => {
    if (!user || !showSupportModal) return;
    loadTickets();
    loadReturnMovements();
  }, [user, showSupportModal]);
  React.useEffect(() => {
    if (!user || !showPurchasingModal) return;
    loadPurchaseOrders();
    loadSuppliers();
  }, [user, showPurchasingModal]);
  React.useEffect(() => {
    if (!user || !hasCapability(user, "system.health.view")) {
      setSystemHealth(null);
      return;
    }
    // Founder health is useful but must not compete with the inventory needed
    // to render the first operational screen.
    if (loading) return;
    var cancelled = false;
    api("getSystemHealth", {}).then(function(health) {
      if (!cancelled) setSystemHealth({ ...health, performance: getClientPerformanceSummary() });
    }).catch(function () { setSystemHealth(null); });
    var performanceTimer = setInterval(function() {
      var performance = getClientPerformanceSummary();
      setSystemHealth(function(current) {
        if (!current) return current;
        var prior = current.performance || {};
        if (prior.count === performance.count && prior.failures === performance.failures && prior.maxMs === performance.maxMs) return current;
        return { ...current, performance: performance };
      });
    }, 2000);
    return function() {
      cancelled = true;
      clearInterval(performanceTimer);
    };
  }, [user, loading]);
  // Session-restore backfill removed 2026-08-06: getAppLogins no longer returns
  // PINs, so there is nothing to copy into memory after a refresh. PinConfirmModal
  // now re-proves the PIN against the server on the first write of a restored
  // session instead.
  // Fetch approved movements for analytics dispatch panel (lazy — only when tab is opened)
  React.useEffect(() => {
    if (!user || tab !== "analytics" || analyticsMovs !== null) return;
    api("getMovements", { includeLines: "true", limit: "500" }).then(data => {
      setAnalyticsMovs(Array.isArray(data) ? data.filter(m => m.Status === "Approved") : []);
    }).catch(() => setAnalyticsMovs([]));
  }, [user, tab, analyticsMovs]);
  async function loadCounts() {
    setCountsLoading(true);
    try {
      const data = await api("getStockCounts", {
        limit: "50"
      });
      setStockCounts(Array.isArray(data) ? data : []);
    } catch (e) {
      console.error("Counts:", e.message);
    }
    setCountsLoading(false);
  }
  async function loadTickets() {
    try {
      const data = await api("getSupportTickets", {});
      setSupportTickets(Array.isArray(data) ? data : []);
    } catch (e) {
      console.error("Tickets:", e.message);
    }
  }
  // v3.5: Return/Damage-type movements, fetched so Support Tickets can link to a real
  // movement via dropdown instead of free-typed text. No movementType server filter for
  // "any of these 4 types", so fetch a broad recent window and filter client-side.
  async function loadReturnMovements() {
    try {
      const data = await api("getMovements", { includeLines: "false", limit: "300" });
      setReturnMovements(Array.isArray(data) ? data.filter(m => TICKET_LINKABLE_MOVEMENT_TYPES_FE.includes(m.MovementType)) : []);
    } catch (e) {
      console.error("Return movements:", e.message);
    }
  }
  async function loadPurchaseOrders() {
    try {
      const data = await api("getPurchaseOrders", { includeLines: "true" });
      setPurchaseOrders(Array.isArray(data) ? data : []);
    } catch (e) {
      console.error("Purchase orders:", e.message);
    }
  }
  async function loadSuppliers() {
    try {
      const data = await api("getSuppliers", {});
      setSuppliers(Array.isArray(data) ? data : []);
    } catch (e) {
      console.error("Suppliers:", e.message);
    }
  }
  async function approveOne(movID) {
    try {
      await apiWrite("approveMovement", user.email, {
        movementID: movID
      });
      notify("✅ Approved " + movID);
      await load();
    } catch (e) {
      notify("❌ " + e.message);
    }
  }
  async function approveAll() {
    try {
      for (const m of drafts) {
        await apiWrite("approveMovement", user.email, {
          movementID: m.MovementID
        });
      }
      notify("✅ All " + drafts.length + " movements approved");
      await load();
    } catch (e) {
      notify("❌ " + e.message);
    }
  }
  async function rejectDraft(movID, reason) {
    try {
      await apiWrite("rejectMovement", user.email, {
        movementID: movID,
        reason: reason || ""
      });
      notify("🚫 Rejected " + movID);
      await load();
    } catch (e) {
      notify("❌ " + e.message);
    }
  }
  function stockFor(pid) {
    const rows = stock.filter(s => s.ProductID === pid && STOCK_LOCATIONS.includes(s.LocationID));
    const by = {};
    rows.forEach(r => {
      by[r.LocationID] = (by[r.LocationID] || 0) + Number(r.Quantity);
    });
    return {
      fba: by["AMAZON_FBA"] || 0,
      wh: by["MAIN_WH"] || 0,
      transit: by["FBA_TRANSIT"] || 0,
      returns: by["RETURNS"] || 0
    };
  }
  // Exports current system FBA + FBA-transit stock per product as a CSV,
  // so it can be compared line-by-line against Amazon's own inventory report.
  function exportFBAReconciliation() {
    const rows = products.map(p => {
      const sk = stockFor(p.ProductID);
      return {
        ProductID: p.ProductID,
        SKU: p.SKU || "",
        ProductName: p.ProductName || "",
        ASIN: p.AmazonASIN || "",
        FBA_Transit_Qty: sk.transit,
        FBA_Qty: sk.fba,
        Total_FBA_Side: sk.transit + sk.fba
      };
    });
    const headers = ["ProductID","SKU","ProductName","ASIN","FBA_Transit_Qty","FBA_Qty","Total_FBA_Side"];
    const esc = v => `"${String(v).replace(/"/g, '""')}"`;
    const csv = [headers.join(",")].concat(
      rows.map(r => headers.map(h => esc(r[h])).join(","))
    ).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Syoat_FBA_Reconciliation_${new Date().toISOString().slice(0,10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
  const totFBA = stock.filter(s => s.LocationID === "AMAZON_FBA").reduce((a, s) => a + Number(s.Quantity), 0);
  const totWH = stock.filter(s => s.LocationID === "MAIN_WH").reduce((a, s) => a + Number(s.Quantity), 0);
  const shm = stockFor("PRD-P001");
  const tabSt = t => ({
    padding: "8px 18px",
    borderRadius: 9,
    border: "1px solid",
    cursor: "pointer",
    fontWeight: 700,
    fontSize: 13,
    borderColor: tab === t ? "#bd5d38" : "#e0d2bd",
    background: tab === t ? "#bd5d38" : "transparent",
    color: tab === t ? "#fdf9f1" : "#a89680",
    transition: "all 0.15s"
  });

  // Show loading spinner while staff list is being fetched from sheet
  if (staffDB === null) return /*#__PURE__*/React.createElement("div", {
    style: {
      minHeight: "100vh",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      background: "#efe4d2",
      gap: 12
    }
  }, /*#__PURE__*/React.createElement("img", {
    src: SYOAT_LOGO,
    alt: "Syoat",
    style: {
      width: 120,
      filter: "brightness(0) saturate(100%) invert(27%) sepia(30%) saturate(600%) hue-rotate(90deg) brightness(85%)"
    }
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#bd5d38",
      fontWeight: 700,
      fontSize: 14,
      marginTop: 8
    }
  }, "Loading staff list..."), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 12
    }
  }, "Connecting to Google Sheet"));
  if (!user) return /*#__PURE__*/React.createElement(LoginScreen, {
    staffDB: staffDB,
      staffLoadError: staffLoadError,
      staffSource: staffLoadError ? "unavailable" : "sheet",
    onLogin: u => {
      const sessionUser = decorateSessionUser(u);
      setUser(sessionUser);
      saveSessionUser(sessionUser); // no-op: identity and token remain memory-only
    }
  });
  return /*#__PURE__*/React.createElement("div", {
    className: "syoat-shell",
    style: {
      minHeight: "100vh",
      background: "#efe4d2",
      color: "#2c211a",
      fontFamily: "'Plus Jakarta Sans',system-ui,sans-serif",
      paddingBottom: 24
    }
  }, toast && /*#__PURE__*/React.createElement("div", {
    style: {
      position: "fixed",
      top: 12,
      right: 12,
      zIndex: 999,
      background: "#fdf9f1",
      border: `1px solid ${toast.startsWith("❌") ? "#ef4444" : "#e0d2bd"}`,
      borderRadius: 10,
      padding: "11px 18px",
      color: toast.startsWith("❌") ? "#fca5a5" : "#2c211a",
      fontSize: 13,
      boxShadow: "0 8px 32px rgba(60,40,20,0.15)",
      maxWidth: 340
    }
  }, toast),
  showLowStockAlert && React.createElement("div", {
    style: { position:"fixed", inset:0, background:"rgba(60,40,20,0.65)", display:"flex", alignItems:"center", justifyContent:"center", zIndex:500, padding:16 }
  }, React.createElement("div", {
    style: { background:"#fefcf9", borderRadius:18, padding:"28px 28px 24px", width:460, maxWidth:"100%", border:"1px solid #e0d2bd", boxShadow:"0 20px 60px rgba(60,40,20,0.2)" }
  },
    React.createElement("div", { style:{ display:"flex", alignItems:"center", gap:10, marginBottom:18 } },
      React.createElement("span", { style:{ fontSize:28 } }, "⚠️"),
      React.createElement("div", null,
        React.createElement("div", { style:{ fontWeight:800, fontSize:17, color:"#bd5d38" } }, "Low Stock Alert"),
        React.createElement("div", { style:{ fontSize:12, color:"#6f6152" } }, lowStockItems.length + " product" + (lowStockItems.length > 1 ? "s" : "") + " need attention")
      )
    ),
    lowStockItems.map(p => React.createElement("div", {
      key: p.ProductID,
      style: { display:"flex", alignItems:"center", justifyContent:"space-between", padding:"10px 14px", background: p.status === "oos" ? "#fef2f2" : "#fff8f0", borderRadius:10, marginBottom:8, border: "1px solid " + (p.status === "oos" ? "#fca5a5" : "#f4c98a") }
    },
      React.createElement("div", null,
        React.createElement("div", { style:{ fontWeight:700, fontSize:13, color:"#2c211a" } }, p.ProductName || p.ProductID),
        React.createElement("div", { style:{ fontSize:11, color:"#6f6152", marginTop:2 } }, "Reorder level: " + p.threshold + " units")
      ),
      React.createElement("div", { style:{ textAlign:"right" } },
        React.createElement("div", { style:{ fontWeight:800, fontSize:18, color: p.status === "oos" ? "#ef4444" : "#bd5d38" } }, p.totalQty),
        React.createElement("div", { style:{ fontSize:10, fontWeight:700, color: p.status === "oos" ? "#ef4444" : "#bd5d38", textTransform:"uppercase", letterSpacing:"0.05em" } },
          p.status === "oos" ? "OUT OF STOCK" : p.status === "critical" ? "CRITICAL" : "LOW"
        )
      )
    )),
    React.createElement("div", { style:{ fontSize:11, color:"#a89680", marginTop:6, marginBottom:18 } },
      "Total stock across all physical locations (excludes virtual like FBA in-transit)."
    ),
    React.createElement("div", { style:{ display:"flex", gap:10, justifyContent:"flex-end" } },
      React.createElement("button", {
        onClick: () => setShowLowStockAlert(false),
        style: { background:"#bd5d38", color:"#fff", border:"none", borderRadius:9, padding:"10px 24px", fontWeight:700, cursor:"pointer", fontSize:14 }
      }, "Noted")
    )
  )),
  /*#__PURE__*/React.createElement("div", {
    style: { position: "sticky", top: 0, zIndex: 60, background: "rgba(239,228,210,0.92)", backdropFilter: "blur(10px)", borderBottom: "1px solid #e7d9c4", padding: "10px 16px", display: "flex", alignItems: "center", gap: 11 }
  }, /*#__PURE__*/React.createElement("button", {
    className: "syoat-hamburger", onClick: function(){ setShowSidebar(true); }, title: "Menu",
    style: { width: 38, height: 38, borderRadius: 11, border: "1px solid #e7d9c4", background: "#fdf9f1", color: "#2c211a", fontSize: 18, cursor: "pointer", flexShrink: 0, alignItems: "center", justifyContent: "center" }
  }, "☰"), /*#__PURE__*/React.createElement("div", {
    style: { width: 44, height: 44, borderRadius: 13, background: "#fff", border: "1px solid #e7d9c4", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", flexShrink: 0, boxShadow: "0 2px 6px -3px rgba(0,0,0,0.2)" }
  }, /*#__PURE__*/React.createElement("img", { src: SYOAT_LOGO, alt: "Syoat", style: { width: "100%", height: "100%", objectFit: "contain", padding: 4 } })), /*#__PURE__*/React.createElement("div", {
    style: { flex: 1, minWidth: 0 }
  }, /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 20, fontWeight: 600, color: "#2c211a", lineHeight: 1.05 } }, IS_STAGING ? "Inventory ERP — STAGING" : "Inventory ERP"), /*#__PURE__*/React.createElement("div", { style: { fontSize: 11, color: "#6f6152", display: "flex", alignItems: "center", gap: 6, marginTop: 2, flexWrap: "wrap" } }, "Aashya Cosmetics · Hyderabad", /*#__PURE__*/React.createElement("span", { style: { display: "inline-flex", alignItems: "center", gap: 4, background: IS_STAGING ? "#ede9fe" : "#e2e8d3", color: IS_STAGING ? "#6d28d9" : "#5f7a4f", fontSize: 9, fontWeight: 700, letterSpacing: "0.08em", padding: "2px 7px", borderRadius: 20, textTransform: "uppercase" } }, /*#__PURE__*/React.createElement("span", { style: { width: 5, height: 5, borderRadius: "50%", background: IS_STAGING ? "#7c3aed" : "#5f9e6a" } }), IS_STAGING ? "Staging" : "Live"))), /*#__PURE__*/React.createElement("button", {
    onClick: load, title: "Sync now",
    style: { width: 38, height: 38, borderRadius: "50%", border: "1px solid #e7d9c4", background: "#fdf9f1", color: syncing ? "#bd5d38" : "#6f6152", fontSize: 16, cursor: "pointer", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }
  }, "⟳"), /*#__PURE__*/React.createElement("button", {
    onClick: function(){ if (window.confirm("Log out of Syoat ERP?")) { apiLogout().catch(function(){}); setUser(null); clearSessionUser(); } }, title: user.name + " · tap to log out",
    style: { width: 40, height: 40, borderRadius: "50%", background: "#2a201a", color: "#f2e7d5", border: "none", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 13, flexShrink: 0, cursor: "pointer", position: "relative" }
  }, (user.name || "?").split(" ").map(function(w){ return w[0] || ""; }).slice(0, 2).join("").toUpperCase(), /*#__PURE__*/React.createElement("span", { style: { position: "absolute", bottom: 1, right: 1, width: 9, height: 9, borderRadius: "50%", background: "#5f9e6a", border: "2px solid #efe4d2" } }))), !loading && drafts.length > 0 && tab !== "approvals" && /*#__PURE__*/React.createElement("div", {
    onClick: function(){ setTab("approvals"); },
    style: { cursor: "pointer", background: "#bd5d3814", borderBottom: "1px solid #bd5d3830", padding: "9px 16px", display: "flex", alignItems: "center", gap: 8 }
  }, /*#__PURE__*/React.createElement("span", { style: { fontSize: 13 } }, "⚠️"), /*#__PURE__*/React.createElement("span", {
    style: { fontSize: 11.5, fontWeight: 700, color: "#8a3f24", flex: 1 }
  }, drafts.length, " movement", drafts.length > 1 ? "s" : "", " waiting for your approval"), /*#__PURE__*/React.createElement("span", {
    style: { fontSize: 14, color: "#bd5d38" }
  }, "\u203a")), /*#__PURE__*/React.createElement("div", {
    className: "syoat-content",
    style: {
      maxWidth: 940,
      margin: "0 auto",
      padding: "0 14px"
    }
  }, systemHealth && systemHealth.status !== "ok" && /*#__PURE__*/React.createElement("div", {
    style: {
      margin: "16px 0",
      background: "#fff3cd",
      border: "1px solid #e3c96b",
      borderRadius: 10,
      padding: "12px 16px",
      color: "#6b5326",
      fontSize: 12,
      lineHeight: 1.5
    }
  }, "⚠️ System attention: ", (systemHealth.recoveryRequired || []).length, " write recovery item(s), ", (systemHealth.unresolvedErrors || []).length, " unresolved error(s), ", (systemHealth.missingSheets || []).length, " missing sheet(s), ", (systemHealth.staffAccessMismatches || []).length, " staff access mismatch(es). Reference IDs are available in the Apps Script health/recovery tools.", (systemHealth.staffAccessMismatches || []).length > 0 && /*#__PURE__*/React.createElement("ul", {
    style: { margin: "8px 0 0", paddingLeft: 20 }
  }, systemHealth.staffAccessMismatches.map(function(item, index) {
    const labels = {
      LOGIN_MISSING_OR_INACTIVE: "needs an active app login",
      DUPLICATE_ACTIVE_LOGIN: "has more than one active app login",
      LOGIN_ROLE_DIFFERS: "has different Staff and App Login roles",
      STAFF_MISSING: "has an app login but no Staff record",
      STAFF_INACTIVE: "has an active app login but an inactive Staff record",
      UNSUPPORTED_STAFF_ROLE: "has an unsupported Staff role"
    };
    return /*#__PURE__*/React.createElement("li", { key: (item.staffId || item.name || "staff") + "-" + index }, (item.name || "Staff record"), ": ", labels[item.issue] || "access records need review");
  }))), systemHealth && systemHealth.performance && /*#__PURE__*/React.createElement("div", {
    style: {
      margin: systemHealth.status === "ok" ? "16px 0" : "0 0 16px",
      background: "#edf4e8",
      border: "1px solid #c6d8bb",
      borderRadius: 10,
      padding: "10px 14px",
      color: "#49603f",
      fontSize: 11.5,
      lineHeight: 1.5
    }
  }, "API performance · ", systemHealth.performance.scope, ": ", systemHealth.performance.count, " call(s), average ", systemHealth.performance.averageMs, " ms, maximum ", systemHealth.performance.maxMs, " ms, failures ", systemHealth.performance.failures, ".", slowestPerformanceActions(systemHealth.performance) && /*#__PURE__*/React.createElement("span", null, " Slowest: ", slowestPerformanceActions(systemHealth.performance), "."), " Timing contains no PIN or session data."), error && /*#__PURE__*/React.createElement("div", {
    style: {
      margin: "16px 0",
      background: "#ef444415",
      border: "1px solid #ef444440",
      borderRadius: 10,
      padding: "12px 16px",
      color: "#fca5a5",
      fontSize: 13
    }
  }, "❌ ", error), tab === "approvals" && (drafts.length > 0
    ? /*#__PURE__*/React.createElement(PendingBanner, {
        drafts: drafts,
        user: user,
        products: products,
        onApprove: approveOne,
        onApproveAll: approveAll,
        onEdit: m => setEditingMov(m),
        onReject: rejectDraft
      })
    : /*#__PURE__*/React.createElement("div", {
        style: { textAlign: "center", padding: "48px 20px", color: "#a89680" }
      }, /*#__PURE__*/React.createElement("div", { style: { fontSize: 34, marginBottom: 10 } }, "✅"),
         /*#__PURE__*/React.createElement("div", { style: { fontSize: 14, fontWeight: 700, color: "#4a3f34" } }, "All caught up"),
         /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, marginTop: 4 } }, "No movements are waiting for approval right now."))
  ), (tab === "product" || tab === "location" || tab === "counts") && /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: "1fr 1fr",
      gap: 12,
      margin: "16px 0",
      maxWidth: 400
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      ...card,
      display: "flex",
      alignItems: "center",
      gap: 14
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#bd5d3818",
      borderRadius: 10,
      width: 44,
      height: 44,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      fontSize: 20,
      flexShrink: 0
    }
  }, "🏭"), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 28,
      fontWeight: 900,
      color: "#bd5d38",
      letterSpacing: -1,
      lineHeight: 1
    }
  }, loading ? "…" : totFBA), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 12,
      marginTop: 3
    }
  }, "Amazon FBA"))), /*#__PURE__*/React.createElement("div", {
    style: {
      ...card,
      display: "flex",
      alignItems: "center",
      gap: 14
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#a97b5218",
      borderRadius: 10,
      width: 44,
      height: 44,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      fontSize: 20,
      flexShrink: 0
    }
  }, "🏠"), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 28,
      fontWeight: 900,
      color: "#a97b52",
      letterSpacing: -1,
      lineHeight: 1
    }
  }, loading ? "…" : totWH), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 12,
      marginTop: 3
    }
  }, "Warehouse")))), (tab === "product" || tab === "location" || tab === "counts") && user.canCreate && /*#__PURE__*/React.createElement("div", {
    style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 11, margin: "2px 0 12px", maxWidth: 400 }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: function(){ setShowMov(true); },
    style: { background: "#2a201a", color: "#f4ead8", border: "none", borderRadius: 14, height: 48, fontSize: 13, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, cursor: "pointer", fontFamily: "inherit" }
  }, /*#__PURE__*/React.createElement("span", { style: { width: 22, height: 22, borderRadius: "50%", background: "#bd5d38", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13 } }, "+"), " Record Movement"), /*#__PURE__*/React.createElement("button", {
    onClick: function(){ setShowAssemble(true); },
    style: { background: "#2a201a", color: "#f4ead8", border: "none", borderRadius: 14, height: 48, fontSize: 13, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, cursor: "pointer", fontFamily: "inherit" }
  }, /*#__PURE__*/React.createElement("span", { style: { width: 22, height: 22, borderRadius: "50%", background: "#bd5d38", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12 } }, "🧩"), " Assemble Combo")), (tab === "product" || tab === "location" || tab === "counts") && /*#__PURE__*/React.createElement("div", {
    style: { display: "flex", background: "#f5ecdc", border: "1px solid #e7d9c4", borderRadius: 13, padding: 4, gap: 3, marginBottom: 16, maxWidth: 420 }
  }, [{ k: "product", l: "📦 By Product" }, { k: "location", l: "📍 By Location" }, { k: "counts", l: "🔢 Stock Count" }].map(function(x){
    var on = tab === x.k;
    return /*#__PURE__*/React.createElement("button", { key: x.k, onClick: function(){ setTab(x.k); }, style: { flex: 1, border: "none", background: on ? "#2a201a" : "transparent", color: on ? "#f4ead8" : "#6f6152", padding: "9px 4px", borderRadius: 9, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", boxShadow: on ? "0 1px 4px rgba(0,0,0,0.15)" : "none", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 } }, x.l);
  })), tab === "product" && /*#__PURE__*/React.createElement("div", {
    className: "syoat-product-grid",
    style: {
      display: "grid",
      gap: 10
    }
  }, loading ? [1, 2, 3, 4].map(i => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      ...card,
      height: 88,
      opacity: 0.3
    }
  })) : products.map(p => {
    const sk = stockFor(p.ProductID);
    const tot = sk.fba + sk.wh + sk.transit;
    const at = alertThresholds[p.ProductID] || parseInt(p.ReorderLevel) || ALERT_FALLBACK;
    const st = statusOf(tot, at);
    return /*#__PURE__*/React.createElement("div", {
      key: p.ProductID,
      style: {
        ...card,
        display: "flex",
        gap: 12,
        alignItems: "flex-start",
        border: `1px solid ${st !== "ok" ? SC[st] + "50" : "#e0d2bd"}`
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: { width: 50, height: 58, borderRadius: 9, overflow: "hidden", position: "relative", flexShrink: 0, background: "linear-gradient(160deg,#e7dcc9,#cdbb9f)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22 }
    }, p.ItemType === "Freebie" ? "🎁" : "🧴", /*#__PURE__*/React.createElement("img", { src: "images/" + p.ProductID + ".png", "data-base": "images/" + p.ProductID, onError: nextImgExt, style: { position: "absolute", top: 0, left: 0, width: "100%", height: "100%", objectFit: "cover" } })), /*#__PURE__*/React.createElement("div", {
      style: { flex: 1, minWidth: 0 }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: 10
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        flex: 1,
        minWidth: 180
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        gap: 7,
        alignItems: "center",
        flexWrap: "wrap",
        marginBottom: 5
      }
    }, /*#__PURE__*/React.createElement(Badge, {
      status: st
    }), p.ProductID === "PRD-P001" && /*#__PURE__*/React.createElement("span", {
      style: {
        background: "#bd5d3818",
        color: "#bd5d38",
        border: "1px solid #bd5d3840",
        borderRadius: 6,
        padding: "1px 6px",
        fontSize: 10,
        fontWeight: 700
      }
    }, "HERO ASIN"), p.ItemType === "Freebie" && /*#__PURE__*/React.createElement("span", {
      style: {
        background: "#8b5cf620",
        color: "#a78bfa",
        border: "1px solid #8b5cf640",
        borderRadius: 6,
        padding: "1px 6px",
        fontSize: 10,
        fontWeight: 700
      }
    }, "FREEBIE")), /*#__PURE__*/React.createElement("div", {
      style: {
        fontWeight: 700,
        fontSize: 14,
        color: "#2c211a",
        marginBottom: 2
      }
    }, p.ProductName), /*#__PURE__*/React.createElement("div", {
      style: {
        color: "#a89680",
        fontSize: 11
      }
    }, p.SKU, p.AmazonASIN ? " · " + p.AmazonASIN : "", p.FNSKU ? " · " + p.FNSKU : "")), /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        gap: 14,
        alignItems: "center",
        flexWrap: "wrap"
      }
    }, [{
      label: "FBA",
      val: sk.fba,
      c: "#bd5d38"
    }, {
      label: "Warehouse",
      val: sk.wh,
      c: "#a97b52"
    }, {
      label: "Transit",
      val: sk.transit,
      c: "#bd5d38"
    }, {
      label: "Returns",
      val: sk.returns,
      c: "#b23a2e"
    }].map(loc => /*#__PURE__*/React.createElement("div", {
      key: loc.label,
      style: {
        textAlign: "center"
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        fontFamily: "Fraunces,serif",
        fontSize: loc.label === "FBA" || loc.label === "Warehouse" ? 24 : 18,
        fontWeight: 600,
        color: loc.val > 0 ? loc.c : "#c8b9a3",
        letterSpacing: -0.5
      }
    }, loc.val), /*#__PURE__*/React.createElement("div", {
      style: {
        color: "#a89680",
        fontSize: 10
      }
    }, loc.label))))), /*#__PURE__*/React.createElement("div", {
      style: {
        marginTop: 10,
        paddingTop: 8,
        borderTop: "1px solid #e7d9c4"
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        background: "#efe4d2",
        borderRadius: 5,
        overflow: "hidden",
        height: 4,
        maxWidth: 280
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        height: "100%",
        background: SC[st],
        width: Math.min(100, tot / (at * 3) * 100) + "%",
        transition: "width 0.5s"
      }
    })), /*#__PURE__*/React.createElement("div", {
      style: {
        color: "#a89680",
        fontSize: 11,
        marginTop: 3
      }
    }, "Alert at ", at, " · MRP ₹", p.MRP || "—", " · Cost ₹", p.UnitCost || "—"))));
  })), tab === "location" && /*#__PURE__*/React.createElement("div", { className: "syoat-location-grid", style: { display: "grid", gap: 12, gridTemplateColumns: "minmax(0,1fr)" } }, [{ id: "MAIN_WH", ic: "🏠", bg: "#efe4d2", sub: "Physical in-house stock" }, { id: "AMAZON_FBA", ic: "AMZ", bg: "#f2ddd0", sub: "Held by Amazon" }, { id: "FBA_TRANSIT", ic: "🚚", bg: "#f4e7c8", sub: "Shipped, not yet received" }, { id: "RETURNS", ic: "↩️", bg: "#f3dcd5", sub: "Awaiting inspection" }].map(function(loc){
    var rows = (stock || []).filter(function(s){ return s.LocationID === loc.id; }).map(function(s){ var p = (products || []).find(function(x){ return x.ProductID === s.ProductID; }); return { name: (p && p.ProductName) || s.ProductID, pid: s.ProductID, qty: Number(s.Quantity) || 0, freebie: p && p.ItemType === "Freebie" }; }).filter(function(r){ return r.qty !== 0; }).sort(function(a,b){ return b.qty - a.qty; });
    var total = rows.reduce(function(a,r){ return a + r.qty; }, 0);
    var maxq = rows.length ? rows[0].qty : 1;
    return /*#__PURE__*/React.createElement("div", { key: loc.id, style: { ...card, padding: 14, minWidth: 0, overflow: "hidden" } },
      /*#__PURE__*/React.createElement("div", { style: { display: "flex", alignItems: "center", gap: 11, marginBottom: rows.length ? 12 : 0 } },
        /*#__PURE__*/React.createElement("div", { style: { width: 40, height: 40, borderRadius: 11, background: loc.bg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 19, flexShrink: 0 } }, loc.ic === "AMZ" ? /*#__PURE__*/React.createElement(AmazonIcon, { size: 22, color: "#2c211a" }) : loc.ic),
        /*#__PURE__*/React.createElement("div", { style: { flex: 1, minWidth: 0 } }, /*#__PURE__*/React.createElement("div", { style: { fontSize: 14, fontWeight: 700, color: "#2c211a" } }, LOC_LABEL[loc.id] || loc.id), /*#__PURE__*/React.createElement("div", { style: { fontSize: 10.5, color: "#a89680" } }, loc.sub)),
        /*#__PURE__*/React.createElement("div", { style: { textAlign: "right" } }, /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 24, fontWeight: 600, color: total > 0 ? "#2c211a" : "#cbbca4", lineHeight: 1 } }, total.toLocaleString("en-IN")), /*#__PURE__*/React.createElement("div", { style: { fontSize: 9, color: "#a89680", textTransform: "uppercase", letterSpacing: "0.08em" } }, "units"))
      ),
      rows.length === 0 ? /*#__PURE__*/React.createElement("div", { style: { fontSize: 12, color: "#a89680", paddingTop: 2 } }, "No stock at this location") : rows.map(function(r){
        return /*#__PURE__*/React.createElement("div", { key: r.pid, style: { display: "flex", alignItems: "center", gap: 9, padding: "7px 0", borderTop: "1px solid #e7d9c4" } },
          /*#__PURE__*/React.createElement("div", { style: { width: 28, height: 32, borderRadius: 6, overflow: "hidden", position: "relative", background: "linear-gradient(160deg,#e7dcc9,#cdbb9f)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, flexShrink: 0 } }, r.freebie ? "🎁" : "🧴", /*#__PURE__*/React.createElement("img", { src: "images/" + r.pid + ".png", "data-base": "images/" + r.pid, onError: nextImgExt, style: { position: "absolute", top: 0, left: 0, width: "100%", height: "100%", objectFit: "cover" } })),
          /*#__PURE__*/React.createElement("div", { style: { flex: 1, minWidth: 0, fontSize: 12, fontWeight: 600, color: "#2c211a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, r.name.replace("Syoat ", "")),
          /*#__PURE__*/React.createElement("div", { style: { width: 46, height: 5, borderRadius: 5, background: "#f5ecdc", overflow: "hidden", flexShrink: 0 } }, /*#__PURE__*/React.createElement("div", { style: { height: "100%", borderRadius: 5, width: Math.max(6, r.qty / maxq * 100) + "%", background: "#5f7a4f" } })),
          /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 15, fontWeight: 600, width: 46, textAlign: "right" } }, r.qty.toLocaleString("en-IN"))
        );
      })
    );
  })), tab === "counts" && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 14,
      flexWrap: "wrap",
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 13
    }
  }, countsLoading ? "Loading…" : `${stockCounts.length} counts recorded`), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: loadCounts,
    style: {
      ...ghost,
      padding: "6px 14px",
      fontSize: 12
    }
  }, "⟳ Refresh"), hasCapability(user, "inventory.counts.create") && /*#__PURE__*/React.createElement("button", {
    onClick: () => setShowCountModal(true),
    style: {
      ...btnS(),
      padding: "7px 16px",
      fontSize: 12
    }
  }, "+ New Count"))), /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#a97b5210",
      border: "1px solid #a97b5230",
      borderRadius: 10,
      padding: "10px 16px",
      marginBottom: 14,
      fontSize: 13,
      color: "#a97b52"
    }
  }, "📋 ", /*#__PURE__*/React.createElement("b", null, "How cycle counting works:"), " Enter your physical count for any product at any location. The system compares it to the calculated stock and shows the difference. When approved by a Manager, a stock adjustment movement is created automatically."), countsLoading ? /*#__PURE__*/React.createElement("div", {
    style: {
      ...card,
      textAlign: "center",
      padding: 32,
      color: "#a89680"
    }
  }, "Loading counts…") : stockCounts.length === 0 ? /*#__PURE__*/React.createElement("div", {
    style: {
      ...card,
      textAlign: "center",
      padding: 40
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 28,
      marginBottom: 8
    }
  }, "🔢"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 700,
      marginBottom: 6
    }
  }, "No stock counts recorded"), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 13,
      marginBottom: 16
    }
  }, "Run a cycle count to verify physical stock matches system records"), /*#__PURE__*/React.createElement("button", {
    onClick: () => setShowCountModal(true),
    style: btnS()
  }, "+ Start Count")) : /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gap: 10
    }
  }, stockCounts.map((c, i) => {
    const diff = Number(c.Difference) || 0;
    const diffColor = diff === 0 ? "#bd5d38" : diff > 0 ? "#a97b52" : "#b23a2e";
    const isPending = c.Status === "Pending";
    const isFbaVariance = isFbaVarianceCount(c);
    const fbaReview = isFbaVariance ? parseFbaVarianceReview(c.Notes) : null;
    const fbaResolution = isFbaVariance ? parseFbaVarianceResolution(c.Notes) : null;
    const canResolveFba = isPending && fbaReview && fbaReview.classification !== "unexplained" && hasCapability(user, "amazon.reconciliation.resolve");
    const isReviewMaker = fbaReview && String(fbaReview.reviewedByEmail || "").toLowerCase() === String(user.email || "").toLowerCase();
    return /*#__PURE__*/React.createElement("div", {
      key: c.CountID || i,
      style: {
        ...card,
        border: `1px solid ${diffColor}30`
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        justifyContent: "space-between",
        alignItems: "flex-start",
        flexWrap: "wrap",
        gap: 10
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        flex: 1,
        minWidth: 180
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        gap: 7,
        alignItems: "center",
        flexWrap: "wrap",
        marginBottom: 5
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        fontWeight: 800,
        color: "#2c211a",
        fontSize: 14
      }
    }, c.CountID), /*#__PURE__*/React.createElement("span", {
      style: {
        background: isPending ? "#bd5d3815" : "#bd5d3815",
        color: isPending ? "#bd5d38" : "#bd5d38",
        border: `1px solid ${isPending ? "#bd5d3840" : "#bd5d3840"}`,
        borderRadius: 5,
        padding: "1px 7px",
        fontSize: 11,
        fontWeight: 700
      }
    }, c.Status)), /*#__PURE__*/React.createElement("div", {
      style: {
        fontWeight: 700,
        color: "#2c211a",
        fontSize: 13,
        marginBottom: 3
      }
    }, ((products || []).find(function(p){ return p.ProductID === c.ProductID; }) || {}).ProductName || c.ProductID, " @ ", LOC_LABEL[c.LocationID] || c.LocationID), /*#__PURE__*/React.createElement("div", {
      style: {
        color: "#a89680",
        fontSize: 12
      }
    }, "Counted by ", (c.CountedByEmail || "").split("@")[0], c.CountDateTime && /*#__PURE__*/React.createElement("span", null, " · ", String(c.CountDateTime).substring(0, 16)), c.Reason && /*#__PURE__*/React.createElement("span", null, " · ", c.Reason)), fbaReview && /*#__PURE__*/React.createElement("div", {
      style: { marginTop: 6, padding: "7px 9px", borderRadius: 8, background: "#f4e7c8", color: "#6b5326", fontSize: 11.5, lineHeight: 1.45 }
    }, /*#__PURE__*/React.createElement("b", null, "Classified: ", fbaReview.classificationLabel || fbaReview.classification), " · ", fbaReview.reviewNote, fbaReview.reviewedByEmail && /*#__PURE__*/React.createElement("span", { style: { color: "#a89680" } }, " · by ", String(fbaReview.reviewedByEmail).split("@")[0])), fbaResolution && /*#__PURE__*/React.createElement("div", {
      style: { marginTop: 6, padding: "7px 9px", borderRadius: 8, background: "#e9f4e7", color: "#355c3a", fontSize: 11.5, lineHeight: 1.45 }
    }, /*#__PURE__*/React.createElement("b", null, fbaResolution.resolutionLabel || fbaResolution.resolution), " · ", fbaResolution.evidenceReference, " · ", fbaResolution.resolutionNote, fbaResolution.resolvedByEmail && /*#__PURE__*/React.createElement("span", { style: { color: "#78907b" } }, " · checked by ", String(fbaResolution.resolvedByEmail).split("@")[0]), " · stock unchanged"), c.AdjustmentMovementID && /*#__PURE__*/React.createElement("div", {
      style: {
        color: "#bd5d38",
        fontSize: 11,
        marginTop: 3,
        fontWeight: 600
      }
    }, "✅ Adjustment: ", c.AdjustmentMovementID)), /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        gap: 16,
        alignItems: "center"
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        textAlign: "center"
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11,
        color: "#a89680",
        marginBottom: 2
      }
    }, "SYSTEM"), /*#__PURE__*/React.createElement("div", {
      style: {
        fontWeight: 900,
        fontSize: 20,
        color: "#2c211a"
      }
    }, c.SystemQty ?? "—")), /*#__PURE__*/React.createElement("div", {
      style: {
        textAlign: "center"
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11,
        color: "#a89680",
        marginBottom: 2
      }
    }, "PHYSICAL"), /*#__PURE__*/React.createElement("div", {
      style: {
        fontWeight: 900,
        fontSize: 20,
        color: "#2c211a"
      }
    }, c.PhysicalQty ?? "—")), /*#__PURE__*/React.createElement("div", {
      style: {
        textAlign: "center"
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11,
        color: "#a89680",
        marginBottom: 2
      }
    }, "DIFF"), /*#__PURE__*/React.createElement("div", {
      style: {
        fontWeight: 900,
        fontSize: 20,
        color: diffColor
      }
    }, diff > 0 ? "+" + diff : diff)), isPending && /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        flexDirection: "column",
        gap: 6
      }
    }, isFbaVariance && hasCapability(user, "amazon.reconciliation.review") && /*#__PURE__*/React.createElement("button", {
      onClick: () => setReviewingFbaCount(c),
      style: {
        ...btnS("#a97b52"),
        padding: "8px 14px",
        fontSize: 12,
        whiteSpace: "nowrap"
      }
    }, fbaReview ? "Update FBA Review" : "Review FBA Variance"), canResolveFba && !isReviewMaker && /*#__PURE__*/React.createElement("button", {
      onClick: () => setResolvingFbaCount(c),
      style: {
        ...btnS("#4a7c59"),
        padding: "8px 14px",
        fontSize: 12,
        whiteSpace: "nowrap"
      }
    }, "Resolve Evidence"), canResolveFba && isReviewMaker && /*#__PURE__*/React.createElement("div", {
      style: { maxWidth: 170, color: "#a97b52", fontSize: 10.5, lineHeight: 1.35, textAlign: "center" }
    }, "Awaiting a different authorized manager for checker resolution"), isFbaVariance && fbaReview && fbaReview.classification === "unexplained" && /*#__PURE__*/React.createElement("div", {
      style: { maxWidth: 170, color: "#b23a2e", fontSize: 10.5, lineHeight: 1.35, textAlign: "center" }
    }, "More evidence is required before resolution"), user.canApprove && !isFbaVariance && /*#__PURE__*/React.createElement("button", {
      onClick: async () => {
        try {
          await apiWrite("approveStockCount", user.email, {
            countID: c.CountID
          });
          notify("✅ Count " + c.CountID + " approved" + (diff !== 0 ? " · adjustment created" : " · no change"));
          loadCounts();
          load();
        } catch (e) {
          notify("❌ " + e.message);
        }
      },
      style: {
        ...btnS("#5f7a4f"),
        padding: "7px 16px",
        fontSize: 12,
        whiteSpace: "nowrap"
      }
    }, "✅ Approve"), hasCapability(user, "inventory.counts.edit") && !isFbaVariance && /*#__PURE__*/React.createElement("button", {
      onClick: () => setEditingCount({
        ...c,
        diff
      }),
      style: {
        ...ghost,
        padding: "6px 16px",
        fontSize: 12,
        whiteSpace: "nowrap",
        color: "#a97b52",
        borderColor: "#a97b5240",
        background: "#a97b5210"
      }
    }, "✏️ Edit"), user.canApprove && !isFbaVariance && /*#__PURE__*/React.createElement("button", {
      onClick: async () => {
        if (!window.confirm("Reject CNT " + c.CountID + "? This cannot be undone.")) return;
        try {
          await apiWrite("rejectStockCount", user.email, {
            countID: c.CountID
          });
          notify("🚫 Count " + c.CountID + " rejected");
          loadCounts();
        } catch (e) {
          // Fallback: mark as rejected via createMovement note
          notify("❌ " + e.message);
        }
      },
      style: {
        ...ghost,
        padding: "6px 16px",
        fontSize: 12,
        whiteSpace: "nowrap",
        color: "#b23a2e",
        borderColor: "#b23a2e40",
        background: "#b23a2e08"
      }
    }, "🚫 Reject")))));
  }))), tab === "amazon" && (!hasCapability(user, "amazon.reconciliation.view") ? /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#fdf9f1",
      border: "1px solid #e7d9c4",
      borderRadius: 12,
      padding: 40,
      textAlign: "center"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 28,
      marginBottom: 8
    }
  }, "🔒"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 700,
      color: "#2c211a",
      marginBottom: 6
    }
  }, "Access Restricted"), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 13
    }
  }, "Amazon report imports are handled by Managers and above.")) : /*#__PURE__*/React.createElement(FbaReconcileTab, {
    products: products,
    stock: stock,
    user: user,
    notify: notify,
    onCountCreated: () => {
      loadCounts();
      load();
      setTab("counts");
    }
  })), tab === "analytics" && /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gap: 16
    }
  }, /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 24, fontWeight: 600, color: "#2c211a", margin: "2px 0 -6px" } }, "Analytics"), (function(){
    var totalUnits = 0, cost = 0, mrp = 0, crit = 0, cats = {};
    (products || []).forEach(function(p){
      var sk = stockFor(p.ProductID);
      var tot = sk.fba + sk.wh + sk.transit + (sk.returns || 0);
      totalUnits += tot;
      cost += tot * (parseFloat(p.UnitCost) || 0);
      mrp += tot * (parseFloat(p.MRP) || 0);
      var at = alertThresholds[p.ProductID] || parseInt(p.ReorderLevel) || ALERT_FALLBACK;
      var st = statusOf(tot, at);
      if (st === "critical" || st === "oos") crit++;
      var c = p.Category || "Other";
      cats[c] = (cats[c] || 0) + tot;
    });
    function inrShort(n){ if (n >= 100000) return "₹" + (n / 100000).toFixed(2) + "L"; if (n >= 1000) return "₹" + (n / 1000).toFixed(1) + "k"; return "₹" + Math.round(n); }
    var kpis = [
      { v: totalUnits.toLocaleString("en-IN"), t: "Total Units", dark: true },
      { v: inrShort(cost), t: "Inventory Cost" },
      { v: inrShort(mrp), t: "MRP Value" },
      { v: crit, t: "Critical Products", crit: true }
    ];
    var catArr = Object.keys(cats).map(function(k){ return { k: k, v: cats[k] }; }).filter(function(x){ return x.v > 0; }).sort(function(a,b){ return b.v - a.v; });
    var palette = ["#bd5d38","#c2872f","#5f7a4f","#a97b52","#7a8b9a","#8a6d3b"];
    var totalCat = catArr.reduce(function(a,x){ return a + x.v; }, 0) || 1;
    var acc = 0, segs = [];
    catArr.forEach(function(x, idx){ var start = acc / totalCat * 100; acc += x.v; var end = acc / totalCat * 100; segs.push(palette[idx % palette.length] + " " + start.toFixed(2) + "% " + end.toFixed(2) + "%"); });
    var conic = "conic-gradient(" + segs.join(",") + ")";
    return /*#__PURE__*/React.createElement(React.Fragment, null,
      /*#__PURE__*/React.createElement("div", { className: "syoat-kpi-grid", style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 } }, kpis.map(function(k){
        return /*#__PURE__*/React.createElement("div", { key: k.t, style: { background: k.dark ? "linear-gradient(135deg,#2a201a,#4a3626)" : "#fdf9f1", border: k.dark ? "none" : "1px solid #e7d9c4", borderRadius: 16, padding: 14 } },
          /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 22, fontWeight: 600, color: k.crit ? "#b23a2e" : (k.dark ? "#f2e7d5" : "#2c211a"), lineHeight: 1 } }, k.v),
          /*#__PURE__*/React.createElement("div", { style: { fontSize: 10.5, color: k.dark ? "#c9b49a" : "#6f6152", marginTop: 6, fontWeight: 500 } }, k.t)
        );
      })),
      /*#__PURE__*/React.createElement("div", { style: card },
        /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 15, fontWeight: 600, color: "#2c211a", marginBottom: 14 } }, "Stock by Category"),
        /*#__PURE__*/React.createElement("div", { style: { display: "flex", alignItems: "center", gap: 16 } },
          /*#__PURE__*/React.createElement("div", { style: { width: 120, height: 120, borderRadius: "50%", flexShrink: 0, background: conic, display: "flex", alignItems: "center", justifyContent: "center" } },
            /*#__PURE__*/React.createElement("div", { style: { width: 74, height: 74, borderRadius: "50%", background: "#fdf9f1", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" } },
              /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 18, fontWeight: 600, color: "#2c211a", lineHeight: 1 } }, totalUnits.toLocaleString("en-IN")),
              /*#__PURE__*/React.createElement("div", { style: { fontSize: 8, letterSpacing: "0.1em", textTransform: "uppercase", color: "#a89680" } }, "units")
            )
          ),
          /*#__PURE__*/React.createElement("div", { style: { flex: 1, minWidth: 0 } }, catArr.slice(0, 6).map(function(x, idx){
            return /*#__PURE__*/React.createElement("div", { key: x.k, style: { display: "flex", alignItems: "center", gap: 8, fontSize: 11.5, marginBottom: 8 } },
              /*#__PURE__*/React.createElement("span", { style: { width: 10, height: 10, borderRadius: 3, background: palette[idx % palette.length], flexShrink: 0 } }),
              /*#__PURE__*/React.createElement("span", { style: { flex: 1, color: "#2c211a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, x.k),
              /*#__PURE__*/React.createElement("span", { style: { fontFamily: "Fraunces,serif", fontWeight: 600, color: "#6f6152" } }, x.v.toLocaleString("en-IN"))
            );
          }))
        )
      )
    );
  })(), /*#__PURE__*/React.createElement("div", { style: card },
    /*#__PURE__*/React.createElement("div", { style: { fontFamily: "Fraunces,serif", fontSize: 15, fontWeight: 600, color: "#2c211a" } }, "⏳ Warehouse Stock Runway"),
    /*#__PURE__*/React.createElement("div", { style: { fontSize: 11, color: "#a89680", marginBottom: 12 } }, "Days of cover at the current warehouse-out pace \u2014 last 30 days of Website, Flipkart, Samples and shipments to Amazon FBA. (FBA on-hand cover is a separate metric in the Amazon tab.)"),
    analyticsMovs === null
      ? /*#__PURE__*/React.createElement("div", { style: { color: "#c8b9a3", fontSize: 13, padding: "6px 0" } }, "Loading movement data…")
      : (function () {
          var cutoff = Date.now() - 30 * 86400000;
          var out = {};
          (analyticsMovs || []).forEach(function (m) {
            if (!(m.SourceLocationID === "MAIN_WH" && m.DestinationLocationID !== "MAIN_WH")) return;
            var t = new Date(String(m.MovementDateTime).replace(" ", "T")).getTime();
            if (isNaN(t) || t < cutoff) return;
            (m.lines || []).forEach(function (l) { out[l.ProductID] = (out[l.ProductID] || 0) + (Number(l.Quantity) || 0); });
          });
          var rows = (products || []).map(function (p) {
            var sk = stockFor(p.ProductID);
            var sold = out[p.ProductID] || 0;
            var rate = sold / 30;
            var cover = rate > 0 ? sk.wh / rate : Infinity;
            return { p: p, wh: sk.wh, rate: rate, cover: cover, sold: sold };
          }).filter(function (r) { return r.wh > 0 || r.sold > 0; }).sort(function (a, b) { return a.cover - b.cover; });
          if (!rows.length) return /*#__PURE__*/React.createElement("div", { style: { color: "#a89680", fontSize: 12.5, padding: "6px 0" } }, "No dispatch movements in the last 30 days.");
          return /*#__PURE__*/React.createElement("div", null,
            /*#__PURE__*/React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1.7fr .7fr .8fr .9fr", gap: 6, padding: "6px 0", borderBottom: "1px solid #e7d9c4", fontSize: 9.5, letterSpacing: "0.04em", textTransform: "uppercase", color: "#a89680", fontWeight: 700 } },
              /*#__PURE__*/React.createElement("span", null, "Product"), /*#__PURE__*/React.createElement("span", { style: { textAlign: "center" } }, "WH"), /*#__PURE__*/React.createElement("span", { style: { textAlign: "center" } }, "Per day"), /*#__PURE__*/React.createElement("span", { style: { textAlign: "right" } }, "Days left")),
            rows.map(function (r) {
              var col = r.cover === Infinity ? "#5f7a4f" : r.cover < 15 ? "#b23a2e" : r.cover < 30 ? "#c2872f" : "#5f7a4f";
              var lab = r.cover === Infinity ? "—" : Math.round(r.cover) + "d";
              return /*#__PURE__*/React.createElement("div", { key: r.p.ProductID, style: { display: "grid", gridTemplateColumns: "1.7fr .7fr .8fr .9fr", gap: 6, alignItems: "center", padding: "9px 0", borderBottom: "1px solid #f0ebe2", fontSize: 12.5 } },
                /*#__PURE__*/React.createElement("span", { style: { fontWeight: 600, color: "#2c211a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, (r.p.ProductName || r.p.ProductID).replace("Syoat ", "")),
                /*#__PURE__*/React.createElement("span", { style: { textAlign: "center", fontFamily: "Fraunces,serif", fontWeight: 600, color: "#6f6152" } }, r.wh),
                /*#__PURE__*/React.createElement("span", { style: { textAlign: "center", color: "#6f6152" } }, r.rate > 0 ? r.rate.toFixed(1) : "0"),
                /*#__PURE__*/React.createElement("span", { style: { textAlign: "right", fontFamily: "Fraunces,serif", fontWeight: 700, color: col } }, lab));
            }));
        })()
  ), /*#__PURE__*/React.createElement("div", {
    style: card
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 800,
      fontSize: 15,
      color: "#2c211a",
      marginBottom: 4
    }
  }, "📊 Stock by Product"), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 12,
      marginBottom: 18
    }
  }, "Units across Warehouse + FBA + Transit"), loading ? /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#c8b9a3"
    }
  }, "Loading…") : products.map(p => {
    const sk = stockFor(p.ProductID);
    const tot = sk.fba + sk.wh + sk.transit;
    const at = alertThresholds[p.ProductID] || parseInt(p.ReorderLevel) || ALERT_FALLBACK;
    const pct = Math.min(100, tot / (at * 3) * 100);
    const st = statusOf(tot, at);
    const shortName = p.ProductName.replace("Syoat ", "").replace("Kids ", "").split(" ").slice(0, 3).join(" ");
    return /*#__PURE__*/React.createElement("div", {
      key: p.ProductID,
      style: {
        marginBottom: 14
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        justifyContent: "space-between",
        alignItems: "baseline",
        marginBottom: 5
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 13,
        fontWeight: 600,
        color: "#2c211a"
      }
    }, shortName), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 13,
        fontWeight: 900,
        color: SC[st]
      }
    }, tot, " units")), /*#__PURE__*/React.createElement("div", {
      style: {
        background: "#f0ebe2",
        borderRadius: 8,
        overflow: "hidden",
        height: 28,
        display: "flex"
      }
    }, sk.wh > 0 && /*#__PURE__*/React.createElement("div", {
      style: {
        width: sk.wh / Math.max(tot, 1) * 100 + "%",
        background: "#bd5d38",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: 10,
        color: "#fff",
        fontWeight: 700,
        transition: "width 0.5s",
        minWidth: sk.wh > 0 ? 30 : 0
      }
    }, sk.wh > 0 ? sk.wh : ""), sk.fba > 0 && /*#__PURE__*/React.createElement("div", {
      style: {
        width: sk.fba / Math.max(tot, 1) * 100 + "%",
        background: "#a97b52",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: 10,
        color: "#fff",
        fontWeight: 700,
        transition: "width 0.5s",
        minWidth: sk.fba > 0 ? 30 : 0
      }
    }, sk.fba > 0 ? sk.fba : ""), sk.transit > 0 && /*#__PURE__*/React.createElement("div", {
      style: {
        width: sk.transit / Math.max(tot, 1) * 100 + "%",
        background: "#bd5d38",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: 10,
        color: "#fff",
        fontWeight: 700,
        transition: "width 0.5s",
        minWidth: sk.transit > 0 ? 30 : 0
      }
    }, sk.transit > 0 ? sk.transit : ""), sk.returns > 0 && /*#__PURE__*/React.createElement("div", {
      style: {
        width: sk.returns / Math.max(tot, 1) * 100 + "%",
        background: "#b23a2e",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: 10,
        color: "#fff",
        fontWeight: 700,
        transition: "width 0.5s",
        minWidth: sk.returns > 0 ? 20 : 0
      }
    }, sk.returns > 0 ? sk.returns : ""), tot === 0 && /*#__PURE__*/React.createElement("div", {
      style: {
        flex: 1,
        display: "flex",
        alignItems: "center",
        paddingLeft: 10,
        fontSize: 11,
        color: "#c8b9a3"
      }
    }, "No stock")), /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        gap: 6,
        marginTop: 4,
        flexWrap: "wrap"
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 10,
        color: "#bd5d38",
        fontWeight: 600
      }
    }, "■ WH (", sk.wh, ")"), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 10,
        color: "#a89680"
      }
    }, "·"), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 10,
        color: "#a97b52",
        fontWeight: 600
      }
    }, "■ FBA (", sk.fba, ")"), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 10,
        color: "#a89680"
      }
    }, "·"), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 10,
        color: "#bd5d38",
        fontWeight: 600
      }
    }, "■ Transit (", sk.transit, ")"), sk.returns > 0 && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 10,
        color: "#a89680"
      }
    }, "·"), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 10,
        color: "#b23a2e",
        fontWeight: 600
      }
    }, "■ Returns (", sk.returns, ")"))));
  })), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: "1fr 1fr",
      gap: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: card
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 800,
      fontSize: 14,
      color: "#2c211a",
      marginBottom: 12
    }
  }, "🏭 FBA vs Warehouse Split"), loading ? /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#c8b9a3"
    }
  }, "Loading…") : (() => {
    const total = totFBA + totWH;
    const fbaPct = total > 0 ? Math.round(totFBA / total * 100) : 0;
    const whPct = total > 0 ? Math.round(totWH / total * 100) : 0;
    return /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        borderRadius: 10,
        overflow: "hidden",
        height: 36,
        marginBottom: 10
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        width: fbaPct + "%",
        background: "#bd5d38",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "#fff",
        fontWeight: 800,
        fontSize: 13,
        transition: "width 0.6s"
      }
    }, fbaPct > 10 ? fbaPct + "%" : ""), /*#__PURE__*/React.createElement("div", {
      style: {
        width: whPct + "%",
        background: "#a97b52",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "#fff",
        fontWeight: 800,
        fontSize: 13,
        transition: "width 0.6s"
      }
    }, whPct > 10 ? whPct + "%" : ""), total === 0 && /*#__PURE__*/React.createElement("div", {
      style: {
        flex: 1,
        background: "#f0ebe2",
        display: "flex",
        alignItems: "center",
        paddingLeft: 12,
        color: "#c8b9a3",
        fontSize: 12
      }
    }, "No stock")), /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        flexDirection: "column",
        gap: 6
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center"
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 12,
        color: "#bd5d38",
        fontWeight: 700
      }
    }, "🏭 Amazon FBA"), /*#__PURE__*/React.createElement("span", {
      style: {
        fontWeight: 900,
        color: "#2c211a",
        fontSize: 14
      }
    }, totFBA)), /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center"
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 12,
        color: "#a97b52",
        fontWeight: 700
      }
    }, "🏠 Warehouse"), /*#__PURE__*/React.createElement("span", {
      style: {
        fontWeight: 900,
        color: "#2c211a",
        fontSize: 14
      }
    }, totWH)), /*#__PURE__*/React.createElement("div", {
      style: {
        borderTop: "1px solid #e7d9c4",
        paddingTop: 6,
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center"
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 12,
        color: "#a89680",
        fontWeight: 600
      }
    }, "Total"), /*#__PURE__*/React.createElement("span", {
      style: {
        fontWeight: 900,
        color: "#bd5d38",
        fontSize: 16
      }
    }, total))));
  })()), /*#__PURE__*/React.createElement("div", {
    style: card
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 800,
      fontSize: 14,
      color: "#2c211a",
      marginBottom: 12
    }
  }, "🚦 Stock Health"), loading ? /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#c8b9a3"
    }
  }, "Loading…") : (() => {
    const statuses = products.map(p => {
      const sk = stockFor(p.ProductID);
      const tot = sk.fba + sk.wh + sk.transit;
      return statusOf(tot, alertThresholds[p.ProductID] || parseInt(p.ReorderLevel) || ALERT_FALLBACK);
    });
    const counts = {
      ok: 0,
      low: 0,
      critical: 0,
      oos: 0
    };
    statuses.forEach(s => counts[s]++);
    const items = [{
      label: "OK",
      count: counts.ok,
      color: "#5f7a4f",
      icon: "✅"
    }, {
      label: "Low",
      count: counts.low,
      color: "#bd5d38",
      icon: "⚠️"
    }, {
      label: "Critical",
      count: counts.critical,
      color: "#b23a2e",
      icon: "🔴"
    }, {
      label: "Out of Stock",
      count: counts.oos,
      color: "#8a6d3b",
      icon: "🚫"
    }];
    return /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        flexDirection: "column",
        gap: 8
      }
    }, items.map(it => /*#__PURE__*/React.createElement("div", {
      key: it.label,
      style: {
        display: "flex",
        alignItems: "center",
        gap: 10
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        width: 36,
        height: 36,
        borderRadius: 8,
        background: it.color + "18",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: 16,
        flexShrink: 0
      }
    }, it.icon), /*#__PURE__*/React.createElement("div", {
      style: {
        flex: 1
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        justifyContent: "space-between",
        marginBottom: 3
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 12,
        color: "#6f6152",
        fontWeight: 600
      }
    }, it.label), /*#__PURE__*/React.createElement("span", {
      style: {
        fontWeight: 900,
        color: it.color,
        fontSize: 14
      }
    }, it.count)), /*#__PURE__*/React.createElement("div", {
      style: {
        background: "#f0ebe2",
        borderRadius: 4,
        height: 5,
        overflow: "hidden"
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        height: "100%",
        background: it.color,
        width: it.count / products.length * 100 + "%",
        transition: "width 0.5s"
      }
    }))))));
  })())), /*#__PURE__*/React.createElement("div", {
    style: card
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 800,
      fontSize: 14,
      color: "#2c211a",
      marginBottom: 4
    }
  }, "📦 Dispatches by Channel"), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 12,
      marginBottom: 14
    }
  }, "Units shipped out from all approved movements"), loading ? /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#c8b9a3"
    }
  }, "Loading…") : (() => {
    // Compute dispatches per channel from approved movement lines (accurate).
    // IMPORTANT: getStock treats sales destinations (WEBSITE_SALES, FLIPKART_SALES, FIRSTCRY_SALES, etc.)
    // as VIRTUAL — no stock accumulates there. We must use movement data instead.
    // AMAZON_FBA is a holding location (not a sales channel) so it is excluded here.
    const channels = [{
      key: "WEBSITE_SALES",
      label: "Website Orders",
      color: "#bd5d38",
      icon: "🌐"
    }, {
      key: "FLIPKART_SALES",
      label: "Flipkart",
      color: "#bd5d38",
      icon: "🛒"
    }, {
      key: "FIRSTCRY_SALES",
      label: "Firstcry",
      color: "#bd5d38",
      icon: "🍼"
    }, {
      key: "SAMPLES",
      label: "Samples",
      color: "#a89680",
      icon: "🎁"
    }, {
      key: "DAMAGE",
      label: "Damage / Loss",
      color: "#b23a2e",
      icon: "⚠️"
    }];
    // Sum line quantities from approved movements whose destination matches each channel
    const dispatchTotals = {};
    channels.forEach(ch => { dispatchTotals[ch.key] = 0; });
    if (analyticsMovs) {
      analyticsMovs.forEach(m => {
        if (dispatchTotals.hasOwnProperty(m.DestinationLocationID) && Array.isArray(m.lines)) {
          m.lines.forEach(l => { dispatchTotals[m.DestinationLocationID] += Number(l.Quantity) || 0; });
        }
      });
    }
    const totalOut = Object.values(dispatchTotals).reduce((a, v) => a + v, 0);
    if (!analyticsMovs) return /*#__PURE__*/React.createElement("div", {style:{color:"#c8b9a3",fontSize:13,padding:"8px 0"}}, "Loading dispatch data…");
    return /*#__PURE__*/React.createElement("div", null, channels.map(ch => {
      const qty = dispatchTotals[ch.key] || 0;
      const pct = totalOut > 0 ? Math.round(qty / totalOut * 100) : 0;
      return /*#__PURE__*/React.createElement("div", {
        key: ch.key,
        style: {
          marginBottom: 12
        }
      }, /*#__PURE__*/React.createElement("div", {
        style: {
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 4
        }
      }, /*#__PURE__*/React.createElement("div", {
        style: {
          display: "flex",
          alignItems: "center",
          gap: 6
        }
      }, /*#__PURE__*/React.createElement("span", {
        style: {
          fontSize: 14
        }
      }, ch.icon), /*#__PURE__*/React.createElement("span", {
        style: {
          fontSize: 13,
          fontWeight: 600,
          color: "#2c211a"
        }
      }, ch.label), ch.note && /*#__PURE__*/React.createElement("span", {
        style: {
          fontSize: 10,
          color: "#a89680"
        }
      }, "(", ch.note, ")")), /*#__PURE__*/React.createElement("div", {
        style: {
          display: "flex",
          gap: 8,
          alignItems: "center"
        }
      }, /*#__PURE__*/React.createElement("span", {
        style: {
          fontSize: 12,
          color: "#a89680"
        }
      }, pct, "%"), /*#__PURE__*/React.createElement("span", {
        style: {
          fontWeight: 900,
          color: ch.color,
          fontSize: 15
        }
      }, qty, " units"))), /*#__PURE__*/React.createElement("div", {
        style: {
          background: "#f0ebe2",
          borderRadius: 6,
          overflow: "hidden",
          height: 8
        }
      }, /*#__PURE__*/React.createElement("div", {
        style: {
          height: "100%",
          background: ch.color,
          width: pct + "%",
          transition: "width 0.6s",
          borderRadius: 6
        }
      })));
    }), totalOut === 0 && /*#__PURE__*/React.createElement("div", {
      style: {
        textAlign: "center",
        color: "#c8b9a3",
        fontSize: 13,
        padding: "20px 0"
      }
    }, "No dispatches recorded yet"), totalOut > 0 && /*#__PURE__*/React.createElement("div", {
      style: {
        marginTop: 10,
        paddingTop: 10,
        borderTop: "1px solid #f0ebe2",
        display: "flex",
        justifyContent: "space-between",
        fontSize: 13
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        color: "#a89680"
      }
    }, "Total dispatched"), /*#__PURE__*/React.createElement("span", {
      style: {
        fontWeight: 900,
        color: "#2c211a"
      }
    }, totalOut, " units")));
  })()), /*#__PURE__*/React.createElement("div", {
    style: card
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 800,
      fontSize: 14,
      color: "#2c211a",
      marginBottom: 12
    }
  }, "💰 Inventory Value (at Cost)"), loading ? /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#c8b9a3"
    }
  }, "Loading…") : (() => {
    const rows = products.map(p => {
      const sk = stockFor(p.ProductID);
      const tot = sk.fba + sk.wh + sk.transit;
      const cost = parseFloat(p.UnitCost) || 0;
      const val = tot * cost;
      const mrp = parseFloat(p.MRP) || 0;
      return {
        name: p.ProductName.replace("Syoat ", "").replace("Kids ", ""),
        tot,
        cost,
        val,
        mrpVal: tot * mrp
      };
    });
    const totalCost = rows.reduce((a, r) => a + r.val, 0);
    const totalMRP = rows.reduce((a, r) => a + r.mrpVal, 0);
    return /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
      style: {
        display: "grid",
        gridTemplateColumns: "2fr 1fr 1fr 1fr",
        gap: 8,
        marginBottom: 8
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 10,
        fontWeight: 700,
        color: "#a89680",
        textTransform: "uppercase",
        letterSpacing: 0.5
      }
    }, "Product"), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 10,
        fontWeight: 700,
        color: "#a89680",
        textTransform: "uppercase",
        letterSpacing: 0.5,
        textAlign: "center"
      }
    }, "Units"), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 10,
        fontWeight: 700,
        color: "#a89680",
        textTransform: "uppercase",
        letterSpacing: 0.5,
        textAlign: "right"
      }
    }, "Cost Value"), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 10,
        fontWeight: 700,
        color: "#a89680",
        textTransform: "uppercase",
        letterSpacing: 0.5,
        textAlign: "right"
      }
    }, "MRP Value")), rows.map((r, i) => /*#__PURE__*/React.createElement("div", {
      key: i,
      style: {
        display: "grid",
        gridTemplateColumns: "2fr 1fr 1fr 1fr",
        gap: 8,
        padding: "9px 0",
        borderBottom: "1px solid #f0ebe2"
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 13,
        color: "#2c211a",
        fontWeight: 600
      }
    }, r.name.split(" ").slice(0, 3).join(" ")), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 13,
        color: "#6f6152",
        textAlign: "center"
      }
    }, r.tot), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 13,
        color: "#bd5d38",
        fontWeight: 700,
        textAlign: "right"
      }
    }, "₹", r.val.toLocaleString("en-IN", {
      maximumFractionDigits: 0
    })), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 13,
        color: "#bd5d38",
        fontWeight: 700,
        textAlign: "right"
      }
    }, "₹", r.mrpVal.toLocaleString("en-IN", {
      maximumFractionDigits: 0
    })))), /*#__PURE__*/React.createElement("div", {
      style: {
        display: "grid",
        gridTemplateColumns: "2fr 1fr 1fr 1fr",
        gap: 8,
        paddingTop: 10,
        marginTop: 4
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 13,
        fontWeight: 800,
        color: "#2c211a"
      }
    }, "Total"), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 13,
        color: "#6f6152",
        fontWeight: 700,
        textAlign: "center"
      }
    }, rows.reduce((a, r) => a + r.tot, 0)), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 14,
        color: "#bd5d38",
        fontWeight: 900,
        textAlign: "right"
      }
    }, "₹", totalCost.toLocaleString("en-IN", {
      maximumFractionDigits: 0
    })), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 14,
        color: "#bd5d38",
        fontWeight: 900,
        textAlign: "right"
      }
    }, "₹", totalMRP.toLocaleString("en-IN", {
      maximumFractionDigits: 0
    }))));
  })()), /*#__PURE__*/React.createElement("div", {
    style: card
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 800,
      fontSize: 14,
      color: "#2c211a",
      marginBottom: 12
    }
  }, "📋 Recent Movement Activity"), drafts.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#bd5d3812",
      border: "1px solid #bd5d3830",
      borderRadius: 8,
      padding: "8px 12px",
      marginBottom: 12,
      fontSize: 13,
      color: "#bd5d38",
      fontWeight: 600
    }
  }, "⚠️ ", drafts.length, " Draft movement", drafts.length > 1 ? "s" : "", " pending approval"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: "1fr 1fr 1fr",
      gap: 10
    }
  }, [{
    label: "Total Movements",
    value: "—",
    icon: "📦",
    color: "#bd5d38"
  }, {
    label: "Pending Approval",
    value: drafts.length,
    icon: "⏳",
    color: "#bd5d38"
  }, {
    label: "Locations Active",
    value: Object.keys(LOC_LABEL).length,
    icon: "📍",
    color: "#a97b52"
  }].map(s => /*#__PURE__*/React.createElement("div", {
    key: s.label,
    style: {
      background: "#f8f4ef",
      borderRadius: 10,
      padding: "12px 14px",
      textAlign: "center"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 20,
      marginBottom: 4
    }
  }, s.icon), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 22,
      fontWeight: 900,
      color: s.color
    }
  }, s.value), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: "#a89680",
      marginTop: 2
    }
  }, s.label)))))), !loading && stock.length === 0 && !error && drafts.length === 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      ...card,
      textAlign: "center",
      padding: 36,
      marginTop: 8
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 30,
      marginBottom: 10
    }
  }, "🌾"), /*#__PURE__*/React.createElement("div", {
    style: {
      color: "#a89680",
      fontSize: 13,
      marginBottom: 18
    }
  }, user.canCreate ? "Click + Record Movement → Opening Balance to enter your stock." : "No movements recorded yet."), user.canCreate && /*#__PURE__*/React.createElement("button", {
    onClick: () => setShowMov(true),
    style: btnS()
  }, "+ Record Opening Balance"))), showMov && /*#__PURE__*/React.createElement(MovModal, {
    products: products,
    stock: stock,
    user: user,
    purchaseOrders: purchaseOrders,
    alertThresholds: alertThresholds,
    onClose: () => setShowMov(false),
    onDone: msg => {
      notify(msg);
      load();
    }
  }), showList && /*#__PURE__*/React.createElement(MovListModal, {
    user: user,
    staffDB: staffDB,
    products: products,
    supportTickets: supportTickets,
    onClose: () => setShowList(false)
  }), showCountModal && /*#__PURE__*/React.createElement(StockCountModal, {
    products: products,
    stock: stock,
    user: user,
    onClose: () => setShowCountModal(false),
    onDone: msg => {
      notify(msg);
      loadCounts();
      load();
    }
  }), showAssemble && /*#__PURE__*/React.createElement(AssembleComboModal, {
    products: products,
    stock: stock,
    user: user,
    onClose: () => setShowAssemble(false),
    onDone: msg => {
      notify(msg);
      load();
    }
  }), editingCount && /*#__PURE__*/React.createElement(EditCountModal, {
    count: editingCount,
    products: products,
    stock: stock,
    user: user,
    onClose: () => setEditingCount(null),
    onDone: msg => {
      notify(msg);
      loadCounts();
      load();
      setEditingCount(null);
    }
  }), reviewingFbaCount && /*#__PURE__*/React.createElement(FbaVarianceReviewModal, {
    count: reviewingFbaCount,
    products: products,
    user: user,
    onClose: () => setReviewingFbaCount(null),
    onDone: msg => {
      notify(msg);
      loadCounts();
      setReviewingFbaCount(null);
    }
  }), resolvingFbaCount && /*#__PURE__*/React.createElement(FbaVarianceResolutionModal, {
    count: resolvingFbaCount,
    products: products,
    user: user,
    onClose: () => setResolvingFbaCount(null),
    onDone: msg => {
      notify(msg);
      loadCounts();
      setResolvingFbaCount(null);
    }
  }), editingMov && /*#__PURE__*/React.createElement(MovEditModal, {
    movement: editingMov,
    products: products,
    user: user,
    onClose: () => setEditingMov(null),
    onDone: msg => {
      notify(msg);
      load();
      setEditingMov(null);
    }
  }), showSupportModal && /*#__PURE__*/React.createElement(SupportModal, {
    tickets: supportTickets,
    products: products,
    returnMovements: returnMovements,
    user: user,
    onClose: () => setShowSupportModal(false),
    onDone: msg => notify(msg),
    reload: () => { loadTickets(); loadReturnMovements(); }
  }), showPurchasingModal && /*#__PURE__*/React.createElement(PurchasingModal, {
    purchaseOrders: purchaseOrders,
    suppliers: suppliers,
    products: products,
    user: user,
    onClose: () => setShowPurchasingModal(false),
    onDone: msg => notify(msg),
    reload: () => { loadPurchaseOrders(); }
  }), /*#__PURE__*/React.createElement(SideNav, {
    tab: tab, setTab: setTab, showList: showList, showSupportModal: showSupportModal, showPurchasingModal: showPurchasingModal,
    onMovements: function () { setShowList(true); }, onSupport: function () { setShowSupportModal(true); }, onPurchasing: function () { setShowPurchasingModal(true); }, user: user,
    open: showSidebar, onClose: function () { setShowSidebar(false); }, pendingCount: drafts.length
  }), /*#__PURE__*/React.createElement(PinConfirmModal, { user: user }));
}
ReactDOM.createRoot(document.getElementById("root")).render(
  React.createElement(ErrorBoundary, null,
    React.createElement(App, null)
  )
);
