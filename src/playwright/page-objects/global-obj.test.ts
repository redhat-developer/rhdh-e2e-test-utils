import assert from "node:assert";
import { describe, it } from "node:test";
import { UI_HELPER_ELEMENTS, WAIT_OBJECTS } from "./global-obj.js";

describe("WAIT_OBJECTS", () => {
  it("uses role-based progressbar wait", () => {
    assert.equal(WAIT_OBJECTS.progressBar, '[role="progressbar"]');
  });

  it("waits for presentational spinners without MUI/BUI prefixes", () => {
    assert.ok(WAIT_OBJECTS.buttonSpinner);
    assert.ok(WAIT_OBJECTS.alertSpinner);
    assert.equal(WAIT_OBJECTS.buttonSpinner.includes("Mui"), false);
    assert.equal(WAIT_OBJECTS.buttonSpinner.includes("bui-"), false);
    assert.equal(WAIT_OBJECTS.alertSpinner.includes("Mui"), false);
    assert.equal(WAIT_OBJECTS.alertSpinner.includes("bui-"), false);
  });

  it("does not expose legacy MUI-named wait keys", () => {
    assert.equal(
      Object.prototype.hasOwnProperty.call(WAIT_OBJECTS, "MuiLinearProgress"),
      false,
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(WAIT_OBJECTS, "MuiCircularProgress"),
      false,
    );
  });
});

describe("UI_HELPER_ELEMENTS", () => {
  it("keeps only structural table row helper", () => {
    assert.equal(
      UI_HELPER_ELEMENTS.rowByText("Developer-hub"),
      'tr:has(:text-is("Developer-hub"))',
    );
  });

  it("does not expose unused MUI class selectors", () => {
    assert.equal(
      Object.keys(UI_HELPER_ELEMENTS).some((k) => k.startsWith("Mui")),
      false,
    );
  });
});
