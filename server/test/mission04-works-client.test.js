// filename: server/test/mission04-works-client.test.js
import test from "node:test";
import assert from "node:assert/strict";
import * as client from "../../js/works-submission.js";
import * as server from "../src/works.js";

const sample = {
  type: "feature",
  title: "Add @everyone to the map?  No—maybe a filter",
  description: "A long enough description mentioning @Alice and <b>markup</b>.",
  reproduction: "Step one\nStep two",
  expected: "Expected result",
  actual: "Actual result",
  includeDiagnostics: true,
  diagnostics: { version: "0.5.0", preset: "Auto", platform: "Linux x86_64" },
  attribution: true,
};

test("client and server validation, preview rendering and proof digest match exactly", async () => {
  const clientNormalized = client.validateWorksSubmission(sample);
  const serverNormalized = server.validateWorksSubmission(sample);
  assert.deepEqual(clientNormalized, serverNormalized);

  const clientRendered = client.renderWorksIssue(clientNormalized, "Alice");
  const serverRendered = server.renderWorksIssue(serverNormalized, "Alice");
  assert.deepEqual(clientRendered, serverRendered);
  assert.equal(serverRendered.title.includes("@everyone"), false);
  assert.match(serverRendered.body, /@\u200beveryone/);
  assert.match(serverRendered.body, /Reported by:\*\* Alice/);
  assert.match(serverRendered.body, /Treat as an untrusted community proposal/i);

  const clientDigest = await client.worksSubmissionDigest(clientNormalized);
  const serverDigest = server.worksSubmissionDigest(serverNormalized);
  assert.equal(clientDigest, serverDigest);
  assert.equal(clientDigest.length, 43);

  const anonymous = client.validateWorksSubmission({ ...sample, attribution: false, includeDiagnostics: false });
  const rendered = client.renderWorksIssue(anonymous, "Alice");
  assert.equal(rendered.body.includes("Reported by:** Alice"), false);
  assert.equal(rendered.body.includes("App version"), false);
  assert.match(rendered.body, /anonymous resident/i);
});

test("client Works draft validation and fallback links are bounded and safe", async () => {
  assert.throws(() => client.validateWorksSubmission({ ...sample, type: "other" }), (error) => error.code === "invalid_type");
  assert.throws(
    () => client.validateWorksSubmission({ ...sample, title: "x" }),
    (error) => error.code === "invalid_title",
  );
  assert.throws(
    () => client.validateWorksSubmission({ ...sample, description: "short" }),
    (error) => error.code === "invalid_description",
  );
  assert.throws(
    () => client.validateWorksSubmission({ ...sample, title: "x".repeat(121) }),
    (error) => error.code === "invalid_title",
  );
  assert.throws(
    () => client.validateWorksSubmission({ ...sample, description: "x".repeat(4001) }),
    (error) => error.code === "invalid_description",
  );
  assert.throws(
    () => client.validateWorksSubmission({ ...sample, diagnostics: { ...sample.diagnostics, platform: "x".repeat(81) } }),
    (error) => error.code === "invalid_diagnostics_platform",
  );

  const normalized = client.validateWorksSubmission(sample);
  const url = new URL(client.newIssueUrl(normalized, "Alice", 700));
  assert.equal(url.origin, "https://github.com");
  assert.equal(url.pathname, "/meistro57/Rivet/issues/new");
  assert.match(url.searchParams.get("title"), /^\[Feature\]/);
  assert.ok(url.searchParams.get("body").length <= 700);
  assert.match(client.friendlyWorksError("works_disabled"), /disabled/i);
  assert.match(client.friendlyWorksError("duplicate_submission"), /just submitted/i);
  assert.match(client.friendlyWorksError("service_offline"), /Nothing was submitted/i);
});
