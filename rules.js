// Pure rules for the short tennis match. A match state is always rebuilt from events.

export const ACTIONS = Object.freeze({
  A_POINT: Object.freeze({ type: "POINT", side: "A" }),
  B_POINT: Object.freeze({ type: "POINT", side: "B" }),
  A_TIEBREAK_POINT: Object.freeze({ type: "TIEBREAK_POINT", side: "A" }),
  B_TIEBREAK_POINT: Object.freeze({ type: "TIEBREAK_POINT", side: "B" }),
});

const SIDES = ["A", "B"];
const other = side => side === "A" ? "B" : "A";
const blankScore = () => ({ A: 0, B: 0 });

function baseState() {
  return {
    score: { games: blankScore(), points: blankScore() },
    games: [],
    currentSection: { type: "game", score: blankScore() },
    phase: "game",
    completed: false,
    winner: null,
    winMethod: null,
    display: { A: "0", B: "0", label: "局分" },
    eventsApplied: 0,
  };
}

function gamePointLabel(points) {
  return ["0", "15", "30", "40"][Math.min(points, 3)];
}

function updateDisplay(state) {
  if (state.phase === "tiebreak") {
    state.display = { A: String(state.score.points.A), B: String(state.score.points.B), label: "搶七" };
  } else {
    const { A, B } = state.score.points;
    if (A >= 3 && B >= 3) {
      if (A === B) state.display = { A: "平分", B: "平分", label: "局分" };
      else state.display = A > B
        ? { A: "占先", B: "平分", label: "局分" }
        : { A: "平分", B: "占先", label: "局分" };
    } else {
      state.display = { A: gamePointLabel(A), B: gamePointLabel(B), label: "局分" };
    }
  }
}

function closeSection(state, winner) {
  state.currentSection.winner = winner;
  state.games.push(state.currentSection);
  state.score.games[winner] += 1;
  state.score.points = blankScore();

  if (state.phase === "tiebreak") {
    state.score.games = winner === "A" ? { A: 4, B: 3 } : { A: 3, B: 4 };
    state.completed = true;
    state.winner = winner;
    state.winMethod = "tiebreak";
  } else if (state.score.games.A === 3 && state.score.games.B === 3) {
    state.phase = "tiebreak";
    state.currentSection = { type: "tiebreak", score: blankScore() };
  } else if (state.score.games[winner] === 4) {
    state.completed = true;
    state.winner = winner;
    state.winMethod = "four_games";
  } else {
    state.currentSection = { type: "game", score: blankScore() };
  }
}

export function canApply(state, action) {
  if (!state || typeof state !== "object") return { ok: false, reason: "比賽狀態無效" };
  if (state.completed) return { ok: false, reason: "比賽已結束，不能再計分" };
  if (!action || !SIDES.includes(action.side)) return { ok: false, reason: "動作必須指定 A 或 B 方" };
  const expectedType = state.phase === "tiebreak" ? "TIEBREAK_POINT" : "POINT";
  if (action.type !== expectedType) {
    return { ok: false, reason: state.phase === "tiebreak" ? "搶七中只能使用搶七得分動作" : "一般局中只能使用一般得分動作" };
  }
  return { ok: true, reason: null };
}

export function replay(events = []) {
  if (!Array.isArray(events)) throw new TypeError("events 必須是動作陣列");
  const state = baseState();
  for (const action of events) {
    const result = canApply(state, action);
    if (!result.ok) throw new RangeError(result.reason);
    const side = action.side;
    state.score.points[side] += 1;
    state.currentSection.score[side] += 1;
    state.eventsApplied += 1;

    if (state.phase === "tiebreak") {
      const { A, B } = state.score.points;
      if (Math.max(A, B) >= 7 && Math.abs(A - B) >= 2) closeSection(state, A > B ? "A" : "B");
    } else {
      const { A, B } = state.score.points;
      if (Math.max(A, B) >= 4 && Math.abs(A - B) >= 2) closeSection(state, A > B ? "A" : "B");
    }
    updateDisplay(state);
  }
  return state;
}

