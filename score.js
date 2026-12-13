import {
  applyScoreAction, createFinalMatch, isConfigured, observeAuth, observeTournament,
  reopenMatch, resetDemoData, signIn, signOutCurrentUser, startMatch, undoLastAction,
} from "./db.js";
import { ACTIONS, canApply, describe, replay } from "./rules.js";

const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const teamName = (data, id) => data.teams?.[id]?.name ?? "待定";
const allMatches = data => Object.values(data.matches ?? {}).sort((a, b) => a.id.localeCompare(b.id, "zh", { numeric: true }));
let user = null;
let data = { meta: null, teams: {}, matches: {}, events: {}, courts: {}, connected: false };
let selectedMatchId = "";
let selectedUpcomingMatchId = "";
let busy = false;

function showMessage(message, kind = "") {
  const box = $("#status-message");
  box.textContent = message;
  box.className = `notice ${kind}`;
  box.hidden = !message;
}

function errorMessage(error) {
  const code = error?.code ?? "";
  const messages = {
    "auth/invalid-email": "電子郵件格式不正確。",
    "auth/invalid-credential": "帳號或密碼錯誤，請確認後再試。",
    "auth/wrong-password": "密碼錯誤，請重新輸入。",
    "auth/user-not-found": "找不到這個計分員帳號。",
    "auth/user-disabled": "這個帳號目前已停用。",
    "auth/too-many-requests": "登入嘗試次數過多，請稍後再試。",
    "auth/network-request-failed": "網路連線失敗，請檢查網路後再試。",
    "auth/operation-not-allowed": "Firebase 尚未啟用電子郵件／密碼登入。",
    "auth/unauthorized-domain": "目前使用的網址尚未加入 Firebase Authentication 授權網域。請在 Firebase 主控台 Authentication → Settings → Authorized domains 加入目前網址的主機名稱。",
    "auth/api-key-not-valid": "Firebase API Key 無效，請檢查 config.js 的 Web app 設定。",
  };
  return messages[code] ?? error?.message ?? "操作失敗，請稍後再試。";
}

function setBusy(value) {
  busy = value;
  document.body.classList.toggle("busy", value);
  renderConsole();
}

function renderMatches() {
  const matches = allMatches(data);
  const select = $("#match-select");
  const eligible = matches.filter(match => match.status === "未開始");
  if (!eligible.some(match => match.id === selectedUpcomingMatchId)) selectedUpcomingMatchId = eligible[0]?.id ?? "";
  select.innerHTML = eligible.length ? eligible.map(match => `<option value="${esc(match.id)}" ${match.id === selectedUpcomingMatchId ? "selected" : ""}>${esc(match.stage)}｜${esc(teamName(data, match.teamA))} vs ${esc(teamName(data, match.teamB))}</option>`).join("") : `<option value="">目前沒有未開始的比賽</option>`;
  $("#start-match").disabled = busy || !data.connected || !user || !eligible.length;
  const round = matches.filter(match => match.stage === "循環賽");
  const finalExists = matches.some(match => match.stage === "決賽");
  const finalButton = $("#generate-final");
  finalButton.hidden = !(round.length === 6 && round.every(match => match.status === "已結束") && !finalExists);
  finalButton.disabled = busy || !data.connected;
  $("#match-list").innerHTML = matches.map(match => `<article class="mini-match"><span class="eyebrow">${esc(match.stage)} · ${esc(match.status)}</span><strong>${esc(teamName(data, match.teamA))} <small>VS</small> ${esc(teamName(data, match.teamB))}</strong><span>${match.summary?.score ? `局數 ${match.summary.score.games.A}:${match.summary.score.games.B}` : "—"}${match.court ? ` · 場地 ${esc(match.court)}` : ""}</span><button class="btn small" data-select-match="${esc(match.id)}">${match.status === "已結束" ? "查看／重開" : match.status === "進行中" ? "計分" : "未開始"}</button></article>`).join("");
}

