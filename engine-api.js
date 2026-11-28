/**
 * Pont entre l'interface SAM_brk et le moteur Deep_Brk HORS LIGNE (WebAssembly, execute dans le telephone / la tablette).
 * Meme interface que l'ancien engine-api.js (Torquemada) : l'interface ne voit pas la difference.
 * Les coups sont calcules par le serveur Deep_Brk ; les coups noirs gardent la convention de l'ancien moteur
 * (masques from_xor_to / captures / mask en miroir pour les noirs, cases from/to/path en numeros reels 1..32).
 */
const rev32 = (x) => { let r = 0; for (let i = 0; i < 32; i++) if ((x >>> i) & 1) r |= (1 << (31 - i)); return r >>> 0; };
const pop32 = (x) => { x = x >>> 0; let c = 0; while (x) { x &= x - 1; c++; } return c; };
const BASE = new URL('./', import.meta.url).href;   // dossier de la page (tout est local, aucun serveur)

export class EngineAPI {
    constructor() {
        this.isReady = false; this.onReady = null;
        this.cache = new Map(); this.stopRequested = false; this.searching = 0; this.stopTimer = null;
    }

    async init() {
        // petit moteur sur le fil principal : generation des coups (instantanee) ; le calcul se fait dans un Worker
        const { instance } = await WebAssembly.instantiate(await (await fetch(BASE + 'deepbrk.wasm')).arrayBuffer(), { env: { js_now: () => performance.now() } });
        this.X = instance.exports; if (this.X.__wasm_call_ctors) this.X.__wasm_call_ctors();
        this.worker = new Worker(BASE + 'deepbrk-worker.js');
        this.jobs = new Map(); this.jobId = 0;
        const info = await new Promise((res, rej) => {
            this.worker.onmessage = (e) => {
                const m = e.data;
                if (m.type === 'ready') res(m); else if (m.type === 'error') rej(new Error(m.message));
                else if (m.type === 'progress') { const el = document.getElementById('loading-status') || document.querySelector('#loading p'); if (el) el.textContent = 'Chargement des finales... ' + m.n + '/' + m.total; }
                else if (m.type === 'info') { const j = this.jobs.get(m.id); if (j && j.onInfo) j.onInfo(m.text); }
                else if (m.type === 'result') { const j = this.jobs.get(m.id); if (j) { this.jobs.delete(m.id); j.resolve(m.text); } }
            };
            this.worker.onerror = (e) => rej(new Error('Worker : ' + (e.message || 'erreur')));
            const maxP = +(new URLSearchParams(location.search).get('pieces') || 4);
            this.worker.postMessage({ cmd: 'init', base: BASE, maxPieces: maxP, hash: 24 });
        });
        this.engineInfo = info; this.isReady = true; if (this.onReady) this.onReady();
    }

    _q(b) { return `w=${b.white >>> 0}&b=${b.black >>> 0}&k=${b.kings >>> 0}&t=${b.whiteToMove ? 1 : 0}`; }
    _key(b) { return `${b.white >>> 0},${b.black >>> 0},${b.kings >>> 0},${b.whiteToMove ? 1 : 0}`; }

    _mk(board, f) {
        const white = board.whiteToMove;
        const from = +f[0], to = +f[1], cap = (+f[2]) >>> 0;
        const path0 = f[7].split(',').map(Number);
        let fxt = (((1 << from) ^ (1 << to)) >>> 0), mask = 0;
        for (const s of path0) mask = (mask | (1 << s)) >>> 0;
        mask = (mask | cap) >>> 0;
        let capm = cap;
        if (!white) { fxt = rev32(fxt); capm = rev32(cap); }   // le masque 'mask' reste en cases reelles
        const path = path0.map(s => s + 1);
        const isCapture = cap !== 0;
        return {
            from_xor_to: fxt, captures: capm, path, from: from + 1, to: to + 1, isCapture,
            notation: path.join(isCapture ? 'x' : '-'), mask,
            _nb: { white: (+f[3]) >>> 0, black: (+f[4]) >>> 0, kings: (+f[5]) >>> 0, whiteToMove: +f[6] === 1 },
            _man: !((board.kings >>> from) & 1)
        };
    }

