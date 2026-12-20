import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Gdk from 'gi://Gdk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

function engineConfigPath() {
    return GLib.build_filenamev([
        GLib.get_home_dir(), '.config', 'panel-teleprompter', 'config.toml',
    ]);
}

function readEngineText() {
    try {
        const [ok, bytes] = Gio.File.new_for_path(engineConfigPath()).load_contents(null);
        return ok ? new TextDecoder().decode(bytes) : '';
    } catch (_e) {
        return '';
    }
}

function engineValue(key, fallback = '') {
    const m = readEngineText().match(new RegExp(`^\\s*${key}\\s*=\\s*"?([^"\\n]+)"?`, 'm'));
    return m ? m[1].trim() : fallback;
}

function setEngineValue(key, value) {
    let text = readEngineText();
    const line = `${key} = "${value}"`;
    if (new RegExp(`^\\s*${key}\\s*=`, 'm').test(text))
        text = text.replace(new RegExp(`^\\s*${key}\\s*=.*$`, 'm'), line);
    else if (text.includes('[engine]'))
        text = text.replace('[engine]', `[engine]\n${line}`);
    else
        text = `[engine]\n${line}\n` + text;
    GLib.file_set_contents(engineConfigPath(), text);
}

function spinRow(settings, key, title, subtitle, min, max, step = 1) {
    const row = new Adw.SpinRow({title, subtitle});
    const adjustment = new Gtk.Adjustment({
        lower: min,
        upper: max,
        step_increment: step,
        page_increment: step,
    });
    row.set_adjustment(adjustment);
    if (typeof row.set_digits === 'function')
        row.set_digits(0);
    row.set_value(settings.get_int(key));
    row.connect('notify::value', () => settings.set_int(key, Math.round(row.get_value())));
    settings.connect(`changed::${key}`, () => row.set_value(settings.get_int(key)));
    return row;
}

function switchRow(settings, key, title, subtitle) {
    const row = new Adw.SwitchRow({title, subtitle, active: settings.get_boolean(key)});
    row.connect('notify::active', () => settings.set_boolean(key, row.get_active()));
    settings.connect(`changed::${key}`, () => row.set_active(settings.get_boolean(key)));
    return row;
}

function comboRow(settings, key, title, subtitle, values, labels) {
    const model = new Gtk.StringList();
    for (const label of labels)
        model.append(label);
    const row = new Adw.ComboRow({title, subtitle, model});
    const idx = values.indexOf(settings.get_string(key));
    row.set_selected(idx >= 0 ? idx : 0);
    let syncing = false;
    row.connect('notify::selected', () => {
        if (syncing)
            return;
        settings.set_string(key, values[row.get_selected()]);
    });
    settings.connect(`changed::${key}`, () => {
        syncing = true;
        const i = values.indexOf(settings.get_string(key));
        row.set_selected(i >= 0 ? i : 0);
        syncing = false;
    });
    return row;
}