function renderActiveMatches() {
  const matches = allMatches(data).filter(match => match.status === "進行中");
  const selected = data.matches?.[selectedMatchId];
  if (!selected || !["進行中", "已結束"].includes(selected.status)) selectedMatchId = matches[0]?.id ?? "";
  $("#active-matches").innerHTML = matches.length ? matches.map(match => `<button class="active-match ${selectedMatchId === match.id ? "selected" : ""}" data-select-match="${esc(match.id)}"><span class="eyebrow">場地 ${esc(match.court)} · ${esc(match.stage)}</span><strong>${esc(teamName(data, match.teamA))} <small>VS</small> ${esc(teamName(data, match.teamB))}</strong><span>局數 ${match.summary.score.games.A}:${match.summary.score.games.B} · ${esc(describe(match.summary))}</span></button>`).join("") : `<div class="empty">目前沒有進行中的比賽。</div>`;
}

function renderScoringPanel() {
  const match = data.matches?.[selectedMatchId];
  const panel = $("#scoring-panel");
  if (!match || (match.status !== "進行中" && match.status !== "已結束")) {
    panel.innerHTML = `<div class="empty">選擇一場進行中的比賽即可計分。</div>`;
    return;
  }
  const state = match.summary ?? replay([]);
  const sideA = ACTIONS[state.phase === "tiebreak" ? "A_TIEBREAK_POINT" : "A_POINT"];
  const sideB = ACTIONS[state.phase === "tiebreak" ? "B_TIEBREAK_POINT" : "B_POINT"];
  const permitA = canApply(state, sideA), permitB = canApply(state, sideB);
  const enabled = match.status === "進行中" && data.connected && !busy;
  const eventCount = Object.keys(data.events?.[match.id] ?? {}).length;
  panel.innerHTML = `<div class="score-console-head"><div><span class="eyebrow">${esc(match.stage)} · 場地 ${esc(match.court ?? "—")}</span><h3>${esc(teamName(data, match.teamA))} <small>VS</small> ${esc(teamName(data, match.teamB))}</h3></div><span class="status-pill">${esc(match.status)}</span></div><div class="operator-score"><div><span class="team-label">${esc(teamName(data, match.teamA))}</span><strong>${esc(state.score.games.A)}</strong><b>${esc(state.display.A)}</b></div><span class="versus">:</span><div><span class="team-label">${esc(teamName(data, match.teamB))}</span><strong>${esc(state.score.games.B)}</strong><b>${esc(state.display.B)}</b></div></div><p class="score-caption">${esc(describe(state))}</p>${state.completed ? `<div class="notice success">比賽已結束 · 勝方：${esc(teamName(data, match.winner))}</div>` : `<div class="point-actions"><button class="point-button" data-action="${sideA.type}:${sideA.side}" ${enabled && permitA.ok ? "" : "disabled"}><span>${esc(teamName(data, match.teamA))}</span><b>得一分</b><small>${permitA.ok ? (state.phase === "tiebreak" ? "搶七" : "一般局") : esc(permitA.reason)}</small></button><button class="point-button" data-action="${sideB.type}:${sideB.side}" ${enabled && permitB.ok ? "" : "disabled"}><span>${esc(teamName(data, match.teamB))}</span><b>得一分</b><small>${permitB.ok ? (state.phase === "tiebreak" ? "搶七" : "一般局") : esc(permitB.reason)}</small></button></div><div class="actions"><button class="btn" data-undo="${esc(match.id)}" ${enabled && eventCount ? "" : "disabled"}>復原上一步</button><span class="subtle">已記錄 ${eventCount} 個動作</span></div>`}<div id="reopen-inline"></div>`;
  if (match.status === "已結束") {
    $("#reopen-inline").innerHTML = `<div class="reopen-box"><strong>需要修改這場已結束的比賽？</strong><div class="form-row"><label class="field"><span>重開後場地</span><select id="reopen-court"><option value="1">場地 1</option><option value="2">場地 2</option></select></label><button class="btn primary" data-reopen="${esc(match.id)}" ${!data.connected || busy ? "disabled" : ""}>重開比賽</button></div></div>`;
    const courtSelect = $("#reopen-court");
    for (const option of courtSelect.options) {
      const occupied = data.courts?.[`court${option.value}`];
      option.disabled = Boolean(occupied);
      if (occupied) option.textContent = `場地 ${option.value}（使用中）`;
    }
  }
}