    async _legal(board) {
        const k = this._key(board);
        if (this.cache.has(k)) return this.cache.get(k);
        const p = (async () => {
            const X = this.X; const p = X.brk_moves_text(board.white >>> 0, board.black >>> 0, board.kings >>> 0, board.whiteToMove ? 1 : 0);
            const mem = new Uint8Array(X.memory.buffer); let e = p; while (mem[e]) e++; const t = new TextDecoder().decode(mem.subarray(p, e));
            if (t === 'none' || !t) return [];
            return t.split(';').filter(x => x).map(l => this._mk(board, l.split(' ')));
        })();
        this.cache.set(k, p);
        if (this.cache.size > 400) this.cache.delete(this.cache.keys().next().value);
        p.catch(() => this.cache.delete(k));
        return p;
    }

    async loadNNModel() { return { success: true }; }
    // Livre d'ouvertures intégré (format .cbook) : positions vues du côté qui joue (blancs : tel quel ; noirs : miroir et couleurs échangées)
    async loadOpeningBook(text) {
        const book = new Map(); let cur = null;
        for (const ln of String(text || '').split('\n')) {
            if (ln[0] === 'P') { const f = ln.trim().split(' '); cur = []; book.set([parseInt(f[1], 16) >>> 0, parseInt(f[2], 16) >>> 0, parseInt(f[3], 16) >>> 0].join(','), cur); }
            else if (ln[0] === 'M' && cur) { const f = ln.trim().split(' '); cur.push({ fxt: parseInt(f[1], 16) >>> 0, cap: parseInt(f[2], 16) >>> 0, p: +f[3], q: +f[4] }); }
        }
        this.book = book; if (this.useBook === undefined) this.useBook = true;
        return { success: true, positions: book.size };
    }
    async setUseBook(flag) { this.useBook = !!flag; return { success: true }; }
    _bookMoves(board, moves) {
        if (!this.book || this.useBook === false) return null;
        const w = board.white >>> 0, b = board.black >>> 0, k = board.kings >>> 0;
        const key = board.whiteToMove ? [w, b, k].join(',') : [rev32(b), rev32(w), rev32(k)].join(',');
        const ent = this.book.get(key); if (!ent) return null;
        const out = [];
        for (const e of ent) { const m = moves.find(m => (m.from_xor_to >>> 0) === e.fxt && (m.captures >>> 0) === e.cap); if (m) out.push({ move: m, notation: m.notation, probability: e.p, q: e.q }); }
        return out.length ? out : null;
    }
    async probeDTM() { return null; }
    async getStatus() { return { status: { tablebases: (this.engineInfo && this.engineInfo.tables > 0), cwdl: false, nnModel: !!(this.engineInfo && this.engineInfo.net), openingBook: false }, ready: true, info: this.engineInfo }; }
    terminate() { }

    async getInitialBoard() {
        return { white: 0x00000FFF, black: 0xFFF00000, kings: 0, whiteToMove: true, pieceCount: 24, nReversible: 0 };
    }

    async getLegalMoves(board) { return (await this._legal(board)).map(m => ({ ...m })); }

    _find(moves, move) {
        if (!move) return null;
        let c = moves.filter(m => (m.from_xor_to >>> 0) === (move.from_xor_to >>> 0) && (m.captures >>> 0) === ((move.captures || 0) >>> 0));
        if (c.length === 1) return c[0];
        if (move.path) { const p = move.path.join(','); c = moves.filter(m => m.path.join(',') === p); if (c.length) return c[0]; }
        if (move.from !== undefined) { c = moves.filter(m => m.from === move.from && m.to === move.to && (m.captures >>> 0) === ((move.captures || 0) >>> 0)); if (c.length) return c[0]; }
        return null;
    }

    async makeMove(board, move) {
        const moves = await this._legal(board);
        const m = this._find(moves, move);
        if (!m) return null;
        const nb = m._nb;
        const rev = (m.isCapture || m._man) ? 0 : ((board.nReversible || 0) + 1);
        return { white: nb.white, black: nb.black, kings: nb.kings, whiteToMove: nb.whiteToMove, pieceCount: pop32(nb.white | nb.black), nReversible: rev };
    }