export default class PanelTeleprompterPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage({title: 'Panel Teleprompter'});

        // --- Tampilan ---
        const gView = new Adw.PreferencesGroup({title: 'Tampilan', description: 'Tema, ukuran, dan keterbacaan'});
        gView.add(comboRow(settings, 'theme', 'Tema', 'Preset warna jendela',
            ['auto', 'gelap', 'terang', 'kontras'], ['Otomatis (sistem)', 'Gelap', 'Terang', 'Kontras tinggi']));
        gView.add(spinRow(settings, 'opacity', 'Opasitas (%)', 'Minimal 65% agar naskah tetap terbaca', 65, 100, 5));
        gView.add(comboRow(settings, 'height-preset', 'Tinggi area baca', 'Preset jumlah baris yang terlihat',
            ['s', 'm', 'l'], ['S (3 baris)', 'M (5 baris)', 'L (7 baris)']));
        gView.add(spinRow(settings, 'font-size', 'Ukuran font (px)', 'Ukuran teks naskah', 16, 56, 2));
        gView.add(switchRow(settings, 'mirror', 'Cermin', 'Balik teks untuk beam splitter'));
        page.add(gView);

        // --- Perilaku ---
        const gPlay = new Adw.PreferencesGroup({title: 'Perilaku'});
        gPlay.add(spinRow(settings, 'speed', 'Kecepatan awal (px/detik)', 'Kecepatan gulir awal', 10, 200, 5));
        gPlay.add(spinRow(settings, 'countdown-seconds', 'Hitung mundur (detik)', 'Jeda sebelum mulai dari awal', 1, 10));
        gPlay.add(spinRow(settings, 'pause-default', 'Jeda bawaan [pause] (detik)', 'Dipakai untuk [pause] tanpa angka', 1, 10));
        gPlay.add(spinRow(settings, 'target-minutes', 'Target durasi (menit)', '0 = nonaktif; tombol 🎯 menyesuaikan kecepatan', 0, 120));
        gPlay.add(switchRow(settings, 'voice-follow-enabled', 'Voice-follow', 'Gulir mengikuti bacaan (butuh engine + audio)'));
        page.add(gPlay);

        // --- Naskah ---
        const gScript = new Adw.PreferencesGroup({title: 'Naskah'});
        const pathRow = new Adw.ActionRow({
            title: 'File naskah utama',
            subtitle: '~/teleprompter.txt',
        });
        gScript.add(pathRow);
        const editorRow = new Adw.EntryRow({
            title: 'Editor naskah',
            text: settings.get_string('editor'),
        });
        editorRow.set_tooltip_text('Kosong = editor bawaan sistem');
        editorRow.connect('notify::text', () => settings.set_string('editor', editorRow.get_text().trim()));
        gScript.add(editorRow);
        page.add(gScript);

        // --- Pintasan ---
        const gKeys = new Adw.PreferencesGroup({
            title: 'Pintasan',
            description: 'Semua memakai Super+Alt',
        });
        const shortcuts = [
            ['Mulai/Jeda', 'Spasi'], ['Tampilkan/Sembunyikan', 't'],
            ['Panic hide', 'h'], ['Interupsi', 'i'], ['Quick edit', 'e'],
            ['Tembus klik', 'c'], ['Anti-lupa: saran AI', 's'],
            ['Voice-follow', 'f'], ['Naskah berikut', 'n'],
            ['Kecepatan ±', '↑ / ↓'], ['Kalimat ±', '← / →'],
            ['Heading ±', 'Page_Up / Page_Down'],
        ];
        for (const [title, key] of shortcuts) {
            gKeys.add(new Adw.ActionRow({title, subtitle: key}));
        }
        page.add(gKeys);

        // --- Engine ---
        const gEngine = new Adw.PreferencesGroup({
            title: 'Engine',
            description: 'Web remote & AI (systemd user: tp-engine)',
        });
        const portRow = new Adw.SpinRow({title: 'Port', subtitle: 'Port server engine'});
        portRow.set_adjustment(new Gtk.Adjustment({
            lower: 1024, upper: 65535, step_increment: 1, page_increment: 10,
        }));
        if (typeof portRow.set_digits === 'function')
            portRow.set_digits(0);
        portRow.set_value(parseInt(engineValue('port', '8765'), 10) || 8765);
        portRow.connect('notify::value', () => setEngineValue('port', String(Math.round(portRow.get_value()))));
        gEngine.add(portRow);
        const hostRow = new Adw.EntryRow({
            title: 'Interface bind',
            text: engineValue('host', '127.0.0.1'),
        });
        hostRow.set_tooltip_text('127.0.0.1 hanya lokal; 0.0.0.0 untuk pairing HP (jaringan tepercaya)');
        hostRow.connect('apply', () => setEngineValue('host', hostRow.get_text().trim() || '127.0.0.1'));
        gEngine.add(hostRow);
        const tokenRow = new Adw.ActionRow({
            title: 'Token pairing',
            subtitle: engineValue('token') ? 'tersimpan di config.toml — klik untuk salin' : 'belum dibuat (engine belum pernah jalan)',
        });
        tokenRow.set_activatable(true);
        tokenRow.connect('activated', () => {
            const tok = engineValue('token');
            if (tok)
                Gdk.Display.get_default().get_clipboard().set_text(tok);
        });
        gEngine.add(tokenRow);
        page.add(gEngine);

        // --- AI ---
        const gAi = new Adw.PreferencesGroup({title: 'AI', description: 'Model lokal opsional'});
        const sttRow = new Adw.EntryRow({title: 'Model STT', text: engineValue('stt_model', 'base.en')});
        sttRow.connect('apply', () => setEngineValue('stt_model', sttRow.get_text().trim() || 'base.en'));
        gAi.add(sttRow);
        const ollamaRow = new Adw.EntryRow({
            title: 'Model Ollama',
            text: engineValue('ollama_model', 'qwen2.5-coder:3b'),
        });
        ollamaRow.connect('apply', () => setEngineValue('ollama_model', ollamaRow.get_text().trim()));
        gAi.add(ollamaRow);
        page.add(gAi);

        window.add(page);
    }
}
