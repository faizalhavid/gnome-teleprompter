// Parser naskah teleprompter — JS murni, tanpa import gi://, bisa dites Node.
// Item hasil parse:
//   {idx, type/kind, text?, sec?, srcLine, srcStart, srcEnd}
// srcStart/srcEnd adalah offset karakter pada teks yang sudah dinormalisasi
// (CR dibuang), dipakai quick-edit untuk menulis balik secara akurat.

export function splitSentences(line) {
    return line
        .split(/(?<=[.!?…]["'”’)\]]*)\s+/)
        .map(s => s.trim())
        .filter(Boolean);
}

export function parseScript(raw, {defaultPause = 3} = {}) {
    const text = raw.replace(/\r/g, '');
    const items = [];
    let lastGap = true;
    let lineStart = 0;

    const lines = text.split('\n');
    if (lines.length > 1 && lines.at(-1) === '')
        lines.pop(); // artefak newline terakhir, bukan baris kosong
    lines.forEach((rawLine, srcLine) => {
        const curLineStart = lineStart;
        lineStart += rawLine.length + 1;
        const t = rawLine.trim();
        const lead = rawLine.length - rawLine.trimStart().length;
        const base = curLineStart + lead;

        const push = item => items.push({
            idx: items.length,
            srcLine,
            srcStart: base,
            srcEnd: base + t.length,
            ...item,
            kind: item.type,
        });

        if (t.startsWith('//'))
            return;
        if (t === '') {
            if (!lastGap)
                push({type: 'gap', text: ''});
            lastGap = true;
            return;
        }
        lastGap = false;

        let m;
        if (/^-{3,}$/.test(t)) {
            push({type: 'divider', text: ''});
        } else if ((m = t.match(/^\[pause(?:\s+(\d+(?:\.\d+)?))?\s*\]$/i))) {
            const sec = m[1] ? parseFloat(m[1]) : defaultPause;
            push({type: 'pause', sec, text: `jeda ${sec} detik`});
        } else if ((m = t.match(/^#+\s*(.+)$/))) {
            push({type: 'heading', text: m[1], srcStart: base + t.indexOf(m[1])});
        } else {
            let cursor = 0;
            for (const s of splitSentences(t)) {
                const at = t.indexOf(s, cursor);
                cursor = at + s.length;
                push({type: 'text', text: s, srcStart: base + at, srcEnd: base + at + s.length});
            }
        }
    });
    return items;
}
