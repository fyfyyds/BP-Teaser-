const MAX_BP_FILES = 10;

const state = {
  bpFiles: [],
  templateFile: null,
  mode: "brief",
  messages: [],
  results: [],
};

const $ = (selector) => document.querySelector(selector);

const elements = {
  serviceStatus: $("#serviceStatus"),
  jobStatus: $("#jobStatus"),
  bpInput: $("#bpInput"),
  templateInput: $("#templateInput"),
  bpDropzone: $("#bpDropzone"),
  templateDropzone: $("#templateDropzone"),
  bpFileList: $("#bpFileList"),
  templateFileList: $("#templateFileList"),
  bpCount: $("#bpCount"),
  clearBpButton: $("#clearBpButton"),
  clearTemplateButton: $("#clearTemplateButton"),
  generateButton: $("#generateButton"),
  segments: document.querySelectorAll(".segment"),
  modeDescription: $("#modeDescription"),
  templateModeHint: $("#templateModeHint"),
  progressEta: $("#progressEta"),
  steps: document.querySelectorAll(".step"),
  logBox: $("#logBox"),
  resultTable: $("#resultTable"),
  emptyResults: $("#emptyResults"),
  downloadAllButton: $("#downloadAllButton"),
  messages: $("#messages"),
  chatForm: $("#chatForm"),
  chatText: $("#chatText"),
  historyButton: $("#historyButton"),
  settingsButton: $("#settingsButton"),
  pinChatButton: $("#pinChatButton"),
};

const modeMeta = {
  brief: {
    label: "简易版",
    description: "信息密集型 1 页项目卡，不新增投资亮点模块。",
    hint: "简易版会优先匹配 1 页 Teaser 模板。",
  },
  detailed: {
    label: "详细版",
    description: "保留封面、正文、投资亮点和 Thanks 页结构。",
    hint: "详细版会优先匹配 3-4 页正文 / 6 页完整 Teaser 模板。",
  },
};

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function getExtension(name) {
  const ext = name.split(".").pop();
  return ext ? ext.toLowerCase() : "file";
}