export function describe(state) {
  const { A, B } = state.display;
  const gameScore = `${state.score.games.A}:${state.score.games.B}`;
  if (state.completed) return `比賽結束｜${state.winner} 方獲勝（${gameScore}）`;
  if (state.phase === "tiebreak") return `搶七 ${A}:${B}（局數 ${gameScore}）`;
  return `局數 ${gameScore}｜${A}:${B}`;
}

export function roundRobin(teams) {
  if (!Array.isArray(teams) || teams.length !== 4) throw new RangeError("單循環賽必須剛好有 4 隊");
  if (new Set(teams).size !== 4) throw new RangeError("隊伍名稱不可重複");
  const matches = [];
  for (let i = 0; i < teams.length; i += 1) {
    for (let j = i + 1; j < teams.length; j += 1) matches.push({ home: teams[i], away: teams[j] });
  }
  return matches;
}

export function standings(teams, matches) {
  if (!Array.isArray(teams) || new Set(teams).size !== teams.length) throw new TypeError("teams 必須是名稱不重複的隊伍陣列");
  if (!Array.isArray(matches)) throw new TypeError("matches 必須是比賽陣列");
  const rows = teams.map((team, index) => ({
    rank: 0, team, played: 0, wins: 0, losses: 0, gamesWon: 0, gamesLost: 0,
    gameDifference: 0, headToHeadWins: 0, _index: index,
  }));
  const byTeam = new Map(rows.map(row => [row.team, row]));
  const completed = matches.filter(match => match && match.completed === true);
  for (const match of completed) {
    const a = match.teamA ?? match.home;
    const b = match.teamB ?? match.away;
    const winner = match.winner ?? (match.score?.A > match.score?.B ? a : match.score?.B > match.score?.A ? b : null);
    const gamesA = match.games?.A ?? match.score?.A;
    const gamesB = match.games?.B ?? match.score?.B;
    if (!byTeam.has(a) || !byTeam.has(b) || a === b || ![a, b].includes(winner) || !Number.isFinite(gamesA) || !Number.isFinite(gamesB)) continue;
    const rowA = byTeam.get(a), rowB = byTeam.get(b);
    rowA.played += 1; rowB.played += 1;
    rowA.gamesWon += gamesA; rowA.gamesLost += gamesB;
    rowB.gamesWon += gamesB; rowB.gamesLost += gamesA;
    byTeam.get(winner).wins += 1;
    byTeam.get(winner === a ? b : a).losses += 1;
  }
  for (const row of rows) row.gameDifference = row.gamesWon - row.gamesLost;

  // Head-to-head wins are counted only among teams tied on match wins.
  const winGroups = new Map();
  for (const row of rows) {
    const group = winGroups.get(row.wins) ?? [];
    group.push(row.team);
    winGroups.set(row.wins, group);
  }
  for (const match of completed) {
    const a = match.teamA ?? match.home, b = match.teamB ?? match.away;
    const winner = match.winner ?? (match.score?.A > match.score?.B ? a : match.score?.B > match.score?.A ? b : null);
    if (!byTeam.has(a) || !byTeam.has(b) || !winner) continue;
    const row = byTeam.get(winner);
    if (row && byTeam.get(a).wins === byTeam.get(b).wins && (winGroups.get(row.wins) ?? []).includes(a) && (winGroups.get(row.wins) ?? []).includes(b)) {
      row.headToHeadWins += 1;
    }
  }
  rows.sort((a, b) => b.wins - a.wins || b.headToHeadWins - a.headToHeadWins || b.gameDifference - a.gameDifference || b.gamesWon - a.gamesWon || a._index - b._index);
  rows.forEach((row, index) => { row.rank = index + 1; delete row._index; });
  return rows;
}
