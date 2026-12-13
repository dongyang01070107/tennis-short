import { observeTournament } from "./db.js";
import { describe, replay, standings } from "./rules.js";

const $ = selector => document.querySelector(selector);
const app = $("#app");
const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const teamName = (data, id) => data.teams?.[id]?.name ?? "待定";
const matchList = data => Object.values(data.matches ?? {}).sort((a, b) => a.stage === b.stage ? (a.id === "final-1" ? 1 : b.id === "final-1" ? -1 : a.id.localeCompare(b.id, "zh", { numeric: true })) : a.stage === "循環賽" ? -1 : 1);
const completed = match => match.status === "已結束";
const active = match => match.status === "進行中";
const resultScore = match => `${match.summary?.score?.games?.A ?? 0}:${match.summary?.score?.games?.B ?? 0}`;
const initialState = () => replay([]);
let data = { meta: null, teams: {}, matches: {}, events: {}, courts: {}, connected: false, updatedAt: null };
let selectedTab = "home";
let searchText = "";

function scoreCard(match, projection = false) {
  const state = match.summary ?? initialState();
  const a = teamName(data, match.teamA), b = teamName(data, match.teamB);
  const currentA = state.display?.A ?? "0", currentB = state.display?.B ?? "0";
  return `<article class="score-card ${projection ? "projection-card" : ""}">
    <div class="score-card-top"><span class="eyebrow">${esc(match.stage)} · ${esc(match.status)}</span><span class="court-tag">${match.court ? `場地 ${esc(match.court)}` : "未排場地"}</span></div>
    <div class="score-grid"><div><strong>${esc(a)}</strong><span class="game-count">${esc(state.score?.games?.A ?? 0)}</span><span class="point-count">${esc(currentA)}</span></div><span class="versus">VS</span><div><strong>${esc(b)}</strong><span class="game-count">${esc(state.score?.games?.B ?? 0)}</span><span class="point-count">${esc(currentB)}</span></div></div>
    <p class="score-caption">${esc(describe(state))}</p>
    ${match.winner ? `<p class="winner-line">獲勝：${esc(teamName(data, match.winner))}</p>` : ""}
    ${!projection ? `<a class="text-link" href="?match=${encodeURIComponent(match.id)}">開啟大字模式 ↗</a>` : ""}
  </article>`;
}

function standingsRows() {
  const teams = Object.keys(data.teams ?? {});
  const matches = Object.values(data.matches ?? {}).filter(match => match.stage === "循環賽").map(match => ({
    teamA: match.teamA, teamB: match.teamB, winner: match.winner,
    games: match.summary?.score?.games, completed: completed(match),
  }));
  return standings(teams, matches);
}

function renderHome() {
  const tabs = [["schedule", "賽程"], ["courts", "場地"], ["live", "即時分數"], ["results", "成績"], ["standings", "排名"], ["search", "查詢"]];
  const activeCount = matchList(data).filter(active).length;
  return `<section class="hero"><div class="hero-content"><span class="eyebrow">TOURNAMENT · MATCH 04</span><h2>${esc(data.meta?.name ?? "第 4 題〈網球短盤賽〉")}</h2><p>四隊單循環 · 六場循環賽 · 前兩名晉級決賽</p><div class="hero-stats"><span><b>${Object.keys(data.teams ?? {}).length || 4}</b> 隊</span><span><b>${activeCount}</b> 場進行中</span><span><b>${matchList(data).filter(completed).length}</b> 場已完成</span></div></div><div class="hero-score" aria-hidden="true">15<br><i>30 · 40</i></div></section>
  <div class="section-title"><div><h2>觀眾入口</h2><p>選擇一個分頁查看賽事進度。</p></div></div>
  <nav class="entry-grid">${tabs.map(([key, label], index) => `<button class="entry-card" data-open-tab="${key}"><span class="entry-index">0${index + 1}</span><strong>${label}</strong><span>查看賽事資訊 ↗</span></button>`).join("")}</nav>`;
}

function renderSchedule() {
  const matches = matchList(data);
  const hasFinal = matches.some(match => match.stage === "決賽");
  if (!hasFinal) matches.push({ id: "final-pending", stage: "決賽", teamA: null, teamB: null, status: "待定" });
  return `<div class="section-title"><div><h2>賽程</h2><p>循環賽共六場，完成後由排名前兩名進行決賽。</p></div></div><div class="fixture-list">${matches.map((match, index) => `<article class="fixture"><span class="fixture-no">${String(index + 1).padStart(2, "0")}</span><div class="fixture-main"><span class="eyebrow">${esc(match.stage)}</span><strong>${esc(match.teamA ? teamName(data, match.teamA) : "待定")} <small>VS</small> ${esc(match.teamB ? teamName(data, match.teamB) : "待定")}</strong></div><div class="fixture-result"><span class="status-pill">${esc(match.status)}</span>${completed(match) ? `<b>${esc(resultScore(match))}</b>` : ""}</div></article>`).join("")}</div>`;
}