function nowLabel(date = new Date()) {
  return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

function fullTimeLabel(value) {
  return new Date(value).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function readPayload(response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { error: text.slice(0, 240) || response.statusText };
  }
}

function addLog(text) {
  const item = document.createElement("p");
  item.innerHTML = "<span></span>";
  item.append(document.createTextNode(text));
  elements.logBox.prepend(item);
}

function setStep(activeStep, completed = []) {
  elements.steps.forEach((step) => {
    const key = step.dataset.step;
    step.classList.toggle("active", key === activeStep);
    step.classList.toggle("done", completed.includes(key));
    const small = step.querySelector("small");
    if (completed.includes(key)) small.textContent = "已完成";
    else if (key === activeStep) small.textContent = "进行中";
    else small.textContent = "待开始";
  });
}

function setJobStatus(text, className = "") {
  elements.jobStatus.textContent = text;
  elements.jobStatus.className = `status-badge ${className}`.trim();
}

function renderFiles() {
  elements.bpFileList.innerHTML = "";
  state.bpFiles.forEach((file, index) => {
    elements.bpFileList.append(createFileItem(file, () => {
      state.bpFiles.splice(index, 1);
      renderFiles();
      updateGenerateState();
    }));
  });

  elements.templateFileList.innerHTML = "";
  if (state.templateFile) {
    elements.templateFileList.append(createFileItem(state.templateFile, () => {
      state.templateFile = null;
      renderFiles();
    }));
  }

  elements.bpCount.textContent = `已上传 ${state.bpFiles.length} / ${MAX_BP_FILES}`;
}

function createFileItem(file, onRemove) {
  const li = document.createElement("li");
  li.className = "file-item";

  const icon = document.createElement("span");
  const ext = getExtension(file.name);
  icon.className = `file-icon ${ext}`;
  icon.textContent = ext.slice(0, 4);

  const name = document.createElement("span");
  name.className = "file-name";
  name.title = file.name;
  name.textContent = file.name;

  const size = document.createElement("span");
  size.className = "file-size";
  size.textContent = formatBytes(file.size);

  const remove = document.createElement("button");
  remove.className = "remove-file";
  remove.type = "button";
  remove.setAttribute("aria-label", `移除 ${file.name}`);
  remove.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>`;
  remove.addEventListener("click", onRemove);

  li.append(icon, name, size, remove);
  return li;
}

function appendBpFiles(files) {
  const incoming = Array.from(files || []);
  const available = MAX_BP_FILES - state.bpFiles.length;
  if (incoming.length > available) {
    addLog(`本次只接收 ${available} 个 BP 文件，超过上限的文件已忽略。`);
  }
  state.bpFiles.push(...incoming.slice(0, Math.max(available, 0)));
  renderFiles();
  updateGenerateState();
}

function setTemplate(files) {
  const [file] = Array.from(files || []);
  if (!file) return;
  state.templateFile = file;
  renderFiles();
}

function updateGenerateState() {
  elements.generateButton.disabled = state.bpFiles.length === 0;
}

function bindDropzone(dropzone, input, handler) {
  dropzone.addEventListener("dragover", (event) => {
    event.preventDefault();
    dropzone.classList.add("dragging");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragging"));
  dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    dropzone.classList.remove("dragging");
    handler(event.dataTransfer.files);
  });
  input.addEventListener("change", () => {
    handler(input.files);
    input.value = "";
  });
}

function renderMessages() {
  elements.messages.innerHTML = "";
  state.messages.forEach((message) => {
    const article = document.createElement("article");
    article.className = `message ${message.role}`;
    const meta = document.createElement("div");
    meta.className = "message-meta";
    const avatar = document.createElement("span");
    avatar.className = "avatar";
    avatar.textContent = message.role === "user" ? "PE" : "S";
    const name = document.createElement("span");
    name.textContent = message.role === "user" ? "PE 团队" : "Skill 更新助手";
    const time = document.createElement("time");
    time.textContent = message.time || nowLabel();
    if (message.role === "user") meta.append(name, time, avatar);
    else meta.append(avatar, name, time);
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = message.content;
    article.append(meta, bubble);
    elements.messages.append(article);
  });
  elements.messages.scrollTop = elements.messages.scrollHeight;
}

async function sendSkillMessage(content) {
  const message = { role: "user", content, time: nowLabel() };
  state.messages.push(message);
  renderMessages();

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: content }),
    });
    const payload = await readPayload(response);
    if (!response.ok) throw new Error(payload.error || "更新失败");
    state.messages.push({
      role: "assistant",
      content: payload.reply,
      time: nowLabel(new Date(payload.updatedAt)),
    });
  } catch (error) {
    state.messages.push({
      role: "assistant",
      content: `更新记录写入失败：${error.message}`,
      time: nowLabel(),
    });
  }
  renderMessages();
}

function addInitialMessages() {
  state.messages.push({
    role: "assistant",
    content: "你好，我是 BP 转 Teaser 技能助手。生成前后都可以把口径、结构、风格或补充规则发给我，我会写入 skill 更新记录，并在生成任务中一并带上。",
    time: nowLabel(),
  });
  renderMessages();
}

function setMode(mode) {
  state.mode = mode;
  elements.segments.forEach((button) => {
    const active = button.dataset.mode === mode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  elements.modeDescription.textContent = modeMeta[mode].description;
  elements.templateModeHint.textContent = modeMeta[mode].hint;
}

async function checkHealth() {
  try {
    const response = await fetch("/api/health");
    const payload = await readPayload(response);
    if (!payload.ready) {
      elements.serviceStatus.textContent = "服务未就绪";
      return;
    }
    if (payload.platform === "netlify") {
      elements.serviceStatus.textContent = payload.hasOpenAIKey
        ? `Netlify 服务已连接 · OpenAI 已配置 · ${payload.buildVersion || "未标记版本"}`
        : `Netlify 服务已连接 · 请配置 OPENAI_API_KEY · ${payload.buildVersion || "未标记版本"}`;
      return;
    }
    elements.serviceStatus.textContent = payload.hasExternalGenerator
      ? "本地服务已连接 · 已接入生成器"
      : "本地服务已连接 · 使用模板回退";
  } catch {
    elements.serviceStatus.textContent = "服务未连接";
  }
}

async function showHistory() {
  try {
    const response = await fetch("/api/jobs");
    const payload = await readPayload(response);
    if (!response.ok) throw new Error(payload.error || "读取失败");
    if (!payload.jobs.length) {
      addLog("暂无历史生成任务。");
      return;
    }
    const latest = payload.jobs.slice(0, 3).map((job) => `${job.modeLabel} ${fullTimeLabel(job.createdAt)}`).join("；");
    addLog(`最近任务：${latest}`);
  } catch (error) {
    addLog(`历史记录读取失败：${error.message}`);
  }
}

async function showSettings() {
  try {
    const response = await fetch("/api/health");
    const payload = await readPayload(response);
    if (!response.ok) throw new Error(payload.error || "读取失败");
    if (payload.platform === "netlify") {
      addLog(payload.hasOpenAIKey
        ? `Netlify 设置：已识别 ${payload.openAIKeyName || "OPENAI_API_KEY"}，当前模型 ${payload.model || "gpt-4.1-mini"}。`
        : `Netlify 设置：未识别 OpenAI Key，请添加 ${payload.acceptedOpenAIKeyNames?.join(" / ") || "OPENAI_API_KEY"} 后重新部署。`);
      return;
    }
    addLog(payload.hasExternalGenerator
      ? "设置：已通过 TEASER_GENERATOR_CMD 接入真实生成器。"
      : "设置：当前未配置 TEASER_GENERATOR_CMD，生成时使用模板回退并输出任务说明。");
  } catch (error) {
    addLog(`设置读取失败：${error.message}`);
  }
}

async function generateDocument() {
  if (!state.bpFiles.length) return;

  setJobStatus("生成中", "running");
  elements.generateButton.disabled = true;
  elements.progressEta.textContent = "预计剩余时间：约 1 分钟";
  setStep("receive", []);
  addLog("正在接收上传文件...");

  const formData = new FormData();
  formData.append("mode", state.mode);
  formData.append("messages", JSON.stringify(state.messages));
  state.bpFiles.forEach((file) => formData.append("bpFiles", file));
  if (state.templateFile) formData.append("templateFile", state.templateFile);

  window.setTimeout(() => {
    setStep("rules", ["receive"]);
    addLog("正在同步 skill 补充规则...");
  }, 260);
  window.setTimeout(() => {
    setStep("generate", ["receive", "rules"]);
    addLog("正在生成可下载文档...");
  }, 620);

  try {
    const response = await fetch("/api/generate", {
      method: "POST",
      body: formData,
    });
    const payload = await readPayload(response);
    if (!response.ok) throw new Error(payload.error || "生成失败");

    setStep("done", ["receive", "rules", "generate", "qa", "done"]);
    setJobStatus("已完成", "done");
    elements.progressEta.textContent = "生成完成";
    addLog(payload.note || "生成任务已完成。");
    state.results = payload.results;
    renderResults();
  } catch (error) {
    setJobStatus("生成失败", "");
    elements.progressEta.textContent = "请查看日志";
    addLog(`生成失败：${error.message}`);
  } finally {
    updateGenerateState();
  }
}

function renderResults() {
  document.querySelectorAll(".result-row").forEach((row) => row.remove());
  elements.emptyResults.style.display = state.results.length ? "none" : "block";
  elements.downloadAllButton.disabled = state.results.length === 0;

  state.results.forEach((result) => {
    const row = document.createElement("div");
    row.className = "result-row";
    row.innerHTML = `
      <div class="result-name">
        <span class="file-icon ${getExtension(result.name)}">${getExtension(result.name).slice(0, 4)}</span>
        <strong title="${result.name}">${result.name}</strong>
      </div>
      <span>${result.modeLabel}</span>
      <span>${fullTimeLabel(result.createdAt)}</span>
      <span>${formatBytes(result.size)}</span>
      <a class="download-button" href="${result.downloadUrl}" download>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0 5-5m-5 5-5-5M5 21h14" /></svg>
        下载
      </a>
    `;
    elements.resultTable.append(row);
  });
}

function downloadAll() {
  state.results.forEach((result, index) => {
    window.setTimeout(() => {
      const link = document.createElement("a");
      link.href = result.downloadUrl;
      link.download = result.name;
      document.body.append(link);
      link.click();
      link.remove();
    }, index * 180);
  });
}

function bindEvents() {
  bindDropzone(elements.bpDropzone, elements.bpInput, appendBpFiles);
  bindDropzone(elements.templateDropzone, elements.templateInput, setTemplate);

  elements.clearBpButton.addEventListener("click", () => {
    state.bpFiles = [];
    renderFiles();
    updateGenerateState();
    addLog("BP 文件列表已清空。");
  });

  elements.clearTemplateButton.addEventListener("click", () => {
    state.templateFile = null;
    renderFiles();
    addLog("模板已清除，将使用内置模板。");
  });

  elements.segments.forEach((button) => {
    button.addEventListener("click", () => setMode(button.dataset.mode));
  });

  elements.generateButton.addEventListener("click", generateDocument);
  elements.downloadAllButton.addEventListener("click", downloadAll);
  elements.historyButton.addEventListener("click", showHistory);
  elements.settingsButton.addEventListener("click", showSettings);
  elements.pinChatButton.addEventListener("click", () => addLog("Skill 更新助手已保持在右侧工作区。"));

  elements.chatForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const content = elements.chatText.value.trim();
    if (!content) return;
    elements.chatText.value = "";
    sendSkillMessage(content);
  });
}

bindEvents();
renderFiles();
addInitialMessages();
checkHealth();
