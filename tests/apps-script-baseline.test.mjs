import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readProjectFile } from "../scripts/source-analysis.mjs";
import { createAppsScriptHarness, objectsToRows } from "./helpers/apps-script-harness.mjs";

const fixture = JSON.parse(readProjectFile("tests/fixtures/erp-fixture.json"));

function fixtureSheets() {
  const headers = fixture.movements.map(movement => movement.header);
  const lines = fixture.movements.flatMap(movement => movement.lines);
  return {
    Products: objectsToRows(fixture.products),
    Locations: objectsToRows(fixture.locations),
    Staff: objectsToRows(fixture.staff),
    App_Logins: objectsToRows(fixture.staff),
    Movement_Headers: objectsToRows(headers, [
      "MovementID", "MovementDateTime", "MovementType", "SourceLocationID",
      "DestinationLocationID", "ReferenceType", "ReferenceNumber",
      "AmazonShipmentID", "AmazonDestinationFC", "CarrierTrackingNumber",
      "DocumentFile", "Status", "EnteredByEmail", "ApprovedByEmail",
      "ApprovedAt", "ReversalOfMovementID", "PurchaseOrderID", "Notes",
    ]),
    Movement_Lines: objectsToRows(lines),
    FBA_Shipments: objectsToRows(fixture.fbaShipments.map(({ lines: ignored, ...shipment }) => shipment), [
      "ShipmentID", "AmazonReferenceID", "ShipmentDateTime", "DestinationFC", "Status",
      "CarrierTrackingNumber", "ExpectedDeliveryDate", "CreatedByEmail", "ClosedAt", "Notes",
    ]),
    FBA_Shipment_Lines: objectsToRows(fixture.fbaShipments.flatMap(shipment =>
      shipment.lines.map(line => ({ ...line, ShipmentID: shipment.ShipmentID }))
    )),
  };
}

const TEST_PIN = [2, 4, 6, 8].join("");
const TEST_SALT = "synthetic-test-salt";

function testPinHash(pin = TEST_PIN, salt = TEST_SALT) {
  return crypto.createHash("sha256").update(salt + ":" + pin, "utf8").digest("base64url");
}

function authenticatedSheets() {
  const sheets = fixtureSheets();
  sheets.App_Logins = objectsToRows(fixture.staff.map(staff => ({
    ...staff,
    PINHash: testPinHash(),
    PINSalt: TEST_SALT,
  })));
  return sheets;
}

function writeReadySheets() {
  const sheets = authenticatedSheets();
  sheets.Feature_Settings = objectsToRows([], ["FeatureKey", "Enabled", "AllowedRoles"]);
  return sheets;
}

function post(harness, body) {
  return harness.callJson("doPost", { postData: { contents: JSON.stringify(body) } });
}

function login(harness, pin = TEST_PIN, email = "founder@example.invalid") {
  return post(harness, {
    action: "login",
    email,
    pin,
    userAgent: "local-test",
  });
}

test("local Apps Script harness executes the health route", () => {
  const harness = createAppsScriptHarness(fixtureSheets());
  const response = harness.callJson("doGet", { parameter: { action: "ping" } });
  assert.equal(response.success, true);
  assert.equal(response.data.service, "Syoat ERP");
  assert.equal(response.data.status, "ok");
  assert.equal(response.data.version, "3.2-phase2-validation-rejection.1");
});

test("Founder inventory baseline audit reuses canonical stock and performs no writes", () => {
  const sheets = authenticatedSheets();
  sheets.Stock_Counts = objectsToRows([], [
    "CountID", "CountDateTime", "LocationID", "ProductID", "SystemQty", "PhysicalQty",
    "Difference", "CountedByEmail", "ApprovedByEmail", "Status", "Reason", "AdjustmentMovementID", "Notes",
  ]);
  sheets.FBA_Ledger_Snapshots = objectsToRows([], [
    "SnapshotID", "ReportDate", "ProductID", "FC", "Qty", "Sold", "UploadedByEmail", "UploadedAt",
  ]);
  const harness = createAppsScriptHarness(sheets);
  const signedIn = login(harness).data;
  const before = JSON.stringify(Object.fromEntries(
    [...harness.spreadsheet.sheets].map(([name, sheet]) => [name, sheet.values])
  ));

  const response = post(harness, {
    action: "getInventoryBaselineAudit",
    sessionToken: signedIn.sessionToken,
  });

  assert.equal(response.success, true);
  assert.equal(response.data.auditVersion, "phase2-inventory-baseline-v1.1");
  assert.equal(response.data.writesPerformed, 0);
  assert.equal(response.data.blockingExceptionCount, 0);
  assert.equal(response.data.stock.totalsByLocation.MAIN_WH, 20);
  assert.deepEqual(response.data.stock.negativeBalances, []);
  assert.equal(response.data.exceptionCounts.approvedLinesMissingUnitCost, 1);
  const after = JSON.stringify(Object.fromEntries(
    [...harness.spreadsheet.sheets].map(([name, sheet]) => [name, sheet.values])
  ));
  assert.equal(after, before);
});

test("inventory baseline audit is denied to non-Founder staff", () => {
  const sheets = authenticatedSheets();
  sheets.Stock_Counts = objectsToRows([], ["CountID", "LocationID", "ProductID", "SystemQty", "PhysicalQty", "Difference", "Status"]);
  sheets.FBA_Ledger_Snapshots = objectsToRows([], ["SnapshotID", "ReportDate", "ProductID", "FC", "Qty"]);
  const harness = createAppsScriptHarness(sheets);
  const signedIn = login(harness, TEST_PIN, "warehouse@example.invalid").data;
  const response = post(harness, {
    action: "getInventoryBaselineAudit",
    sessionToken: signedIn.sessionToken,
  });
  assert.equal(response.success, false);
  assert.match(response.error, /^Forbidden:/);
});

test("inventory baseline audit surfaces negative, orphan and duplicate exceptions", () => {
  const sheets = authenticatedSheets();
  const duplicateProduct = { ...fixture.products[0] };
  sheets.Products = objectsToRows([...fixture.products, duplicateProduct]);
  sheets.Movement_Headers = objectsToRows([
    {
      MovementID: "MOV-AUDIT-001", MovementType: "Transfer", SourceLocationID: "MAIN_WH",
      DestinationLocationID: "FBA_TRANSIT", Status: "Approved",
    },
  ]);
  sheets.Movement_Lines = objectsToRows([
    { MovementLineID: "LINE-AUDIT-001", MovementID: "MOV-AUDIT-001", ProductID: "TEST-P001", Quantity: 5, UnitCost: 2 },
    { MovementLineID: "LINE-AUDIT-ORPHAN", MovementID: "MOV-MISSING", ProductID: "TEST-P001", Quantity: 1, UnitCost: 2 },
  ]);
  sheets.Stock_Counts = objectsToRows([], ["CountID", "LocationID", "ProductID", "SystemQty", "PhysicalQty", "Difference", "Status"]);
  sheets.FBA_Ledger_Snapshots = objectsToRows([], ["SnapshotID", "ReportDate", "ProductID", "FC", "Qty"]);
  const harness = createAppsScriptHarness(sheets);
  const signedIn = login(harness).data;
  const response = post(harness, { action: "getInventoryBaselineAudit", sessionToken: signedIn.sessionToken });

  assert.equal(response.success, true);
  assert.equal(response.data.status, "attention");
  assert.deepEqual(response.data.stock.negativeBalances, [
    { productID: "TEST-P001", locationID: "MAIN_WH", quantity: -5 },
  ]);
  assert.equal(response.data.duplicateKeys.productIDs[0].value, "TEST-P001");
  assert.equal(response.data.orphanMovementLines[0].issue, "MOVEMENT_HEADER_MISSING");
  assert.ok(response.data.blockingExceptionCount >= 3);
});

test("inventory baseline audit accepts external FC codes and preserves non-posting missing-product history", () => {
  const sheets = authenticatedSheets();
  sheets.Locations = objectsToRows(fixture.locations.filter(location => location.LocationID !== "TEST_FC"));
  sheets.FBA_Shipments = objectsToRows([{
    ShipmentID: "SHIP-NEW-FC", AmazonReferenceID: "FBA-NEW-FC", DestinationFC: "HYD9", Status: "Working",
  }], ["ShipmentID", "AmazonReferenceID", "DestinationFC", "Status"]);
  sheets.FBA_Shipment_Lines = objectsToRows([], ["ShipmentLineID", "ShipmentID", "ProductID", "ExpectedQty"]);
  sheets.Movement_Headers = objectsToRows([{
    MovementID: "MOV-REJECTED-HISTORY", MovementType: "Transfer", SourceLocationID: "MAIN_WH",
    DestinationLocationID: "FBA_TRANSIT", Status: "Rejected",
  }]);
  sheets.Movement_Lines = objectsToRows([{
    MovementLineID: "LINE-REJECTED-HISTORY", MovementID: "MOV-REJECTED-HISTORY",
    ProductID: "RETIRED-PRODUCT", Quantity: 1, UnitCost: 1,
  }]);
  sheets.Stock_Counts = objectsToRows([], ["CountID", "LocationID", "ProductID", "SystemQty", "PhysicalQty", "Difference", "Status"]);
  sheets.FBA_Ledger_Snapshots = objectsToRows([], ["SnapshotID", "ReportDate", "ProductID", "FC", "Qty"]);
  const harness = createAppsScriptHarness(sheets);
  const signedIn = login(harness).data;
  const response = post(harness, { action: "getInventoryBaselineAudit", sessionToken: signedIn.sessionToken });

  assert.equal(response.success, true);
  assert.equal(response.data.blockingExceptionCount, 0);
  assert.equal(response.data.exceptionCounts.shipmentIssues, 0);
  assert.equal(response.data.exceptionCounts.orphanMovementLines, 0);
  assert.equal(response.data.exceptionCounts.knownHistoricalExceptions, 1);
  assert.deepEqual(response.data.knownHistoricalExceptions, [{
    id: "LINE-REJECTED-HISTORY",
    issue: "NON_POSTING_PRODUCT_MISSING",
    movementID: "MOV-REJECTED-HISTORY",
    movementStatus: "Rejected",
    productID: "RETIRED-PRODUCT",
  }]);
  assert.equal(response.data.status, "baseline-valid-with-known-data-quality-exceptions");
});

function historicalTransitCleanupSheets() {
  const source = createAppsScriptHarness({});
  const linkingManifest = JSON.parse(JSON.stringify(source.evaluate("HISTORICAL_FBA_LINKING_MANIFEST")));
  const freebieManifest = JSON.parse(JSON.stringify(source.evaluate("HISTORICAL_FBA_FREEBIE_CORRECTION_MANIFEST")));
  const freebiesByMovement = new Map(freebieManifest.map(entry => [entry.sourceMovementID, entry.lines]));
  const headers = [];
  const lines = [];
  const shipments = [];
  const shipmentLines = [];

  function addDispatch(movementID, shipmentID, reference, destinationFC, plannedLines, freebieLines = []) {
    headers.push({
      MovementID: movementID,
      MovementDateTime: "2026-11-01 10:00:00",
      MovementType: "FBA Dispatch",
      SourceLocationID: "MAIN_WH",
      DestinationLocationID: "FBA_TRANSIT",
      ReferenceType: "Amazon FBA",
      ReferenceNumber: reference,
      AmazonShipmentID: shipmentID,
      AmazonDestinationFC: destinationFC,
      Status: "Approved",
      Notes: "Synthetic historical evidence",
    });
    const allLines = plannedLines.concat(freebieLines);
    let fallbackIndex = 1;
    allLines.forEach(([productID, quantity]) => {
      let lineID = movementID + "-L" + String(fallbackIndex).padStart(3, "0");
      if (movementID === "MOV-088" && productID === "PRD-P001") lineID = "MOV-088-L001";
      lines.push({ MovementLineID: lineID, MovementID: movementID, ProductID: productID, Quantity: quantity });
      fallbackIndex += 1;
    });
  }

  addDispatch("MOV-379", "SHIP-001", "FBA15MRFBLH8", "BOM5", [["PRD-P001", 98], ["PRD-P005", 140]]);
  shipments.push({ ShipmentID: "SHIP-001", AmazonReferenceID: "FBA15MRFBLH8", DestinationFC: "BOM5", Status: "In Transit" });
  shipmentLines.push(
    { ShipmentLineID: "SHIP-001-L001", ShipmentID: "SHIP-001", ProductID: "PRD-P001", ExpectedQty: 98 },
    { ShipmentLineID: "SHIP-001-L002", ShipmentID: "SHIP-001", ProductID: "PRD-P005", ExpectedQty: 140 },
  );

  linkingManifest.forEach(entry => {
    addDispatch(entry.movementID, entry.shipmentID, entry.sourceReference, entry.destinationFC, entry.lines, freebiesByMovement.get(entry.movementID) || []);
    shipments.push({
      ShipmentID: entry.shipmentID,
      AmazonReferenceID: entry.amazonReferenceID,
      DestinationFC: entry.destinationFC,
      Status: "In Transit",
    });
    entry.lines.forEach(([productID, quantity], index) => shipmentLines.push({
      ShipmentLineID: entry.shipmentID + "-L" + String(index + 1).padStart(3, "0"),
      ShipmentID: entry.shipmentID,
      ProductID: productID,
      ExpectedQty: quantity,
    }));
  });

  return {
    Products: objectsToRows([...new Set(lines.map(line => line.ProductID))].map(productID => ({
      ProductID: productID,
      Status: "Active",
      ItemType: productID.startsWith("PRD-F") ? "Freebie" : "Finished Product",
    })), ["ProductID", "Status", "ItemType"]),
    Movement_Headers: objectsToRows(headers, [
      "MovementID", "MovementDateTime", "MovementType", "SourceLocationID", "DestinationLocationID",
      "ReferenceType", "ReferenceNumber", "AmazonShipmentID", "AmazonDestinationFC", "Status", "Notes",
    ]),
    Movement_Lines: objectsToRows(lines, ["MovementLineID", "MovementID", "ProductID", "Quantity"]),
    FBA_Shipments: objectsToRows(shipments, ["ShipmentID", "AmazonReferenceID", "DestinationFC", "Status"]),
    FBA_Shipment_Lines: objectsToRows(shipmentLines, ["ShipmentLineID", "ShipmentID", "ProductID", "ExpectedQty"]),
  };
}

