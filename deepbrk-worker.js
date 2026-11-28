// Deep_Brk hors ligne : moteur WebAssembly execute dans un Worker (un seul fil de calcul).
let X = null, gen = 0, busy = false;
const enc = new TextEncoder(), dec = new TextDecoder();
const str = (p) => { const m = new Uint8Array(X.memory.buffer); let e = p; while (m[e]) e++; return dec.decode(m.subarray(p, e)); };

async function fetchBuf(url) { const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); return new Uint8Array(await r.arrayBuffer()); }

async function init(base, maxPieces, hashMb) {
    const wasm = await fetch(base + 'deepbrk.wasm');
    const { instance } = await WebAssembly.instantiate(await wasm.arrayBuffer(), { env: { js_now: () => performance.now() } });
    X = instance.exports; if (X.__wasm_call_ctors) X.__wasm_call_ctors();
    X.brk_init(hashMb || 24);
    let net = false, nt = 0;
    try {
        const nb = await fetchBuf(base + 'data/reseau.bin');
        const p = X.brk_net_buf(nb.length); new Uint8Array(X.memory.buffer, p, nb.length).set(nb);
        net = X.brk_net_load(p, nb.length) === 1;
    } catch (e) { net = false; }
    let list = [], pack = null;
    try { list = await (await fetch(base + 'data/tables.json')).json(); const parts = []; let tot = 0; for (let i = 1; i <= 3; i++) { const q = await fetchBuf(base + 'data/tables' + i + '.bin'); parts.push(q); tot += q.length; } pack = new Uint8Array(tot); let o = 0; for (const q of parts) { pack.set(q, o); o += q.length; } } catch (e) { list = []; }
    for (const t of list) {
        const m = t.n.match(/tb_(\d)(\d)(\d)(\d)\.bin/); if (!m) continue;
        const c = m.slice(1).map(Number); if (c[0] + c[1] + c[2] + c[3] > maxPieces) continue;
        const p = X.brk_tb_alloc(c[0], c[1], c[2], c[3]);
        new Uint8Array(X.memory.buffer, p, t.l - 16).set(pack.subarray(t.o + 16, t.o + t.l)); nt++;
        if (nt % 10 === 0) postMessage({ type: 'progress', n: nt, total: list.length });
    }
    return { net, tables: nt, tbmax: X.brk_tbmax() };
}

const call = (name, ...a) => str(X[name](...a));

async function go(m) {
    busy = true; const my = ++gen;
    const t0 = performance.now(); let slice = 400, text = null;
    for (;;) {
        const el = performance.now() - t0;
        const rem = m.soft - el;
        let ms = m.an ? slice : Math.min(slice, Math.max(20, rem));
        text = call('brk_go_text', m.w, m.b, m.k, m.t, ms, ms * 1.5 + 20, m.an ? 1 : 0);
        const f = text.split(' ');
        postMessage({ type: 'info', id: m.id, text: call('brk_info_text') });
        const score = +f[3], depth = +f[4];
        await new Promise(r => setTimeout(r, 0));          // laisse passer un message 'stop'
        if (gen !== my) break;
        if (!m.an && (performance.now() - t0 >= m.soft - 15)) break;
        if (Math.abs(score) > 29800 && depth > 4) break;
        if (depth >= 100) break;
        slice = Math.min(slice * 2, 1600);
    }
    if (gen === my) busy = false;
    postMessage({ type: 'result', id: m.id, text });
}

onmessage = async (e) => {
    const m = e.data;
    if (m.cmd === 'init') {
        try { const r = await init(m.base, m.maxPieces, m.hash); postMessage({ type: 'ready', ...r }); }
        catch (err) { postMessage({ type: 'error', message: String(err && err.message || err) }); }
    } else if (m.cmd === 'go') { await go(m); }
    else if (m.cmd === 'stop') { gen++; }
    else if (m.cmd === 'new') { if (!busy) X.brk_clear(); postMessage({ type: 'new' }); }
};
