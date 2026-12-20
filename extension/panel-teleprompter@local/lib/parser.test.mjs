import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseScript, splitSentences} from './parser.js';

test('kalimat biasa terpecah per kalimat', () => {
    const items = parseScript('Halo dunia. Apa kabar? Baik!\n');
    assert.deepEqual(items.map(i => i.text), ['Halo dunia.', 'Apa kabar?', 'Baik!']);
    assert.ok(items.every(i => i.type === 'text' && i.kind === 'text'));
});

test('desimal tidak terpecah', () => {
    assert.deepEqual(splitSentences('Nilainya 3.5 persen. Setuju.'), ['Nilainya 3.5 persen.', 'Setuju.']);
});

test('*kata* dipertahankan untuk markup', () => {
    const [it] = parseScript('Ini *penting* sekali.\n');
    assert.equal(it.text, 'Ini *penting* sekali.');
});

test('[pause N] dan [pause] default 3', () => {
    const items = parseScript('[pause 5]\n[pause]\n');
    assert.deepEqual(items.map(i => [i.type, i.sec]), [['pause', 5], ['pause', 3]]);
});

test('// komentar dilewati', () => {
    const items = parseScript('// catatan\nTeks tampil.\n');
    assert.deepEqual(items.map(i => i.text), ['Teks tampil.']);
});

test('--- divider dan # judul', () => {
    const items = parseScript('# Pembukaan\n---\nIsi.\n');
    assert.deepEqual(items.map(i => i.type), ['heading', 'divider', 'text']);
    assert.equal(items[0].text, 'Pembukaan');
});

test('baris kosong ganda tidak menghasilkan gap ganda', () => {
    const items = parseScript('Satu.\n\n\nDua.\n');
    assert.equal(items.filter(i => i.type === 'gap').length, 1);
});

test('CRLF ditangani', () => {
    const items = parseScript('Satu.\r\nDua.\r\n');
    assert.deepEqual(items.map(i => i.text), ['Satu.', 'Dua.']);
});

test('posisi sumber akurat untuk quick-edit', () => {
    const raw = '# Judul\nPertama kalimat. Kedua kalimat!\n';
    const norm = raw.replace(/\r/g, '');
    const items = parseScript(raw);
    for (const it of items) {
        if (it.type === 'text')
            assert.equal(norm.slice(it.srcStart, it.srcEnd), it.text, it.text);
    }
    const second = items.find(i => i.text?.startsWith('Kedua'));
    assert.equal(second.srcLine, 1);
    assert.ok(second.srcStart > items.find(i => i.text?.startsWith('Pertama')).srcStart);
});
