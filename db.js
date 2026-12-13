import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  getDatabase, onValue, push, ref, runTransaction, update,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";
import { firebaseConfig } from "./config.js";
import { ACTIONS, canApply, replay, roundRobin, standings } from "./rules.js";

const DEMO_TEAMS = [
  { id: "team-breeze", name: "海風隊", players: ["林小雨", "陳小海"] },
  { id: "team-ridge", name: "山嵐隊", players: ["周星禾", "李晨光"] },
  { id: "team-comet", name: "星火隊", players: ["吳子晴", "王北辰"] },
  { id: "team-dawn", name: "晨光隊", players: ["許安然", "張明澄"] },
];

let app = null;
let auth = null;
let database = null;

export function isConfigured() {
  return Boolean(firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.databaseURL &&
    firebaseConfig.projectId && firebaseConfig.appId);
}

function ensureFirebase() {
  if (!isConfigured()) throw new Error("尚未設定 Firebase。請先在 config.js 貼上 Web app 設定，包含 databaseURL。");
  if (!app) {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    database = getDatabase(app);
  }
  return { auth, database };
}

export function observeAuth(callback, onError = () => {}) {
  try {
    const { auth: firebaseAuth } = ensureFirebase();
    return onAuthStateChanged(firebaseAuth, callback, onError);
  } catch (error) {
    callback(null, error);
    return () => {};
  }
}

export async function signIn(email, password) {
  const { auth: firebaseAuth } = ensureFirebase();
  return signInWithEmailAndPassword(firebaseAuth, email, password);
}

export async function signOutCurrentUser() {
  const { auth: firebaseAuth } = ensureFirebase();
  return signOut(firebaseAuth);
}

export function observeTournament(callback, onError = () => {}) {
  let databaseRef;
  try {
    ({ database: databaseRef } = ensureFirebase());
  } catch (error) {
    onError(error);
    return () => {};
  }
  const snapshot = { meta: null, teams: {}, matches: {}, events: {}, courts: {}, connected: false, updatedAt: null };
  const off = [];
  // Root transactions need a cached root snapshot. Listening only to child paths
  // can leave runTransaction(ref(database)) with null before the first root read.
  off.push(onValue(ref(databaseRef), value => {
    const root = value.val() ?? {};
    snapshot.meta = root.meta ?? null;
    snapshot.teams = root.teams ?? {};
    snapshot.matches = root.matches ?? {};
    snapshot.events = root.events ?? {};
    snapshot.courts = root.courts ?? {};
    snapshot.updatedAt = Date.now();
    callback({ ...snapshot });
  }, onError));
  off.push(onValue(ref(databaseRef, ".info/connected"), value => {
    snapshot.connected = value.val() === true;
    callback({ ...snapshot });
  }, onError));
  return () => off.forEach(unsubscribe => unsubscribe());
}

function emptyMatchState() {
  return replay([]);
}

export async function resetDemoData() {
  const { database: databaseRef } = ensureFirebase();
  const pairs = roundRobin(DEMO_TEAMS.map(team => team.id));
  const matches = {};
  pairs.forEach((pair, index) => {
    const id = `rr-${index + 1}`;
    matches[id] = {
      id, stage: "循環賽", teamA: pair.home, teamB: pair.away, court: null,
      status: "未開始", summary: emptyMatchState(), winner: null,
    };
  });
  await update(ref(databaseRef), {
    meta: { name: "第 4 題〈網球短盤賽〉", createdAt: Date.now(), version: "v1" },
    teams: Object.fromEntries(DEMO_TEAMS.map(team => [team.id, team])),
    matches,
    events: null,
    courts: { court1: null, court2: null },
  });
}

async function mutateRoot(mutator) {
  const { database: databaseRef } = ensureFirebase();
  let failure = null;
  const result = await runTransaction(ref(databaseRef), current => {
    failure = null;
    if (!current || typeof current !== "object") {
      failure = "資料庫尚未準備好，請先重設示範資料";
      return;
    }
    const next = JSON.parse(JSON.stringify(current));
    try {
      mutator(next);
    } catch (error) {
      failure = error.message || "資料更新失敗";
      return;
    }
    return next;
  }, { applyLocally: false });
  if (!result.committed) throw new Error(failure || "資料已由其他計分台更新，請重新確認後再試");
  return result.snapshot.val();
}

function eventsFor(root, matchId) {
  const source = root.events?.[matchId] ?? {};
  return Object.entries(source).sort((a, b) => (a[1]?.seq ?? 0) - (b[1]?.seq ?? 0) || a[0].localeCompare(b[0]));
}