    async parseMove(board, notation) {
        const moves = await this._legal(board);
        const sq = String(notation).replace(/[^0-9xX\-:]/g, '').split(/[-xX:]/).filter(s => s).map(Number);
        if (sq.length < 2) return null;
        let c = moves.filter(m => m.path.join(',') === sq.join(','));
        if (!c.length) {
            c = moves.filter(m => {
                if (m.path[0] !== sq[0] || m.path[m.path.length - 1] !== sq[sq.length - 1]) return false;
                let i = 0; for (const s of m.path) if (s === sq[i]) i++;
                return i === sq.length;
            });
        }
        return c.length ? { ...c[0] } : null;
    }

    stopSearch() {
        this.stopRequested = true;
        if (this.worker) this.worker.postMessage({ cmd: 'stop' });
    }

    async search(board, softTime = 3, hardTime = 10, onProgress = null, analyzeMode = false, ponderMode = false) {
        this.stopRequested = false;
        const moves = await this._legal(board);
        if (!moves.length) return { bestMove: null, score: -30000, depth: 0, nodes: 0, nps: 0, pv: [] };
        const bk = this._bookMoves(board, moves);
        if (bk && !analyzeMode && !ponderMode) {
            let r = Math.random() * bk.reduce((a, x) => a + x.probability, 0), pick = bk[0];
            for (const x of bk) { r -= x.probability; if (r <= 0) { pick = x; break; } }
            return { bestMove: { ...pick.move }, score: Math.round(pick.q), depth: 0, nodes: 0, nps: 0, tbHits: 0, pv: [pick.notation], book: true, bookMoves: bk.map(x => ({ notation: x.notation, probability: x.probability, q: x.q })) };
        }
        const soft = Math.max(20, softTime * 1000), hard = Math.max(soft, hardTime * 1000);
        const t0 = performance.now();
        this.searching++;
        let poll = null;
        try {
            const w = board.white >>> 0, b = board.black >>> 0, k = board.kings >>> 0, t = board.whiteToMove ? 1 : 0;
            const id = ++this.jobId;
            const onInfo = onProgress ? (text) => {
                try {
                    const ft = text.trim().split(' ');
                    const f = ft.slice(0, 6).map(Number), pvl = ft[6] ? ft[6].split(',') : [];
                    if (!(f[0] > 0)) return;
                    const white = board.whiteToMove;
                    const m = moves.find(m => m.from === f[2] + 1 && m.to === f[3] + 1 && ((white ? (f[4] >>> 0) : rev32(f[4] >>> 0)) === (m.captures >>> 0)));
                    if (!m) return;
                    const el = performance.now() - t0;
                    onProgress({ bestMove: { ...m }, score: f[1], depth: f[0], nodes: f[5], nps: Math.round(f[5] / (el / 1000)), tbHits: 0, pv: pvl.length ? pvl : [m.notation], bookMoves: null });
                } catch (e) { }
            } : null;
            const ask = () => new Promise(resolve => { this.jobs.set(id, { resolve, onInfo }); this.worker.postMessage({ cmd: 'go', id, w, b, k, t, soft, an: (analyzeMode || ponderMode) ? 1 : 0 }); }).then(txt => txt.split(' '));
            if (this.stopRequested) { return { bestMove: { ...moves[0] }, score: 0, depth: 0, nodes: 0, nps: 0, pv: [] }; }
            const r = await ask();
            const white = board.whiteToMove;
            const fxt = (+r[1]) >>> 0, cap = (+r[2]) >>> 0;
            const m = moves.find(m => m.from_xor_to === (white ? fxt : rev32(fxt)) && m.captures === (white ? cap : rev32(cap))) ||
                moves.find(m => (((1 << (m.from - 1)) ^ (1 << (m.to - 1))) >>> 0) === fxt && ((white ? m.captures : rev32(m.captures)) >>> 0) === cap) || moves[0];
            const el = performance.now() - t0, nodes = +r[5] || 0;
            return { bestMove: { ...m }, score: +r[3], depth: +r[4], nodes, nps: Math.round(nodes / (el / 1000)), tbHits: 0, pv: (r[6] ? r[6].split(',') : [m.notation]), bookMoves: bk ? bk.map(x => ({ notation: x.notation, probability: x.probability, q: x.q })) : undefined };
        } finally {
            this.searching--;
            if (poll) clearInterval(poll);
            if (this.searching === 0 && this.stopTimer) { clearInterval(this.stopTimer); this.stopTimer = null; }
        }
    }
}

let engineInstance = null;
export function getEngine() { if (!engineInstance) engineInstance = new EngineAPI(); return engineInstance; }
