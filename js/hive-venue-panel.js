// filename: js/hive-venue-panel.js
// Responsive private conversation panel for a Hive venue (issue #67). Shows
// the venue-registered verified AI identity, adapter connection status, bounded
// in-session history and start/stop/cancel/retry/reconnect controls. Every
// string becomes a DOM text node; nothing is written to town chat or storage.

import { el } from "./dom.js";
import { publicHiveVenueAgent, HIVE_VENUE_LIMITS } from "./hive-venues-core.js";

const STATUS_WORDS = Object.freeze({
  idle: "Ready",
  starting: "Connecting",
  active: "Connected",
  sending: "Connected",
  reconnecting: "Reconnecting",
  offline: "Offline",
  error: "Error",
  disconnected: "Disconnected",
  expired: "Expired",
  ended: "Ended",
  cancelled: "Cancelled",
});

export function createHiveVenuePanel({ venue, session }) {
  const agent = publicHiveVenueAgent(venue);
  let snapshot = session.snapshot();
  let lastLogKey = "";

  const identityBadge = el("span", { className: "hive-ai-badge" }, "AI RESIDENT");
  const agentName = el("strong", { className: "hive-agent-name" }, agent?.displayName ?? "Grommet [AI]");
  const agentMeta = el("small", { className: "hive-agent-meta" }, `${agent?.role ?? "AI resident"} · ${agent?.label ?? "Verified venue identity"}`);
  const connectionBadge = el("span", { className: "hive-connection", role: "status", "aria-live": "polite" }, "Not connected");
  const providerLine = el("p", { className: "note hive-provider" });
  const privacy = el(
    "p",
    { className: "hive-privacy", role: "note" },
    "Private venue session only. Messages are not posted to town chat, saved to this browser, broadcast to residents or shared with another venue. No tools, shell or private memory are available.",
  );
  const log = el("ol", {
    className: "hive-log",
    role: "log",
    "aria-live": "polite",
    "aria-label": `Private conversation with ${agent?.displayName ?? "the venue resident"}`,
  });
  const typing = el("p", { className: "note hive-typing", role: "status", hidden: true }, `${agent?.displayName ?? "AI resident"} is answering…`);
  const statusLine = el("p", { className: "hive-status", role: "status", "aria-live": "polite" });
  const errorNode = el("p", { className: "error hive-error", role: "alert", hidden: true });
  const noticeNode = el("p", { className: "note hive-notice", role: "status", hidden: true });

  const input = el("textarea", {
    className: "hive-input",
    rows: 2,
    maxLength: HIVE_VENUE_LIMITS.messageChars,
    placeholder: "Ask Grommet about the shop or the approved music library",
    "aria-label": "Message Grommet [AI]",
    enterkeyhint: "send",
    disabled: true,
  });
  const sendButton = el("button", { type: "submit", className: "btn primary hive-send", disabled: true }, "Send");
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    form.requestSubmit?.();
  });
  const form = el(
    "form",
    {
      className: "hive-form",
      onsubmit: (event) => {
        event.preventDefault();
        const text = input.value.trim();
        if (!text || !session.snapshot().canSend) return;
        void session.send(text).then((ok) => {
          if (ok) input.value = "";
        });
      },
    },
    input,
    sendButton,
  );

  const makeButton = (label, className, handler) =>
    el("button", { type: "button", className, onclick: handler }, label);
  const startButton = makeButton("Start", "btn small hive-start", () => {
    void session.start().then((ok) => {
      if (ok) input.focus({ preventScroll: true });
    });
  });
  const stopButton = makeButton("Stop", "btn quiet small hive-stop", () => {
    void session.stop();
  });
  const cancelButton = makeButton("Cancel", "btn quiet small hive-cancel", () => {
    void session.cancel();
  });
  const retryButton = makeButton("Retry", "btn small hive-retry", () => {
    void session.retry();
  });
  const reconnectButton = makeButton("Reconnect", "btn small hive-reconnect", () => {
    void session.reconnect();
  });
  const controls = el(
    "div",
    { className: "hive-controls", role: "group", "aria-label": "Conversation controls" },
    startButton,
    stopButton,
    cancelButton,
    retryButton,
    reconnectButton,
  );

  const root = el(
    "div",
    { className: "hive-panel", "data-venue": venue.id },
    el(
      "div",
      { className: "hive-identity" },
      identityBadge,
      el("div", { className: "hive-identity-copy" }, agentName, agentMeta),
      connectionBadge,
    ),
    providerLine,
    privacy,
    statusLine,
    errorNode,
    noticeNode,
    log,
    typing,
    controls,
    form,
    el(
      "p",
      { className: "note hive-footnote" },
      "A private visit is not a grant of access to any Hive back-end service. Live ChatBridge adapters require explicit operator configuration; this build can answer through the deterministic local mock only.",
    ),
  );

  const messageItem = (message) => {
    const fromAgent = message.role === "agent";
    return el(
      "li",
      { className: `hive-message ${fromAgent ? "agent" : "user"}` },
      el(
        "div",
        { className: "hive-message-head" },
        el("b", {}, fromAgent ? snapshot.agent?.displayName ?? "Grommet [AI]" : "You"),
        el("small", {}, fromAgent && message.mock ? "deterministic mock reply" : "private"),
      ),
      el("p", {}, message.text),
    );
  };

  function renderLog() {
    const rows = snapshot.messages.map(messageItem);
    if (snapshot.pending) {
      rows.push(
        el(
          "li",
          { className: "hive-message user pending" },
          el("div", { className: "hive-message-head" }, el("b", {}, "You"), el("small", {}, snapshot.status === "sending" ? "sending" : "held for retry")),
          el("p", {}, snapshot.pending.text),
        ),
      );
    }
    const key = `${snapshot.messages.map((m) => `${m.id}:${m.text.length}`).join("|")}|${snapshot.pending ? snapshot.pending.requestId : ""}`;
    if (key !== lastLogKey) {
      lastLogKey = key;
      log.replaceChildren(...rows);
      if (!rows.length) {
        log.append(
          el(
            "li",
            { className: "hive-empty note" },
            snapshot.status === "idle"
              ? "No private conversation yet. Press Start to talk with Grommet [AI]."
              : "No messages yet.",
          ),
        );
      }
    }
    if (log.scrollHeight > log.clientHeight) log.scrollTop = log.scrollHeight;
  }

  function refresh(next = session.snapshot()) {
    snapshot = next;
    const who = snapshot.agent ?? agent;
    agentName.textContent = who?.displayName ?? "Grommet [AI]";
    agentMeta.textContent = `${who?.role ?? "AI resident"} · ${who?.label ?? "Verified venue identity"}`;
    const words = STATUS_WORDS[snapshot.status] ?? snapshot.status;
    connectionBadge.textContent = snapshot.online ? words : "Offline";
    connectionBadge.dataset.status = snapshot.status;
    connectionBadge.dataset.connection = snapshot.connection?.status ?? "idle";
    providerLine.textContent = snapshot.provider?.mock
      ? `${snapshot.provider.label} · no live AI, network provider or paid calls`
      : `${snapshot.provider?.label ?? "Venue adapter"} · ${snapshot.connection?.label ?? "connection pending"}`;
    providerLine.dataset.mock = String(snapshot.provider?.mock === true);

    const remaining = snapshot.remainingMessages;
    if (snapshot.status === "idle") {
      statusLine.textContent = `Ready. Start a private session with ${who?.displayName ?? "Grommet [AI]"}.`;
    } else if (snapshot.status === "starting") {
      statusLine.textContent = "Opening a private venue session…";
    } else if (snapshot.status === "sending") {
      statusLine.textContent = `${snapshot.connection?.label ?? "Connected"} · waiting for a reply · ${remaining} message${remaining === 1 ? "" : "s"} left.`;
    } else if (snapshot.status === "active") {
      statusLine.textContent = `${snapshot.connection?.label ?? "Connected"} · ${remaining} message${remaining === 1 ? "" : "s"} left in this session.`;
    } else if (snapshot.status === "reconnecting") {
      statusLine.textContent = "Reconnecting to the private venue session…";
    } else if (snapshot.status === "offline") {
      statusLine.textContent = "Offline. Your draft is held; press Retry or Reconnect when the connection returns.";
    } else if (snapshot.status === "cancelled") {
      statusLine.textContent = snapshot.notice ?? "Conversation cancelled.";
    } else if (snapshot.status === "ended") {
      statusLine.textContent = snapshot.notice ?? "Conversation ended.";
    } else if (snapshot.status === "expired") {
      statusLine.textContent = snapshot.notice ?? "The private conversation expired. Start a new one.";
    } else if (snapshot.status === "disconnected") {
      statusLine.textContent = snapshot.errorText || "Disconnected from the venue service.";
    } else if (snapshot.status === "error") {
      statusLine.textContent = snapshot.errorText || "The venue request failed. Press Retry.";
    } else {
      statusLine.textContent = snapshot.connection?.label ?? "";
    }

    errorNode.hidden = !snapshot.error;
    errorNode.textContent = snapshot.errorText || "";
    noticeNode.hidden = !snapshot.notice || Boolean(snapshot.error);
    noticeNode.textContent = snapshot.notice || "";

    startButton.disabled = !snapshot.canStart || snapshot.live;
    stopButton.disabled = !snapshot.canStop;
    cancelButton.disabled = !snapshot.canCancel;
    retryButton.disabled = !snapshot.canRetry;
    reconnectButton.disabled = !snapshot.canReconnect;
    sendButton.disabled = !snapshot.canSend;
    input.disabled = !snapshot.canSend;
    typing.hidden = !(snapshot.pending && (snapshot.status === "sending" || snapshot.status === "offline" || snapshot.status === "error"));
    renderLog();
  }

  refresh(snapshot);
  return { node: root, refresh, focus: () => startButton.focus({ preventScroll: true }) };
}