test("P0-3 historical Transit cleanup dry run is exact, Founder-only and non-posting", () => {
  const harness = createAppsScriptHarness(historicalTransitCleanupSheets());
  const beforeHeaders = harness.call("sheetToObjects", "Movement_Headers").length;
  const beforeLines = harness.call("sheetToObjects", "Movement_Lines").length;
  const result = JSON.parse(JSON.stringify(harness.call(
    "getHistoricalFbaTransitCleanupDryRun",
    {},
    { Email: "founder@example.invalid", Role: "Founder" },
  )));

  assert.equal(result.dryRun, true);
  assert.equal(result.applyAuthorized, false);
  assert.equal(result.applyActionAvailable, false);
  assert.equal(result.preparationEnabled, false);
  assert.equal(result.preparationActionAvailable, true);
  assert.equal(result.readyForOwnerReview, true);
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.summary.currentTransitQty, 4516);
  assert.equal(result.summary.legacyCohortDispatchQty, 4516);
  assert.equal(result.summary.eligibleHistoricalEvidenceQty, 3756);
  assert.equal(result.summary.excludedLegacyAveeQty, 40);
  assert.equal(result.summary.historicalFreebieQty, 720);
  assert.equal(result.summary.proposedFreebieCorrectionQty, 720);
  assert.equal(result.summary.proposedFreebieDraftHeaders, 9);
  assert.equal(result.summary.proposedFreebieDraftLines, 13);
  assert.equal(result.summary.proposedAdditionalReceiptQty, 3756);
  assert.equal(result.summary.projectedTransitAfterFreebieCorrection, 3796);
  assert.equal(result.summary.projectedWarehouseDelta, 0);
  assert.equal(result.summary.projectedAmazonFbaDelta, 0);
  assert.equal(result.summary.writesPerformed, 0);
  assert.equal(result.preparationEntries.length, 33);
  assert.equal(harness.call("sheetToObjects", "Movement_Headers").length, beforeHeaders);
  assert.equal(harness.call("sheetToObjects", "Movement_Lines").length, beforeLines);
  assert.throws(() => harness.call(
    "getHistoricalFbaTransitCleanupDryRun",
    {},
    { Email: "manager@example.invalid", Role: "Manager" },
  ), /Founder-only/);
});

test("P0-3 historical Transit cleanup prepares only bounded idempotent Drafts behind the owner gate", () => {
  const harness = createAppsScriptHarness(historicalTransitCleanupSheets());
  const founder = { Email: "founder@example.invalid", Role: "Founder" };
  const preview = harness.call("buildHistoricalFbaTransitCleanupPlan");
  const baseRequest = {
    requestId: "local-transit-draft-disabled-0001",
    manifestFingerprint: preview.manifestFingerprint,
    confirmation: "PREPARE:" + preview.manifestFingerprint,
    expectedCurrentTransitQty: preview.summary.currentTransitQty,
    batchStartSequence: 1,
    batchSize: 5,
  };
  assert.throws(() => harness.call("handleWrite", "prepareHistoricalFbaTransitCleanupDrafts", baseRequest, {
    Email: "cofounder@example.invalid",
    Role: "Co-Founder",
  }), /Founder-only/);
  assert.throws(() => harness.call("handleWrite", "prepareHistoricalFbaTransitCleanupDrafts", baseRequest, founder), /disabled/i);
  assert.equal(harness.call("listWriteRecoveryRecords").length, 0);

  const enableProperty = harness.evaluate("HISTORICAL_FBA_TRANSIT_CLEANUP_CONFIG.PREPARATION_ENABLE_PROPERTY");
  harness.properties.set(enableProperty, preview.manifestFingerprint);
  const stockBefore = JSON.stringify(harness.call("getStock", {}));
  let start = 1;
  let requestNumber = 1;
  let firstRequest;
  let firstResponse;
  const totals = { draftHeaders: 0, draftLines: 0, receiptDraftHeaders: 0, freebieDraftHeaders: 0 };
  while (start) {
    const request = {
      ...baseRequest,
      requestId: "local-transit-draft-batch-" + String(requestNumber).padStart(4, "0"),
      batchStartSequence: start,
    };
    const output = harness.call("handleWrite", "prepareHistoricalFbaTransitCleanupDrafts", request, founder);
    const response = JSON.parse(output.getContent());
    assert.equal(response.success, true, JSON.stringify(response));
    Object.keys(totals).forEach(key => { totals[key] += response.data.prepared[key]; });
    if (!firstRequest) { firstRequest = request; firstResponse = response; }
    start = response.data.nextSequence;
    requestNumber += 1;
  }

  assert.deepEqual(totals, { draftHeaders: 33, draftLines: 88, receiptDraftHeaders: 24, freebieDraftHeaders: 9 });
  const preparedHeaders = harness.call("sheetToObjects", "Movement_Headers").filter(row => String(row.Notes || "").includes(preview.manifestID));
  assert.equal(preparedHeaders.length, 33);
  assert.equal(preparedHeaders.every(row => row.Status === "Draft" && !row.ApprovedByEmail && !row.ApprovedAt), true);
  assert.equal(JSON.stringify(harness.call("getStock", {})), stockBefore);

  const after = harness.call("buildHistoricalFbaTransitCleanupPlan");
  assert.equal(after.readyForOwnerReview, true, JSON.stringify(after.conflicts));
  assert.equal(after.summary.existingDraftReceiptQty, 3756);
  assert.equal(after.summary.proposedAdditionalReceiptQty, 0);
  assert.equal(after.summary.existingDraftFreebieQty, 720);
  assert.equal(after.summary.proposedFreebieCorrectionQty, 0);
  assert.equal(after.preparationEntries.filter(entry => entry.proposeDraft).length, 0);

  const replay = JSON.parse(harness.call("handleWrite", "prepareHistoricalFbaTransitCleanupDrafts", firstRequest, founder).getContent());
  assert.equal(replay.success, true);
  assert.equal(replay.data.idempotentReplay, true);
  assert.deepEqual({ ...replay.data, idempotentReplay: undefined }, { ...firstResponse.data, idempotentReplay: undefined });

  const noOp = JSON.parse(harness.call("handleWrite", "prepareHistoricalFbaTransitCleanupDrafts", {
    ...firstRequest,
    requestId: "local-transit-draft-noop-0001",
  }, founder).getContent());
  assert.equal(noOp.success, true, JSON.stringify(noOp));
  assert.equal(noOp.data.prepared.draftHeaders, 0);
  assert.equal(noOp.data.stockDelta, 0);
  assert.equal(noOp.data.approvalsPerformed, 0);
});

test("P0-3 historical Transit cleanup derives newer shipment Transit from approved movements", () => {
  const harness = createAppsScriptHarness(historicalTransitCleanupSheets());
  harness.call("appendRow", "Movement_Headers", {
    MovementID: "MOV-NEW-001",
    MovementDateTime: "2026-11-17 10:00:00",
    MovementType: "FBA Dispatch",
    SourceLocationID: "MAIN_WH",
    DestinationLocationID: "FBA_TRANSIT",
    ReferenceType: "Amazon FBA",
    ReferenceNumber: "FBA15NEWTEST1",
    AmazonShipmentID: "SHIP-NEW-001",
    AmazonDestinationFC: "BOM5",
    Status: "Approved",
    Notes: "Synthetic newer shipment evidence",
  });
  harness.call("appendRow", "Movement_Lines", {
    MovementLineID: "MOV-NEW-001-L001",
    MovementID: "MOV-NEW-001",
    ProductID: "PRD-P001",
    Quantity: 50,
  });

  const result = JSON.parse(JSON.stringify(harness.call(
    "getHistoricalFbaTransitCleanupDryRun",
    {},
    { Email: "founder@example.invalid", Role: "Founder" },
  )));

  assert.equal(result.readyForOwnerReview, true);
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.summary.currentTransitQty, 4566);
  assert.equal(result.summary.newShipmentDispatchQty, 50);
  assert.equal(result.summary.newShipmentTransitClearanceQty, 0);
  assert.equal(result.summary.newShipmentOutstandingTransitQty, 50);
});

test("FBA Dispatch frontend exposes an optional manual-freebie section without mixing transit stock", () => {
  const source = readProjectFile("syoat-app.js");
  assert.match(source, /Optional Manual Freebies/);
  assert.match(source, /Add only freebies physically packed with this shipment/);
  assert.match(source, /saved as a separate Samples draft from Main Warehouse and never enter FBA Transit/);
  assert.match(source, /freebieLines: type === "FBA Dispatch"/);
  assert.match(source, /product\.ItemType === "Freebie"/);
  assert.match(source, /product\.ItemType !== "Freebie"/);
});

test("FBA Receipt frontend requires a dispatched shipment and sends the link with the draft", () => {
  const source = readProjectFile("syoat-app.js");
  assert.match(source, /getFbaReceiptShipmentOptions/);
  assert.match(source, /Dispatched FBA Shipment \*/);
  assert.match(source, /dispatched-not-received/);
  assert.match(source, /FBA_ACCEPTED: "Cleared from Transit"/);
  assert.match(source, /It is not displayed as accepted stock or added to Amazon FBA/);
  assert.match(source, /const STOCK_LOCATIONS = \["MAIN_WH", "AMAZON_FBA", "FBA_TRANSIT", "RETURNS"\]/);
  assert.doesNotMatch(source, /const STOCK_LOCATIONS = \[[^\]]*FBA_ACCEPTED/);
  assert.match(source, /amazonShipmentID: \(type === "FBA Dispatch" \|\| type === "FBA Receipt"\) \? fbaShipmentID : ""/);
});

test("FBA shipment UI is evidence-driven and has no manual lifecycle advance", () => {
  const source = readProjectFile("syoat-app.js");
  assert.match(source, /Status updates automatically from approved dispatch and receipt evidence/);
  assert.match(source, /record approved Amazon receipt evidence → status updates automatically/);
  assert.match(source, /Freebies are not shipment-plan lines/);
  assert.match(source, /preserved historical Freebie plan line\(s\) are excluded from dispatch, receipt and shipment closure/);
  assert.match(source, /String\(p\.ItemType \|\| ""\)\.trim\(\)\.toLowerCase\(\) !== "freebie"/);
  assert.doesNotMatch(source, /advance status → done/);
  assert.match(source, /"Receiving": "#b7793e"/);
  assert.doesNotMatch(source, /function advanceShipment/);
  assert.doesNotMatch(source, /"Mark " \+ nextStatus/);
});

test("FBA variance evidence resolution is maker-checker and explicitly non-posting", () => {
  const source = readProjectFile("syoat-app.js");
  assert.match(source, /resolveFbaVariance/);
  assert.match(source, /Resolve FBA Variance Evidence/);
  assert.match(source, /Checker resolution closes or supersedes this evidence row only/);
  assert.match(source, /It never changes stock or creates an adjustment movement/);
  assert.match(source, /amazon\.reconciliation\.resolve/);
});

