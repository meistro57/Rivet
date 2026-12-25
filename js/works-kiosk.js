// filename: js/works-kiosk.js
// Rivet Works storefront kiosk: browse open issues and compose, preview and
// explicitly submit a report. Disabled/unavailable integrations fall back to
// a clearly labelled GitHub draft link and never claim an issue was created.

import { el } from "./dom.js";
import { randomNonce, listWorksIssues, submitWorksIssue } from "./discord-auth.js";
import {
  WORKS_LIMITS,
  WORKS_REPOSITORY,
  WORKS_TYPES,
  WorksDraftError,
  friendlyWorksError,
  newIssueUrl,
  renderWorksIssue,
  validateWorksSubmission,
  worksSubmissionDigest,
} from "./works-submission.js";

const ISSUE_URL = /^https:\/\/github\.com\/meistro57\/Rivet\/issues\/\d+$/;

function safeIssueUrl(value) {
  return typeof value === "string" && ISSUE_URL.test(value) ? value : null;
}

function issueLink(url, label = "View on GitHub") {
  const safe = safeIssueUrl(url);
  if (!safe) return el("span", { className: "note" }, "Link unavailable");
  return el("a", { href: safe, target: "_blank", rel: "noopener noreferrer" }, label);
}

export function createWorksKioskView({
  config,
  getAuthContext,
  getResidentName,
  appVersion,
  getDiagnostics,
}) {
  const worksEnabled = config.WORKS?.ENABLED === true;
  const issuesUrl = `https://github.com/${WORKS_REPOSITORY}/issues`;
  const auth = getAuthContext?.() ?? {};

  const banner = el("p", { className: "note banner" });
  if (!worksEnabled) {
    banner.textContent =
      "Rivet Works live GitHub integration is inactive on this deployment. Browsing and submission are draft-only; nothing is sent from here.";
  } else {
    banner.textContent = `Reports go to ${WORKS_REPOSITORY} as public GitHub issues after preview and explicit consent. Issues are proposals for maintainer review, not commands.`;
  }
  banner.hidden = false;

  const tabs = el("div", { className: "kiosk-tabs", role: "tablist", "aria-label": "Rivet Works sections" });
  const issuesTabButton = el("button", { type: "button", role: "tab", "aria-selected": "true", className: "btn small" }, "Open issues");
  const reportTabButton = el("button", { type: "button", role: "tab", "aria-selected": "false", className: "btn quiet small" }, "New report");
  tabs.append(issuesTabButton, reportTabButton);

  const issuesPane = el("section", { className: "works-pane", role: "tabpanel", "aria-label": "Open issues" });
  const reportPane = el("section", { className: "works-pane", role: "tabpanel", "aria-label": "New report", hidden: true });

  const showTab = (name) => {
    const issues = name === "issues";
    issuesPane.hidden = !issues;
    reportPane.hidden = issues;
    issuesTabButton.setAttribute("aria-selected", String(issues));
    reportTabButton.setAttribute("aria-selected", String(!issues));
    issuesTabButton.className = issues ? "btn small" : "btn quiet small";
    reportTabButton.className = issues ? "btn quiet small" : "btn small";
  };
  issuesTabButton.addEventListener("click", () => showTab("issues"));
  reportTabButton.addEventListener("click", () => showTab("report"));

  // ----- Open issues -----
  const issueSearch = el("input", {
    type: "search",
    placeholder: "Search recent open issues",
    "aria-label": "Search open issues",
    maxLength: WORKS_LIMITS.query,
  });
  const issueRefresh = el("button", { type: "button", className: "btn quiet small" }, "Refresh");
  const issueStatus = el("p", { className: "note", role: "status" });
  const issueError = el("p", { className: "error", role: "alert", hidden: true });
  const issueList = el("ul", { className: "issue-list", "aria-label": "Open Rivet issues" });
  let issueQuery = "";

  async function loadIssues() {
    issueError.hidden = true;
    issueList.replaceChildren();
    if (!worksEnabled) {
      issueStatus.textContent = "Live issue browsing is inactive. Open the repository on GitHub instead.";
      issueList.append(el("li", { className: "empty" }, issueLink(issuesUrl, "Open Rivet issues on GitHub")));
      return;
    }
    const context = getAuthContext?.() ?? {};
    if (!context.auth) {
      issueStatus.textContent = "The town integration service is not configured for issue browsing.";
      issueList.append(el("li", { className: "empty" }, issueLink(issuesUrl, "Open Rivet issues on GitHub")));
      return;
    }
    issueStatus.textContent = "Loading recent open issues…";
    try {
      const data = await listWorksIssues({ auth: context.auth, query: issueQuery, limit: 10 });
      issueStatus.textContent = data.issues.length
        ? `Showing ${data.issues.length} of ${data.count} matching open issue${data.count === 1 ? "" : "s"}.`
        : "No matching open issues right now.";
      for (const issue of data.issues) {
        const number = Number(issue.number);
        if (!Number.isInteger(number) || number <= 0) continue;
        const title = typeof issue.title === "string" ? issue.title : "Untitled issue";
        const labels = Array.isArray(issue.labels)
          ? issue.labels.filter((label) => typeof label === "string").slice(0, 8)
          : [];
        issueList.append(
          el(
            "li",
            {},
            el(
              "div",
              { className: "issue-main" },
              el("strong", {}, title),
              el("small", {}, `#${number} · ${issue.state === "closed" ? "closed" : "open"}`),
              el("div", { className: "tags" }, ...labels.map((label) => el("span", { className: "tag" }, label))),
            ),
            issueLink(issue.htmlUrl, "View on GitHub"),
          ),
        );
      }
    } catch (error) {
      issueStatus.textContent = "";
      issueError.hidden = false;
      issueError.textContent = `${friendlyWorksError(error?.code ?? "service_offline")} Nothing was submitted.`;
      issueList.append(el("li", { className: "empty" }, issueLink(issuesUrl, "Open Rivet issues on GitHub")));
    }
  }
  const issueSearchForm = el(
    "form",
    {
      className: "works-search",
      onsubmit: (event) => {
        event.preventDefault();
        issueQuery = issueSearch.value.trim();
        void loadIssues();
      },
    },
    issueSearch,
    el("button", { type: "submit", className: "btn small" }, "Search"),
  );
  issueRefresh.addEventListener("click", () => void loadIssues());
  issuesPane.append(
    el("div", { className: "works-toolbar" }, issueSearchForm, issueRefresh),
    issueError,
    issueStatus,
    issueList,
  );

  // ----- New report -----
  let selectedType = "bug";
  const typeButtons = WORKS_TYPES.map((type) => {
    const labels = { bug: "Bug", feature: "Feature idea", feedback: "Feedback" };
    const button = el(
      "button",
      {
        type: "button",
        "aria-pressed": String(type === selectedType),
        onclick: () => {
          selectedType = type;
          for (const item of typeButtons) item.setAttribute("aria-pressed", String(item === button));
          invalidatePreview();
        },
      },
      labels[type],
    );
    return button;
  });
  const typeGroup = el("fieldset", {}, el("legend", {}, "Report type"), el("div", { className: "choices" }, ...typeButtons));

  const titleInput = el("input", {
    type: "text",
    maxLength: WORKS_LIMITS.title,
    required: true,
    placeholder: "Short summary",
    autocomplete: "off",
  });
  const descriptionInput = el("textarea", {
    maxLength: WORKS_LIMITS.description,
    required: true,
    placeholder: "What happened or what should change?",
  });
  const reproductionInput = el("textarea", {
    maxLength: WORKS_LIMITS.reproduction,
    placeholder: "Optional: steps to reproduce",
  });
  const expectedInput = el("textarea", { maxLength: WORKS_LIMITS.expected, placeholder: "Optional: expected behavior" });
  const actualInput = el("textarea", { maxLength: WORKS_LIMITS.actual, placeholder: "Optional: actual behavior" });

  const diagnostics = getDiagnostics?.() ?? { version: appVersion ?? "", preset: "", platform: "" };
  const diagnosticsText = el(
    "p",
    { className: "note diagnostics-preview" },
    `Version ${diagnostics.version || appVersion || "unknown"} · Preset ${diagnostics.preset || "unknown"} · Platform ${diagnostics.platform || "unknown"}`,
  );
  const diagnosticsCheck = el("input", { type: "checkbox" });
  const attributionCheck = el("input", { type: "checkbox" });

  const formStatus = el("p", { className: "error", role: "alert", hidden: true });
  const previewWrap = el("div", { className: "works-preview-wrap", hidden: true });
  const previewTitle = el("strong", {});
  const previewBody = el("pre", { className: "works-preview" });
  previewWrap.append(el("h3", {}, "Preview — exactly what would become public"), previewTitle, previewBody);

  const reportNote = el("p", { className: "note" });
  reportNote.textContent =
    "Only the fields in this preview become public on GitHub. Chat history, tokens, Discord ids, IP addresses and location are never attached automatically. Attribution is opt-in and the issue is submitted through the project's bot account.";

  const draftNote = el("p", { className: "note", role: "status", hidden: true });
  const resultBox = el("div", { className: "works-result", role: "status", hidden: true });

  const previewButton = el("button", { type: "button", className: "btn" }, "Preview report");
  const submitButton = el("button", { type: "button", className: "btn go", hidden: true }, "Submit to GitHub");
  const draftLink = el("a", { className: "btn quiet", hidden: true, target: "_blank", rel: "noopener noreferrer" }, "Open GitHub draft (not submitted)");
  const formActions = el("div", { className: "row" }, previewButton, submitButton, draftLink);

  let previewState = null;
  let submitting = false;

  function currentRaw() {
    return {
      type: selectedType,
      title: titleInput.value,
      description: descriptionInput.value,
      reproduction: reproductionInput.value,
      expected: expectedInput.value,
      actual: actualInput.value,
      includeDiagnostics: diagnosticsCheck.checked,
      diagnostics: diagnosticsCheck.checked
        ? {
            version: String(diagnostics.version ?? appVersion ?? "").slice(0, WORKS_LIMITS.version),
            preset: String(diagnostics.preset ?? "").slice(0, WORKS_LIMITS.preset),
            platform: String(diagnostics.platform ?? "").slice(0, WORKS_LIMITS.platform),
          }
        : { version: "", preset: "", platform: "" },
      attribution: attributionCheck.checked,
    };
  }

  function invalidatePreview() {
    previewState = null;
    previewWrap.hidden = true;
    submitButton.hidden = true;
    draftLink.hidden = true;
    draftNote.hidden = true;
    formStatus.hidden = true;
  }

  for (const input of [titleInput, descriptionInput, reproductionInput, expectedInput, actualInput, diagnosticsCheck, attributionCheck]) {
    input.addEventListener("input", invalidatePreview);
    input.addEventListener("change", invalidatePreview);
  }

  function showDraftFallback(submission) {
    const url = newIssueUrl(submission, getResidentName?.() ?? "Resident");
    draftLink.href = url;
    draftLink.hidden = false;
    draftNote.hidden = false;
    draftNote.textContent =
      "Nothing was submitted from Rivet. The button opens a pre-filled public GitHub issue draft in a new tab for you to review and submit yourself.";
  }

  previewButton.addEventListener("click", () => {
    formStatus.hidden = true;
    resultBox.hidden = true;
    let submission;
    try {
      submission = validateWorksSubmission(currentRaw());
    } catch (error) {
      invalidatePreview();
      formStatus.textContent = friendlyWorksError(error instanceof WorksDraftError ? error.code : "invalid_submission");
      formStatus.hidden = false;
      return;
    }
    const rendered = renderWorksIssue(submission, getResidentName?.() ?? "Resident");
    previewState = {
      submission,
      rendered,
      idempotencyKey: randomNonce(16),
    };
    previewTitle.textContent = rendered.title;
    previewBody.textContent = rendered.body;
    previewWrap.hidden = false;
    formStatus.hidden = true;
    const context = getAuthContext?.() ?? {};
    const session = context.session;
    if (worksEnabled && session?.credential && session?.payload?.jti && session?.secret && context.auth) {
      submitButton.hidden = false;
      submitButton.disabled = false;
      submitButton.textContent = "Submit to GitHub";
      draftLink.hidden = true;
      draftNote.hidden = false;
      draftNote.textContent = "Submitting creates a public GitHub issue. You can still choose the draft link instead.";
      showDraftFallback(submission);
    } else {
      submitButton.hidden = true;
      draftNote.hidden = false;
      draftNote.textContent = worksEnabled
        ? "Sign in with Discord to submit from here, or open a GitHub draft instead. Nothing has been submitted."
        : "Live submission is inactive on this deployment. Open a GitHub draft instead — nothing has been submitted.";
      showDraftFallback(submission);
    }
  });

  submitButton.addEventListener("click", async () => {
    if (!previewState || submitting) return;
    const context = getAuthContext?.() ?? {};
    const session = context.session;
    if (!worksEnabled || !session?.secret || !session?.credential || !session?.payload?.jti || !context.auth) {
      formStatus.textContent = "Live submission is unavailable. Use the draft link; nothing was submitted.";
      formStatus.hidden = false;
      return;
    }
    submitting = true;
    submitButton.disabled = true;
    submitButton.textContent = "Submitting…";
    formStatus.hidden = true;
    resultBox.hidden = true;
    try {
      const submission = previewState.submission;
      const submissionDigest = await worksSubmissionDigest(submission);
      const result = await submitWorksIssue({
        auth: context.auth,
        secret: session.secret,
        credential: session.credential,
        credentialId: session.payload.jti,
        submission,
        idempotencyKey: previewState.idempotencyKey,
        submissionDigest,
      });
      const number = result.issue.number;
      const url = safeIssueUrl(result.issue.htmlUrl);
      resultBox.replaceChildren(
        el("strong", {}, result.duplicate ? `Already submitted as issue #${number}` : `Submitted as issue #${number}`),
        el("div", {}, issueLink(url, "Open the issue on GitHub")),
      );
      resultBox.hidden = false;
      draftNote.hidden = true;
      draftLink.hidden = true;
    } catch (error) {
      const code = error?.code ?? "service_offline";
      formStatus.textContent = `${friendlyWorksError(code)} Nothing was submitted by this click.`;
      formStatus.hidden = false;
      draftNote.hidden = false;
      draftNote.textContent = "You can still open a GitHub draft yourself; nothing was submitted from Rivet.";
      showDraftFallback(previewState.submission);
    } finally {
      submitting = false;
      submitButton.disabled = false;
      submitButton.textContent = "Submit to GitHub";
    }
  });

  reportPane.append(
    typeGroup,
    el("label", { className: "field" }, el("span", {}, "Title"), titleInput),
    el("label", { className: "field" }, el("span", {}, "Description"), descriptionInput),
    el("label", { className: "field" }, el("span", {}, "Reproduction steps (optional)"), reproductionInput),
    el("label", { className: "field" }, el("span", {}, "Expected behavior (optional)"), expectedInput),
    el("label", { className: "field" }, el("span", {}, "Actual behavior (optional)"), actualInput),
    el(
      "fieldset",
      { className: "diagnostics-box" },
      el("legend", {}, "Optional diagnostics (only included if you review and check this)"),
      el("label", { className: "inline-check" }, diagnosticsCheck, el("span", {}, "Include the diagnostics shown below")),
      diagnosticsText,
    ),
    el(
      "label",
      { className: "inline-check" },
      attributionCheck,
      el("span", {}, `Attribute this report to my public display name (${getResidentName?.() ?? "Resident"})`),
    ),
    reportNote,
    formStatus,
    formActions,
    draftNote,
    resultBox,
    previewWrap,
  );

  const root = el("div", { className: "kiosk-body works" }, banner, tabs, issuesPane, reportPane);
  return {
    node: root,
    showTab,
    loadIssues,
    refresh: () => {},
  };
}
