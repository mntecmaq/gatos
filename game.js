window.addEventListener("error", (e) => {
  const el = document.getElementById("status");
  if (el) {
    el.className = "status error";
    el.textContent = `JS Erro: ${e.message} (L${e.lineno || "?"})`;
  }
});

window.addEventListener("DOMContentLoaded", () => {
  const statusEl = document.getElementById("status");
  try {
    const PALETTE = [
      "#374151", "#f6d365", "#c084fc", "#7dd3fc", "#b47b44", "#f87171",
      "#5b8def", "#78c878", "#f472b6", "#f59e0b", "#2dd4bf", "#e9a8a6", "#a3e635"
    ];
    const MAX_LIVES = 3;
    const MAX_HINTS = 2;
    const MAX_UNDOS = 2;
    const SOLVE_UNLOCK_LOSSES = 2;
    const SVG_NS = "http://www.w3.org/2000/svg";

    const DIFF_CONFIG = {
      easy:     { label: "Fácil",          sizes: [5, 6, 8, 10],      twist: 0.15 },
      easy_med: { label: "Fácil/Médio",    sizes: [6, 7, 9, 10],      twist: 0.35 },
      med_adv:  { label: "Médio/Avançado", sizes: [7, 8, 9, 10, 11],  twist: 0.58 },
      adv:      { label: "Avançado",       sizes: [8, 9, 10, 11, 12], twist: 0.78 },
      expert:   { label: "Especialista",   sizes: [9, 10, 11, 12],    twist: 0.94 }
    };

    const GAME_OVER_MSGS = [
      "Os gatos se esconderam de você, mas você tá ficando bom.",
      "Os gatos estão te dando trabalho, tenta de novo.",
      "Quase lá! Mais uma rodada e você lê o mapa de primeira.",
      "Eles escaparam pela fresta desta vez — bora gerar outro tabuleiro.",
      "Três escorregões não apagam a lógica. Tenta de novo!",
      "Os bigodes despistaram seu duplo toque. Próxima tentativa!",
      "Não foi dessa vez, mas o olho clínico já tá afiado."
    ];

    const WIN_MSGS = [
      "O nível era difícil, mas você fez parecer fácil.",
      "Lógica impecável, os gatos não tiveram chance.",
      "Mapa fechado sem um arranhão — aula de dedução.",
      "Cada gato no seu lugar exato. Zerou com classe!",
      "Nem o arrasto de ✕ te segurou. Mandou muito!",
      "Leitura limpa do começo ao fim, sem desperdício.",
      "Domínio total do tabuleiro — pode subir o sarrafo."
    ];

    const gameTimer = {
      startTime: 0,
      elapsedMs: 0,
      running: false,
      intervalId: null,
      el: document.getElementById("timer-display"),

      format(ms) {
        const totalSec = Math.floor(Math.max(0, ms) / 1000);
        const min = Math.floor(totalSec / 60);
        const sec = totalSec % 60;
        return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
      },

      render() {
        if (this.el) this.el.textContent = this.format(this.elapsedMs);
      },

      start(reset = false) {
        if (reset) this.elapsedMs = 0;
        this.startTime = Date.now() - this.elapsedMs;
        this.running = true;
        clearInterval(this.intervalId);
        this.intervalId = setInterval(() => {
          if (!this.running) return;
          this.elapsedMs = Date.now() - this.startTime;
          this.render();
        }, 250);
        this.render();
      },

      stop() {
        if (!this.running) return this.elapsedMs;
        this.elapsedMs = Date.now() - this.startTime;
        this.running = false;
        clearInterval(this.intervalId);
        this.render();
        return this.elapsedMs;
      },

      reset() {
        this.running = false;
        clearInterval(this.intervalId);
        this.elapsedMs = 0;
        this.render();
      }
    };

    const sizeSelect = document.getElementById("sizeSelect");
    const diffSelect = document.getElementById("diffSelect");
    const undoBtn = document.getElementById("undoBtn");
    const genBtn = document.getElementById("genBtn");
    const hintBtn = document.getElementById("hintBtn");
    const solveBtn = document.getElementById("solveBtn");
    const gridEl = document.getElementById("grid");
    const livesEl = document.getElementById("lives");
    const modalEl = document.getElementById("endModal");
    const modalEmojiEl = document.getElementById("modalEmoji");
    const modalTitleEl = document.getElementById("modalTitle");
    const modalTextEl = document.getElementById("modalText");
    const modalActionsEl = document.getElementById("modalActions");

    let N = 6, regions = [], state = [], savedBoardState = null, lastSolution = null;
    let showingSolution = false;
    let lives = MAX_LIVES, lastAnimatedLives = MAX_LIVES;
    let hintsUsed = 0, undosUsed = 0;
    let boardGameOvers = 0, gameOverCounted = false;
    let isDraggingX = false, dragSnapshotSaved = false;
    let lastTap = { key: null, time: 0, beforeState: null };
    let modalTimer = null, gameWon = false;
    let lastLoseIdx = -1, lastWinIdx = -1;
    let lastElapsedText = "00:00";
    let lastErrorUndo = null;
    const lockedCells = new Set();
    const errorCells = new Set();
    const cellKey = (r, c) => `${r},${c}`;
    const undoStack = [];

    function pickMsg(list, type) {
      let idx = Math.floor(Math.random() * list.length);
      if (type === "lose") {
        if (idx === lastLoseIdx) idx = (idx + 1) % list.length;
        lastLoseIdx = idx;
      } else {
        if (idx === lastWinIdx) idx = (idx + 1) % list.length;
        lastWinIdx = idx;
      }
      return list[idx];
    }

    function updateUndoButton() {
      const left = Math.max(0, MAX_UNDOS - undosUsed);
      undoBtn.textContent = `Desfazer (${left}/${MAX_UNDOS})`;
      const canUndoError = Boolean(lastErrorUndo) && !showingSolution && !gameWon && left > 0;
      const canUndoStack = !showingSolution && !gameWon && lives > 0 && left > 0 && undoStack.length > 0;
      undoBtn.disabled = !(canUndoError || canUndoStack);
    }

    function updateHintButton() {
      const left = Math.max(0, MAX_HINTS - hintsUsed);
      hintBtn.textContent = `Dica (${left}/${MAX_HINTS})`;
      hintBtn.disabled = showingSolution || gameWon || lives <= 0 || left <= 0;
    }

    function updateSolveButton() {
      if (showingSolution) {
        solveBtn.disabled = false;
        solveBtn.textContent = "Ver erros/marcas";
        return;
      }
      const unlocked = boardGameOvers >= SOLVE_UNLOCK_LOSSES;
      solveBtn.disabled = !unlocked || gameWon;
      solveBtn.textContent = unlocked ? "Ver solução" : `Resolver (${boardGameOvers}/${SOLVE_UNLOCK_LOSSES})`;
    }

    function toggleSolutionView() {
      const sol = lastSolution || solveBoard(state);
      if (!sol) {
        render("Sem solução nesta grade.", "error");
        return;
      }
      closeEndModal();
      if (!showingSolution) {
        gameTimer.stop();
        savedBoardState = cloneState();
        state = Array.from({ length: N }, () => Array(N).fill(0));
        sol.forEach(([r, c]) => { state[r][c] = 1; });
        showingSolution = true;
        updateSolveButton();
        updateHintButton();
        updateUndoButton();
        render("Exibindo solução. Clique em 'Ver erros/marcas' para voltar.", "");
      } else {
        if (savedBoardState) {
          restoreSnapshot(savedBoardState);
        }
        showingSolution = false;
        if (!gameWon && lives > 0) gameTimer.start(false);
        updateSolveButton();
        updateHintButton();
        updateUndoButton();
        render("", "");
      }
    }

    function retrySameBoard() {
      closeEndModal();
      showingSolution = false;
      savedBoardState = null;
      lastErrorUndo = null;
      lockedCells.clear();
      errorCells.clear();
      gameWon = false;
      gameOverCounted = false;
      hintsUsed = 0;
      undosUsed = 0;
      lives = MAX_LIVES;
      lastAnimatedLives = MAX_LIVES;
      undoStack.length = 0;
      lastTap = { key: null, time: 0, beforeState: null };
      state = Array.from({ length: N }, () => Array(N).fill(0));
      updateSolveButton();
      updateHintButton();
      updateUndoButton();
      gameTimer.start(true);
      render("", "");
    }

    function openEndModal(type) {
      clearTimeout(modalTimer);
      modalActionsEl.innerHTML = "";

      if (type === "win") {
        modalEmojiEl.textContent = "😻";
        modalTitleEl.textContent = "Parabéns!";
        modalTextEl.textContent = `${pickMsg(WIN_MSGS, "win")} Tempo: ${lastElapsedText}.`;

        const nextBtn = document.createElement("button");
        nextBtn.type = "button";
        nextBtn.className = "win-btn";
        nextBtn.textContent = "Próximo nível";
        nextBtn.onclick = () => startLevel(N, true);
        modalActionsEl.appendChild(nextBtn);
      } else {
        modalEmojiEl.textContent = "😿";
        modalTitleEl.textContent = "Não foi dessa vez";
        modalTextEl.textContent = `${pickMsg(GAME_OVER_MSGS, "lose")} Tempo: ${lastElapsedText}.`;

        if (lastErrorUndo && undosUsed < MAX_UNDOS) {
          const saveBtn = document.createElement("button");
          saveBtn.type = "button";
          saveBtn.className = "alt-btn";
          saveBtn.textContent = "Desfazer erro e salvar vida";
          saveBtn.onclick = undo;
          modalActionsEl.appendChild(saveBtn);
        }

        if (boardGameOvers >= SOLVE_UNLOCK_LOSSES) {
          const solBtn = document.createElement("button");
          solBtn.type = "button";
          solBtn.className = "alt-btn";
          solBtn.textContent = "Ver solução";
          solBtn.onclick = toggleSolutionView;
          modalActionsEl.appendChild(solBtn);

          const nextBtn = document.createElement("button");
          nextBtn.type = "button";
          nextBtn.className = "primary";
          nextBtn.textContent = "Próximo nível";
          nextBtn.onclick = () => startLevel(N, true);
          modalActionsEl.appendChild(nextBtn);
        } else {
          const retryBtn = document.createElement("button");
          retryBtn.type = "button";
          retryBtn.className = "primary";
          retryBtn.textContent = "Tentar a mesma grade";
          retryBtn.onclick = retrySameBoard;
          modalActionsEl.appendChild(retryBtn);
        }
      }

      modalEl.classList.add("open");
    }

    function closeEndModal() {
      clearTimeout(modalTimer);
      modalEl.classList.remove("open");
    }

    function createFishSvg() {
      const svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("viewBox", "0 0 36 24");
      svg.setAttribute("aria-hidden", "true");
      const parts = [
        { d: "M27 12 L35 5 L33 12 L35 19 Z", fill: "#f59e0b" },
        { d: "M4 12 C8 5, 19 4, 29 12 C19 20, 8 19, 4 12 Z", fill: "#fbbf24" },
        { d: "M14 7 L18 2 L20 7 Z", fill: "#f59e0b" }
      ];
      for (const p of parts) {
        const path = document.createElementNS(SVG_NS, "path");
        path.setAttribute("d", p.d);
        path.setAttribute("fill", p.fill);
        path.setAttribute("class", "fish-part");
        svg.appendChild(path);
      }
      const eye = document.createElementNS(SVG_NS, "circle");
      eye.setAttribute("cx", "10"); eye.setAttribute("cy", "10.5"); eye.setAttribute("r", "1.6");
      eye.setAttribute("fill", "#1c2028");
      svg.appendChild(eye);
      return svg;
    }

    function buildLivesUI() {
      livesEl.innerHTML = "";
      for (let i = 0; i < MAX_LIVES; i++) {
        const span = document.createElement("span");
        span.className = "fish-life";
        span.appendChild(createFishSvg());
        livesEl.appendChild(span);
      }
    }

    function renderLives() {
      const spans = livesEl.querySelectorAll(".fish-life");
      spans.forEach((el, idx) => {
        const isLost = idx >= lives;
        const wasLost = idx >= lastAnimatedLives;
        el.classList.toggle("lost", isLost);
        if (isLost && !wasLost) {
          el.classList.remove("animate-lost");
          void el.offsetWidth;
          el.classList.add("animate-lost");
        }
      });
      lastAnimatedLives = lives;
    }

    function cloneState() {
      return {
        board: state.map(row => row.slice()),
        locked: Array.from(lockedCells),
        errors: Array.from(errorCells)
      };
    }

    function restoreSnapshot(snap) {
      if (!snap) return;
      if (Array.isArray(snap.board)) {
        state = snap.board.map(row => row.slice());
        lockedCells.clear();
        errorCells.clear();
        if (Array.isArray(snap.locked)) snap.locked.forEach(k => lockedCells.add(k));
        if (Array.isArray(snap.errors)) snap.errors.forEach(k => errorCells.add(k));
      } else {
        state = snap.map(row => row.slice());
      }
    }

    function pushUndo(snapshot = null) {
      const snap = snapshot || cloneState();
      const prev = undoStack[undoStack.length - 1];
      const serialized = JSON.stringify(snap);
      if (prev && JSON.stringify(prev) === serialized) return;
      undoStack.push(JSON.parse(serialized));
      if (undoStack.length > 50) undoStack.shift();
      updateUndoButton();
    }

    function clearErrorMarkOnCell(key) {
      if (!key) return;
      const [r, c] = key.split(",").map(Number);
      if (!Number.isNaN(r) && !Number.isNaN(c) && state[r] && state[r][c] !== undefined) {
        state[r][c] = 0;
      }
      lockedCells.delete(key);
      errorCells.delete(key);
    }

    function undo() {
      if (showingSolution || gameWon) return;

      if (lastErrorUndo) {
        if (undosUsed >= MAX_UNDOS) {
          render(`Limite de ${MAX_UNDOS} desfazer(es) atingido nesta grade.`, "error");
          updateUndoButton();
          return;
        }
        const errSnap = lastErrorUndo;
        lastErrorUndo = null;
        if (lives <= 0 && gameOverCounted) {
          boardGameOvers = Math.max(0, boardGameOvers - 1);
          gameOverCounted = false;
        }
        undoStack.length = 0;
        restoreSnapshot({
          board: errSnap.board,
          locked: errSnap.locked,
          errors: errSnap.errors || []
        });
        clearErrorMarkOnCell(errSnap.errorKey);
        lives = Math.min(MAX_LIVES, errSnap.livesBefore);
        lastAnimatedLives = lives;
        undosUsed++;
        showingSolution = false;
        savedBoardState = null;
        closeEndModal();
        gameTimer.start(false);
        updateSolveButton();
        updateHintButton();
        updateUndoButton();
        render(`Erro desfeito! Célula normalizada e vida restaurada (${undosUsed}/${MAX_UNDOS}).`, "");
        return;
      }

      if (lives <= 0) return;
      if (undosUsed >= MAX_UNDOS) {
        render(`Limite de ${MAX_UNDOS} desfazer(es) atingido nesta grade.`, "error");
        updateUndoButton();
        return;
      }
      if (!undoStack.length) return;
      const prevSnap = undoStack.pop();
      restoreSnapshot(prevSnap);
      if (prevSnap && prevSnap.lastErrorKey) {
        clearErrorMarkOnCell(prevSnap.lastErrorKey);
      }
      undosUsed++;
      const left = MAX_UNDOS - undosUsed;
      updateUndoButton();
      render(`Jogada desfeita! Restam ${left} desfazer(es).`, "");
    }

    function getConflicts() {
      const cats = [];
      for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (state[r][c] === 1) cats.push([r, c]);
      const bad = new Set();
      const byR = {}, byC = {}, byK = {};
      for (const [r, c] of cats) {
        (byR[r] ||= []).push([r, c]);
        (byC[c] ||= []).push([r, c]);
        const k = regions[r][c];
        if (k !== 0) (byK[k] ||= []).push([r, c]);
      }
      for (const grp of [...Object.values(byR), ...Object.values(byC), ...Object.values(byK)]) {
        if (grp.length > 1) grp.forEach(([r, c]) => bad.add(`${r},${c}`));
      }
      for (let i = 0; i < cats.length; i++) {
        for (let j = i + 1; j < cats.length; j++) {
          const [r1, c1] = cats[i], [r2, c2] = cats[j];
          if (Math.abs(r1 - r2) <= 1 && Math.abs(c1 - c2) <= 1) {
            bad.add(`${r1},${c1}`); bad.add(`${r2},${c2}`);
          }
        }
      }
      return bad;
    }

    function findCatViolations(r, c) {
      const reg = regions[r][c];
      const reasons = [], blockers = [];
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          if (i === r && j === c) continue;
          if (state[i][j] !== 1) continue;
          if (reg !== 0 && regions[i][j] === reg) { reasons.push("mesma cor"); blockers.push([i, j]); }
          if (i === r || j === c) { reasons.push(i === r ? "mesma linha" : "mesma coluna"); blockers.push([i, j]); }
          if (Math.abs(i - r) <= 1 && Math.abs(j - c) <= 1) { reasons.push("gatos se tocando"); blockers.push([i, j]); }
        }
      }
      return { reasons: [...new Set(reasons)], blockers };
    }

    function isSolutionCat(r, c) {
      if (!Array.isArray(lastSolution) || lastSolution.length === 0) return true;
      return lastSolution.some(([sr, sc]) => sr === r && sc === c);
    }

    function flashRejectedCells(coords) {
      const children = gridEl.children;
      for (const [rr, cc] of coords) {
        const el = children[rr * N + cc];
        if (!el) continue;
        el.classList.remove("rejected");
        void el.offsetWidth;
        el.classList.add("rejected");
      }
    }

    function solveBoard(preset = null) {
      const usedC = new Set(), usedK = new Set(), chosen = [];
      const fixed = preset || Array.from({ length: N }, () => Array(N).fill(0));
      for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
        if (fixed[r][c] === 1) {
          const k = regions[r][c];
          if (k === 0 || usedC.has(c) || usedK.has(k)) return null;
          if (chosen.some(([pr, pc]) => Math.abs(pr - r) <= 1 && Math.abs(pc - c) <= 1)) return null;
          usedC.add(c); usedK.add(k); chosen.push([r, c]);
        }
      }
      function bt(r) {
        if (r === N) return [...chosen];
        if (chosen.some(([pr]) => pr === r)) return bt(r + 1);
        for (let c = 0; c < N; c++) {
          if (fixed[r][c] === 2) continue;
          const k = regions[r][c];
          if (k === 0 || usedC.has(c) || usedK.has(k)) continue;
          if (chosen.some(([pr, pc]) => Math.abs(pr - r) <= 1 && Math.abs(pc - c) <= 1)) continue;
          usedC.add(c); usedK.add(k); chosen.push([r, c]);
          const res = bt(r + 1);
          if (res) return res;
          chosen.pop(); usedC.delete(c); usedK.delete(k);
        }
        return null;
      }
      return bt(0);
    }

    function generateLevel(n, twist = 0.5) {
      const cats = [], usedCols = new Set();
      function placeCats(r) {
        if (r === n) return true;
        const cols = [...Array(n).keys()].sort(() => Math.random() - 0.5);
        for (const c of cols) {
          if (usedCols.has(c)) continue;
          if (cats.some(([pr, pc]) => Math.abs(pr - r) <= 1 && Math.abs(pc - c) <= 1)) continue;
          usedCols.add(c); cats.push([r, c]);
          if (placeCats(r + 1)) return true;
          cats.pop(); usedCols.delete(c);
        }
        return false;
      }
      if (!placeCats(0)) return null;

      const grid = Array.from({ length: n }, () => Array(n).fill(0));
      const counts = Array(n + 1).fill(0);
      const queue = [];
      cats.forEach(([r, c], idx) => {
        const id = idx + 1;
        grid[r][c] = id; counts[id] = 1; queue.push([r, c, id]);
      });

      const dirs = [[1,0],[-1,0],[0,1],[0,-1]];
      while (queue.length) {
        queue.sort((a, b) => {
          const sizeDiff = counts[a[2]] - counts[b[2]];
          if (sizeDiff !== 0) return sizeDiff;
          return Math.random() < twist ? (Math.random() - 0.5) : 0;
        });
        const [r, c, id] = queue.shift();
        const shuffled = [...dirs].sort(() => Math.random() - 0.5);
        for (const [dr, dc] of shuffled) {
          const nr = r + dr, nc = c + dc;
          if (nr >= 0 && nr < n && nc >= 0 && nc < n && grid[nr][nc] === 0) {
            grid[nr][nc] = id; counts[id]++; queue.push([nr, nc, id]);
          }
        }
      }
      return { regions: grid, solution: cats };
    }

    function triggerGameOver() {
      if (gameOverCounted) return;
      gameOverCounted = true;
      boardGameOvers++;
      savedBoardState = cloneState();
      const finalMs = gameTimer.stop();
      lastElapsedText = gameTimer.format(finalMs);
      updateSolveButton();
      updateHintButton();
      updateUndoButton();
      modalTimer = setTimeout(() => openEndModal("lose"), 380);
    }

    function handleCellPointerDown(e, r, c) {
      e.preventDefault();
      if (showingSolution) return;
      if (lives <= 0) { openEndModal("lose"); return; }
      if (gameWon) return;

      const key = cellKey(r, c);
      if (lockedCells.has(key)) {
        render("Célula travada (acerto ou erro já confirmado). Use Desfazer se for erro.", "");
        return;
      }

      const before = cloneState();
      const now = Date.now();

      if (lastTap.key === key && (now - lastTap.time) < 280) {
        const baseState = lastTap.beforeState || before;
        lastTap = { key: null, time: 0, beforeState: null };
        isDraggingX = false;
        restoreSnapshot(baseState);
        pushUndo(baseState);

        if (state[r][c] === 1) {
          state[r][c] = 0;
          lastErrorUndo = null;
          render("", "");
          return;
        }

        const { reasons, blockers } = findCatViolations(r, c);
        const matchesSolution = isSolutionCat(r, c);

        if (reasons.length > 0 || !matchesSolution) {
          const allReasons = [...reasons];
          if (!matchesSolution) allReasons.push("posição incorreta para este mapa");

          const livesBeforeError = lives;
          const snapBeforeError = cloneState();

          state[r][c] = 2;
          lockedCells.add(key);
          errorCells.add(key);
          lives = Math.max(0, lives - 1);
          lastErrorUndo = {
            board: snapBeforeError.board,
            locked: snapBeforeError.locked,
            errors: snapBeforeError.errors,
            livesBefore: livesBeforeError,
            errorKey: key
          };

          render(`Erro (${allReasons.join(", ")}) — ✕ travado em vermelho. Desfazer normaliza e salva a vida.`, "error");
          flashRejectedCells([[r, c], ...blockers]);
          if (lives <= 0) triggerGameOver();
          return;
        }

        state[r][c] = 1;
        lockedCells.add(key);
        lastErrorUndo = null;
        render("", "");
        return;
      }

      if (state[r][c] === 1) {
        lastTap = { key: null, time: 0, beforeState: null };
        pushUndo(before);
        state[r][c] = 0;
        lastErrorUndo = null;
        render("", "");
        return;
      }

      pushUndo(before);
      lastTap = { key, time: now, beforeState: before };
      dragSnapshotSaved = true;
      state[r][c] = state[r][c] === 2 ? 0 : 2;
      isDraggingX = state[r][c] === 2;
      if (isDraggingX) lastErrorUndo = null;
      render("", "");
    }

    function handleCellPointerEnter(r, c) {
      if (lives <= 0 || gameWon || showingSolution) return;
      if (lockedCells.has(cellKey(r, c))) return;
      if (isDraggingX && state[r][c] === 0) {
        if (!dragSnapshotSaved) { pushUndo(); dragSnapshotSaved = true; }
        state[r][c] = 2;
        lastErrorUndo = null;
        render("", "");
      }
    }

    function render(customMsg = "", msgType = "") {
      const avail = Math.min(window.innerWidth - 36, 460);
      const size = Math.max(22, Math.floor((avail - (N - 1) * 2) / N));
      gridEl.style.gridTemplateColumns = `repeat(${N}, ${size}px)`;
      gridEl.innerHTML = "";

      const conflicts = getConflicts();
      renderLives();
      updateHintButton();
      updateUndoButton();

      let catCount = 0;
      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          if (state[r][c] === 1) catCount++;
          const key = cellKey(r, c);
          const isLocked = !showingSolution && lockedCells.has(key);
          const isErrorLocked = !showingSolution && errorCells.has(key);
          const cell = document.createElement("div");
          const k = regions[r][c];
          const isEmpty = state[r][c] === 0;
          cell.className =
            "cell" +
            (isEmpty ? " empty" : "") +
            (conflicts.has(key) ? " conflict" : "") +
            (isLocked ? " locked" : "") +
            (isErrorLocked ? " error-locked" : "");
          cell.dataset.reg = String(k);
          cell.style.width = `${size}px`; cell.style.height = `${size}px`;
          cell.style.fontSize = `${Math.max(11, Math.floor(size * 0.52))}px`;
          cell.style.background = PALETTE[k % PALETTE.length];
          cell.style.color = k === 0 ? "#cbd5e1" : "#16181d";
          if (state[r][c] === 1) cell.textContent = "🐱";
          else if (state[r][c] === 2) cell.textContent = "✕";

          cell.onpointerdown = (e) => handleCellPointerDown(e, r, c);
          cell.onpointerenter = () => handleCellPointerEnter(r, c);
          gridEl.appendChild(cell);
        }
      }

      const diffLabel = DIFF_CONFIG[diffSelect.value]?.label || "Médio/Avançado";
      const wonNow = !showingSolution && catCount === N && conflicts.size === 0;

      if (customMsg) {
        statusEl.className = `status ${msgType}`;
        statusEl.textContent = customMsg;
      } else if (lives <= 0) {
        statusEl.className = "status error";
        statusEl.textContent = `Não foi dessa vez (${lastElapsedText}), tente novamente.`;
      } else if (wonNow) {
        if (!gameWon) {
          gameWon = true;
          const finalMs = gameTimer.stop();
          lastElapsedText = gameTimer.format(finalMs);
          updateSolveButton();
          updateHintButton();
          updateUndoButton();
          modalTimer = setTimeout(() => openEndModal("win"), 320);
        }
        statusEl.className = "status win";
        statusEl.textContent = `Nível concluído em ${lastElapsedText}!`;
      } else {
        statusEl.className = "status";
        statusEl.textContent = `${diffLabel} · Gatos: ${catCount}/${N} · Vidas: ${lives}/${MAX_LIVES}`;
      }
    }

    function startLevel(n, useDifficultyPool = false) {
      closeEndModal();
      gameWon = false;
      showingSolution = false;
      savedBoardState = null;
      lastErrorUndo = null;
      lockedCells.clear();
      errorCells.clear();
      hintsUsed = 0;
      undosUsed = 0;
      boardGameOvers = 0;
      gameOverCounted = false;
      lastElapsedText = "00:00";

      const cfg = DIFF_CONFIG[diffSelect.value] || DIFF_CONFIG.med_adv;
      if (useDifficultyPool && cfg.sizes.length) {
        const pool = cfg.sizes;
        n = pool[Math.floor(Math.random() * pool.length)];
        sizeSelect.value = String(n);
      }

      N = n;
      lives = MAX_LIVES; lastAnimatedLives = MAX_LIVES;
      undoStack.length = 0;
      lastTap = { key: null, time: 0, beforeState: null };

      let lvl = null;
      for (let tent = 0; tent < 25; tent++) {
        const cand = generateLevel(N, cfg.twist);
        if (!cand) continue;
        regions = cand.regions;
        if (solveBoard()) { lvl = cand; break; }
      }
      if (!lvl) {
        regions = Array.from({ length: N }, () => Array(N).fill(0));
        lastSolution = null;
      } else {
        regions = lvl.regions;
        lastSolution = lvl.solution;
      }
      state = Array.from({ length: N }, () => Array(N).fill(0));
      updateSolveButton();
      updateHintButton();
      updateUndoButton();
      gameTimer.start(true);
      render("", "");
    }

    window.addEventListener("pointerup", () => { isDraggingX = dragSnapshotSaved = false; });
    window.addEventListener("pointercancel", () => { isDraggingX = dragSnapshotSaved = false; });

    undoBtn.onclick = undo;
    sizeSelect.onchange = (e) => startLevel(Number(e.target.value), false);
    diffSelect.onchange = () => startLevel(N, true);
    genBtn.onclick = () => startLevel(N, false);

    solveBtn.onclick = () => {
      if (showingSolution) {
        toggleSolutionView();
        return;
      }
      if (boardGameOvers < SOLVE_UNLOCK_LOSSES) {
        const faltam = SOLVE_UNLOCK_LOSSES - boardGameOvers;
        render(`Resolver bloqueado: faltam ${faltam} game over(s) nesta grade.`, "error");
        return;
      }
      toggleSolutionView();
    };

    hintBtn.onclick = () => {
      if (showingSolution) return;
      if (lives <= 0) { openEndModal("lose"); return; }
      if (gameWon) return;
      if (hintsUsed >= MAX_HINTS) {
        render(`Limite de ${MAX_HINTS} dicas atingido nesta grade.`, "error");
        updateHintButton();
        return;
      }
      const sol = lastSolution || solveBoard(state);
      if (!sol) { render("Sem solução com o estado atual.", "error"); return; }
      const missing = sol.find(([r, c]) => state[r][c] !== 1);
      if (missing) {
        pushUndo();
        hintsUsed++;
        const [r, c] = missing;
        state[r][c] = 1;
        lockedCells.add(cellKey(r, c));
        lastErrorUndo = null;
        const left = MAX_HINTS - hintsUsed;
        render(`Dica aplicada e travada! Restam ${left} dica(s) nesta grade.`, "");
      }
    };

    buildLivesUI();
    startLevel(6, false);
  } catch (err) {
    statusEl.className = "status error";
    statusEl.textContent = "Erro ao iniciar: " + (err && err.message ? err.message : String(err));
  }
});