function renderCourts() {
  const all = matchList(data);
  const next = all.find(match => match.stage === "循環賽" && match.status === "未開始") ?? all.find(match => match.status === "未開始");
  const courts = [1, 2].map(number => {
    const matchId = data.courts?.[`court${number}`];
    const match = matchId ? data.matches?.[matchId] : null;
    return `<article class="court-card"><span class="eyebrow">COURT 0${number}</span><h3>場地 ${number}</h3>${match ? `<strong>${esc(teamName(data, match.teamA))} <small>VS</small> ${esc(teamName(data, match.teamB))}</strong><p>${esc(match.stage)} · ${esc(match.status)}</p>` : `<p class="empty-state">目前空場</p>`}</article>`;
  }).join("");
  return `<div class="section-title"><div><h2>場地</h2><p>顯示兩個場地的即時指派與下一場未開始賽事。</p></div></div><div class="grid two">${courts}</div><section class="next-match card"><span class="eyebrow">UP NEXT</span><h3>下一場</h3>${next ? `<strong>${esc(teamName(data, next.teamA))} <small>VS</small> ${esc(teamName(data, next.teamB))}</strong><p>${esc(next.stage)} · ${esc(next.id)}</p>` : `<p>目前沒有待開始的比賽。</p>`}</section>`;
}

function renderLive() {
  const matches = matchList(data).filter(active);
  return `<div class="section-title"><div><h2>即時分數</h2><p>局分與局內分數即時更新；一般局顯示 15／30／40／平分／占先。</p></div></div>${matches.length ? `<div class="grid two">${matches.map(match => scoreCard(match)).join("")}</div>` : `<div class="empty">目前沒有進行中的比賽。</div>`}`;
}

function sectionRows(match) {
  return (match.summary?.games ?? []).map((section, index) => `<div class="section-score"><span>${section.type === "tiebreak" ? "搶七" : `第 ${index + 1} 局`}</span><b>${esc(teamName(data, match.teamA))} ${section.score.A} 分：${section.score.B} 分 ${esc(teamName(data, match.teamB))}</b><span>本節勝方：${esc(teamName(data, section.winner === "A" ? match.teamA : match.teamB))}</span></div>`).join("");
}

function renderResults() {
  const matches = matchList(data).filter(completed);
  return `<div class="section-title"><div><h2>成績</h2><p>列出已結束賽事、各局／搶七得分與勝方。</p></div></div>${matches.length ? `<div class="result-list">${matches.map(match => `<article class="result-card"><div class="result-head"><span class="eyebrow">${esc(match.stage)}</span><b class="final-score">${esc(resultScore(match))}</b></div><h3>${esc(teamName(data, match.teamA))} <small>VS</small> ${esc(teamName(data, match.teamB))}</h3><p class="winner-line">勝方：${esc(teamName(data, match.winner))}</p><div class="section-scores">${sectionRows(match)}</div></article>`).join("")}</div>` : `<div class="empty">尚無已結束的比賽。</div>`}`;
}

function renderStandings() {
  const rows = standingsRows();
  return `<div class="section-title"><div><h2>排名</h2><p>循環賽比序：勝場、同勝場相互對戰、局差、總勝局；完全相同依隊伍順序。</p></div></div><div class="table-wrap"><table><thead><tr><th>名次</th><th>隊伍</th><th>已賽</th><th>勝</th><th>敗</th><th>勝局</th><th>負局</th><th>局差</th><th>相互對戰勝場</th><th>資格</th></tr></thead><tbody>${rows.map(row => `<tr><td>${row.rank}</td><td><strong>${esc(teamName(data, row.team))}</strong></td><td>${row.played}</td><td>${row.wins}</td><td>${row.losses}</td><td>${row.gamesWon}</td><td>${row.gamesLost}</td><td>${row.gameDifference}</td><td>${row.headToHeadWins}</td><td>${row.rank <= 2 ? `<span class="qualify">晉級</span>` : "—"}</td></tr>`).join("")}</tbody></table></div>`;
}

