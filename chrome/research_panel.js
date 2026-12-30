function researchReportMarkdown(report, goal) {
  const plain = text => text.replace(/\s+/g, " ").trim()
    .replace(/[\\`*_{}\[\]<>#|~&!]/g, "\\$&")
    .replace(/^([-+]|\d+[.)])(?= )/, marker => marker.replace(/[.+)-]$/, "\\$&"));
  const link = (label, url) => {
    let target;
    try {
      target = new URL(url);
    } catch {
      return label;
    }
    if (target.protocol !== "https:" && target.protocol !== "http:") return label;
    return `[${label}](<${target.href.replace(/\|/g, "%7C")}>)`;
  };
  const evidence = item => link(plain(L10n.get("evidence_e5379d", [item.evidence])), item.sourceUrl);
  const lines = [`# ${plain(report.title)}`, ""];
  if (goal) lines.push(`**${L10n.get("research_goal")}** — ${plain(goal)}`, "");

  if (report.kind === "summary") {
    for (const { heading, items } of report.sections) {
      lines.push(`## ${plain(heading)}`, "");
      for (const item of items) {
        lines.push(`- ${plain(item.value)}`);
        if (item.evidence) lines.push(`  > ${evidence(item)}`);
      }
      lines.push("");
    }
  } else {
    const tableRow = cells => `| ${cells.join(" | ")} |`;
    const headers = [L10n.get("comparison_field_6aecdc"), ...report.pages.map(page => page.name)];
    lines.push(tableRow(headers.map(plain)), tableRow(headers.map(() => "---")));
    for (const row of report.rows) {
      const cells = row.values.map(item => plain(item.value) + (item.evidence ? `<br>${evidence(item)}` : ""));
      lines.push(tableRow([plain(row.field), ...cells]));
    }
    lines.push("");
    for (const [key, items] of [
      ["key_differences_24a35c", report.differences],
      ["overall_conclusions_97b5a9", report.recommendations],
      ["missing_information_and_risks_44ea69", report.risks]
    ]) {
      if (items?.length) lines.push(`## ${L10n.get(key)}`, "", ...items.map(item => `- ${plain(item)}`), "");
    }
  }

  lines.push(`## ${L10n.get("sources_a488e9")}`, "");
  for (const page of report.pages) lines.push(`- ${link(plain(page.name), page.url)}`);
  return lines.join("\n") + "\n";
}

function downloadResearchReport(report, goal) {
  const markdown = researchReportMarkdown(report, goal);
  const blobUrl = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
  const title = Array.from(report.title.replace(/[\\/:*?"<>|\p{Cc}]/gu, "-").trim()).slice(0, 60).join("");
  const download = document.createElement("a");
  download.href = blobUrl;
  download.download = `research-${title || "report"}.md`;
  download.click();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
}

function renderResearchReportContent(container, report) {
  container.replaceChildren();
  if (report.kind !== "summary") {
    renderComparisonResultContent(container, report, true);
    return;
  }

  const title = document.createElement("p");
  title.className = "workflow-result-summary";
  title.textContent = report.title;
  container.appendChild(title);
  for (const { heading, items } of report.sections) {
    const section = document.createElement("section");
    section.className = "workflow-result-section";
    const label = document.createElement("h4");
    label.textContent = heading;
    const list = document.createElement("ul");
    for (const item of items) {
      const entry = document.createElement("li");
      entry.textContent = item.value;
      appendReportEvidence(entry, item.evidence, item.sourceUrl);
      list.appendChild(entry);
    }
    section.append(label, list);
    container.appendChild(section);
  }
  appendReportSources(container, report.pages);
}

function initializeResearchPanel() {
  const byId = id => document.getElementById(id);
  const entry = webResearchButton;
  const dialog = byId("researchDialog");
  const form = byId("researchForm");
  const goal = byId("researchGoal");
  const tabs = byId("researchTabs");
  const error = byId("researchError");
  const progress = byId("researchProgress");
  const steps = byId("researchSteps");
  const bar = byId("researchProgressBar");
  const status = byId("researchProgressStatus");
  const modelActivity = byId("researchModelActivity");
  const report = byId("researchResult");
  const reportContent = byId("researchResultContent");
  const refreshTabsButton = byId("refreshResearchTabs");
  const startButton = byId("startResearchButton");
  const pauseButton = byId("pauseResearchButton");
  const resumeButton = byId("resumeResearchButton");
  const retryButton = byId("retryResearchButton");
  const deleteButton = byId("deleteResearchButton");
  const historyList = byId("researchHistoryList");
  const historyReport = byId("researchHistoryDialog");
  const buttons = [startButton, pauseButton, resumeButton, retryButton, deleteButton];

  let task = null;
  let archivedEntry = null;
  let pending = false;
  let revision = 0;
  let commandError = "";
  let activityTimer;

  function showError(text) {
    error.textContent = text || "";
    error.hidden = !text;
  }

  async function request(type, data) {
    const response = await sendRuntimeMessage({ type, ...data });
    if (!response?.ok) throw new Error(response?.error || L10n.get("research_unavailable"));
    return response;
  }

  function step(name, state, detail) {
    const row = document.createElement("li");
    row.className = "workflow-step";
    row.dataset.status = state;
    const copy = document.createElement("div");
    copy.className = "workflow-step-copy";
    const title = document.createElement("div");
    title.className = "workflow-step-title";
    title.textContent = name;
    const caption = document.createElement("div");
    caption.className = "workflow-step-detail";
    caption.textContent = detail;
    copy.append(title, caption);
    row.append(copy);
    return row;
  }

  function render() {
    form.hidden = Boolean(task);
    progress.hidden = !task;
    report.hidden = !task?.report;
    showError(commandError || task?.error);
    renderReportActivity();
    if (!task) return;

    const running = task.status === "running";
    const completed = task.status === "complete";
    const reportRunning = running && task.phase === "report";
    const processed = task.pages.filter(page => page.status !== "pending").length;
    const pageCount = task.pages.length;
    byId("researchTaskGoal").textContent = task.goal;
    bar.max = pageCount + 1;
    bar.value = processed + Number(completed);
    status.textContent = L10n.get("research_progress_count", [processed, pageCount]);
    if (completed) status.textContent += " · " + L10n.get("research_report_done");
    else if (reportRunning) status.textContent += " · " + L10n.get("research_generating_report");
    else if (task.status === "paused") status.textContent += " · " + L10n.get("research_paused");

    steps.replaceChildren(...task.pages.map(page => {
      const active = running && page.status === "pending" && page.id === task.currentPage;
      if (active) return step(page.title, "running", L10n.get("research_reading"));
      if (page.status === "complete") {
        return step(page.title, "complete", L10n.get(page.truncated ? "research_read_truncated" : "research_read_done"));
      }
      if (page.status === "failed") return step(page.title, "error", page.error);
      return step(page.title, "pending", L10n.get("research_waiting"));
    }));
    const reportState = completed ? "complete" : reportRunning ? "running" :
      task.status === "failed" && task.phase === "report" ? "error" : "pending";
    const reportDetail = {
      complete: "research_report_done", running: "research_generating_report",
      error: "research_report_failed", pending: "research_waiting"
    }[reportState];
    steps.append(step(L10n.get("research_report"), reportState, L10n.get(reportDetail)));

    pauseButton.hidden = !running;
    resumeButton.hidden = task.status !== "paused" && !(task.status === "failed" && task.phase === "report");
    retryButton.hidden = !["failed", "complete"].includes(task.status) || !task.pages.some(page => page.status === "failed");
    deleteButton.hidden = running;
    deleteButton.textContent = L10n.get(completed ? "research_new_task" : "research_delete");
    reportContent.replaceChildren();
    if (task.report) {
      byId("researchResultTitle").textContent = L10n.get(completed ? "research_report" : "research_previous_report");
      renderResearchReportContent(reportContent, task.report);
    }
  }

  function pollActivity() {
    clearTimeout(activityTimer);
    if (!dialog.open) return;
    activityTimer = setTimeout(() => {
      refreshTask(true).catch(() => {
        if (!dialog.open || task?.status !== "running" || task.phase !== "report") return;
        modelActivity.textContent = L10n.get("research_activity_reconnecting");
        pollActivity();
      });
    }, 1000);
  }

  function renderReportActivity() {
    clearTimeout(activityTimer);
    const running = task?.status === "running" && task.phase === "report";
    modelActivity.hidden = !running;
    if (!running) return;
    const activity = task.reportActivity;
    if (!activity) {
      modelActivity.textContent = L10n.get("research_model_connecting");
    } else {
      const secondsSince = timestamp => Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
      const detail = activity.outputChars
        ? L10n.get("research_model_output", [activity.outputChars])
        : L10n.get(activity.hasReasoning ? "research_model_reasoning" : "research_model_waiting");
      const elapsed = L10n.get("research_model_elapsed", [secondsSince(activity.startedAt)]);
      const silence = activity.lastOutputAt ? secondsSince(activity.lastOutputAt) : 0;
      modelActivity.textContent = [detail, elapsed,
        ...(silence >= 10 ? [L10n.get("research_model_silence", [silence])] : [])].join(" · ");
    }
    pollActivity();
  }

  function historyMessage(text) {
    const message = document.createElement("p");
    message.className = "status";
    message.textContent = text;
    historyList.replaceChildren(message);
  }

  function renderHistory(reports) {
    if (!reports.length) {
      historyMessage(L10n.get("research_no_history"));
      return;
    }
    historyList.replaceChildren();
    for (const entry of reports) {
      const row = document.createElement("div");
      row.className = "conversation-item";
      const open = document.createElement("button");
      open.className = "conversation-select";
      open.type = "button";
      open.textContent = entry.report.title;
      open.title = entry.goal;
      open.addEventListener("click", () => {
        archivedEntry = entry;
        byId("archivedResearchGoal").textContent = entry.goal;
        renderResearchReportContent(byId("archivedResearchContent"), entry.report);
        historyReport.showModal();
      });
      const remove = document.createElement("button");
      remove.className = "conversation-delete";
      remove.type = "button";
      remove.textContent = L10n.get("delete_2f9daa");
      remove.setAttribute("aria-label", L10n.get("research_delete_history"));
      remove.addEventListener("click", async () => {
        if (!window.confirm(L10n.get("research_delete_history"))) return;
        try {
          await request("research-history-delete", { taskId: entry.id });
          await refreshHistory();
        } catch (failure) {
          historyMessage(failure.message);
        }
      });
      row.append(open, remove);
      historyList.append(row);
    }
  }

  async function refreshHistory() {
    const { reports } = await request("research-history");
    if (!historyDialogEl.hidden) renderHistory(reports);
  }

  async function refreshTask(activityOnly = false) {
    const attempt = ++revision;
    const response = await request("research-get");
    if (attempt === revision) {
      const sameReport = activityOnly && task?.id === response.task?.id &&
        task?.status === "running" && task.phase === "report" &&
        response.task?.status === "running" && response.task.phase === "report";
      task = response.task;
      if (sameReport) renderReportActivity();
      else render();
    }
  }

  async function refreshTabs() {
    const checked = new Map(Array.from(tabs.querySelectorAll("input:checked"), input => [Number(input.value), input.dataset.url]));
    refreshTabsButton.disabled = true;
    try {
      const response = await request("agent-list-tabs");
      const selected = response.tabs.filter(tab => checked.get(tab.id) === tab.url).map(tab => tab.id);
      renderWorkflowTabs(tabs, response.tabs, new Set(selected));
    } finally {
      refreshTabsButton.disabled = false;
    }
  }

  function fail(failure) {
    commandError = failure.message || L10n.get("research_unavailable");
    if (dialog.open) showError(commandError);
  }

  async function command(type, data) {
    if (pending) return;
    pending = true;
    commandError = "";
    showError("");
    for (const button of buttons) button.disabled = true;
    try {
      const response = await request(type, data);
      if (type === "research-delete" || type === "research-dismiss") {
        form.reset();
        tabs.replaceChildren();
      }
      if (type === "research-dismiss") {
        revision++;
        task = response.task;
        render();
        dialog.close();
        return;
      }
      await refreshTask();
      if (!task && dialog.open) await refreshTabs();
    } catch (failure) {
      fail(failure);
    } finally {
      pending = false;
      for (const button of buttons) button.disabled = false;
    }
  }

  entry.addEventListener("click", async () => {
    if (entry.disabled) return;
    closeWebToolsMenu();
    commandError = "";
    if (!dialog.open) dialog.showModal();
    try {
      await refreshTask();
      if (!task) await refreshTabs();
    } catch (failure) {
      fail(failure);
    }
  });

  function closeResearch() {
    if (task?.status === "complete") {
      command("research-dismiss", { taskId: task.id });
    } else {
      dialog.close();
    }
  }

  byId("closeResearchButton").addEventListener("click", closeResearch);
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    closeResearch();
  });
  dialog.addEventListener("close", () => {
    clearTimeout(activityTimer);
    entry.focus();
  });
  refreshTabsButton.addEventListener("click", () => refreshTabs().catch(fail));
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (systemAiPending) return fail(new Error(L10n.get("system_ai_connecting")));
    const model = getSelectedModel();
    if (!model) {
      refreshSupportedModels();
      const message = systemAiStatus.hidden ? L10n.get("research_no_model") : systemAiStatus.textContent;
      return fail(new Error(message));
    }
    const pages = Array.from(tabs.querySelectorAll("input:checked"), input => ({
      id: Number(input.value), url: input.dataset.url
    }));
    command("research-start", {
      goal: goal.value, pages, modelId: model.name, ...(model.systemAi ? { backend: "system-ai" } : {})
    });
  });

  pauseButton.addEventListener("click", () => command("research-pause", { taskId: task.id }));
  resumeButton.addEventListener("click", () => command("research-resume", { taskId: task.id }));
  retryButton.addEventListener("click", () => command("research-retry", { taskId: task.id }));
  deleteButton.addEventListener("click", () => {
    if (task.status === "complete" || window.confirm(L10n.get("research_confirm_delete"))) {
      command("research-delete", { taskId: task.id });
    }
  });
  historyButton.addEventListener("click", () => refreshHistory().catch(error => historyMessage(error.message)));
  byId("exportResearchButton").addEventListener("click", () => {
    if (task?.report) downloadResearchReport(task.report, task.goal);
  });
  byId("exportArchivedResearchButton").addEventListener("click", () => {
    if (archivedEntry) downloadResearchReport(archivedEntry.report, archivedEntry.goal);
  });
  byId("closeResearchHistoryButton").addEventListener("click", () => historyReport.close());
  historyReport.addEventListener("close", () => {
    archivedEntry = null;
    byId("archivedResearchContent").replaceChildren();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.webResearchTask && dialog.open) refreshTask().catch(fail);
    if (area === "local" && changes.webResearchHistory && !historyDialogEl.hidden) {
      refreshHistory().catch(error => historyMessage(error.message));
    }
  });
  document.addEventListener("system-ai-models-ready", () => refreshTask().catch(fail));
  refreshTask().then(() => {
    if (task && !dialog.open) {
      dialog.showModal();
      renderReportActivity();
    }
  }).catch(fail);
}