test("Record Movement initializes its first product without an undefined row variable", () => {
  const source = readProjectFile("syoat-app.js");
  assert.match(
    source,
    /const \[lines, setLines\] = React\.useState\(\[\{\s*pid: selectableMovementProducts\[0\]\?\.ProductID \|\| ""/,
  );
  assert.doesNotMatch(
    source,
    /selectableMovementProducts\.find\(product => !l\.some\(/,
  );
});

test("public staff picker exposes only name, email, and role", () => {
  const harness = createAppsScriptHarness(authenticatedSheets());
  const response = harness.callJson("doGet", { parameter: { action: "getAppLogins" } });
  assert.equal(response.success, true);
  assert.ok(response.data.length > 0);
  for (const staff of response.data) {
    assert.deepEqual(Object.keys(staff).sort(), ["email", "name", "role"]);
  }
});

test("public staff picker returns only the active Staff and App_Logins intersection", () => {
  const founder = { StaffID: "STF001", Email: "founder@example.invalid", FullName: "Authoritative Founder", Role: "Founder", Status: "Active" };
  const missingLogin = { StaffID: "STF002", Email: "missing-login@example.invalid", FullName: "Missing Login", Role: "Accounts", Status: "Active" };
  const archived = { StaffID: "STF003", Email: "archived@example.invalid", FullName: "Archived Staff", Role: "Operations Manager", Status: "Archived" };
  const roleMismatch = { StaffID: "STF004", Email: "role-mismatch@example.invalid", FullName: "Staff Role Wins", Role: "Warehouse Manager", Status: "Active" };
  const sheets = authenticatedSheets();
  sheets.Staff = objectsToRows([founder, missingLogin, archived, roleMismatch]);
  sheets.App_Logins = objectsToRows([
    { ...founder, Name: "Old Login Name", Role: "Warehouse", PINHash: testPinHash(), PINSalt: TEST_SALT },
    { ...archived, PINHash: testPinHash(), PINSalt: TEST_SALT },
    { Email: "login-only@example.invalid", Name: "Login Only", Role: "Warehouse", Status: "Active", PINHash: testPinHash(), PINSalt: TEST_SALT },
    { ...roleMismatch, Role: "Warehouse Operator", PINHash: testPinHash(), PINSalt: TEST_SALT },
  ]);
  const harness = createAppsScriptHarness(sheets);
  const picker = harness.callJson("doGet", { parameter: { action: "getAppLogins" } });

  assert.deepEqual(JSON.parse(JSON.stringify(picker.data)), [
    { name: "Authoritative Founder", email: founder.Email, role: "Founder" },
    { name: "Staff Role Wins", email: roleMismatch.Email, role: "Warehouse Manager" },
  ]);
});

test("Founder health reports safe Staff and App_Logins mismatches", () => {
  const sheets = authenticatedSheets();
  sheets.Staff = objectsToRows([
    ...fixture.staff,
    { StaffID: "STF-MISSING", Email: "missing-login@example.invalid", FullName: "Missing Login", Role: "Accounts", Status: "Active" },
    { StaffID: "STF-DENIED", Email: "denied-login@example.invalid", FullName: "Intentional No Access", Role: "Accounts", Status: "Active" },
    { StaffID: "STF-ARCHIVED", Email: "archived@example.invalid", FullName: "Archived Staff", Role: "Operations Manager", Status: "Archived" },
  ]);
  sheets.App_Logins = objectsToRows([
    ...fixture.staff.map(staff => ({ ...staff, PINHash: testPinHash(), PINSalt: TEST_SALT })),
    { Email: "denied-login@example.invalid", Name: "Intentional No Access", Role: "Accounts", Status: "Inactive", PINHash: "", PINSalt: "" },
    { Email: "archived@example.invalid", Name: "Archived Staff", Role: "Operations Manager", Status: "Active", PINHash: testPinHash(), PINSalt: TEST_SALT },
    { Email: "login-only@example.invalid", Name: "Login Only", Role: "Warehouse", Status: "Active", PINHash: testPinHash(), PINSalt: TEST_SALT },
  ]);
  const harness = createAppsScriptHarness(sheets);
  const signedIn = login(harness).data;
  const health = post(harness, { action: "getSystemHealth", sessionToken: signedIn.sessionToken });

  assert.equal(health.success, true);
  assert.equal(health.data.status, "attention");
  assert.deepEqual(
    health.data.staffAccessMismatches.map(item => item.issue).sort(),
    ["LOGIN_MISSING_OR_INACTIVE", "STAFF_INACTIVE", "STAFF_MISSING"]
  );
  assert.equal(
    health.data.staffAccessMismatches.find(item => item.staffId === "STF-MISSING").name,
    "Missing Login"
  );
  assert.equal(health.data.staffAccessMismatches.some(item => item.staffId === "STF-DENIED"), false);
  assert.equal(health.data.staffAccessMismatches.some(item => Object.hasOwn(item, "email")), false);
});

test("Opening Balance is Founder-only in issued capabilities and write enforcement", () => {
  const coFounder = { Email: "cofounder@example.invalid", Name: "Test Co-Founder", Role: "Co-Founder", Status: "Active" };
  const sheets = writeReadySheets();
  sheets.Staff = objectsToRows([coFounder]);
  sheets.App_Logins = objectsToRows([{ ...coFounder, PINHash: testPinHash(), PINSalt: TEST_SALT }]);
  const harness = createAppsScriptHarness(sheets);
  const signedIn = post(harness, { action: "login", email: coFounder.Email, pin: TEST_PIN, userAgent: "local-test" }).data;

  assert.equal(signedIn.ok, true);
  assert.equal(signedIn.user.capabilities.includes("inventory.openingBalance.create"), false);
  const denied = post(harness, {
    action: "createMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-opening-cofounder-0001",
    movementType: "Opening Balance – WH",
    sourceLocationID: "SUPPLIER",
    destinationLocationID: "MAIN_WH",
    lines: [{ productID: "TEST-P001", quantity: 1 }],
  });
  assert.equal(denied.success, false);
  assert.match(denied.error, /Opening Balance can only be entered by the Founder/);
});

test("retired Owner role is excluded from the picker and cannot log in", () => {
  const retired = {
    Email: "retired-role@example.invalid",
    Name: "Retired Role Test",
    Role: "Owner",
    Status: "Active",
  };
  const sheets = fixtureSheets();
  sheets.Staff = objectsToRows([retired]);
  sheets.App_Logins = objectsToRows([{
    ...retired,
    PINHash: testPinHash(),
    PINSalt: TEST_SALT,
  }]);
  const harness = createAppsScriptHarness(sheets);

  const picker = harness.callJson("doGet", { parameter: { action: "getAppLogins" } });
  assert.deepEqual(picker.data, []);

  const signedIn = post(harness, {
    action: "login",
    email: retired.Email,
    pin: TEST_PIN,
    userAgent: "local-test",
  });
  assert.equal(signedIn.data.ok, false);
  assert.equal(signedIn.data.reason, "Invalid PIN or inactive account");
});

test("business products are not readable through public GET", () => {
  const harness = createAppsScriptHarness(fixtureSheets());
  const response = harness.callJson("doGet", { parameter: { action: "getProducts" } });
  assert.equal(response.success, false);
  assert.match(response.error, /GET is allowed only/);
});

test("authenticated product read and stock calculation work through POST", () => {
  const harness = createAppsScriptHarness(authenticatedSheets());
  const signedIn = login(harness).data;
  const products = post(harness, { action: "getProducts", sessionToken: signedIn.sessionToken });
  assert.equal(products.success, true);
  assert.deepEqual(products.data.map(product => product.ProductID), ["TEST-P001", "TEST-C001"]);

  const response = post(harness, { action: "getStock", sessionToken: signedIn.sessionToken });
  assert.equal(response.success, true);
  const warehouse = response.data.find(row => row.ProductID === "TEST-P001" && row.LocationID === "MAIN_WH");
  assert.equal(warehouse.Quantity, 20);
});

test("movement visibility scope is enforced by the backend capability", () => {
  const sheets = authenticatedSheets();
  const headers = sheets.Movement_Headers;
  headers.push([
    "MOV-TEST-002", "Stock In", "SUPPLIER", "MAIN_WH", "Approved",
    "founder@example.invalid", "founder@example.invalid",
  ]);
  const harness = createAppsScriptHarness(sheets);
  const signedIn = post(harness, {
    action: "login",
    email: "warehouse@example.invalid",
    pin: TEST_PIN,
    userAgent: "local-test",
  }).data;
  const movements = post(harness, {
    action: "getMovements",
    sessionToken: signedIn.sessionToken,
    includeLines: "false",
  });
  assert.equal(movements.success, true);
  assert.deepEqual(movements.data.map(row => row.MovementID), ["MOV-TEST-001"]);
});

test("write routing rejects a request without an authorized staff identity", () => {
  const harness = createAppsScriptHarness(fixtureSheets());
  const response = harness.callJson("doPost", {
    postData: { contents: JSON.stringify({ action: "createMovement", email: "", lines: [] }) },
  });
  assert.equal(response.success, false);
  assert.match(response.error, /Unauthorised/);
});

test("GET cannot reach a state-changing action", () => {
  const harness = createAppsScriptHarness(authenticatedSheets());
  const response = harness.callJson("doGet", {
    parameter: { action: "createMovement", payload: "{}" },
  });
  assert.equal(response.success, false);
  assert.match(response.error, /GET is allowed only/);
});

test("hashed PIN login issues a memory-safe opaque session usable by verifySession", () => {
  const harness = createAppsScriptHarness(authenticatedSheets());
  const signedIn = login(harness);
  assert.equal(signedIn.success, true);
  assert.equal(signedIn.data.ok, true);
  assert.ok(signedIn.data.sessionToken.length >= 32);
  assert.equal(signedIn.data.user.email, "founder@example.invalid");

  const verified = post(harness, { action: "verifySession", sessionToken: signedIn.data.sessionToken });
  assert.equal(verified.success, true);
  assert.equal(verified.data.ok, true);
  assert.equal(verified.data.user.role, "Founder");

  const storedSessionRecords = [...harness.properties.entries()]
    .filter(([key]) => key.startsWith("SYOAT_SESSION_"))
    .map(([, value]) => value)
    .join("\n");
  assert.doesNotMatch(storedSessionRecords, new RegExp(signedIn.data.sessionToken));
  assert.doesNotMatch(storedSessionRecords, new RegExp(TEST_PIN));
});

test("five failed PIN attempts lock login temporarily", () => {
  const harness = createAppsScriptHarness(authenticatedSheets());
  let response;
  for (let attempt = 1; attempt <= 5; attempt += 1) response = login(harness, [0, 0, 0, 0].join(""));
  assert.equal(response.data.ok, false);
  assert.equal(response.data.reason, "Temporarily locked");
  assert.ok(response.data.lockedUntil);

  const correctWhileLocked = login(harness);
  assert.equal(correctWhileLocked.data.ok, false);
  assert.equal(correctWhileLocked.data.reason, "Temporarily locked");
});

test("PIN confirmation uses the active session without replacing its token", () => {
  const harness = createAppsScriptHarness(authenticatedSheets());
  const signedIn = login(harness).data;
  const confirmed = post(harness, {
    action: "confirmPin",
    sessionToken: signedIn.sessionToken,
    pin: TEST_PIN,
  });
  assert.equal(confirmed.success, true);
  assert.equal(confirmed.data.ok, true);
  assert.equal(confirmed.data.sessionToken, undefined);
});

test("logout revokes the server session", () => {
  const harness = createAppsScriptHarness(authenticatedSheets());
  const signedIn = login(harness).data;
  assert.equal(post(harness, { action: "logout", sessionToken: signedIn.sessionToken }).data.ok, true);
  const afterLogout = post(harness, { action: "verifySession", sessionToken: signedIn.sessionToken });
  assert.equal(afterLogout.success, false);
  assert.match(afterLogout.error, /session invalid or expired/);
});

test("expired and deactivated sessions fail closed", () => {
  const expiredHarness = createAppsScriptHarness(authenticatedSheets());
  const expiredLogin = login(expiredHarness).data;
  const sessionEntry = [...expiredHarness.properties.entries()].find(([key]) => key.startsWith("SYOAT_SESSION_"));
  const expiredRecord = JSON.parse(sessionEntry[1]);
  expiredRecord.expiresAt = 0;
  expiredHarness.properties.set(sessionEntry[0], JSON.stringify(expiredRecord));
  const expired = post(expiredHarness, { action: "verifySession", sessionToken: expiredLogin.sessionToken });
  assert.equal(expired.success, false);
  assert.match(expired.error, /session invalid or expired/);

  const inactiveHarness = createAppsScriptHarness(authenticatedSheets());
  const inactiveLogin = login(inactiveHarness).data;
  const staffSheet = inactiveHarness.spreadsheet.getSheetByName("Staff");
  const values = staffSheet.getDataRange().getValues();
  const statusColumn = values[0].indexOf("Status") + 1;
  staffSheet.getRange(2, statusColumn).setValue("Inactive");
  const inactive = post(inactiveHarness, { action: "verifySession", sessionToken: inactiveLogin.sessionToken });
  assert.equal(inactive.success, false);
  assert.match(inactive.error, /session invalid or expired/);
});

test("new login removes expired session records", () => {
  const harness = createAppsScriptHarness(authenticatedSheets());
  login(harness);
  const oldEntry = [...harness.properties.entries()].find(([key]) => key.startsWith("SYOAT_SESSION_"));
  const oldRecord = JSON.parse(oldEntry[1]);
  oldRecord.expiresAt = 0;
  harness.properties.set(oldEntry[0], JSON.stringify(oldRecord));

  const secondLogin = login(harness);
  assert.equal(secondLogin.data.ok, true);
  const sessionKeys = [...harness.properties.keys()].filter(key => key.startsWith("SYOAT_SESSION_"));
  assert.equal(sessionKeys.length, 1);
  assert.notEqual(sessionKeys[0], oldEntry[0]);
});

test("central capability policy denies staff data to Warehouse role", () => {
  const harness = createAppsScriptHarness(authenticatedSheets());
  const warehouseLogin = post(harness, {
    action: "login",
    email: "warehouse@example.invalid",
    pin: TEST_PIN,
  }).data;
  assert.equal(warehouseLogin.ok, true);

  const denied = post(harness, {
    action: "getStaff",
    sessionToken: warehouseLogin.sessionToken,
  });
  assert.equal(denied.success, false);
  assert.equal(denied.error, "Forbidden: action not permitted.");

  const allowed = post(harness, {
    action: "getStock",
    sessionToken: warehouseLogin.sessionToken,
  });
  assert.equal(allowed.success, true);
});

test("protected operational files fail closed before Drive access when movement scope is denied", () => {
  const sheets = authenticatedSheets();
  const fileId = "TEST_PRIVATE_FILE_123456789";
  const headers = fixture.movements.map(movement => ({ ...movement.header, DocumentFile: JSON.stringify([{ fileId, name: "private.jpg", mimeType: "image/jpeg" }]) }));
  sheets.Movement_Headers = objectsToRows(headers);
  const otherHeaders = [{ ...headers[0], EnteredByEmail: "founder@example.invalid" }];
  sheets.Movement_Headers = objectsToRows(otherHeaders);
  const deniedHarness = createAppsScriptHarness(sheets);
  const warehouse = post(deniedHarness, { action: "login", email: "warehouse@example.invalid", pin: TEST_PIN, userAgent: "local-test" }).data;
  const denied = post(deniedHarness, {
    action: "getOperationalFile",
    sessionToken: warehouse.sessionToken,
    requestId: "req-file-denied-0002",
    movementID: "MOV-TEST-001",
    fileId,
  });
  assert.equal(denied.success, false);
  assert.match(denied.error, /^Forbidden/);
});

test("unexpected backend errors return safe references and appear in Founder health", () => {
  const sheets = authenticatedSheets();
  const fileId = "TEST_PRIVATE_FILE_987654321";
  sheets.Movement_Headers = objectsToRows(fixture.movements.map(movement => ({
    ...movement.header,
    DocumentFile: JSON.stringify([{ fileId, name: "private.jpg", mimeType: "image/jpeg" }]),
  })));
  const harness = createAppsScriptHarness(sheets);
  const signedIn = login(harness).data;
  const failed = post(harness, {
    action: "getOperationalFile",
    sessionToken: signedIn.sessionToken,
    requestId: "req-file-error-0001",
    movementID: "MOV-TEST-001",
    fileId,
  });
  assert.equal(failed.success, false);
  assert.equal(failed.requestId, "req-file-error-0001");
  assert.ok(failed.errorId.startsWith("ERR-"));
  assert.equal(failed.error, "The request could not be completed safely.");
  assert.doesNotMatch(JSON.stringify(failed), /DriveApp|Code\.gs|stack/i);

  const health = post(harness, { action: "getSystemHealth", sessionToken: signedIn.sessionToken });
  assert.equal(health.success, true);
  assert.equal(health.data.status, "attention");
  assert.equal(health.data.unresolvedErrors.some(item => item.errorId === failed.errorId), true);
  assert.equal(Object.hasOwn(health.data.unresolvedErrors[0], "message"), false);
});

test("Phase 2 system health audit safely correlates recovery and operational errors", () => {
  const harness = createAppsScriptHarness(authenticatedSheets());
  const recoveryRecord = {
    requestId: "req-phase2-audit-0001",
    action: "createMovement",
    email: "founder@example.invalid",
    payloadFingerprint: "private-fingerprint",
    status: "FAILED_REVIEW_REQUIRED",
    targetReference: "MOV-999",
    startedAt: 1000,
    updatedAt: 2000,
    checkpoints: [{ recordType: "MOV", recordId: "MOV-999", phase: "ID_ALLOCATED", at: 1500 }],
    error: "Operational Drive root is not configured. https://private.example.invalid/folder/secret",
  };
  const operationalError = {
    errorId: "ERR-phase2-audit-0001",
    requestId: recoveryRecord.requestId,
    action: "createMovement",
    at: 2001,
    message: recoveryRecord.error,
    stack: "private stack with founder@example.invalid and a file URL",
    resolvedAt: 0,
    resolutionNotes: "",
  };
  harness.properties.set("SYOAT_WRITE_REQUEST_test", JSON.stringify(recoveryRecord));
  harness.properties.set("SYOAT_OPERATIONAL_ERROR_ERR-phase2-audit-0001", JSON.stringify(operationalError));

  const result = JSON.parse(JSON.stringify(harness.call("auditPhase2SystemHealth")));
  assert.equal(result.recoveryRequired.length, 1);
  assert.equal(result.unresolvedErrors.length, 1);
  assert.equal(result.recoveryRequired[0].errorCategory, "DRIVE_CONFIGURATION");
  assert.equal(result.unresolvedErrors[0].category, "DRIVE_CONFIGURATION");
  assert.equal(result.unresolvedErrors[0].linkedToRecovery, true);
  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /founder@example|private-fingerprint|private stack|private\.example|Operational Drive root/i);
});

test("arbitrary unexpected error messages are never returned to the browser", () => {
  const harness = createAppsScriptHarness(authenticatedSheets());
  const response = JSON.parse(harness.call("operationalErrorResponse", new Error("sensitive implementation detail"), "local-test").getContent());
  assert.equal(response.success, false);
  assert.equal(response.error, "The request could not be completed safely.");
  assert.ok(response.errorId.startsWith("ERR-"));
  assert.doesNotMatch(JSON.stringify(response), /sensitive implementation detail/);
});

test("machine-readable action capabilities match the backend central policy", () => {
  const harness = createAppsScriptHarness(authenticatedSheets());
  const serverPolicy = JSON.parse(JSON.stringify(harness.evaluate("ACTION_CAPABILITIES")));
  const catalog = JSON.parse(readProjectFile("config/api-catalog.json"));
  const special = new Set(["ping", "getAppLogins", "login", "logout", "confirmPin", "verifySession"]);
  const catalogPolicy = Object.fromEntries(catalog.actions
    .filter(item => !special.has(item.action))
    .map(item => [item.action, item.targetCapability]));
  assert.deepEqual(serverPolicy, catalogPolicy);
});

test("serialized writes allocate distinct identifiers under the business lock", () => {
  const harness = createAppsScriptHarness(writeReadySheets());
  const signedIn = login(harness).data;
  const beforeLocks = harness.lockStats.waitCalls;
  const base = {
    action: "createMovement",
    sessionToken: signedIn.sessionToken,
    movementType: "Stock In",
    sourceLocationID: "SUPPLIER",
    destinationLocationID: "MAIN_WH",
    lines: [{ productID: "TEST-P001", quantity: 1 }],
  };
  const first = post(harness, { ...base, requestId: "req-create-0001" });
  const second = post(harness, { ...base, requestId: "req-create-0002" });
  assert.equal(first.success, true);
  assert.equal(second.success, true);
  assert.notEqual(first.data.movementID, second.data.movementID);
  assert.equal(harness.lockStats.waitCalls - beforeLocks, 2);
  assert.equal(harness.lockStats.releaseCalls, harness.lockStats.waitCalls);
});

test("Warehouse receives only minimal open FBA shipment options", () => {
  const harness = createAppsScriptHarness(writeReadySheets());
  const signedIn = post(harness, {
    action: "login",
    email: "warehouse@example.invalid",
    pin: TEST_PIN,
    userAgent: "local-test",
  }).data;
  const response = post(harness, {
    action: "getFbaDispatchShipmentOptions",
    sessionToken: signedIn.sessionToken,
  });

  assert.equal(response.success, true, JSON.stringify(response));
  assert.equal(response.data.length, 1);
  assert.deepEqual(Object.keys(response.data[0]).sort(), ["amazonReferenceID", "destinationFC", "lines", "shipmentID", "status"]);
  assert.deepEqual(Object.keys(response.data[0].lines[0]).sort(), ["dispatchedQty", "expectedQty", "productID", "remainingQty"]);
  assert.equal(response.data[0].shipmentID, "SHIP-TEST-001");
  assert.equal(response.data[0].amazonReferenceID, "FBA15MTEST01");
  assert.equal(response.data[0].lines[0].remainingQty, 5);
  assert.doesNotMatch(JSON.stringify(response.data), /CreatedBy|Notes|Email|file/i);
});

test("FBA shipment creation stores a normalized, unique Amazon reference", () => {
  const harness = createAppsScriptHarness(writeReadySheets());
  const signedIn = login(harness).data;
  const first = post(harness, {
    action: "createFbaShipment",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-create-reference-0001",
    amazonReferenceID: " fba15mnew001 ",
    destinationFC: "hyd3",
    lines: [{ productID: "TEST-P001", expectedQty: 3 }],
  });

  assert.equal(first.success, true, JSON.stringify(first));
  assert.equal(first.data.amazonReferenceID, "FBA15MNEW001");
  const created = harness.call("sheetToObjects", "FBA_Shipments")
    .find(row => row.ShipmentID === first.data.shipmentID);
  assert.equal(created.AmazonReferenceID, "FBA15MNEW001");
  assert.equal(created.DestinationFC, "HYD3");

  const duplicate = post(harness, {
    action: "createFbaShipment",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-create-reference-0002",
    amazonReferenceID: "FBA15MNEW001",
    destinationFC: "DEL4",
    lines: [{ productID: "TEST-P001", expectedQty: 1 }],
  });
  assert.equal(duplicate.success, false);
  assert.match(duplicate.error, /already linked to shipment/i);

  const legacySheets = writeReadySheets();
  const referenceColumn = legacySheets.FBA_Shipments[0].indexOf("AmazonReferenceID");
  legacySheets.FBA_Shipments = legacySheets.FBA_Shipments
    .map(row => row.filter((value, index) => index !== referenceColumn));
  const legacyHarness = createAppsScriptHarness(legacySheets);
  const originalLineCount = legacyHarness.call("sheetToObjects", "FBA_Shipment_Lines").length;
  assert.throws(() => legacyHarness.call("createFbaShipment", {
    amazonReferenceID: "FBA15MSCHEMA1",
    destinationFC: "HYD3",
    lines: [{ productID: "TEST-P001", expectedQty: 2 }],
  }, { Email: "founder@example.invalid", Role: "Founder" }), /Column not found: AmazonReferenceID/);
  assert.equal(legacyHarness.call("sheetToObjects", "FBA_Shipment_Lines").length, originalLineCount);
});

test("FBA workflow rejects Freebie stock lines and excludes preserved historical Freebie evidence from shipment progress", () => {
  const sheets = writeReadySheets();
  sheets.Products = objectsToRows([
    ...fixture.products.map(product => ({ ...product, ItemType: "Sellable" })),
    {
      ProductID: "TEST-F001",
      SKU: "TEST-FREEBIE-001",
      ProductName: "Test Freebie",
      Status: "Active",
      ReorderLevel: 0,
      ItemType: "Freebie",
    },
  ], ["ProductID", "SKU", "ProductName", "Status", "ReorderLevel", "ItemType"]);
  const appendObjectRow = (rows, object) => rows.push(rows[0].map(header => object[header] ?? ""));
  appendObjectRow(sheets.FBA_Shipment_Lines, {
    ShipmentLineID: "SHIP-TEST-001-L002",
    ShipmentID: "SHIP-TEST-001",
    ProductID: "TEST-F001",
    ExpectedQty: 40,
  });
  appendObjectRow(sheets.Movement_Headers, {
    MovementID: "MOV-LEGACY-FREEBIE-DISPATCH",
    MovementType: "FBA Dispatch",
    SourceLocationID: "MAIN_WH",
    DestinationLocationID: "FBA_TRANSIT",
    ReferenceNumber: "FBA15MTEST01",
    AmazonShipmentID: "SHIP-TEST-001",
    AmazonDestinationFC: "TEST_FC",
    Status: "Approved",
    EnteredByEmail: "founder@example.invalid",
    ApprovedByEmail: "founder@example.invalid",
  });
  appendObjectRow(sheets.Movement_Lines, {
    MovementLineID: "MOV-LEGACY-FREEBIE-DISPATCH-L001",
    MovementID: "MOV-LEGACY-FREEBIE-DISPATCH",
    ProductID: "TEST-F001",
    Quantity: 40,
  });
  appendObjectRow(sheets.Movement_Headers, {
    MovementID: "MOV-LEGACY-FREEBIE-RECEIPT",
    MovementType: "FBA Receipt",
    SourceLocationID: "FBA_TRANSIT",
    DestinationLocationID: "FBA_ACCEPTED",
    ReferenceNumber: "FBA15MTEST01",
    AmazonShipmentID: "SHIP-TEST-001",
    AmazonDestinationFC: "TEST_FC",
    Status: "Approved",
    EnteredByEmail: "founder@example.invalid",
    ApprovedByEmail: "founder@example.invalid",
  });
  appendObjectRow(sheets.Movement_Lines, {
    MovementLineID: "MOV-LEGACY-FREEBIE-RECEIPT-L001",
    MovementID: "MOV-LEGACY-FREEBIE-RECEIPT",
    ProductID: "TEST-F001",
    Quantity: 40,
  });
  appendObjectRow(sheets.Movement_Headers, {
    MovementID: "MOV-LEGACY-FREEBIE-DRAFT",
    MovementType: "FBA Receipt",
    SourceLocationID: "FBA_TRANSIT",
    DestinationLocationID: "FBA_ACCEPTED",
    ReferenceNumber: "FBA15MTEST01",
    AmazonShipmentID: "SHIP-TEST-001",
    AmazonDestinationFC: "TEST_FC",
    Status: "Draft",
    EnteredByEmail: "warehouse@example.invalid",
  });
  appendObjectRow(sheets.Movement_Lines, {
    MovementLineID: "MOV-LEGACY-FREEBIE-DRAFT-L001",
    MovementID: "MOV-LEGACY-FREEBIE-DRAFT",
    ProductID: "TEST-F001",
    Quantity: 1,
  });

  const harness = createAppsScriptHarness(sheets);
  const signedIn = login(harness).data;
  const beforeShipmentLines = harness.call("sheetToObjects", "FBA_Shipment_Lines").length;
  const rejectedPlan = post(harness, {
    action: "createFbaShipment",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-freebie-plan-reject-0001",
    amazonReferenceID: "FBA15MFREEBIE1",
    destinationFC: "HYD3",
    lines: [{ productID: "TEST-F001", expectedQty: 1 }],
  });
  assert.equal(rejectedPlan.success, false);
  assert.match(rejectedPlan.error, /separate linked Samples movement/);
  assert.equal(harness.call("sheetToObjects", "FBA_Shipment_Lines").length, beforeShipmentLines);

  const rejectedDispatch = post(harness, {
    action: "createMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-freebie-dispatch-reject-0001",
    movementType: "FBA Dispatch",
    sourceLocationID: "MAIN_WH",
    destinationLocationID: "FBA_TRANSIT",
    referenceNumber: "FBA15MTEST01",
    amazonShipmentID: "SHIP-TEST-001",
    amazonDestinationFC: "TEST_FC",
    lines: [{ productID: "TEST-F001", quantity: 1 }],
  });
  assert.equal(rejectedDispatch.success, false);
  assert.match(rejectedDispatch.error, /must never enter FBA Transit/);

  const rejectedReceipt = post(harness, {
    action: "createMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-freebie-receipt-reject-0001",
    movementType: "FBA Receipt",
    sourceLocationID: "FBA_TRANSIT",
    destinationLocationID: "FBA_ACCEPTED",
    referenceNumber: "FBA15MTEST01",
    amazonShipmentID: "SHIP-TEST-001",
    amazonDestinationFC: "TEST_FC",
    lines: [{ productID: "TEST-F001", quantity: 1 }],
  });
  assert.equal(rejectedReceipt.success, false);
  assert.match(rejectedReceipt.error, /must never enter FBA Transit or FBA Receipt/);

  const rejectedApproval = post(harness, {
    action: "approveMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-freebie-approval-reject-0001",
    movementID: "MOV-LEGACY-FREEBIE-DRAFT",
  });
  assert.equal(rejectedApproval.success, false);
  assert.match(rejectedApproval.error, /must never enter FBA Transit or FBA Receipt/);

  const shipments = post(harness, {
    action: "getFbaShipments",
    sessionToken: signedIn.sessionToken,
    includeLines: "true",
  });
  assert.equal(shipments.success, true, JSON.stringify(shipments));
  const shipment = shipments.data.find(row => row.ShipmentID === "SHIP-TEST-001");
  assert.deepEqual(shipment.lines.map(line => line.ProductID), ["TEST-P001"]);
  assert.deepEqual(shipment.excludedFreebiePlanLines.map(line => line.ProductID), ["TEST-F001"]);
  assert.equal(shipment.Closure.status, "Working");
  assert.equal(shipment.Closure.excludedFreebiePlanQty, 40);

  const dispatchOptions = post(harness, {
    action: "getFbaDispatchShipmentOptions",
    sessionToken: signedIn.sessionToken,
  });
  assert.deepEqual(dispatchOptions.data[0].lines.map(line => line.productID), ["TEST-P001"]);
  const receiptOptions = post(harness, {
    action: "getFbaReceiptShipmentOptions",
    sessionToken: signedIn.sessionToken,
  });
  assert.deepEqual(receiptOptions.data, []);
});

test("FBA Dispatch requires an open shipment, matching Amazon reference, and planned remaining quantity", () => {
  const harness = createAppsScriptHarness(writeReadySheets());
  const signedIn = login(harness).data;
  const base = {
    action: "createMovement",
    sessionToken: signedIn.sessionToken,
    movementType: "FBA Dispatch",
    sourceLocationID: "MAIN_WH",
    destinationLocationID: "FBA_TRANSIT",
    referenceNumber: "FBA15MTEST01",
    amazonShipmentID: "SHIP-TEST-001",
    amazonDestinationFC: "TEST_FC",
    lines: [{ productID: "TEST-P001", quantity: 4 }],
  };

  const missingShipment = post(harness, {
    ...base,
    requestId: "req-fba-dispatch-missing-0001",
    amazonShipmentID: "",
  });
  assert.equal(missingShipment.success, false);
  assert.match(missingShipment.error, /select an open FBA shipment/i);

  const missingReference = post(harness, {
    ...base,
    requestId: "req-fba-dispatch-reference-0001",
    referenceNumber: "",
  });
  assert.equal(missingReference.success, false);
  assert.match(missingReference.error, /Amazon Shipment ID/i);

  const mismatchedReference = post(harness, {
    ...base,
    requestId: "req-fba-dispatch-reference-0002",
    referenceNumber: "FBA15MOTHER01",
  });
  assert.equal(mismatchedReference.success, false);
  assert.match(mismatchedReference.error, /Amazon reference must match shipment/i);

  const first = post(harness, { ...base, requestId: "req-fba-dispatch-first-0001" });
  const competing = post(harness, { ...base, requestId: "req-fba-dispatch-second-0001" });
  assert.equal(first.success, true, JSON.stringify(first));
  assert.equal(competing.success, true, JSON.stringify(competing));

  const headers = harness.call("sheetToObjects", "Movement_Headers");
  const created = headers.find(row => row.MovementID === first.data.movementID);
  assert.equal(created.AmazonShipmentID, "SHIP-TEST-001");
  assert.equal(created.AmazonDestinationFC, "TEST_FC");

  const approved = post(harness, {
    action: "approveMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-dispatch-approve-0001",
    movementID: first.data.movementID,
  });
  assert.equal(approved.success, true, JSON.stringify(approved));
  assert.equal(approved.data.shipmentLifecycle.status, "In Transit");

  const rejectedCreateCommand = {
    ...base,
    requestId: "req-fba-dispatch-exhausted-0001",
  };
  const rejectedCreate = post(harness, rejectedCreateCommand);
  assert.equal(rejectedCreate.success, false);
  assert.match(rejectedCreate.error, /exceeds the selected shipment plan/);
  assert.equal(rejectedCreate.errorType, "VALIDATION");
  assert.equal(rejectedCreate.retryable, false);
  assert.equal(rejectedCreate.requestStatus, "REJECTED_VALIDATION");
  assert.equal(harness.call("listWriteRecoveryRecords").some(record => record.requestId === rejectedCreateCommand.requestId), false);

  const rejectedReplay = post(harness, rejectedCreateCommand);
  assert.equal(rejectedReplay.success, false);
  assert.equal(rejectedReplay.error, rejectedCreate.error);
  assert.equal(rejectedReplay.requestStatus, "REJECTED_VALIDATION");
  assert.doesNotMatch(rejectedReplay.error, /Recovery required/);

  const silentRelink = post(harness, {
    action: "linkMovementToShipment",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-receipt-relink-0001",
    movementID: first.data.movementID,
    shipmentID: "SHIP-TEST-001",
  });
  assert.equal(silentRelink.success, false);
  const stillLinked = harness.call("sheetToObjects", "Movement_Headers")
    .find(row => row.MovementID === first.data.movementID);
  assert.equal(stillLinked.AmazonShipmentID, "SHIP-TEST-001");

  const staleApproval = post(harness, {
    action: "approveMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-dispatch-approve-0002",
    movementID: competing.data.movementID,
  });
  assert.equal(staleApproval.success, false);
  assert.match(staleApproval.error, /exceeds the selected shipment plan/);

  const options = post(harness, {
    action: "getFbaDispatchShipmentOptions",
    sessionToken: signedIn.sessionToken,
  });
  assert.equal(options.data[0].lines[0].remainingQty, 1);
});

test("FBA Receipt requires the linked dispatch balance and revalidates partial receipts at approval", () => {
  const sheets = writeReadySheets();
  const locationHeaders = sheets.Locations[0];
  sheets.Locations.push(locationHeaders.map(header => ({
    LocationID: "AMAZON_FBA",
    LocationName: "Amazon FBA aggregate",
    Status: "Active",
  })[header] ?? ""));
  const harness = createAppsScriptHarness(sheets);
  const signedIn = login(harness).data;
  const dispatch = post(harness, {
    action: "createMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-receipt-dispatch-create-0001",
    movementType: "FBA Dispatch",
    sourceLocationID: "MAIN_WH",
    destinationLocationID: "FBA_TRANSIT",
    referenceNumber: "FBA15MTEST01",
    amazonShipmentID: "SHIP-TEST-001",
    amazonDestinationFC: "TEST_FC",
    lines: [{ productID: "TEST-P001", quantity: 4 }],
  });
  assert.equal(dispatch.success, true, JSON.stringify(dispatch));
  assert.equal(post(harness, {
    action: "approveMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-receipt-dispatch-approve-0001",
    movementID: dispatch.data.movementID,
  }).success, true);

  const initialOptions = post(harness, {
    action: "getFbaReceiptShipmentOptions",
    sessionToken: signedIn.sessionToken,
  });
  assert.equal(initialOptions.success, true, JSON.stringify(initialOptions));
  assert.equal(initialOptions.data.length, 1);
  assert.deepEqual(Object.keys(initialOptions.data[0]).sort(), ["amazonReferenceID", "destinationFC", "lines", "shipmentID", "status"]);
  assert.deepEqual(Object.keys(initialOptions.data[0].lines[0]).sort(), ["dispatchedQty", "productID", "receivedQty", "remainingQty"]);
  assert.equal(initialOptions.data[0].lines[0].dispatchedQty, 4);
  assert.equal(initialOptions.data[0].lines[0].receivedQty, 0);
  assert.equal(initialOptions.data[0].lines[0].remainingQty, 4);

  const receiptBase = {
    action: "createMovement",
    sessionToken: signedIn.sessionToken,
    movementType: "FBA Receipt",
    sourceLocationID: "FBA_TRANSIT",
    destinationLocationID: "FBA_ACCEPTED",
    referenceNumber: "FBA15MTEST01",
    amazonShipmentID: "SHIP-TEST-001",
    amazonDestinationFC: "TEST_FC",
    lines: [{ productID: "TEST-P001", quantity: 3 }],
  };
  const missingShipment = post(harness, {
    ...receiptBase,
    requestId: "req-fba-receipt-missing-0001",
    amazonShipmentID: "",
  });
  assert.equal(missingShipment.success, false);
  assert.match(missingShipment.error, /select a dispatched FBA shipment/i);

  const wrongReference = post(harness, {
    ...receiptBase,
    requestId: "req-fba-receipt-reference-0001",
    referenceNumber: "FBA15MOTHER01",
  });
  assert.equal(wrongReference.success, false);
  assert.match(wrongReference.error, /Amazon reference must match shipment/i);

  const tooMany = post(harness, {
    ...receiptBase,
    requestId: "req-fba-receipt-excess-0001",
    lines: [{ productID: "TEST-P001", quantity: 5 }],
  });
  assert.equal(tooMany.success, false);
  assert.match(tooMany.error, /dispatched-not-received balance/i);

  const first = post(harness, { ...receiptBase, requestId: "req-fba-receipt-first-0001" });
  const competing = post(harness, { ...receiptBase, requestId: "req-fba-receipt-second-0001" });
  assert.equal(first.success, true, JSON.stringify(first));
  assert.equal(competing.success, true, JSON.stringify(competing));
  const created = harness.call("sheetToObjects", "Movement_Headers")
    .find(row => row.MovementID === first.data.movementID);
  assert.equal(created.AmazonShipmentID, "SHIP-TEST-001");
  assert.equal(created.ReferenceNumber, "FBA15MTEST01");

  const approved = post(harness, {
    action: "approveMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-receipt-approve-0001",
    movementID: first.data.movementID,
  });
  assert.equal(approved.success, true, JSON.stringify(approved));
  assert.equal(approved.data.shipmentLifecycle.status, "Receiving");

  const prematureClose = post(harness, {
    action: "updateFbaShipmentStatus",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-premature-close-0001",
    shipmentID: "SHIP-TEST-001",
    status: "Received",
  });
  assert.equal(prematureClose.success, false);
  assert.match(prematureClose.error, /evidence-driven/);

  const stockAfterReceipt = post(harness, {
    action: "getStock",
    sessionToken: signedIn.sessionToken,
  });
  assert.equal(stockAfterReceipt.success, true, JSON.stringify(stockAfterReceipt));
  assert.equal(stockAfterReceipt.data.find(row => row.ProductID === "TEST-P001" && row.LocationID === "FBA_TRANSIT").Quantity, 1);
  assert.equal(stockAfterReceipt.data.some(row => row.ProductID === "TEST-P001" && row.LocationID === "FBA_ACCEPTED"), false);
  assert.equal(stockAfterReceipt.data.some(row => row.ProductID === "TEST-P001" && row.LocationID === "AMAZON_FBA"), false);

  const staleApproval = post(harness, {
    action: "approveMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-receipt-approve-0002",
    movementID: competing.data.movementID,
  });
  assert.equal(staleApproval.success, false);
  assert.match(staleApproval.error, /dispatched-not-received balance/i);

  const finalOptions = post(harness, {
    action: "getFbaReceiptShipmentOptions",
    sessionToken: signedIn.sessionToken,
  });
  assert.equal(finalOptions.data[0].lines[0].receivedQty, 3);
  assert.equal(finalOptions.data[0].lines[0].remainingQty, 1);

  const finalDispatch = post(harness, {
    action: "createMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-final-dispatch-create-0001",
    movementType: "FBA Dispatch",
    sourceLocationID: "MAIN_WH",
    destinationLocationID: "FBA_TRANSIT",
    referenceNumber: "FBA15MTEST01",
    amazonShipmentID: "SHIP-TEST-001",
    amazonDestinationFC: "TEST_FC",
    lines: [{ productID: "TEST-P001", quantity: 1 }],
  });
  assert.equal(finalDispatch.success, true, JSON.stringify(finalDispatch));
  assert.equal(post(harness, {
    action: "approveMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-final-dispatch-approve-0001",
    movementID: finalDispatch.data.movementID,
  }).success, true);

  const finalReceipt = post(harness, {
    action: "createMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-final-receipt-create-0001",
    movementType: "FBA Receipt",
    sourceLocationID: "FBA_TRANSIT",
    destinationLocationID: "FBA_ACCEPTED",
    referenceNumber: "FBA15MTEST01",
    amazonShipmentID: "SHIP-TEST-001",
    amazonDestinationFC: "TEST_FC",
    lines: [{ productID: "TEST-P001", quantity: 2 }],
  });
  assert.equal(finalReceipt.success, true, JSON.stringify(finalReceipt));
  const finalApproval = post(harness, {
    action: "approveMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-final-receipt-approve-0001",
    movementID: finalReceipt.data.movementID,
  });
  assert.equal(finalApproval.success, true, JSON.stringify(finalApproval));
  assert.equal(finalApproval.data.shipmentLifecycle.status, "Received");
  assert.equal(finalApproval.data.shipmentLifecycle.closureReady, true);
  const closedShipment = harness.call("sheetToObjects", "FBA_Shipments")
    .find(row => row.ShipmentID === "SHIP-TEST-001");
  assert.equal(closedShipment.Status, "Received");
  assert.ok(closedShipment.ClosedAt);
  const noReceiptOptions = post(harness, {
    action: "getFbaReceiptShipmentOptions",
    sessionToken: signedIn.sessionToken,
  });
  assert.equal(noReceiptOptions.data.length, 0);

  const reversedReceipt = post(harness, {
    action: "reverseMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-final-receipt-reverse-0001",
    movementID: finalReceipt.data.movementID,
    reason: "Synthetic lifecycle downgrade verification",
  });
  assert.equal(reversedReceipt.success, true, JSON.stringify(reversedReceipt));
  assert.equal(reversedReceipt.data.shipmentLifecycle.status, "Receiving");
  assert.equal(reversedReceipt.data.shipmentLifecycle.closureReady, false);
  const reopenedShipment = harness.call("sheetToObjects", "FBA_Shipments")
    .find(row => row.ShipmentID === "SHIP-TEST-001");
  assert.equal(reopenedShipment.Status, "Receiving");
  assert.equal(reopenedShipment.ClosedAt, "");
});

test("FBA Dispatch records optional manual freebies as a separate Samples draft", () => {
  const sheets = writeReadySheets();
  sheets.Products = objectsToRows([
    ...fixture.products,
    {
      ProductID: "TEST-F001",
      SKU: "TEST-FREEBIE-001",
      ProductName: "Test Wooden Comb",
      VariantName: "Manual freebie",
      Status: "Active",
      ReorderLevel: 0,
      ItemType: "Freebie",
      UnitCost: 2,
    },
  ], ["ProductID", "SKU", "ProductName", "VariantName", "Status", "ReorderLevel", "ItemType", "UnitCost"]);
  const appendObjectRow = (rows, object) => rows.push(rows[0].map(header => object[header] ?? ""));
  appendObjectRow(sheets.Movement_Headers, {
    MovementID: "MOV-FREEBIE-OPENING",
    MovementDateTime: "2026-11-13 09:00:00",
    MovementType: "Stock In",
    SourceLocationID: "SUPPLIER",
    DestinationLocationID: "MAIN_WH",
    Status: "Approved",
    EnteredByEmail: "founder@example.invalid",
    ApprovedByEmail: "founder@example.invalid",
  });
  appendObjectRow(sheets.Movement_Lines, {
    MovementLineID: "MOV-FREEBIE-OPENING-L001",
    MovementID: "MOV-FREEBIE-OPENING",
    ProductID: "TEST-F001",
    Quantity: 10,
  });

  const harness = createAppsScriptHarness(sheets);
  const signedIn = login(harness).data;
  const request = {
    action: "createMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-freebie-create-0001",
    movementType: "FBA Dispatch",
    sourceLocationID: "MAIN_WH",
    destinationLocationID: "FBA_TRANSIT",
    referenceNumber: "FBA15MTEST01",
    amazonShipmentID: "SHIP-TEST-001",
    amazonDestinationFC: "TEST_FC",
    lines: [{ productID: "TEST-P001", quantity: 4 }],
    freebieLines: [{ productID: "TEST-F001", quantity: 2 }],
  };

  const duplicateFreebie = post(harness, {
    ...request,
    requestId: "req-fba-freebie-duplicate-0001",
    freebieLines: [
      { productID: "TEST-F001", quantity: 1 },
      { productID: "TEST-F001", quantity: 1 },
    ],
  });
  assert.equal(duplicateFreebie.success, false);
  assert.match(duplicateFreebie.error, /duplicated/);

  const created = post(harness, request);
  assert.equal(created.success, true, JSON.stringify(created));
  assert.ok(created.data.freebieMovementID);
  assert.notEqual(created.data.freebieMovementID, created.data.movementID);

  const headers = harness.call("sheetToObjects", "Movement_Headers");
  const dispatch = headers.find(row => row.MovementID === created.data.movementID);
  const freebie = headers.find(row => row.MovementID === created.data.freebieMovementID);
  assert.equal(dispatch.MovementType, "FBA Dispatch");
  assert.equal(dispatch.DestinationLocationID, "FBA_TRANSIT");
  assert.equal(freebie.MovementType, "Samples");
  assert.equal(freebie.SourceLocationID, "MAIN_WH");
  assert.equal(freebie.DestinationLocationID, "SAMPLES");
  assert.equal(freebie.ReferenceType, "FBA Freebie");
  assert.equal(freebie.AmazonShipmentID, "SHIP-TEST-001");
  assert.match(freebie.Notes, new RegExp("Linked FBA Dispatch: " + created.data.movementID));

  const lines = harness.call("sheetToObjects", "Movement_Lines");
  assert.deepEqual(
    lines.filter(line => line.MovementID === created.data.freebieMovementID).map(line => [line.ProductID, line.Quantity]),
    [["TEST-F001", 2]]
  );
  assert.equal(
    lines.some(line => line.MovementID === created.data.movementID && line.ProductID === "TEST-F001"),
    false
  );

  const premature = post(harness, {
    action: "approveMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-freebie-premature-0001",
    movementID: created.data.freebieMovementID,
  });
  assert.equal(premature.success, false);
  assert.match(premature.error, /Approve the linked FBA Dispatch/);

  const approvedDispatch = post(harness, {
    action: "approveMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-freebie-dispatch-approve-0001",
    movementID: created.data.movementID,
  });
  assert.equal(approvedDispatch.success, true, JSON.stringify(approvedDispatch));
  const approvedFreebie = post(harness, {
    action: "approveMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-freebie-samples-approve-0001",
    movementID: created.data.freebieMovementID,
  });
  assert.equal(approvedFreebie.success, true, JSON.stringify(approvedFreebie));

  const stock = post(harness, { action: "getStock", sessionToken: signedIn.sessionToken });
  assert.equal(stock.success, true);
  assert.equal(stock.data.find(row => row.ProductID === "TEST-P001" && row.LocationID === "FBA_TRANSIT").Quantity, 4);
  assert.equal(stock.data.find(row => row.ProductID === "TEST-F001" && row.LocationID === "MAIN_WH").Quantity, 8);
  assert.equal(stock.data.some(row => row.ProductID === "TEST-F001" && row.LocationID === "FBA_TRANSIT"), false);

  const retry = post(harness, request);
  assert.equal(retry.success, true);
  assert.equal(retry.data.movementID, created.data.movementID);
  assert.equal(retry.data.freebieMovementID, created.data.freebieMovementID);
  assert.equal(
    harness.call("sheetToObjects", "Movement_Headers").filter(row =>
      row.MovementID === created.data.movementID || row.MovementID === created.data.freebieMovementID
    ).length,
    2
  );
});

test("manual FBA freebie input rejects sellable, duplicate, and unrelated movement lines", () => {
  const sheets = writeReadySheets();
  sheets.Products = objectsToRows(fixture.products.map(product => ({ ...product, ItemType: "Sellable" })), [
    "ProductID", "SKU", "ProductName", "Status", "ReorderLevel", "ItemType",
  ]);
  const harness = createAppsScriptHarness(sheets);
  const signedIn = login(harness).data;
  const base = {
    action: "createMovement",
    sessionToken: signedIn.sessionToken,
    movementType: "FBA Dispatch",
    sourceLocationID: "MAIN_WH",
    destinationLocationID: "FBA_TRANSIT",
    referenceNumber: "FBA15MTEST01",
    amazonShipmentID: "SHIP-TEST-001",
    amazonDestinationFC: "TEST_FC",
    lines: [{ productID: "TEST-P001", quantity: 1 }],
  };
  const sellable = post(harness, {
    ...base,
    requestId: "req-fba-freebie-invalid-0001",
    freebieLines: [{ productID: "TEST-P001", quantity: 1 }],
  });
  assert.equal(sellable.success, false);
  assert.match(sellable.error, /not an active Freebie/);

  const unrelated = post(harness, {
    action: "createMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-freebie-invalid-0002",
    movementType: "Samples",
    sourceLocationID: "MAIN_WH",
    destinationLocationID: "SAMPLES",
    lines: [{ productID: "TEST-P001", quantity: 1 }],
    freebieLines: [{ productID: "TEST-P001", quantity: 1 }],
  });
  assert.equal(unrelated.success, false);
  assert.match(unrelated.error, /allowed only with an FBA Dispatch/);
});

test("FBA report import saves evidence for review without changing stock", () => {
  const sheets = writeReadySheets();
  const checkerPin = [1, 3, 5, 7].join("");
  const checkerSalt = "synthetic-checker-salt";
  const checker = {
    StaffID: "STF-CHECKER",
    Email: "checker@example.invalid",
    Name: "Test Checker",
    FullName: "Test Checker",
    Role: "Manager",
    Status: "Active",
  };
  sheets.Staff = objectsToRows([...fixture.staff, checker]);
  sheets.App_Logins = objectsToRows([
    ...fixture.staff.map(staff => ({ ...staff, PINHash: testPinHash(), PINSalt: TEST_SALT })),
    { ...checker, PINHash: testPinHash(checkerPin, checkerSalt), PINSalt: checkerSalt },
  ]);
  sheets.Stock_Counts = objectsToRows([], [
    "CountID", "CountDateTime", "LocationID", "ProductID", "SystemQty",
    "PhysicalQty", "Difference", "CountedByEmail", "ApprovedByEmail",
    "Status", "Reason", "AdjustmentMovementID", "Notes",
  ]);
  sheets.FBA_Ledger_Snapshots = objectsToRows([], [
    "SnapshotID", "ReportDate", "ProductID", "FC", "Qty", "Sold",
    "UploadedByEmail", "UploadedAt",
  ]);
  const harness = createAppsScriptHarness(sheets);
  const signedIn = login(harness).data;
  const movementRowsBefore = harness.spreadsheet.getSheetByName("Movement_Headers").values.length;
  const payload = {
    action: "createFbaReconciliation",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-report-0001",
    reportDate: "2026-10-27",
    fileText: "date,asin,disposition,ending warehouse balance\n2026-10-27,TEST-ASIN,SELLABLE,3",
    fileName: "synthetic-fba-report.csv",
    fileMime: "text/csv",
    items: [{ productID: "TEST-P001", ledgerQty: 3 }],
    fcSnapshot: [{ productID: "TEST-P001", fc: "TEST_FC", qty: 3, sold: 1 }],
  };

  const imported = post(harness, payload);
  assert.equal(imported.success, true, JSON.stringify(imported));
  assert.equal(imported.data.pendingReviewCount, 1);
  assert.equal(imported.data.snapshotSaved, 1);
  assert.equal(harness.spreadsheet.getSheetByName("Movement_Headers").values.length, movementRowsBefore);

  const counts = harness.call("sheetToObjects", "Stock_Counts");
  assert.equal(counts.length, 1);
  assert.equal(counts[0].Status, "Pending");
  assert.equal(counts[0].Reason, "FBA Report Variance Review");
  assert.equal(counts[0].AdjustmentMovementID, "");

  const classified = post(harness, {
    action: "reviewFbaVariance",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-report-review-0001",
    countID: counts[0].CountID,
    classification: "receipt",
    reviewNote: "Matched to synthetic shipment evidence.",
  });
  assert.equal(classified.success, true, JSON.stringify(classified));
  assert.equal(classified.data.classification, "receipt");
  const reviewedCount = harness.call("sheetToObjects", "Stock_Counts")[0];
  assert.equal(reviewedCount.Status, "Pending");
  assert.match(reviewedCount.Notes, /FBA_REVIEW:/);
  assert.match(reviewedCount.Notes, /"classification":"receipt"/);
  assert.equal(harness.spreadsheet.getSheetByName("Movement_Headers").values.length, movementRowsBefore);

  const makerCannotResolve = post(harness, {
    action: "resolveFbaVariance",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-report-resolve-maker-0001",
    countID: counts[0].CountID,
    resolution: "evidence_confirmed",
    evidenceReference: "SHIP-TEST-001 / synthetic report",
    resolutionNote: "Matched the classified evidence.",
    reviewedAt: classified.data.reviewedAt,
    reviewClassification: "receipt",
    reviewNote: "Matched to synthetic shipment evidence.",
  });
  assert.equal(makerCannotResolve.success, false);
  assert.match(makerCannotResolve.error, /Maker-checker required/i);

  const checkerSession = login(harness, checkerPin, checker.Email).data;
  const staleResolution = post(harness, {
    action: "resolveFbaVariance",
    sessionToken: checkerSession.sessionToken,
    requestId: "req-fba-report-resolve-stale-0001",
    countID: counts[0].CountID,
    resolution: "evidence_confirmed",
    evidenceReference: "SHIP-TEST-001 / synthetic report",
    resolutionNote: "Second reviewer matched the classified evidence.",
    reviewedAt: "stale-review-time",
    reviewClassification: "receipt",
    reviewNote: "Matched to synthetic shipment evidence.",
  });
  assert.equal(staleResolution.success, false);
  assert.match(staleResolution.error, /review changed/i);

  const resolved = post(harness, {
    action: "resolveFbaVariance",
    sessionToken: checkerSession.sessionToken,
    requestId: "req-fba-report-resolve-checker-0001",
    countID: counts[0].CountID,
    resolution: "evidence_confirmed",
    evidenceReference: "SHIP-TEST-001 / synthetic report",
    resolutionNote: "Second reviewer matched the classified evidence.",
    reviewedAt: classified.data.reviewedAt,
    reviewClassification: "receipt",
    reviewNote: "Matched to synthetic shipment evidence.",
  });
  assert.equal(resolved.success, true, JSON.stringify(resolved));
  assert.equal(resolved.data.status, "Resolved");
  assert.equal(resolved.data.stockChanged, false);

  const resolvedCount = harness.call("sheetToObjects", "Stock_Counts")[0];
  assert.equal(resolvedCount.Status, "Resolved");
  assert.equal(resolvedCount.ApprovedByEmail, checker.Email);
  assert.equal(resolvedCount.AdjustmentMovementID, "");
  assert.match(resolvedCount.Notes, /FBA_RESOLUTION:/);
  assert.match(resolvedCount.Notes, /"stockChanged":false/);
  assert.equal(harness.spreadsheet.getSheetByName("Movement_Headers").values.length, movementRowsBefore);

  const retry = post(harness, {
    action: "resolveFbaVariance",
    sessionToken: checkerSession.sessionToken,
    requestId: "req-fba-report-resolve-checker-0001",
    countID: counts[0].CountID,
    resolution: "evidence_confirmed",
    evidenceReference: "SHIP-TEST-001 / synthetic report",
    resolutionNote: "Second reviewer matched the classified evidence.",
    reviewedAt: classified.data.reviewedAt,
    reviewClassification: "receipt",
    reviewNote: "Matched to synthetic shipment evidence.",
  });
  assert.equal(retry.success, true, JSON.stringify(retry));
  assert.equal((harness.call("sheetToObjects", "Stock_Counts")[0].Notes.match(/FBA_RESOLUTION:/g) || []).length, 1);

  const unsafeEdit = post(harness, {
    action: "editStockCount",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-report-edit-0001",
    countID: counts[0].CountID,
    physicalQty: 4,
  });
  assert.equal(unsafeEdit.success, false);
  assert.match(unsafeEdit.error, /Review FBA Variance/i);

  const unsafeReject = post(harness, {
    action: "rejectStockCount",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-report-reject-0001",
    countID: counts[0].CountID,
  });
  assert.equal(unsafeReject.success, false);
  assert.match(unsafeReject.error, /Review FBA Variance/i);

  const unsafeApproval = post(harness, {
    action: "approveStockCount",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-report-approve-0001",
    countID: counts[0].CountID,
  });
  assert.equal(unsafeApproval.success, false);
  assert.match(unsafeApproval.error, /cannot be approved as a normal stock count|Only a Pending count can be approved/i);

  const duplicate = post(harness, { ...payload, requestId: "req-fba-report-0002" });
  assert.equal(duplicate.success, false);
  assert.match(duplicate.error, /already imported/i);

  harness.call("appendRow", "Stock_Counts", {
    CountID: "CNT-FBA-UNEXPLAINED",
    CountDateTime: "2026-10-27 12:00:00",
    LocationID: "AMAZON_FBA",
    ProductID: "TEST-P001",
    SystemQty: 3,
    PhysicalQty: 4,
    Difference: 1,
    CountedByEmail: signedIn.user.email,
    ApprovedByEmail: "",
    Status: "Pending",
    Reason: "FBA Report Variance Review",
    AdjustmentMovementID: "",
    Notes: "FBA report 2026-10-28 | import:synthetic-unexplained",
  });
  const unexplained = post(harness, {
    action: "reviewFbaVariance",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-report-review-unexplained-0001",
    countID: "CNT-FBA-UNEXPLAINED",
    classification: "unexplained",
    reviewNote: "No supporting evidence is available yet.",
  });
  assert.equal(unexplained.success, true, JSON.stringify(unexplained));
  const unresolved = post(harness, {
    action: "resolveFbaVariance",
    sessionToken: checkerSession.sessionToken,
    requestId: "req-fba-report-resolve-unexplained-0001",
    countID: "CNT-FBA-UNEXPLAINED",
    resolution: "evidence_confirmed",
    evidenceReference: "No valid evidence",
    resolutionNote: "Attempted checker closure.",
    reviewedAt: unexplained.data.reviewedAt,
    reviewClassification: "unexplained",
    reviewNote: "No supporting evidence is available yet.",
  });
  assert.equal(unresolved.success, false);
  assert.match(unresolved.error, /Cannot resolve unexplained FBA evidence/i);
});

test("corrected same-date FBA report supersedes only unresolved evidence and keeps one active snapshot", () => {
  const sheets = writeReadySheets();
  sheets.Stock_Counts = objectsToRows([], [
    "CountID", "CountDateTime", "LocationID", "ProductID", "SystemQty",
    "PhysicalQty", "Difference", "CountedByEmail", "ApprovedByEmail",
    "Status", "Reason", "AdjustmentMovementID", "Notes",
  ]);
  sheets.FBA_Ledger_Snapshots = objectsToRows([], [
    "SnapshotID", "ReportDate", "ProductID", "FC", "Qty", "Sold",
    "UploadedByEmail", "UploadedAt",
  ]);
  const harness = createAppsScriptHarness(sheets);
  const signedIn = login(harness).data;
  const stockBefore = JSON.stringify(harness.call("getStock", {}));
  const movementRowsBefore = harness.spreadsheet.getSheetByName("Movement_Headers").values.length;

  const firstPayload = {
    action: "createFbaReconciliation",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-same-date-first-0001",
    reportDate: "2026-11-18",
    fileText: "date,asin,disposition,ending warehouse balance\n2026-11-18,TEST-ASIN,SELLABLE,3",
    fileName: "first.csv",
    fileMime: "text/csv",
    items: [{ productID: "TEST-P001", ledgerQty: 3 }],
    fcSnapshot: [{ productID: "TEST-P001", fc: "TEST_FC", qty: 3, sold: 1 }],
  };
  const first = post(harness, firstPayload);
  assert.equal(first.success, true, JSON.stringify(first));
  assert.equal(first.data.stockChanged, false);
  assert.equal(first.data.fileChecksum.length, 43);

  const correctedPayload = {
    ...firstPayload,
    requestId: "req-fba-same-date-second-0001",
    fileText: "date,asin,disposition,ending warehouse balance\n2026-11-18,TEST-ASIN,SELLABLE,5",
    fileName: "corrected.csv",
    items: [{ productID: "TEST-P001", ledgerQty: 5 }],
    fcSnapshot: [{ productID: "TEST-P001", fc: "TEST_FC", qty: 5, sold: 2 }],
  };

  const unconfirmed = post(harness, correctedPayload);
  assert.equal(unconfirmed.success, false);
  assert.match(unconfirmed.error, /explicitly confirm replacement/i);

  const corrected = post(harness, {
    ...correctedPayload,
    requestId: "req-fba-same-date-second-0002",
    supersedeImportKey: first.data.importKey,
  });
  assert.equal(corrected.success, true, JSON.stringify(corrected));
  assert.equal(corrected.data.supersededReviewCount, 1);
  assert.equal(corrected.data.supersededImportKey, first.data.importKey);
  assert.equal(corrected.data.stockChanged, false);

  const counts = harness.call("sheetToObjects", "Stock_Counts");
  assert.equal(counts.length, 2);
  assert.equal(counts[0].Status, "Superseded");
  assert.equal(counts[0].AdjustmentMovementID, "");
  assert.match(counts[0].Notes, /FBA_RESOLUTION:/);
  assert.match(counts[0].Notes, new RegExp(corrected.data.importKey));
  assert.equal(counts[1].Status, "Pending");
  assert.equal(counts[1].PhysicalQty, 5);
  assert.match(counts[1].Notes, /checksum:/);

  const rawSnapshots = harness.call("sheetToObjects", "FBA_Ledger_Snapshots");
  assert.equal(rawSnapshots.length, 2, "both same-date uploads remain preserved");
  const activeSnapshots = harness.call("getFbaLedgerSnapshots", {});
  assert.equal(activeSnapshots.length, 1);
  assert.equal(activeSnapshots[0].Qty, 5);
  assert.equal(activeSnapshots[0].ImportKey, corrected.data.importKey);
  assert.equal(activeSnapshots[0].FileChecksum, corrected.data.fileChecksum);
  assert.equal(activeSnapshots[0].IsActive, true);

  const duplicate = post(harness, {
    ...correctedPayload,
    requestId: "req-fba-same-date-duplicate-0001",
    supersedeImportKey: corrected.data.importKey,
  });
  assert.equal(duplicate.success, false);
  assert.match(duplicate.error, /exact report file was already imported/i);

  assert.equal(JSON.stringify(harness.call("getStock", {})), stockBefore);
  assert.equal(harness.spreadsheet.getSheetByName("Movement_Headers").values.length, movementRowsBefore);
});

test("FBA report import ignores Avee rows even if a submitted product mapping exists", () => {
  const sheets = writeReadySheets();
  sheets.Products = objectsToRows([
    ...fixture.products.map(product => product.ProductID === "TEST-P001"
      ? { ...product, AmazonASIN: "TEST-ASIN", FNSKU: "TEST-FNSKU" }
      : product),
    {
      ProductID: "AVEE-P001",
      SKU: "AVEE-SKU-001",
      ProductName: "Avee Kids Shampoo",
      AmazonASIN: "AVEE-ASIN-001",
      FNSKU: "AVEE-FNSKU-001",
      Status: "Inactive",
    },
  ]);
  sheets.Stock_Counts = objectsToRows([], [
    "CountID", "CountDateTime", "LocationID", "ProductID", "SystemQty",
    "PhysicalQty", "Difference", "CountedByEmail", "ApprovedByEmail",
    "Status", "Reason", "AdjustmentMovementID", "Notes",
  ]);
  sheets.FBA_Ledger_Snapshots = objectsToRows([], [
    "SnapshotID", "ReportDate", "ProductID", "FC", "Qty", "Sold",
    "UploadedByEmail", "UploadedAt",
  ]);
  const harness = createAppsScriptHarness(sheets);
  const signedIn = login(harness).data;
  const imported = post(harness, {
    action: "createFbaReconciliation",
    sessionToken: signedIn.sessionToken,
    requestId: "req-fba-report-avee-0001",
    reportDate: "2026-11-14",
    fileText: [
      "date,asin,fnsku,title,disposition,ending warehouse balance,location",
      "2026-11-14,TEST-ASIN,TEST-FNSKU,Syoat Test Product,SELLABLE,3,TEST_FC",
      "2026-11-14,AVEE-ASIN-001,AVEE-FNSKU-001,Avee Kids Shampoo,SELLABLE,40,TEST_FC",
    ].join("\n"),
    fileName: "synthetic-fba-report-with-avee.csv",
    fileMime: "text/csv",
    items: [
      { productID: "TEST-P001", ledgerQty: 3 },
      { productID: "AVEE-P001", ledgerQty: 40 },
    ],
    fcSnapshot: [
      { productID: "TEST-P001", fc: "TEST_FC", qty: 3, sold: 1 },
      { productID: "AVEE-P001", fc: "TEST_FC", qty: 40, sold: 0 },
    ],
  });

  assert.equal(imported.success, true, JSON.stringify(imported));
  assert.equal(imported.data.ignoredAveeRows, 1);
  assert.deepEqual(harness.call("sheetToObjects", "Stock_Counts").map(row => row.ProductID), ["TEST-P001"]);
  assert.deepEqual(harness.call("sheetToObjects", "FBA_Ledger_Snapshots").map(row => row.ProductID), ["TEST-P001"]);
});

test("FBA upload frontend excludes Avee before Syoat ASIN mapping", () => {
  const source = readProjectFile("syoat-app.js");
  assert.match(source, /function isAveeFbaRow/);
  assert.match(source, /if \(isAveeFbaRow\(a, fnsku, title, brand\)\) \{ ignoredAveeByAsin\[a\] = true; continue; \}/);
  assert.match(source, /Avee is excluded from Syoat and nothing was imported/);
  assert.match(source, /not included in Syoat counts, FC stock or analytics/);
});

test("FBA upload frontend confirms same-date snapshot supersession", () => {
  const source = readProjectFile("syoat-app.js");
  assert.match(source, /supersedeImportKey: sameDateImport \? sameDateImport\.importKey : ""/);
  assert.match(source, /Replace the active " \+ reportDate \+ " snapshot/);
  assert.match(source, /window\.confirm/);
  assert.match(source, /stock will not change/);
  assert.match(source, /supersededReviewCount/);
});

test("retrying a completed request returns its result without another business event", () => {
  const harness = createAppsScriptHarness(writeReadySheets());
  const signedIn = login(harness).data;
  const command = {
    action: "createMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-replay-0001",
    movementType: "Stock In",
    sourceLocationID: "SUPPLIER",
    destinationLocationID: "MAIN_WH",
    lines: [{ productID: "TEST-P001", quantity: 2 }],
  };
  const first = post(harness, command);
  const replay = post(harness, command);
  assert.equal(first.success, true);
  assert.equal(replay.success, true);
  assert.equal(replay.data.movementID, first.data.movementID);
  assert.equal(replay.data.idempotentReplay, true);
  const headers = harness.spreadsheet.getSheetByName("Movement_Headers").values;
  assert.equal(headers.filter(row => row[0] === first.data.movementID).length, 1);

  const changedPayload = post(harness, { ...command, lines: [{ productID: "TEST-P001", quantity: 9 }] });
  assert.equal(changedPayload.success, false);
  assert.match(changedPayload.error, /Request ID collision/);
});

test("movement approval revalidates latest stock while holding the write lock", () => {
  const sheets = writeReadySheets();
  const baseHeader = fixture.movements[0].header;
  sheets.Movement_Headers = objectsToRows([
    baseHeader,
    { ...baseHeader, MovementID: "MOV-TEST-002", MovementType: "Website – WH Ship", SourceLocationID: "MAIN_WH", DestinationLocationID: "CUSTOMER", Status: "Draft", EnteredByEmail: "founder@example.invalid", ApprovedByEmail: "", ApprovedAt: "" },
    { ...baseHeader, MovementID: "MOV-TEST-003", MovementType: "Website – WH Ship", SourceLocationID: "MAIN_WH", DestinationLocationID: "CUSTOMER", Status: "Draft", EnteredByEmail: "founder@example.invalid", ApprovedByEmail: "", ApprovedAt: "" },
  ]);
  sheets.Movement_Lines = objectsToRows([
    ...fixture.movements.flatMap(movement => movement.lines),
    { MovementLineID: "MOV-TEST-002-L001", MovementID: "MOV-TEST-002", ProductID: "TEST-P001", Quantity: 15 },
    { MovementLineID: "MOV-TEST-003-L001", MovementID: "MOV-TEST-003", ProductID: "TEST-P001", Quantity: 15 },
  ]);
  const harness = createAppsScriptHarness(sheets);
  const signedIn = login(harness).data;

  const first = post(harness, { action: "approveMovement", sessionToken: signedIn.sessionToken, requestId: "req-approve-0001", movementID: "MOV-TEST-002" });
  const second = post(harness, { action: "approveMovement", sessionToken: signedIn.sessionToken, requestId: "req-approve-0002", movementID: "MOV-TEST-003" });
  assert.equal(first.success, true, JSON.stringify(first));
  assert.equal(second.success, false);
  assert.match(second.error, /negative stock/);
  const rows = harness.call("sheetToObjects", "Movement_Headers");
  assert.equal(rows.find(row => row.MovementID === "MOV-TEST-003").Status, "Draft");
});

test("stock count approval rejects a stale calculated balance", () => {
  const sheets = writeReadySheets();
  sheets.Stock_Counts = objectsToRows([{
    CountID: "CNT-TEST-001",
    CountDateTime: "2026-08-19 09:00:00",
    LocationID: "MAIN_WH",
    ProductID: "TEST-P001",
    SystemQty: 10,
    PhysicalQty: 12,
    Difference: 2,
    CountedByEmail: "founder@example.invalid",
    ApprovedByEmail: "",
    Status: "Pending",
    Reason: "Test",
    AdjustmentMovementID: "",
    Notes: "",
  }]);
  const harness = createAppsScriptHarness(sheets);
  const signedIn = login(harness).data;
  const response = post(harness, {
    action: "approveStockCount",
    sessionToken: signedIn.sessionToken,
    requestId: "req-count-0001",
    countID: "CNT-TEST-001",
  });
  assert.equal(response.success, false);
  assert.match(response.error, /Stock changed after this count/);
  const counts = harness.call("sheetToObjects", "Stock_Counts");
  assert.equal(counts[0].Status, "Pending");
});

test("partial aggregate failure is hidden and recorded for manual recovery", () => {
  const harness = createAppsScriptHarness(writeReadySheets());
  const signedIn = login(harness).data;
  const lineSheet = harness.spreadsheet.getSheetByName("Movement_Lines");
  lineSheet.failAppendAfter(1, "simulated second-line failure");
  const command = {
    action: "createMovement",
    sessionToken: signedIn.sessionToken,
    requestId: "req-partial-0001",
    movementType: "Stock In",
    sourceLocationID: "SUPPLIER",
    destinationLocationID: "MAIN_WH",
    lines: [
      { productID: "TEST-P001", quantity: 1 },
      { productID: "TEST-C001", quantity: 1 },
    ],
  };
  const failed = post(harness, command);
  assert.equal(failed.success, false);
  assert.equal(failed.error, "The request could not be completed safely.");
  assert.ok(failed.errorId.startsWith("ERR-"));
  const headers = harness.call("sheetToObjects", "Movement_Headers");
  assert.equal(headers.some(row => row.MovementID === "MOV-002"), false);
  const recovery = JSON.parse(JSON.stringify(harness.call("listWriteRecoveryRecords")));
  const record = recovery.find(item => item.requestId === command.requestId);
  assert.equal(record.status, "FAILED_REVIEW_REQUIRED");
  assert.equal(record.checkpoints.some(checkpoint => checkpoint.recordType === "MOV" && checkpoint.recordId === "MOV-002"), true);

  const retry = post(harness, command);
  assert.equal(retry.success, false);
  assert.match(retry.error, /Recovery required/);
  assert.equal(retry.errorType, "RECOVERY");
  assert.equal(retry.requestStatus, "FAILED_REVIEW_REQUIRED");
});

test("frontend stops API replays for validation responses and unchanged rejected movement forms", () => {
  const source = readProjectFile("syoat-app.js");
  assert.match(source, /apiError\.isApiError = true/);
  assert.match(source, /if \(e && e\.isApiError\)/);
  assert.match(source, /lastRejectedSubmissionRef/);
  assert.match(source, /Change the movement details before submitting again/);
  assert.match(source, /clientPayloadSignature\(movPayload\)/);
});

test("FBA movement lines retain only products from the selected shipment", () => {
  const source = readProjectFile("syoat-app.js");
  assert.match(source, /const nextProduct = selectableMovementProducts\.find/);
  assert.match(source, /!currentLines\.some\(line => line\.pid === product\.ProductID\)/);
  assert.match(source, /lines\.some\(line => !selectedFbaProductIDs\.has\(line\.pid\)\)/);
  assert.match(source, /A product line no longer matches the selected FBA shipment/);
});

test("PIN migration hashes unique plaintext PINs and clears the readable cells", () => {
  const sheets = fixtureSheets();
  sheets.App_Logins = objectsToRows([
    { ...fixture.staff[0], PIN: TEST_PIN },
    { ...fixture.staff[1], PIN: [1, 3, 5, 7].join("") },
  ]);
  const harness = createAppsScriptHarness(sheets);
  const result = harness.call("migratePinsToHashes");
  assert.equal(result.migrated, 2);

  const values = harness.spreadsheet.getSheetByName("App_Logins").getDataRange().getValues();
  const headers = values[0];
  const pinColumn = headers.indexOf("PIN");
  const hashColumn = headers.indexOf("PINHash");
  const saltColumn = headers.indexOf("PINSalt");
  for (const row of values.slice(1)) {
    assert.equal(row[pinColumn], "");
    assert.ok(row[hashColumn]);
    assert.ok(row[saltColumn]);
  }
});

test("PIN migration refuses duplicate active PINs before clearing them", () => {
  const sheets = fixtureSheets();
  sheets.App_Logins = objectsToRows([
    { ...fixture.staff[0], PIN: TEST_PIN },
    { ...fixture.staff[1], PIN: TEST_PIN },
  ]);
  const harness = createAppsScriptHarness(sheets);
  assert.throws(() => harness.call("migratePinsToHashes"), /Duplicate active PINs/);
});