function matchState(root, matchId) {
  const events = eventsFor(root, matchId).map(([, event]) => event.action);
  return replay(events);
}

function courtIsFree(root, courtId, matchId = null) {
  const occupant = root.courts?.[courtId];
  return !occupant || occupant === matchId;
}

export async function startMatch(matchId, courtNumber) {
  const courtId = `court${courtNumber}`;
  return mutateRoot(root => {
    const match = root.matches?.[matchId];
    if (!match) throw new Error("找不到這場比賽");
    if (match.status !== "未開始") throw new Error("只有未開始的比賽可以開始");
    if (!courtIsFree(root, courtId)) throw new Error(`場地 ${courtNumber} 已有進行中的比賽`);
    match.court = String(courtNumber);
    match.status = "進行中";
    match.summary = matchState(root, matchId);
    root.courts ??= { court1: null, court2: null };
    root.courts[courtId] = matchId;
  });
}

export async function applyScoreAction(matchId, action) {
  const eventRef = push(ref(ensureFirebase().database, `events/${matchId}`));
  const eventId = eventRef.key;
  const at = Date.now();
  if (!eventId) throw new Error("無法建立事件紀錄");
  return mutateRoot(root => {
    const match = root.matches?.[matchId];
    if (!match) throw new Error("找不到這場比賽");
    if (match.status !== "進行中") throw new Error("這場比賽目前不是進行中狀態");
    const courtId = `court${match.court}`;
    if (root.courts?.[courtId] !== matchId) throw new Error("場地狀態已改變，請重新整理計分台");
    const state = matchState(root, matchId);
    const permission = canApply(state, action);
    if (!permission.ok) throw new Error(permission.reason);
    const stateAfter = replay([...eventsFor(root, matchId).map(([, event]) => event.action), action]);
    const existing = eventsFor(root, matchId);
    root.events ??= {};
    root.events[matchId] ??= {};
    root.events[matchId][eventId] = { action, at, seq: existing.length + 1 };
    match.summary = stateAfter;
    if (stateAfter.completed) {
      match.status = "已結束";
      match.winner = stateAfter.winner === "A" ? match.teamA : match.teamB;
      match.completedAt = at;
      root.courts[courtId] = null;
    }
  });
}

export async function undoLastAction(matchId) {
  return mutateRoot(root => {
    const match = root.matches?.[matchId];
    if (!match || match.status !== "進行中") throw new Error("只能復原進行中比賽的上一筆得分");
    const history = eventsFor(root, matchId);
    if (!history.length) throw new Error("目前沒有可復原的得分");
    const [lastId] = history.at(-1);
    delete root.events[matchId][lastId];
    const state = matchState(root, matchId);
    match.summary = state;
    match.winner = null;
    delete match.completedAt;
  });
}

export async function reopenMatch(matchId, courtNumber) {
  const courtId = `court${courtNumber}`;
  return mutateRoot(root => {
    const match = root.matches?.[matchId];
    if (!match || match.status !== "已結束") throw new Error("只有已結束的比賽可以重開");
    if (!courtIsFree(root, courtId)) throw new Error(`場地 ${courtNumber} 已有進行中的比賽`);
    const history = eventsFor(root, matchId);
    if (!history.length) throw new Error("找不到最後一筆得分，無法重開");
    delete root.events[matchId][history.at(-1)[0]];
    match.summary = matchState(root, matchId);
    match.status = "進行中";
    match.court = String(courtNumber);
    match.winner = null;
    delete match.completedAt;
    root.courts[courtId] = matchId;
  });
}

export async function createFinalMatch() {
  return mutateRoot(root => {
    const roundMatches = Object.values(root.matches ?? {}).filter(match => match.stage === "循環賽");
    if (roundMatches.length !== 6 || roundMatches.some(match => match.status !== "已結束")) {
      throw new Error("6 場循環賽都結束後才能產生決賽");
    }
    if (root.matches["final-1"]) throw new Error("決賽已經產生");
    const ranking = standings(Object.keys(root.teams ?? {}), roundMatches.map(match => ({
      teamA: match.teamA,
      teamB: match.teamB,
      winner: match.winner,
      games: match.summary?.score?.games,
      completed: true,
    })));
    if (ranking.length < 2) throw new Error("無法計算決賽隊伍");
    root.matches["final-1"] = {
      id: "final-1", stage: "決賽", teamA: ranking[0].team, teamB: ranking[1].team,
      court: null, status: "未開始", summary: emptyMatchState(), winner: null,
    };
  });
}

export { ACTIONS };
