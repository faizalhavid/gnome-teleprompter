'use strict';

// Remote teleprompter: mengikuti `state` dari ekstensi lewat relay engine,
// mengirim `cmd` untuk kontrol. Tanpa framework.

const $ = sel => document.querySelector(sel);
const contentEl = $('#content');
const scrollerEl = $('#scroller');
const bannerEl = $('#banner');
const toggleBtn = $('#btn-toggle');
const clockEl = $('#clock');
const speedEl = $('#speed-value');

let items = [];
let state = {running: false, idx: -1, speed: 40, elapsed: 0, mirror: false, fontSize: 28};
let ws = null;
let backoff = 1000;
let wakeLock = null;

function getToken() {
    const fromUrl = new URLSearchParams(location.search).get('token');
    if (fromUrl) {
        localStorage.setItem('tp-token', fromUrl);
        history.replaceState({}, '', location.pathname);
        return fromUrl;
    }
    return localStorage.getItem('tp-token') || '';
}

function fmt(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

function applyFontSize(px) {
    contentEl.style.fontSize = `${px}px`;
}

function renderItems() {
    contentEl.replaceChildren();
    for (const it of items) {
        const div = document.createElement('div');
        div.className = `line ${it.kind || it.type}`;
        div.dataset.idx = it.idx;
        // Teks naskah adalah teks biasa di sini: jangan pernah innerHTML.
        if ((it.kind || it.type) === 'text') {
            // tampilkan penanda *kata* sebagai <b> tanpa menginterpretasikan markup lain
            for (const part of String(it.text).split(/\*([^*]+)\*/g)) {
                div.append(document.createTextNode(part));
            }
            // bagian ganjil adalah kata penting
            [...div.childNodes].forEach((node, i) => {
                if (i % 2 === 1) {
                    const b = document.createElement('b');
                    b.className = 'hl';
                    b.textContent = node.textContent;
                    node.replaceWith(b);
                }
            });
        } else {
            div.textContent = it.text || '';
        }
        contentEl.append(div);
    }
    applyState();
}

function applyState() {
    const idx = state.idx ?? -1;
    for (const el of contentEl.children) {
        const i = Number(el.dataset.idx);
        if (Number.isNaN(i)) continue;
        el.classList.toggle('past', i < idx);
        el.classList.toggle('current', i === idx);
        el.classList.toggle('next', i === idx + 1);
    }
    const cur = contentEl.querySelector('.current');
    if (cur)
        cur.scrollIntoView({block: 'center', behavior: 'smooth'});
    toggleBtn.textContent = state.running ? '⏸' : '▶';
    speedEl.textContent = String(state.speed ?? 40);
    clockEl.textContent = fmt(state.elapsed);
    contentEl.classList.toggle('mirror', !!state.mirror);
    if (state.fontSize)
        applyFontSize(state.fontSize);
}

let captionHideTimer = null;
function armCaptionHide() {
    if (captionHideTimer)
        clearTimeout(captionHideTimer);
    captionHideTimer = setTimeout(() => $('#caption').classList.add('hidden'), 6000);
}
function showCaption(msg) {
    const cap = $('#caption');
    const who = msg.src === 'me' ? '🎙 ' : '🔊 ';
    cap.textContent = who + (msg.final === false ? '… ' : '') + msg.text;
    cap.classList.toggle('partial', msg.final === false);
    cap.classList.remove('hidden');
    armCaptionHide();
}

function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify({v: 1, ...obj}));
}

function connect() {
    const token = getToken();
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}/ws?token=${encodeURIComponent(token)}`);
    ws.addEventListener('open', () => {
        backoff = 1000;
        bannerEl.classList.add('hidden');
        send({type: 'hello', role: 'web'});
        requestWakeLock();
    });
    ws.addEventListener('close', () => {
        bannerEl.classList.remove('hidden');
        setTimeout(connect, backoff);
        backoff = Math.min(backoff * 2, 10000);
    });
    ws.addEventListener('message', ev => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.type === 'script' && Array.isArray(msg.items)) {
            items = msg.items;
            renderItems();
        } else if (msg.type === 'state') {
            state = {...state, ...msg};
            applyState();
        } else if (msg.type === 'caption') {
            showCaption(msg);
        } else if (msg.type === 'translation') {
            const cap = $('#caption');
            if (!cap.classList.contains('hidden')) {
                cap.textContent += '\n' + msg.text;
                armCaptionHide();
            }
        }
    });
}

async function requestWakeLock() {
    try {
        if ('wakeLock' in navigator && document.visibilityState === 'visible')
            wakeLock = await navigator.wakeLock.request('screen');
    } catch { /* browser menolak: abaikan */ }
}
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible')
        requestWakeLock();
});

$('#btn-toggle').addEventListener('click', () => send({type: 'cmd', action: 'toggle'}));
$('#btn-restart').addEventListener('click', () => send({type: 'cmd', action: 'restart'}));
$('#btn-prev').addEventListener('click', () => send({type: 'cmd', action: 'jump', dir: -1}));
$('#btn-next').addEventListener('click', () => send({type: 'cmd', action: 'jump', dir: 1}));
$('#btn-speed-down').addEventListener('click', () => send({type: 'cmd', action: 'speed', delta: -5}));
$('#btn-speed-up').addEventListener('click', () => send({type: 'cmd', action: 'speed', delta: 5}));
$('#btn-panic').addEventListener('click', () => send({type: 'cmd', action: 'panic'}));
$('#btn-mirror').addEventListener('click', () => {
    state.mirror = !state.mirror;
    contentEl.classList.toggle('mirror', state.mirror);
    send({type: 'cmd', action: 'mirror', value: state.mirror});
});
$('#btn-font-up').addEventListener('click', () => {
    state.fontSize = Math.min(56, (state.fontSize || 28) + 2);
    applyFontSize(state.fontSize);
    send({type: 'cmd', action: 'font', value: state.fontSize});
});
$('#btn-font-down').addEventListener('click', () => {
    state.fontSize = Math.max(16, (state.fontSize || 28) - 2);
    applyFontSize(state.fontSize);
    send({type: 'cmd', action: 'font', value: state.fontSize});
});

connect();