function renderConsole() {
  const login = $("#login-panel"), consolePanel = $("#console");
  login.hidden = Boolean(user);
  consolePanel.hidden = !user;
  $("#logout").hidden = !user;
  $("#signed-in-as").textContent = user?.email ?? "";
  const connection = $("#connection");
  connection.textContent = data.connected ? "已連線" : "離線";
  connection.classList.toggle("online", data.connected);
  connection.classList.toggle("offline", !data.connected);
  $("#offline-note").hidden = data.connected;
  if (!user) return;
  $("#tournament-name").textContent = data.meta?.name ?? "尚未建立示範賽事";
  renderMatches();
  renderActiveMatches();
  renderScoringPanel();
}

async function run(action) {
  if (busy || !data.connected) return;
  showMessage("");
  busy = true;
  renderConsole();
  try { await action(); }
  catch (error) { showMessage(errorMessage(error), "error"); }
  finally { busy = false; renderConsole(); }
}

$("#login-form").addEventListener("submit", async event => {
  event.preventDefault();
  const errorBox = $("#login-error");
  errorBox.hidden = true;
  const submit = event.currentTarget.querySelector("button[type=submit]");
  submit.disabled = true;
  try { await signIn($("#email").value.trim(), $("#password").value); }
  catch (error) { errorBox.textContent = errorMessage(error); errorBox.hidden = false; }
  finally { submit.disabled = false; }
});

$("#logout").addEventListener("click", async () => {
  try { await signOutCurrentUser(); showMessage(""); }
  catch (error) { showMessage(errorMessage(error), "error"); }
});
$("#match-select").addEventListener("change", event => { selectedUpcomingMatchId = event.target.value; renderConsole(); });
$("#start-match").addEventListener("click", () => {
  run(async () => {
    await startMatch(selectedUpcomingMatchId, $("#court-select").value);
    selectedMatchId = selectedUpcomingMatchId;
  });
});
$("#generate-final").addEventListener("click", () => run(createFinalMatch));
$("#reset-demo").addEventListener("click", () => { $("#reset-confirm").hidden = false; });
$("#cancel-reset").addEventListener("click", () => { $("#reset-confirm").hidden = true; });
$("#confirm-reset").addEventListener("click", () => run(async () => { await resetDemoData(); selectedMatchId = ""; selectedUpcomingMatchId = ""; $("#reset-confirm").hidden = true; showMessage("示範資料已重設。", "success"); }));

document.body.addEventListener("click", event => {
  const select = event.target.closest("[data-select-match]");
  if (select) {
    const match = data.matches?.[select.dataset.selectMatch];
    if (match?.status === "未開始") selectedUpcomingMatchId = match.id;
    else selectedMatchId = match?.id ?? "";
    renderConsole();
    return;
  }
  const point = event.target.closest("[data-action]");
  if (point) {
    const [type, side] = point.dataset.action.split(":");
    const action = type === "POINT" ? (side === "A" ? ACTIONS.A_POINT : ACTIONS.B_POINT) : (side === "A" ? ACTIONS.A_TIEBREAK_POINT : ACTIONS.B_TIEBREAK_POINT);
    run(() => applyScoreAction(selectedMatchId, action));
    return;
  }
  const undo = event.target.closest("[data-undo]");
  if (undo) { run(() => undoLastAction(undo.dataset.undo)); return; }
  const reopen = event.target.closest("[data-reopen]");
  if (reopen) run(() => reopenMatch(reopen.dataset.reopen, $("#reopen-court").value));
});

if (!isConfigured()) {
  $("#login-error").textContent = "尚未設定 Firebase。請先在 config.js 貼上 Web app 設定，包含 databaseURL。";
  $("#login-error").hidden = false;
}
observeAuth(current => { user = current; renderConsole(); }, error => showMessage(errorMessage(error), "error"));
observeTournament(next => { data = next; renderConsole(); }, error => showMessage(errorMessage(error), "error"));