function renderSearch() {
  const query = searchText.trim().toLocaleLowerCase();
  const rows = standingsRows();
  const matches = matchList(data).filter(match => {
    const names = [teamName(data, match.teamA), teamName(data, match.teamB), ...(data.teams?.[match.teamA]?.players ?? []), ...(data.teams?.[match.teamB]?.players ?? [])].join(" ").toLocaleLowerCase();
    return query && names.includes(query);
  });
  const ranked = rows.filter(row => query && `${teamName(data, row.team)} ${(data.teams?.[row.team]?.players ?? []).join(" ")}`.toLocaleLowerCase().includes(query));
  return `<div class="section-title"><div><h2>查詢</h2><p>輸入隊名或選手姓名，查看相關賽事與目前排名。</p></div></div><label class="search-box"><span>隊名或選手名</span><input id="search-input" type="search" value="${esc(searchText)}" placeholder="例如：海風隊、林小雨"></label>${query ? `<div class="search-results">${ranked.map(row => `<div class="search-rank">目前第 ${row.rank} 名 · ${esc(teamName(data, row.team))} · ${row.wins} 勝 ${row.losses} 敗</div>`).join("")}${matches.map(match => `<article class="fixture"><div class="fixture-main"><span class="eyebrow">${esc(match.stage)} · ${esc(match.status)}</span><strong>${esc(teamName(data, match.teamA))} <small>VS</small> ${esc(teamName(data, match.teamB))}</strong></div><b>${completed(match) ? esc(resultScore(match)) : match.summary ? esc(describe(match.summary)) : "待開始"}</b></article>`).join("")}${!ranked.length && !matches.length ? `<p class="empty">找不到符合的隊伍、選手或比賽。</p>` : ""}</div>` : `<div class="empty">輸入關鍵字開始查詢。</div>`}`;
}

const tabs = [["home", "首頁"], ["schedule", "賽程"], ["courts", "場地"], ["live", "即時分數"], ["results", "成績"], ["standings", "排名"], ["search", "查詢"]];
const pageRenderers = { home: renderHome, schedule: renderSchedule, courts: renderCourts, live: renderLive, results: renderResults, standings: renderStandings, search: renderSearch };

function renderProjection(match) {
  document.body.classList.add("projection-mode");
  const state = match.summary ?? initialState();
  app.innerHTML = `<a class="back-link" href="./index.html">← 回到全部</a><section class="projection"><span class="eyebrow">${esc(match.stage)} · ${esc(match.status)}${match.court ? ` · 場地 ${esc(match.court)}` : ""}</span><h1>${esc(data.meta?.name ?? "第 4 題〈網球短盤賽〉")}</h1><div class="projection-score"><div><span>${esc(teamName(data, match.teamA))}</span><strong>${esc(state.score?.games?.A ?? 0)}</strong><b>${esc(state.display?.A ?? "0")}</b></div><i>:</i><div><span>${esc(teamName(data, match.teamB))}</span><strong>${esc(state.score?.games?.B ?? 0)}</strong><b>${esc(state.display?.B ?? "0")}</b></div></div><p class="projection-caption">${esc(describe(state))}</p>${match.winner ? `<p class="winner-line">獲勝：${esc(teamName(data, match.winner))}</p>` : ""}</section>`;
}

function render() {
  $("#header-title").textContent = data.meta?.name ?? "第 4 題〈網球短盤賽〉";
  const connection = $("#connection");
  connection.textContent = data.connected ? "已連線" : "離線";
  connection.classList.toggle("online", data.connected);
  connection.classList.toggle("offline", !data.connected);
  $("#offline-banner").hidden = data.connected;
  $("#updated-at").textContent = data.updatedAt ? `最後更新 ${new Date(data.updatedAt).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : "等待資料";
  const matchId = new URLSearchParams(location.search).get("match");
  if (matchId) {
    const match = data.matches?.[matchId];
    if (match) renderProjection(match);
    else app.innerHTML = `<div class="empty">找不到這場比賽。<p><a class="text-link" href="./index.html">回到全部</a></p></div>`;
    return;
  }
  document.body.classList.remove("projection-mode");
  app.innerHTML = `<nav class="tab-nav" aria-label="賽事分頁">${tabs.map(([key, label]) => `<button class="tab-button ${selectedTab === key ? "selected" : ""}" data-tab="${key}">${label}</button>`).join("")}</nav><section class="tab-content">${pageRenderers[selectedTab]()}</section>`;
}

app.addEventListener("click", event => {
  const tab = event.target.closest("[data-tab], [data-open-tab]");
  if (!tab) return;
  selectedTab = tab.dataset.tab ?? tab.dataset.openTab;
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
});
app.addEventListener("input", event => {
  if (event.target.id !== "search-input") return;
  const start = event.target.selectionStart;
  searchText = event.target.value;
  render();
  const input = $("#search-input");
  input?.focus();
  input?.setSelectionRange(start, start);
});

observeTournament(next => { data = next; render(); }, error => { app.innerHTML = `<div class="notice error">${esc(error.message)}</div>`; });
