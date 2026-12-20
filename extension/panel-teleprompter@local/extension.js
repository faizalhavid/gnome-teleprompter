import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {parseScript} from './lib/parser.js';
import {TeleprompterIpc, readEngineConfig} from './lib/ipc.js';

const WIN_W = 800;
const VIEW_H = 230; // default; preset now in VIEW_HEIGHTS
const VIEW_HEIGHTS = {s: 190, m: 280, l: 350};
const FADE_H = 52;
const TICK_MS = 16;

const SPEED_MIN = 10, SPEED_MAX = 200, SPEED_STEP = 5;
const FONT_MIN = 16, FONT_MAX = 56, FONT_STEP = 2;
const COUNTDOWN_FROM = 3;

const DEFAULT_SCRIPT = `# Welcome
Write your script in ~/teleprompter.txt and save; the display updates automatically.
Each line is split into sentences, so the sentence being read lights up on its own.

# Syntax
Wrap *important words* in asterisks to show them in bold yellow.
// Lines starting with two slashes are private notes and are not shown
[pause 3]
The [pause N] line stops automatic scrolling for N seconds.
---
Three dashes make a separator between slides.

# Controls
Click the text to play or pause. Use the mouse wheel to scroll manually.
Super+Alt+Space plays/pauses, Super+Alt+Up/Down changes speed.
`;

const KEY_NAMES = [
    'toggle-window', 'toggle-play', 'speed-up', 'speed-down',
    'next-line', 'prev-line', 'restart', 'reload', 'panic-hide', 'interrupt',
    'click-through', 'opacity-up', 'opacity-down',
    'next-heading', 'prev-heading', 'center-window', 'quick-edit',
    'cycle-theme', 'next-script', 'suggest', 'voice-follow', 'simple-mode',
];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Replacement for St.Adjustment for manual scrolling: value -> content translation.
class Adjustment {
    constructor(apply, animate) {
        this.value = 0;
        this.upper = 0;
        this.page_size = VIEW_H;
        this._apply = apply;
        this._animate = animate;
        this._cbs = {};
        this.easing = false;
    }

    connect(sig, cb) {
        (this._cbs[sig] ??= []).push(cb);
    }

    _emit(sig) {
        for (const cb of this._cbs[sig] ?? [])
            cb();
    }

    get _max() {
        return Math.max(this.upper - this.page_size, 0);
    }

    set_value(v) {
        this.easing = false;
        v = clamp(v, 0, this._max);
        if (v === this.value)
            return;
        this.value = v;
        this._apply(v);
        this._emit('notify::value');
    }

    ease(value, opts) {
        value = clamp(value, 0, this._max);
        this.easing = true;
        this._animate(value, opts, () => {
            this.easing = false;
            this.value = value;
            this._apply(value);
            this._emit('notify::value');
            this._emit('changed');
        });
    }

    refresh() {
        this.value = clamp(this.value, 0, this._max);
        this._apply(this.value);
        this._emit('changed');
    }
}

function fmtTime(sec) {
    sec = Math.max(0, Math.round(sec));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default class PanelTeleprompterExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._speed = clamp(this._settings.get_int('speed'), SPEED_MIN, SPEED_MAX);
        this._fontSize = clamp(this._settings.get_int('font-size'), FONT_MIN, FONT_MAX);
        this._mirror = this._settings.get_boolean('mirror');
        this._opacityPct = clamp(this._settings.get_int('opacity'), 65, 100);
        this._heightPreset = this._settings.get_string('height-preset');
        this._presetH = VIEW_HEIGHTS[this._heightPreset] ?? VIEW_HEIGHTS.m;
        this._presetFocusY = Math.round(this._presetH * 0.4);
        this._viewH = this._presetH;
        this._focusY = this._presetFocusY;
        this._countdownFrom = this._settings.get_int('countdown-seconds');
        this._pauseDefault = this._settings.get_int('pause-default');
        this._ifaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._animationsOn = this._ifaceSettings.get_boolean('enable-animations');
        this._posDx = this._settings.get_int('pos-dx');
        this._posDy = this._settings.get_int('pos-dy');
        this._rampStart = 0;
        this._drag = null;

        this._scriptDir = GLib.build_filenamev([GLib.get_home_dir(), 'teleprompter']);
        this._scriptPath = GLib.build_filenamev([GLib.get_home_dir(), 'teleprompter.txt']);
        const savedScript = this._settings.get_string('script-name');
        if (savedScript) {
            const candidate = GLib.build_filenamev([this._scriptDir, savedScript]);
            if (GLib.file_test(candidate, GLib.FileTest.IS_REGULAR))
                this._scriptPath = candidate;
        }
        this._theme = this._settings.get_string('theme');
        this._voiceFollow = this._settings.get_boolean('voice-follow-enabled');
        this._simpleMode = this._settings.get_boolean('simple-mode-enabled');
        this._targetMinutes = this._settings.get_int('target-minutes');

        this._items = [];
        this._cur = -1;
        this._running = false;
        this._panicked = false;
        this._interrupted = false;
        this._clickThrough = false;
        this._counting = false;
        this._elapsed = 0;
        this._lastTick = 0;
        this._pauseUntil = 0;
        this._pendingFrac = null;
        this._timeCache = '';
        this._tickId = 0;
        this._cdId = 0;
        this._reloadId = 0;

        this._buildPanel();
        this._buildWindow();
        this._bindKeys();
        this._watchScript();

        this._monitorsId = Main.layoutManager.connect('monitors-changed', () => this._reposition());
        this._schemeId = this._ifaceSettings.connect('changed::color-scheme', () => {
            if (this._theme === 'auto')
                this._applyTheme();
        });

        this._presetId = this._settings.connect('changed::height-preset', () => this._applyHeightPreset());
        this._simpleId = this._settings.connect('changed::simple-mode-enabled', () => {
            this._simpleMode = this._settings.get_boolean('simple-mode-enabled');
            this._applySimpleMode();
        });
        this._fontId = this._settings.connect('changed::font-size', () => {
            const v = clamp(this._settings.get_int('font-size'), FONT_MIN, FONT_MAX);
            if (v !== this._fontSize) {
                const max = this._vadj?.page_size > 0 ? this._vadj.upper - this._vadj.page_size : 0;
                const frac = max > 0 ? this._vadj.value / max : 0;
                this._fontSize = v;
                this._applyContentStyle();
                this._pendingFrac = frac;
            }
        });
        this._mirrorId = this._settings.connect('changed::mirror', () => {
            const v = this._settings.get_boolean('mirror');
            if (v !== this._mirror) {
                this._mirror = v;
                this._applyMirror(true);
            }
        });
        this._pauseId = this._settings.connect('changed::pause-default', () => {
            this._pauseDefault = this._settings.get_int('pause-default');
        });
        this._animId = this._ifaceSettings.connect('changed::enable-animations', () => {
            this._animationsOn = this._ifaceSettings.get_boolean('enable-animations');
        });
        this._rev = 0;
        this._ipc = new TeleprompterIpc({
            onStatus: connected => {
                this._ipcConnected = connected;
            },
            onCmd: msg => this._handleCmd(msg),
            onMessage: msg => this._handleEngineMsg(msg),
        });
        this._ipc.start();
        this._watchScreencast();

        this._loadScript(true);
        this._updateTime();
    }

    disable() {
        for (const id of [this._tickId, this._cdId, this._reloadId, this._captionHideId]) {
            if (id)
                GLib.Source.remove(id);
        }
        this._tickId = this._cdId = this._reloadId = 0;

        for (const name of this._boundKeys ?? [])
            Main.wm.removeKeybinding(name);
        this._boundKeys = null;

        if (this._monitorsId) {
            Main.layoutManager.disconnect(this._monitorsId);
            this._monitorsId = null;
        }

        if (this._fileMonitor) {
            this._fileMonitor.disconnect(this._fileMonitorId);
            this._fileMonitor.cancel();
            this._fileMonitor = null;
        }

        if (this._win) {
            this._win.remove_all_transitions();
            Main.layoutManager.removeChrome(this._win);
            this._win.destroy();
            this._win = null;
        }
        for (const id of this._buttonAllocIds ?? []) {
            try { this._button?.disconnect(id); } catch (_e) { /* abaikan */ }
        }
        this._buttonAllocIds = [];
        try { this._button?.remove_style_pseudo_class('active'); } catch (_e) { /* abaikan */ }
        if (this._button) {
            this._button.destroy();
            this._button = null;
        }

        if (this._schemeId)
            this._ifaceSettings.disconnect(this._schemeId);
        this._schemeId = 0;
        if (this._presetId)
            this._settings.disconnect(this._presetId);
        this._presetId = 0;
        for (const k of ['_fontId', '_mirrorId', '_pauseId', '_simpleId']) {
            if (this[k])
                this._settings.disconnect(this[k]);
            this[k] = 0;
        }
        if (this._animId)
            this._ifaceSettings.disconnect(this._animId);
        this._animId = 0;
        if (this._screencastController && this._screencastId)
            this._screencastController.disconnect(this._screencastId);
        this._screencastController = null;
        this._screencastId = 0;
        for (const h of this._screencastHandles ?? []) {
            try { h.handle.disconnect(h.id); } catch (_e) { /* abaikan */ }
        }
        this._screencastHandles = [];
        for (const m of this._menus ?? []) {
            try { m.destroy(); } catch (_e) { /* sudah hancur */ }
        }
        this._menus = [];
        this._panelMenu = this._sentenceMenu = this._speedMenu = this._timerMenu = null;
        this._ipc?.stop();
        this._ipc = null;
        this._items = [];
        this._vadj = null;
        this._settings = null;
    }

    // ------------------------------------------------------------------
    // UI: panel
    // ------------------------------------------------------------------

    _contentOffset(v) {
        const extra = this._simpleMode ? (this._viewH / 2 - this._focusY) : 0;
        return -v + extra;
    }

    _buildPanel() {
        this._button = new PanelMenu.Button(0.5, 'Panel Teleprompter', true);
        this._panelLabel = new St.Label({
            text: 'Teleprompter',
            style_class: 'tp-panel-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._button.add_child(this._panelLabel);
        try {
            this._button.tooltip_text = 'Left-click: show/hide • Right-click: menu';
        } catch (_e) { /* abaikan */ }

        this._button.connect('button-press-event', (_actor, event) => {
            const btn = event.get_button();
            if (btn === 1) {
                this._toggleWindow();
                return Clutter.EVENT_STOP;
            }
            if (btn === 3) {
                this._refreshPanelMenu();
                return this._openMenu(this._panelMenu);
            }
            return Clutter.EVENT_PROPAGATE;
        });

        Main.panel.addToStatusArea(this.uuid, this._button, 0, 'center');

        // Popup follows the button when the button moves on the panel.
        this._buttonAllocIds = [];
        const onAlloc = () => {
            if (this._win?.visible && !this._drag?.moved)
                this._reposition();
        };
        try {
            this._buttonAllocIds.push(
                this._button.connect('notify::allocation', onAlloc));
        } catch (_e) {
            for (const sig of ['notify::x', 'notify::width']) {
                try {
                    this._buttonAllocIds.push(this._button.connect(sig, onAlloc));
                } catch (_e2) { /* abaikan */ }
            }
        }
        this._panelMenu = this._makeMenu(this._button);
        this._panelMenuTitle = null;
    }

    _makeMenu(sourceActor) {
        const menu = new PopupMenu.PopupMenu(sourceActor, 0.5, St.Side.TOP);
        Main.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        this._menus ??= [];
        this._menus.push(menu);
        menu.connect('destroy', () => {
            this._menus = this._menus.filter(m => m !== menu);
        });
        return menu;
    }

    _closeOtherMenus(except) {
        for (const m of this._menus ?? []) {
            if (m !== except && m.isOpen)
                m.close();
        }
    }

    _openMenu(menu) {
        if (menu.isOpen) {
            menu.close();
            return Clutter.EVENT_STOP;
        }
        this._closeOtherMenus(menu);
        menu.open(0);
        return Clutter.EVENT_STOP;
    }

    _openEditor(line = null) {
        try {
            const editor = this._settings.get_string('editor');
            if (editor) {
                const proc = new Gio.Subprocess({
                    argv: [editor, this._scriptPath],
                    flags: Gio.SubprocessFlags.NONE,
                });
                proc.init_async(null, (src, res) => {
                    try { src.init_finish(res); } catch (e) {
                        console.error(`panel-teleprompter: editor failed to launch: ${e}`);
                    }
                });
                return;
            }
            const uri = Gio.File.new_for_path(this._scriptPath).get_uri();
            Gio.AppInfo.launch_default_for_uri(uri, null);
            if (line)
                console.log(`panel-teleprompter: editor opened (line ${line} tidak diteruskan otomatis)`);
        } catch (e) {
            console.error(`panel-teleprompter: failed to open editor: ${e}`);
        }
    }

    _copyText(text) {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
    }

    _showOnPhone() {
        const cfg = readEngineConfig();
        if (!cfg)
            return;
        // Do not copy the token URL to the clipboard (it stays there);
        // the /pair page shows a QR code to scan on the phone.
        try {
            Gio.AppInfo.launch_default_for_uri(`${cfg.httpBase}/pair`, null);
        } catch (e) {
            console.error(`panel-teleprompter: failed to open pairing page: ${e}`);
        }
    }

    _refreshPanelMenu() {
        const menu = this._panelMenu;
        menu.removeAll();
        const add = item => menu.addMenuItem(item);
        const act = (label, fn) => {
            const item = new PopupMenu.PopupMenuItem(label);
            item.connect('activate', () => fn());
            add(item);
            return item;
        };
        act(this._running ? '⏸ Pause' : '▶ Play / Pause', () => this._togglePlay());
        act('⏮ Restart', () => this._restart());
        act('✎ Edit current sentence', () => this._toggleQuickEdit());
        act('📄 Open script in editor', () => this._openEditor());
        act('↻ Reload script', () => this._loadScript(false));

        const scriptSub = new PopupMenu.PopupSubMenuMenuItem('Switch script');
        const names = this._listScripts();
        for (const name of names) {
            const active = GLib.path_get_basename(this._scriptPath) === name;
            const it = new PopupMenu.PopupMenuItem(`${active ? '✓ ' : ''}${name}`);
            it.connect('activate', () => this._switchScript(name));
            scriptSub.menu.addMenuItem(it);
        }
        if (names.length === 0)
            scriptSub.menu.addMenuItem(new PopupMenu.PopupMenuItem('(~/teleprompter folder is empty)'));
        menu.addMenuItem(scriptSub);

        const viewSub = new PopupMenu.PopupSubMenuMenuItem('Appearance');
        for (const [key, label] of [['gelap', 'Gelap'], ['terang', 'Terang'], ['kontras', 'Kontras tinggi']]) {
            const it = new PopupMenu.PopupMenuItem(`${this._theme === key ? '✓ ' : ''}${label}`);
            it.connect('activate', () => {
                this._theme = key;
                this._settings.set_string('theme', key);
                this._applyTheme();
            });
            viewSub.menu.addMenuItem(it);
        }
        for (const [key, label] of [['s', 'Height S'], ['m', 'Height M'], ['l', 'Height L']]) {
            const it = new PopupMenu.PopupMenuItem(`${this._heightPreset === key ? '✓ ' : ''}${label}`);
            it.connect('activate', () => this._settings.set_string('height-preset', key));
            viewSub.menu.addMenuItem(it);
        }
        const mirrorItem = new PopupMenu.PopupSwitchMenuItem('Mirror', this._mirror);
        mirrorItem.connect('toggled', (_i, state) => {
            if (state !== this._mirror)
                this._toggleMirror();
        });
        viewSub.menu.addMenuItem(mirrorItem);
        const simpleItem = new PopupMenu.PopupSwitchMenuItem('Simple mode', this._simpleMode);
        simpleItem.connect('toggled', (_i, state) => {
            this._settings.set_boolean('simple-mode-enabled', state);
        });
        viewSub.menu.addMenuItem(simpleItem);
        const ctItem = new PopupMenu.PopupSwitchMenuItem('Click-through', this._clickThrough);
        ctItem.connect('toggled', () => this._toggleClickThrough());
        viewSub.menu.addMenuItem(ctItem);
        for (const pct of [65, 80, 90, 100]) {
            const it = new PopupMenu.PopupMenuItem(`${this._opacityPct === pct ? '✓ ' : ''}Opacity ${pct}%`);
            it.connect('activate', () => this._setOpacity(pct));
            viewSub.menu.addMenuItem(it);
        }
        menu.addMenuItem(viewSub);

        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        act('🙈 Hide now', () => this._togglePanic());
        act('📱 Show on phone…', () => this._showOnPhone());
        if (this._ipcConnected) {
            const trItem = new PopupMenu.PopupSwitchMenuItem('Audio transcript', this._audioOn);
            trItem.connect('toggled', (_i, state) => {
                this._audioOn = state;
                this._ipc?.sendCommand(state ? 'audio_start' : 'audio_stop');
            });
            menu.addMenuItem(trItem);
        }
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        act('⚙ Preferences…', () => this.openPreferences());
    }

    _setOpacity(pct) {
        this._opacityPct = clamp(pct, 65, 100);
        this._settings.set_int('opacity', this._opacityPct);
        if (this._win.visible && !this._interrupted && !this._panicked) {
            this._win.remove_all_transitions();
            this._win.opacity = this._baseOpacity();
        }
    }

    _listScripts() {
        try {
            const dir = Gio.File.new_for_path(this._scriptDir);
            const names = [];
            const enumerator = dir.enumerate_children(
                'standard::name', Gio.FileQueryInfoFlags.NONE, null);
            let info;
            while ((info = enumerator.next_file(null)) !== null) {
                const name = info.get_name();
                if (name.endsWith('.txt'))
                    names.push(name);
            }
            enumerator.close(null);
            return names.sort();
        } catch (_e) {
            return [];
        }
    }

    _switchScript(name) {
        this._pause();
        this._cancelCountdown();
        this._elapsed = 0;
        this._scriptPath = GLib.build_filenamev([this._scriptDir, name]);
        this._settings.set_string('script-name', name);
        this._watchScript();
        this._loadScript(false);
        this._timeCache = '';
        this._updateTime();
    }

    _buildBarMenus() {
        // Speed menu: right-click on a speed number.
        this._speedMenu = this._makeMenu(this._speedLabel);
        for (const preset of [25, 45, 70, 100]) {
            const it = new PopupMenu.PopupMenuItem(`${preset} px/sec`);
            it.connect('activate', () => {
                this._speed = clamp(preset, SPEED_MIN, SPEED_MAX);
                this._settings.set_int('speed', this._speed);
                this._speedLabel.set_text(String(this._speed));
                this._timeCache = '';
                this._updateTime();
            });
            this._speedMenu.addMenuItem(it);
        }
        const reset = new PopupMenu.PopupMenuItem('Reset (45)');
        reset.connect('activate', () => {
            this._speed = 45;
            this._settings.set_int('speed', 45);
            this._speedLabel.set_text('45');
            this._timeCache = '';
            this._updateTime();
        });
        this._speedMenu.addMenuItem(reset);
        this._speedLabel.set_reactive(true);
        this._speedLabel.connect('button-press-event', (_a, event) => {
            if (event.get_button() === 3)
                return this._openMenu(this._speedMenu);
            return Clutter.EVENT_PROPAGATE;
        });

        // Timer menu: right-click on the time label.
        this._timerMenu = this._makeMenu(this._timeLabel);
        const resetTimer = new PopupMenu.PopupMenuItem('Reset timer');
        resetTimer.connect('activate', () => {
            this._elapsed = 0;
            this._timeCache = '';
            this._updateTime();
        });
        this._timerMenu.addMenuItem(resetTimer);
        this._timerMenu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        for (const mins of [0, 2, 3, 5, 7, 10]) {
            const it = new PopupMenu.PopupMenuItem(
                mins === 0 ? 'Target duration: off' : `Target duration: ${mins} min`);
            it.connect('activate', () => {
                this._targetMinutes = mins;
                this._settings.set_int('target-minutes', mins);
                this._timeCache = '';
                this._updateTime();
            });
            this._timerMenu.addMenuItem(it);
        }
        this._timeLabel.set_reactive(true);
        this._timeLabel.connect('button-press-event', (_a, event) => {
            if (event.get_button() === 3)
                return this._openMenu(this._timerMenu);
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _writeScriptAtomic(text) {
        // replace_contents writes via a temporary file + rename atomically
        // inside Gio itself. (GLib.rename returns 0 on success in GJS,
        // so the !rename() check pattern is always wrong — do not use it.)
        const file = Gio.File.new_for_path(this._scriptPath);
        const [ok] = file.replace_contents(
            new TextEncoder().encode(text), null, false,
            Gio.FileCreateFlags.NONE, null);
        if (!ok)
            throw new Error('replace_contents failed');
    }

    _applyScriptEdit(item, transform) {
        let norm;
        try {
            norm = this._readNormalized();
        } catch (e) {
            console.error(`panel-teleprompter: edit failed to read: ${e}`);
            return;
        }
        if (norm === null || norm.slice(item.srcStart, item.srcEnd) !== item.text) {
            console.log('panel-teleprompter: edit cancelled, script changed on disk');
            this._loadScript(false);
            return;
        }
        const updated = transform(norm, item);
        if (updated === null || updated === norm)
            return;
        try {
            GLib.file_set_contents(`${this._scriptPath}.bak`, norm);
            this._undoText = norm;
            this._writeScriptAtomic(updated);
        } catch (e) {
            console.error(`panel-teleprompter: edit failed to save: ${e}`);
            return;
        }
        this._loadScript(false);
    }

    _undoScriptEdit() {
        if (!this._undoText)
            return;
        try {
            const text = this._undoText;
            this._undoText = null;
            this._writeScriptAtomic(text);
        } catch (e) {
            console.error(`panel-teleprompter: undo failed: ${e}`);
            return;
        }
        this._loadScript(false);
    }

    _itemAtEvent(event) {
        const [x, y] = event.get_coords();
        const [, vy] = this._view.get_transformed_position();
        const contentY = this._vadj.value + (y - vy);
        let best = null;
        let bestDist = Infinity;
        for (const it of this._items) {
            if (!it.sel)
                continue;
            const d = Math.abs(this._ac(it.actor) - contentY);
            if (d < bestDist) {
                bestDist = d;
                best = it;
            }
        }
        return best;
    }

    _buildSentenceMenu() {
        const menu = this._makeMenu(this._view);
        this._sentenceMenu = menu;
        const act = (label, fn) => {
            const item = new PopupMenu.PopupMenuItem(label);
            item.connect('activate', () => fn());
            menu.addMenuItem(item);
        };
        act('✎ Edit this sentence', () => {
            if (!this._ctxItem)
                return;
            this._cur = this._items.indexOf(this._ctxItem);
            this._sync();
            this._toggleQuickEdit();
        });
        act('▶ Start from here', () => {
            if (!this._ctxItem)
                return;
            const max = Math.max(this._vadj.upper - this._vadj.page_size, 0);
            this._animateTo(clamp(this._ac(this._ctxItem.actor) - this._focusY + 2, 0, max));
            this._play();
        });
        act('⧉ Copy sentence', () => {
            if (this._ctxItem)
                this._copyText(this._ctxItem.text);
        });
        act('📄 Open in editor', () => this._openEditor(this._ctxItem?.srcLine));
        act('⏸ Insert [pause] after this line', () => {
            const item = this._ctxItem;
            if (!item)
                return;
            this._applyScriptEdit(item, (norm, it) => {
                const lineStart = norm.split('\n').slice(0, it.srcLine).join('\n').length + (it.srcLine > 0 ? 1 : 0);
                const lineEnd = norm.indexOf('\n', lineStart);
                const at = lineEnd === -1 ? norm.length : lineEnd;
                return norm.slice(0, at) + `\n[pause ${this._pauseDefault ?? 3}]` + norm.slice(at);
            });
        });
        act('⭐ Mark important', () => {
            const item = this._ctxItem;
            if (!item)
                return;
            this._applyScriptEdit(item, (norm, it) => {
                const t = it.text;
                const wrapped = t.startsWith('*') && t.endsWith('*') && t.length > 2;
                const repl = wrapped ? t.slice(1, -1) : `*${t}*`;
                return norm.slice(0, it.srcStart) + repl + norm.slice(it.srcEnd);
            });
        });
        act('// Turn into comment', () => {
            const item = this._ctxItem;
            if (!item)
                return;
            this._applyScriptEdit(item, (norm, it) => {
                const atStart = it.srcStart === 0 || norm[it.srcStart - 1] === '\n';
                const atEnd = it.srcEnd >= norm.length || norm[it.srcEnd] === '\n';
                const repl = `${atStart ? '' : '\n'}// ${it.text}${atEnd ? '' : '\n'}`;
                return norm.slice(0, it.srcStart) + repl + norm.slice(it.srcEnd);
            });
        });
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        act('↩ Undo last edit', () => this._undoScriptEdit());
        return menu;
    }

    // ------------------------------------------------------------------
    // UI: window hangs below the panel
    // ------------------------------------------------------------------

    _buildWindow() {
        this._win = new St.BoxLayout({
            style_class: 'tp-window',
            vertical: true,
            reactive: true,
            visible: false,
            width: WIN_W,
        });
        this._win.connect('enter-event', () => {
            this._setBarCompact(false);
            if (this._running)
                this._dimBar(false);
            return Clutter.EVENT_PROPAGATE;
        });
        this._win.connect('leave-event', () => {
            if (this._running) {
                this._setBarCompact(true);
                this._dimBar(true);
            }
            return Clutter.EVENT_PROPAGATE;
        });

        // Text area. Deliberately a Clutter.Actor (not St.Widget/St.ScrollView):
        // get_preferred_height() of both ignores fixed height, so ScrollView
        // always sizes to the content (page_size=0, text not visible).
        // Clutter.Actor respects fixed height, so _view is always 230px
        // and content taller than that is clipped + scrolled manually.
        this._view = new Clutter.Actor({
            layout_manager: new Clutter.BinLayout(),
            height: this._viewH,
            width: WIN_W,
            clip_to_allocation: true,
            reactive: true,
        });
        this._view.connect('button-press-event', (_a, event) => {
            if (this._simpleMode)
                return Clutter.EVENT_STOP;
            if (event.get_button() === 3) {
                this._ctxItem = this._itemAtEvent(event);
                if (!this._sentenceMenu)
                    this._buildSentenceMenu();
                return this._openMenu(this._sentenceMenu);
            }
            if (event.get_button() === 1) {
                const [x, y] = event.get_coords();
                this._drag = {startX: x, startY: y, winX: this._win.x, winY: this._win.y, moved: false};
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this._view.connect('motion-event', (_a, event) => {
            if (!this._drag)
                return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();
            const dx = x - this._drag.startX;
            const dy = y - this._drag.startY;
            if (!this._drag.moved && Math.hypot(dx, dy) > 12)
                this._drag.moved = true;
            if (this._drag.moved) {
                const mon = Main.layoutManager.primaryMonitor;
                const nx = clamp(this._drag.winX + dx, mon.x, mon.x + mon.width - 80);
                const ny = clamp(this._drag.winY + dy, mon.y + Main.panel.height, mon.y + mon.height - 60);
                this._win.set_position(Math.round(nx), Math.round(ny));
            }
            return Clutter.EVENT_STOP;
        });
        this._view.connect('button-release-event', (_a, event) => {
            if (event.get_button() !== 1)
                return Clutter.EVENT_PROPAGATE;
            const wasDrag = this._drag?.moved;
            if (wasDrag)
                this._savePosition();
            this._drag = null;
            if (!wasDrag)
                this._togglePlay();
            return Clutter.EVENT_STOP;
        });
        this._view.connect('scroll-event', (_a, event) => {
            if (this._simpleMode)
                return Clutter.EVENT_STOP;
            const dir = event.get_scroll_direction();
            if (dir === Clutter.ScrollDirection.UP)
                this._vadj.set_value(this._vadj.value - 60);
            else if (dir === Clutter.ScrollDirection.DOWN)
                this._vadj.set_value(this._vadj.value + 60);
            else
                return Clutter.EVENT_PROPAGATE;
            return Clutter.EVENT_STOP;
        });

        this._content = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.START,
        });
        this._applyContentStyle();
        this._content.set_pivot_point(0.5, 0.5);
        this._scroll = this._content; // alias for mirror & legacy diagnostics
        this._view.add_child(this._content);

        this._vadj = new Adjustment(
            v => {
                if (this._simpleMode) {
                    // Fast fade instead of scroll: content is pinned to
                    // the active sentence; the virtual value still
                    // advances via tick, but translation only jumps
                    // when the sentence changes.
                    const p = v + this._focusY;
                    let target = v;
                    for (const it of this._items ?? []) {
                        if (!it.sel)
                            continue;
                        if (this._ac(it.actor) <= p)
                            target = this._ac(it.actor) - this._focusY;
                        else
                            break;
                    }
                    this._content.translation_y = this._contentOffset(target);
                } else {
                    this._content.translation_y = this._contentOffset(v);
                }
            },
            (v, opts, done) => {
                this._content.remove_all_transitions();
                if (this._simpleMode) {
                    // In simple mode, a jump cuts directly + fade.
                    this._content.translation_y = this._contentOffset(v);
                    done();
                    return;
                }
                this._content.ease({
                    translation_y: this._contentOffset(v),
                    duration: opts.duration,
                    mode: opts.mode,
                    onComplete: done,
                });
            });
        this._vadj.connect('notify::value', () => this._sync());
        this._vadj.connect('changed', () => {
            if (this._pendingFrac !== null && this._vadj.page_size > 0) {
                const max = this._vadj.upper - this._vadj.page_size;
                if (max > 0) {
                    this._vadj.set_value(this._pendingFrac * max);
                    this._pendingFrac = null;
                }
            }
            this._sync();
        });
        // Clutter.Actor has no 'allocation-changed' signal (it's a vfunc);
        // size changes come via notify::width/height.
        this._content.connect('notify::height', () => this._updateRange());
        this._content.connect('notify::width', () => this._updateRange());

        // (Fade top/bottom and the reading line were removed: it hurts readability.)

        // Count down
        this._cdLabel = new St.Label({
            text: '',
            style_class: 'tp-countdown',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
            reactive: false,
        });
        this._cdLabel.set_pivot_point(0.5, 0.5);
        this._view.add_child(this._cdLabel);

        // Caption strip (EN + translation) below the text area.
        this._captionLabel = new St.Label({
            style_class: 'tp-caption',
            x_expand: true,
            y_align: Clutter.ActorAlign.END,
            margin_bottom: 10,
            margin_left: 20,
            margin_right: 20,
            visible: false,
            reactive: false,
        });
        this._captionLabel.clutter_text.line_wrap = true;
        this._view.add_child(this._captionLabel);

        // Ollama suggestion card; click to dismiss + cancel generation.
        this._suggestLabel = new St.Label({
            style_class: 'tp-suggest',
            x_expand: true,
            y_align: Clutter.ActorAlign.START,
            margin_top: 8,
            margin_left: 20,
            margin_right: 20,
            visible: false,
            reactive: true,
        });
        this._suggestLabel.clutter_text.line_wrap = true;
        this._suggestLabel.connect('button-press-event', () => {
            this._suggestLabel.hide();
            this._ipc?.sendCommand('suggest_cancel');
            return Clutter.EVENT_STOP;
        });
        this._view.add_child(this._suggestLabel);

        this._win.add_child(this._view);

        // Progress
        this._track = new St.Widget({
            style_class: 'tp-track',
            layout_manager: new Clutter.BinLayout(),
            x_expand: true,
            height: 3,
        });
        this._fill = new St.Widget({
            style_class: 'tp-fill',
            width: 0,
            y_expand: true,
            x_align: Clutter.ActorAlign.START,
        });
        this._track.add_child(this._fill);
        this._win.add_child(this._track);

        // Control bar
        this._bar = new St.BoxLayout({style_class: 'tp-bar', x_expand: true});

        this._bar.add_child(this._btn({icon: 'media-skip-backward-symbolic'}, () => this._restart()));
        this._bar.add_child(this._btn({text: '‹'}, () => this._jump(-1)));
        this._playBtn = this._btn({icon: 'media-playback-start-symbolic'}, () => this._togglePlay());
        this._playBtn.add_style_class_name('tp-play');
        this._bar.add_child(this._playBtn);
        this._bar.add_child(this._btn({text: '›'}, () => this._jump(+1)));

        this._bar.add_child(new St.Widget({style_class: 'tp-sep'}));

        this._bar.add_child(this._btn({text: '−'}, () => this._changeSpeed(-SPEED_STEP)));
        this._speedLabel = new St.Label({style_class: 'tp-value', text: String(this._speed)});
        try { this._speedLabel.tooltip_text = 'Scroll speed (px/sec) — right-click for presets'; } catch (_e) { /* abaikan */ }
        this._bar.add_child(this._speedLabel);
        this._bar.add_child(this._btn({text: '+'}, () => this._changeSpeed(+SPEED_STEP)));

        this._bar.add_child(new St.Widget({style_class: 'tp-sep'}));

        this._bar.add_child(this._btn({text: 'A−'}, () => this._changeFont(-FONT_STEP)));
        this._bar.add_child(this._btn({text: 'A+'}, () => this._changeFont(+FONT_STEP)));
        this._mirrorBtn = this._btn({text: '⇋'}, () => this._toggleMirror());
        this._bar.add_child(this._mirrorBtn);

        this._bar.add_child(this._btn({text: '⌂'}, () => this._centerWindow()));
        this._bar.add_child(new St.Widget({x_expand: true}));

        this._bar.add_child(this._btn({text: '🎯'}, () => this._applyPacing()));
        this._timeLabel = new St.Label({style_class: 'tp-time', text: '00:00'});
        try { this._timeLabel.tooltip_text = 'Elapsed · remaining — right-click: reset timer / target duration'; } catch (_e) { /* abaikan */ }
        this._bar.add_child(this._timeLabel);
        this._bar.add_child(this._btn({text: '✎'}, () => this._toggleQuickEdit()));
        this._bar.add_child(this._btn({icon: 'window-close-symbolic'}, () => this._hideWindow()));

        this._win.add_child(this._bar);
        this._buildBarMenus();
        this._compactWidgets = this._bar.get_children()
            .filter(c => c !== this._playBtn && c !== this._timeLabel);

        // Quick-edit row (T-10): St.Entry contains the active sentence.
        this._editRow = new St.BoxLayout({style_class: 'tp-edit-row', x_expand: true, visible: false});
        this._editEntry = new St.Entry({x_expand: true, can_focus: true});
        this._editEntry.get_clutter_text().connect('activate', () => this._quickEditSave());
        this._editEntry.connect('key-press-event', (_a, event) => {
            if (event.get_key_symbol() === Clutter.Escape) {
                this._closeQuickEdit();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this._editRow.add_child(this._editEntry);
        this._editRow.add_child(this._btn({text: '✓'}, () => this._quickEditSave()));
        this._editRow.add_child(this._btn({text: '✗'}, () => this._closeQuickEdit()));
        this._win.add_child(this._editRow);

        this._applyMirror();
        this._applyTheme();
        this._applySimpleMode();
        Main.layoutManager.addTopChrome(this._win);
    }

    _btn(content, onClick) {
        const b = new St.Button({
            style_class: 'tp-btn',
            reactive: true,
            can_focus: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        if (content.icon)
            b.set_child(new St.Icon({icon_name: content.icon, icon_size: 16}));
        else
            b.set_label(content.text);
        // Help text on hover (St supports the tooltip_text property).
        const TOOLTIPS = {
            'media-skip-backward-symbolic': 'Restart (Super+Alt+R)',
            'media-playback-start-symbolic': 'Play / Pause (Super+Alt+Space)',
            'window-close-symbolic': 'Close window (Super+Alt+T)',
            '‹': 'Previous sentence (Super+Alt+←)',
            '›': 'Next sentence (Super+Alt+→)',
            '−': 'Speed down (Super+Alt+↓)',
            '+': 'Speed up (Super+Alt+↑)',
            'A−': 'Smaller font',
            'A+': 'Larger font',
            '⇋': 'Mirror text',
            '⌂': 'Recenter window (Super+Alt+0)',
            '✎': 'Quick-edit current sentence (Super+Alt+E)',
            '🎯': 'Match speed to target duration (set in Preferences)',
            '✓': 'Save (Enter)',
            '✗': 'Cancel (Esc)',
        };
        const tip = content.tooltip ??
            TOOLTIPS[content.icon ?? content.text] ?? content.text;
        if (tip) {
            try {
                b.tooltip_text = tip;
            } catch (_e) { /* tooltip tidak didukung tema ini */ }
        }
        b.connect('clicked', onClick);
        return b;
    }

    _applyContentStyle() {
        // Top/bottom padding is no longer set via CSS (not honored by
        // BoxLayout, so the first line gets clipped at the top); replaced
        // with an explicit spacer in _loadScript.
        this._content.set_style(`font-size: ${this._fontSize}px;`);
    }

    _reposition() {
        if (!this._win)
            return;
        const mon = Main.layoutManager.primaryMonitor;
        if (!mon)
            return;
        const cx = this._centeredPos().x;
        const cy = mon.y + Main.panel.height;
        const x = clamp(cx + (this._posDx || 0), mon.x + 8, mon.x + mon.width - WIN_W - 8);
        const y = clamp(cy + (this._posDy || 0), cy, mon.y + mon.height - 60);
        this._win.set_position(x, y);
    }

    _showWindow() {
        try { this._button?.add_style_pseudo_class('active'); } catch (_e) { /* abaikan */ }
        this._reposition();
        this._win.remove_all_transitions();
        this._win.show();
        this._win.opacity = 0;
        this._win.translation_y = -28;
        this._win.ease({
            opacity: this._baseOpacity(),
            translation_y: 0,
            duration: this._dur(240),
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
    }

    _hideWindow() {
        try { this._button?.remove_style_pseudo_class('active'); } catch (_e) { /* abaikan */ }
        if (!this._win?.visible)
            return;
        this._pause();
        this._cancelCountdown();
        this._win.remove_all_transitions();
        this._win.ease({
            opacity: 0,
            translation_y: -28,
            duration: this._dur(170),
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => this._win?.hide(),
        });
    }

    _toggleWindow() {
        if (this._win.visible && this._win.opacity > 0 && this._win.translation_y === 0)
            this._hideWindow();
        else
            this._showWindow();
    }

    _resolvedTheme() {
        if (this._theme && this._theme !== 'auto')
            return this._theme;
        const scheme = this._ifaceSettings?.get_string('color-scheme') ?? '';
        return scheme.includes('dark') ? 'gelap' : 'terang';
    }

    _applyTheme() {
        for (const t of ['gelap', 'terang', 'kontras'])
            this._win.remove_style_class_name(`tp-theme-${t}`);
        this._win.add_style_class_name(`tp-theme-${this._resolvedTheme()}`);
    }

    _cycleTheme() {
        const order = ['auto', 'gelap', 'terang', 'kontras'];
        const next = order[(order.indexOf(this._theme ?? 'auto') + 1) % order.length];
        this._theme = next;
        this._settings.set_string('theme', next);
        this._applyTheme();
    }

    _pauseSecondsLeft() {
        let total = 0;
        for (const it of this._items) {
            if (it.type === 'pause' && !it.done)
                total += it.sec;
        }
        return total;
    }

    _idealSpeed() {
        if (!this._targetMinutes || !this._vadj?.upper)
            return null;
        const dur = this._targetMinutes * 60 - this._pauseSecondsLeft();
        if (dur <= 5)
            return null;
        return clamp(Math.round(this._vadj.upper / dur), SPEED_MIN, SPEED_MAX);
    }

    _applyPacing() {
        const ideal = this._idealSpeed();
        if (ideal === null)
            return;
        this._speed = ideal;
        this._settings.set_int('speed', ideal);
        this._speedLabel?.set_text(String(ideal));
        this._timeCache = '';
        this._updateTime();
    }

    _cycleScript() {
        const names = this._listScripts();
        if (names.length === 0)
            return;
        const currentName = this._scriptPath.startsWith(this._scriptDir)
            ? GLib.path_get_basename(this._scriptPath) : null;
        const idx = names.indexOf(currentName);
        const next = names[(idx + 1) % names.length];
        this._switchScript(next);
    }

    _dur(ms) {
        return this._animationsOn === false ? 0 : ms;
    }

    _applyHeightPreset() {
        const max = this._vadj?.page_size > 0 ? this._vadj.upper - this._vadj.page_size : 0;
        const frac = max > 0 ? this._vadj.value / max : 0;
        this._heightPreset = this._settings.get_string('height-preset');
        this._presetH = VIEW_HEIGHTS[this._heightPreset] ?? VIEW_HEIGHTS.m;
        this._presetFocusY = Math.round(this._presetH * 0.4);
        this._focusY = this._presetFocusY;
        if (this._simpleMode) {
            this._fitSimpleHeight(true);
            return;
        }
        this._viewH = this._presetH;
        this._view.set_height(this._viewH);
        this._topSpacer?.set_height(this._focusY);
        this._bottomSpacer?.set_height(this._presetH - this._presetFocusY);
        this._pendingFrac = frac;
        this._updateRange();
    }

    _baseOpacity() {
        return Math.round((this._opacityPct ?? 100) * 2.55);
    }

    _centeredPos() {
        const mon = Main.layoutManager.primaryMonitor;
        const bw = this._button?.get_width() ?? 0;
        let x = Math.round(mon.x + (mon.width - WIN_W) / 2);
        if (bw > 0 && this._button) {
            const [bx] = this._button.get_transformed_position();
            x = Math.round(bx + bw / 2 - WIN_W / 2);
        }
        x = clamp(x, mon.x + 8, mon.x + mon.width - WIN_W - 8);
        return {x, y: mon.y + Main.panel.height};
    }

    _savePosition() {
        const c = this._centeredPos();
        this._posDx = this._win.x - c.x;
        this._posDy = this._win.y - c.y;
        this._settings.set_int('pos-dx', this._posDx);
        this._settings.set_int('pos-dy', this._posDy);
    }

    _centerWindow() {
        this._posDx = 0;
        this._posDy = 0;
        this._settings.set_int('pos-dx', 0);
        this._settings.set_int('pos-dy', 0);
        this._reposition();
    }

    _changeOpacity(delta) {
        this._opacityPct = clamp(this._opacityPct + delta, 65, 100);
        this._settings.set_int('opacity', this._opacityPct);
        if (this._win.visible && !this._interrupted && !this._panicked) {
            this._win.remove_all_transitions();
            this._win.opacity = this._baseOpacity();
        }
    }

    _jumpHeading(dir) {
        if (!this._vadj?.page_size)
            return;
        const p = this._vadj.value + this._focusY;
        let target = null;
        for (let i = 0; i < this._items.length; i++) {
            const it = this._items[i];
            if (it.type !== 'heading')
                continue;
            const c = this._ac(it.actor);
            if (dir > 0 && c > p + 12) {
                target = c;
                break;
            }
            if (dir < 0 && c < p - 12)
                target = c;
        }
        if (target === null)
            return;
        const max = Math.max(this._vadj.upper - this._vadj.page_size, 0);
        this._animateTo(clamp(target - this._focusY + 2, 0, max));
    }

    // Simple mode: only the active sentence + progress bar. No buttons;
    // all controls via shortcut. Caption still shown; suggestion/step hidden.
    _toggleSimpleMode() {
        this._simpleMode = !this._simpleMode;
        this._settings.set_boolean('simple-mode-enabled', this._simpleMode);
        this._applySimpleMode();
    }

    _fitSimpleHeight(force = false) {
        if (!this._simpleMode || !this._view)
            return;
        const cur = this._items?.[this._cur];
        let h = 64;
        if (cur?.actor) {
            const b = cur.actor.get_allocation_box();
            const actorH = Math.max(b.y2 - b.y1, 20);
            h = clamp(Math.round(actorH + 18), 52, 180);
        }
        if (this._captionLabel?.visible) {
            // View must fit the caption strip (caption at END,
            // margin_bottom 10), so the minimum is the preset height.
            h = Math.max(h, this._presetH ?? h);
        }
        if (force || h !== this._viewH) {
            this._viewH = h;
            this._view.set_height(h);
            this._updateRange();
        }
    }

    _applySimpleMode() {
        if (!this._bar)
            return;
        this._bar.visible = !this._simpleMode;
        if (this._simpleMode) {
            this._closeQuickEdit();
            this._suggestLabel?.hide();
            this._fitSimpleHeight(true);
        } else {
            for (const it of this._items ?? [])
                it.actor?.set_opacity(255);
            this._viewH = this._presetH;
            this._view.set_height(this._viewH);
            this._updateRange();
        }
        this._applySimpleVisibility();
    }

    _applySimpleVisibility() {
        if (!this._simpleMode)
            return;
        for (const it of this._items ?? []) {
            if (it.actor && it.sel)
                it.actor.opacity = it.state === 'current' ? 255 : 0;
            else if (it.actor)
                it.actor.opacity = 0;
        }
    }

    // Panic hide: hide immediately without animation (for share screen).
    _togglePanic() {
        if (this._panicked) {
            this._panicked = false;
            this._timeCache = '';
            this._showWindow();
            this._updateTime();
        } else {
            this._panicked = true;
            this._pause();
            this._cancelCountdown();
            this._win.remove_all_transitions();
            this._win.hide();
            try { this._button?.remove_style_pseudo_class('active'); } catch (_e) { /* abaikan */ }
            this._panelLabel.remove_style_class_name('tp-live');
            this._panelLabel.set_text('Teleprompter');
        }
    }

    // Interrupt: pause + dim; press again to resume from the same sentence
    // (elapsed is not reset).
    _toggleInterrupt() {
        if (!this._win.visible)
            this._showWindow();
        this._win.remove_all_transitions();
        if (this._interrupted) {
            this._interrupted = false;
            this._win.opacity = this._baseOpacity();
            this._play();
        } else {
            this._interrupted = true;
            this._pause();
            this._cancelCountdown();
            this._win.ease({
                opacity: 110,
                duration: 200,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }
    }

    // Click-through: the window's input region is removed; clicks pass
    // through to the window below. Exit this mode via the same hotkey
    // (the control bar also cannot be clicked while the mode is active).
    _toggleClickThrough() {
        this._clickThrough = !this._clickThrough;
        Main.layoutManager.removeChrome(this._win);
        if (this._clickThrough) {
            Main.layoutManager.addChrome(this._win, {affectsInputRegion: false});
        } else {
            Main.layoutManager.addTopChrome(this._win);
        }
        this._view.set_reactive(!this._clickThrough);
        if (this._clickThrough)
            this._mirrorBtn?.add_style_class_name('tp-active');
        else
            this._mirrorBtn?.remove_style_class_name('tp-active');
    }

    _editableItem() {
        const isEditable = it => it && (it.type === 'text' || it.type === 'heading');
        if (isEditable(this._items[this._cur]))
            return this._items[this._cur];
        for (let i = (this._cur ?? -1) - 1; i >= 0; i--) {
            if (isEditable(this._items[i]))
                return this._items[i];
        }
        return this._items.find(isEditable) ?? null;
    }

    _toggleQuickEdit() {
        if (!this._win.visible)
            this._showWindow();
        if (this._editRow.visible) {
            this._closeQuickEdit();
            return;
        }
        const item = this._editableItem();
        if (!item || item.srcStart === undefined)
            return;
        this._editItem = item;
        this._pause();
        this._editEntry.set_text(item.text);
        this._editRow.show();
        this._editEntry.grab_key_focus();
        this._editEntry.get_clutter_text().set_cursor_position(-1);
    }

    _closeQuickEdit() {
        this._editRow?.hide();
        this._editItem = null;
    }

    _readNormalized() {
        const file = Gio.File.new_for_path(this._scriptPath);
        const [ok, bytes] = file.load_contents(null);
        if (!ok)
            return null;
        return this._decodeScript(bytes)
            .replace(/\u0000/g, '')
            .replace(/^\uFEFF/, '')
            .replace(/\r/g, '');
    }

    _quickEditSave() {
        // Hide first: prevent double-saving when Enter is pressed quickly.
        this._editRow.hide();
        const item = this._editItem;
        this._editItem = null;
        if (!item)
            return;
        const newText = this._editEntry.get_text().trim();
        if (!newText)
            return;
        let norm;
        try {
            norm = this._readNormalized();
        } catch (e) {
            console.error(`panel-teleprompter: quick-edit failed to read file: ${e}`);
            return;
        }
        if (norm === null || norm.slice(item.srcStart, item.srcEnd) !== item.text) {
            // The file changed since load: do not overwrite blindly.
            console.log('panel-teleprompter: quick-edit cancelled, script changed on disk');
            this._loadScript(false);
            return;
        }
        const updated = norm.slice(0, item.srcStart) + newText + norm.slice(item.srcEnd);
        try {
            this._writeScriptAtomic(updated);
        } catch (e) {
            console.error(`panel-teleprompter: quick-edit failed to save: ${e}`);
            return;
        }
        this._loadScript(false);
    }

    _setBarCompact(compact) {
        for (const w of this._compactWidgets ?? [])
            w.visible = !compact;
    }

    _dimBar(dim) {
        this._bar.remove_transition('opacity');
        this._bar.ease({
            opacity: dim ? 70 : 255,
            duration: 300,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    // ------------------------------------------------------------------
    // Script
    // ------------------------------------------------------------------

    _decodeScript(bytes) {
        // Files edited on Windows are often UTF-16LE/BE (Notepad) or carry a
        // BOM/CRLF. Decoding those as UTF-8 yields NUL-interleaved text, and
        // Pango/Clutter.Text stops at the first NUL -- so every line renders
        // empty even though the window itself opens fine.
        let label = 'utf-8';
        if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe)
            label = 'utf-16le';
        else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff)
            label = 'utf-16be';
        else if (bytes.length >= 4) {
            // No BOM: sniff for the NUL pattern of UTF-16LE/BE ASCII text.
            let evenNul = 0, oddNul = 0;
            for (let i = 0; i < Math.min(bytes.length, 200); i += 2) {
                if (bytes[i] === 0)
                    evenNul++;
                if (bytes[i + 1] === 0)
                    oddNul++;
            }
            if (oddNul > 4 && evenNul === 0)
                label = 'utf-16le';
            else if (evenNul > 4 && oddNul === 0)
                label = 'utf-16be';
        }
        try {
            return new TextDecoder(label).decode(bytes);
        } catch (_e) {
            return new TextDecoder('utf-8').decode(bytes);
        }
    }

    _readScript() {
        try {
            const file = Gio.File.new_for_path(this._scriptPath);
            const [ok, bytes] = file.load_contents(null);
            if (ok) {
                const text = this._decodeScript(bytes)
                    .replace(/\u0000/g, '')
                    .replace(/^\uFEFF/, '');
                if (text.trim().length > 0)
                    return text;
            }
        } catch (_e) {
            // falls back to the default script
        }
        return DEFAULT_SCRIPT;
    }

    _watchScript() {
        if (this._fileMonitor) {
            this._fileMonitor.disconnect(this._fileMonitorId);
            this._fileMonitor.cancel();
            this._fileMonitor = null;
        }
        try {
            const file = Gio.File.new_for_path(this._scriptPath);
            this._fileMonitor = file.monitor_file(Gio.FileMonitorFlags.NONE, null);
            this._fileMonitorId = this._fileMonitor.connect('changed', (_m, _f, _o, event) => {
                if (event !== Gio.FileMonitorEvent.CHANGES_DONE_HINT &&
                    event !== Gio.FileMonitorEvent.CREATED)
                    return;
                if (this._reloadId)
                    GLib.Source.remove(this._reloadId);
                this._reloadId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
                    this._reloadId = 0;
                    this._loadScript(false);
                    return GLib.SOURCE_REMOVE;
                });
            });
        } catch (e) {
            console.error(`panel-teleprompter: failed to watch file: ${e}`);
        }
    }

    _parse(raw) {
        return parseScript(raw, {defaultPause: this._pauseDefault ?? 3});
    }

    _makeActor(item) {
        switch (item.type) {
        case 'gap':
            return new St.Widget({style_class: 'tp-gap'});
        case 'divider':
            return new St.Widget({style_class: 'tp-divider'});
        default: {
            const label = new St.Label({
                style_class: `tp-line tp-${item.type} tp-future`,
                x_expand: true,
            });
            label.set_pivot_point(0.5, 0.5);
            const ct = label.clutter_text;
            ct.set_line_alignment(Pango.Alignment.CENTER);
            ct.line_wrap = true;
            ct.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
            ct.ellipsize = Pango.EllipsizeMode.NONE;

            if (item.type === 'text') {
                // *word* -> bold yellow
                const esc = GLib.markup_escape_text(item.text, -1);
                const marked = esc.replace(
                    /\*([^*]+)\*/g,
                    '<span foreground="#ffd866" weight="bold">$1</span>');
                ct.set_markup(marked);
            } else {
                label.set_text(item.text);
            }
            return label;
        }
        }
    }

    _loadScript(initial) {
        const max = this._vadj?.page_size > 0 ? this._vadj.upper - this._vadj.page_size : 0;
        const frac = !initial && max > 0 ? this._vadj.value / max : 0;

        this._content.destroy_all_children();
        this._topSpacer = new Clutter.Actor({height: this._focusY});
        this._content.add_child(this._topSpacer);
        this._items = this._parse(this._readScript());
        this._cur = -1;
        this._timeCache = '';

        for (const it of this._items) {
            it.sel = it.type === 'text' || it.type === 'heading' || it.type === 'pause';
            it.done = false;
            it.state = 'future';
            it.actor = this._makeActor(it);
            this._content.add_child(it.actor);
        }
        this._bottomSpacer = new Clutter.Actor({height: this._presetH - this._presetFocusY});
        this._content.add_child(this._bottomSpacer);

        this._pendingFrac = frac;
        this._rev++;
        this._applySimpleVisibility();
        this._ipc?.sendScript(this._items.map((it, idx) => ({
            idx, kind: it.type, type: it.type, text: it.text ?? '',
            sec: it.sec, srcLine: it.srcLine, srcStart: it.srcStart, srcEnd: it.srcEnd,
        })), this._rev);
        this._updateRange();
        if (frac === 0)
            this._vadj.set_value(0);
        this._updateTime();
    }

    _updateRange() {
        if (!this._vadj || !this._content)
            return;
        const box = this._content.get_allocation_box();
        const width = box.x2 > box.x1 ? box.x2 - box.x1 : WIN_W;
        const [, nat] = this._content.get_preferred_height(width);
        this._vadj.upper = nat;
        this._vadj.page_size = this._viewH;
        this._vadj.refresh();
    }

    // ------------------------------------------------------------------
    // Highlight & progress
    // ------------------------------------------------------------------

    // Position children relative to _content based on the allocation box;
    // `actor.y` can be 0 before BoxLayout finishes allocating children.
    _ay(actor) {
        return actor.get_allocation_box().y1;
    }

    // Vertical center point of an actor: the active sentence is placed at
    // the reading line based on its center, not its edge, so wrapped
    // two-line sentences remain readable.
    _ac(actor) {
        const b = actor.get_allocation_box();
        return (b.y1 + b.y2) / 2;
    }

    _sync() {
        if (!this._vadj || this._vadj.upper <= 0 || this._vadj.page_size <= 0 ||
            this._items.length === 0)
            return;

        const max = Math.max(this._vadj.upper - this._vadj.page_size, 0);
        const frac = max > 0 ? this._vadj.value / max : 0;
        this._fill.set_width(Math.round(frac * (WIN_W - 36)));

        const p = this._vadj.value + this._focusY;
        let idx = -1;
        for (let i = 0; i < this._items.length; i++) {
            const it = this._items[i];
            if (!it.sel)
                continue;
            if (this._ac(it.actor) <= p)
                idx = i;
            else
                break;
        }
        if (idx !== this._cur)
            this._setCurrent(idx);

        this._notifyState(frac);
        this._updateTime();
    }

    _notifyState(frac) {
        this._ipc?.sendState({
            running: this._running,
            idx: this._cur,
            frac,
            speed: this._speed,
            elapsed: this._elapsed,
            mirror: this._mirror,
            fontSize: this._fontSize,
        });
    }

    _handleCmd(msg) {
        switch (msg.action) {
        case 'toggle':
            this._togglePlay();
            break;
        case 'panic':
            this._togglePanic();
            break;
        case 'speed':
            this._changeSpeed(msg.delta ?? 0);
            break;
        case 'jump':
            this._jump(msg.dir ?? 1);
            break;
        case 'restart':
            this._restart();
            break;
        case 'mirror':
            if (typeof msg.value === 'boolean' && msg.value !== this._mirror)
                this._toggleMirror();
            break;
        case 'font':
            if (typeof msg.value === 'number')
                this._setFontSize(msg.value);
            break;
        }
    }

    // WP-X (optional): hide when the screencast/remote-access session starts.
    // API verified against Shell 50 source: backend.get_remote_access_controller()
    // with the 'new-handle' signal; the handle has a 'stopped' signal.
    _watchScreencast() {
        try {
            const controller = global.backend?.get_remote_access_controller?.();
            if (!controller)
                return;
            this._screencastController = controller;
            this._screencastHandles = [];
            this._screencastId = controller.connect('new-handle', (_c, handle) => {
                if (this._win?.visible && !this._panicked) {
                    this._screencastHidden = true;
                    this._pause();
                    this._win.hide();
                    this._panelLabel.set_text('Teleprompter');
                }
                const id = handle.connect('stopped', () => {
                    if (this._screencastHidden) {
                        this._screencastHidden = false;
                        this._showWindow();
                    }
                });
                this._screencastHandles.push({handle, id});
            });
        } catch (e) {
            console.log(`panel-teleprompter: screencast detection disabled (${e})`);
        }
    }

    _handleEngineMsg(msg) {
        if (msg.type === 'caption') {
            this._showCaption(msg);
        } else if (msg.type === 'translation') {
            if (this._captionLabel.visible) {
                const cur = this._captionLabel.get_text();
                this._captionLabel.set_text(`${cur}\n${msg.text}`);
                this._armCaptionHide();
            }
        } else if (msg.type === 'suggestion') {
            // Simple mode: suggestion is hidden (per design).
            if (this._simpleMode)
                return;
            if (msg.text) {
                this._suggestLabel.set_text(`💡 ${msg.text}`);
                this._suggestLabel.show();
            }
            if (msg.done && !msg.text)
                this._suggestLabel.hide();
        } else if (msg.type === 'follow') {
            // Simple mode: voice-follow is inactive.
            if (this._simpleMode)
                return;
            this._applyFollow(msg);
        }
    }

    _showCaption(msg) {
        const who = msg.src === 'me' ? '🎙' : '🔊';
        const prefix = msg.final === false ? '… ' : '';
        this._captionLabel.set_text(`${who} ${prefix}${msg.text}`);
        if (msg.final === false)
            this._captionLabel.add_style_class_name('tp-caption-partial');
        else
            this._captionLabel.remove_style_class_name('tp-caption-partial');
        this._captionLabel.show();
        if (this._simpleMode)
            this._fitSimpleHeight(true);
        this._armCaptionHide();
    }

    _armCaptionHide() {
        if (this._captionHideId)
            GLib.Source.remove(this._captionHideId);
        this._captionHideId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 6000, () => {
            this._captionHideId = 0;
            this._captionLabel?.hide();
            if (this._simpleMode)
                this._fitSimpleHeight(true);
            return GLib.SOURCE_REMOVE;
        });
    }

    _applyFollow(msg) {
        if (!this._voiceFollow || typeof msg.idx !== 'number')
            return;
        if ((msg.confidence ?? 0) < 0.75)
            return;
        const sel = [];
        this._items.forEach((it, i) => {
            if (it.sel)
                sel.push(i);
        });
        const editableIdx = sel[msg.idx];
        if (editableIdx === undefined || Math.abs(editableIdx - this._cur) > 3)
            return;
        const max = Math.max(this._vadj.upper - this._vadj.page_size, 0);
        const target = clamp(this._ac(this._items[editableIdx].actor) - this._focusY + 2, 0, max);
        this._animateTo(target);
    }

    _toggleVoiceFollow() {
        this._voiceFollow = !this._voiceFollow;
        this._settings.set_boolean('voice-follow-enabled', this._voiceFollow);
    }

    _requestSuggestion() {
        this._ipc?.sendCommand('suggest');
    }

    _setFontSize(value) {
        const max = this._vadj?.upper - this._vadj?.page_size;
        const frac = max > 0 ? this._vadj.value / max : 0;
        this._fontSize = clamp(Math.round(value), FONT_MIN, FONT_MAX);
        this._settings.set_int('font-size', this._fontSize);
        this._applyContentStyle();
        this._pendingFrac = frac;
        this._notifyState(this._vadj?.value / Math.max(max, 1) || 0);
    }

    _setCurrent(idx) {
        this._cur = idx;

        let nextSel = -1;
        for (let i = idx + 1; i < this._items.length; i++) {
            if (this._items[i].sel) {
                nextSel = i;
                break;
            }
        }

        for (let i = 0; i < this._items.length; i++) {
            const it = this._items[i];
            if (!it.sel)
                continue;
            const st = i < idx ? 'past' : i === idx ? 'current' : i === nextSel ? 'next' : 'future';
            if (it.state !== st) {
                it.actor.remove_style_class_name(`tp-${it.state}`);
                it.actor.add_style_class_name(`tp-${st}`);
                it.state = st;
                // Smooth animation: the active sentence slightly grows (1.05x),
                // others return to normal size.
                const s = this._simpleMode ? 1 : (st === 'current' ? 1.05 : 1);
                it.actor.remove_all_transitions();
                const scaleEase = {
                    scale_x: s,
                    scale_y: s,
                    duration: this._dur(this._simpleMode ? 120 : 220),
                    mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
                };
                if (this._simpleMode)
                    scaleEase.opacity = st === 'current' ? 255 : 0;
                it.actor.ease(scaleEase);
            }
        }

        if (this._simpleMode)
            this._fitSimpleHeight();

        // Pause marker: stop briefly when the [pause] line reaches the reading line
        const cur = this._items[idx];
        if (this._running && cur?.type === 'pause' && !cur.done) {
            cur.done = true;
            this._pauseUntil = GLib.get_monotonic_time() + cur.sec * 1e6;
        }
    }

    _updateTime() {
        if (!this._timeLabel)
            return;
        if (this._panicked) {
            this._panelLabel.set_text('Teleprompter');
            return;
        }

        const now = GLib.get_monotonic_time();
        const max = this._vadj ? Math.max(this._vadj.upper - this._vadj.page_size, 0) : 0;
        const remaining = max > 0 ? (max - this._vadj.value) / this._speed : 0;
        const pausing = now < this._pauseUntil;

        let state = '⏸';
        if (this._counting)
            state = '⏳';
        else if (pausing)
            state = `⏸ ${Math.ceil((this._pauseUntil - now) / 1e6)}s`;
        else if (this._running)
            state = '▶';

        const remainingTotal = remaining + this._pauseSecondsLeft();
        let text = `${fmtTime(this._elapsed)}  ·  remaining ${fmtTime(remainingTotal)}`;
        if (this._targetMinutes > 0) {
            const delta = this._elapsed + remainingTotal - this._targetMinutes * 60;
            const sign = delta >= 0 ? '+' : '−';
            text += `  ·  target ${sign}${fmtTime(Math.abs(delta))}`;
        }
        const panel = `${state} ${fmtTime(this._elapsed)}`;
        const key = text + panel;
        if (key === this._timeCache)
            return;
        this._timeCache = key;

        this._timeLabel.set_text(text);
        this._panelLabel.set_text(panel);
        if (this._running)
            this._panelLabel.add_style_class_name('tp-live');
        else
            this._panelLabel.remove_style_class_name('tp-live');
    }

    // ------------------------------------------------------------------
    // Playback controls
    // ------------------------------------------------------------------

    _togglePlay() {
        if (!this._win.visible)
            this._showWindow();

        if (this._running) {
            this._pause();
        } else if (this._counting) {
            this._cancelCountdown();
        } else if (this._vadj.value < 4 && this._elapsed === 0) {
            this._startCountdown();
        } else {
            this._play();
        }
    }

    _setPlayIcon(playing) {
        this._playBtn.get_child().set_icon_name(
            playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic');
    }

    _play() {
        if (this._running)
            return;
        this._running = true;
        this._lastTick = GLib.get_monotonic_time();
        this._rampStart = this._lastTick;
        this._setPlayIcon(true);
        this._setBarCompact(true);
        this._dimBar(true);
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TICK_MS, () => {
            this._tick();
            return GLib.SOURCE_CONTINUE;
        });
        this._timeCache = '';
        this._updateTime();
    }

    _pause() {
        if (this._tickId) {
            GLib.Source.remove(this._tickId);
            this._tickId = 0;
        }
        this._running = false;
        this._pauseUntil = 0;
        if (this._playBtn)
            this._setPlayIcon(false);
        if (this._bar) {
            this._setBarCompact(false);
            this._dimBar(false);
        }
        this._timeCache = '';
        this._updateTime();
    }

    _tick() {
        const now = GLib.get_monotonic_time();
        const dt = Math.min((now - this._lastTick) / 1e6, 0.1);
        this._lastTick = now;
        this._elapsed += dt;

        if (now >= this._pauseUntil && !this._vadj.easing) {
            const max = this._vadj.upper - this._vadj.page_size;
            const rampT = clamp((now - (this._rampStart || now)) / 0.6e6, 0, 1);
            const rampFactor = rampT >= 1 ? 1 : 0.25 + 0.75 * rampT;
            const v = this._vadj.value + this._speed * rampFactor * dt;
            if (max > 0 && v >= max) {
                this._vadj.set_value(max);
                this._pause();
                return;
            }
            this._vadj.set_value(v);
        }
        this._updateTime();
    }

    _startCountdown() {
        this._counting = true;
        let n = this._settings.get_int('countdown-seconds') || COUNTDOWN_FROM;
        this._showCount(n);
        this._cdId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            n--;
            if (n <= 0) {
                this._cdId = 0;
                this._counting = false;
                this._cdLabel.hide();
                this._play();
                return GLib.SOURCE_REMOVE;
            }
            this._showCount(n);
            return GLib.SOURCE_CONTINUE;
        });
        this._timeCache = '';
        this._updateTime();
    }

    _showCount(n) {
        this._cdLabel.set_text(String(n));
        this._cdLabel.show();
        this._cdLabel.remove_all_transitions();
        this._cdLabel.scale_x = this._cdLabel.scale_y = 1.5;
        this._cdLabel.opacity = 0;
        this._cdLabel.ease({
            scale_x: 1,
            scale_y: 1,
            opacity: 255,
            duration: 380,
            mode: Clutter.AnimationMode.EASE_OUT_BACK,
        });
    }

    _cancelCountdown() {
        if (this._cdId) {
            GLib.Source.remove(this._cdId);
            this._cdId = 0;
        }
        this._counting = false;
        this._cdLabel?.hide();
        this._timeCache = '';
        this._updateTime();
    }

    _restart() {
        this._pause();
        this._cancelCountdown();
        this._elapsed = 0;
        this._pauseUntil = 0;
        for (const it of this._items)
            it.done = false;
        this._animateTo(0);
        this._timeCache = '';
        this._updateTime();
    }

    _animateTo(value) {
        if (typeof this._vadj.ease === 'function') {
            this._vadj.ease(value, {
                duration: 280,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        } else {
            this._vadj.set_value(value);
        }
    }

    _jump(dir) {
        const sel = [];
        this._items.forEach((it, i) => {
            if (it.sel)
                sel.push(i);
        });
        if (sel.length === 0)
            return;

        const p = this._vadj.value + this._focusY;
        let pos = sel.indexOf(this._cur);
        if (pos < 0)
            pos = 0;

        if (dir < 0) {
            // if already far from the first sentence, return to the start of the first sentence first
            const curY = this._ac(this._items[sel[pos]].actor);
            if (p - curY <= 30)
                pos = Math.max(0, pos - 1);
        } else {
            pos = Math.min(sel.length - 1, pos + 1);
        }

        const target = this._ac(this._items[sel[pos]].actor) - this._focusY + 2;
        const max = this._vadj.upper - this._vadj.page_size;
        this._animateTo(clamp(target, 0, Math.max(max, 0)));
    }

    _changeSpeed(delta) {
        this._speed = clamp(this._speed + delta, SPEED_MIN, SPEED_MAX);
        this._settings.set_int('speed', this._speed);
        this._speedLabel.set_text(String(this._speed));
        this._timeCache = '';
        this._updateTime();
    }

    _changeFont(delta) {
        const max = this._vadj.upper - this._vadj.page_size;
        const frac = max > 0 ? this._vadj.value / max : 0;

        this._fontSize = clamp(this._fontSize + delta, FONT_MIN, FONT_MAX);
        this._settings.set_int('font-size', this._fontSize);
        this._applyContentStyle();
        this._pendingFrac = frac;
    }

    _toggleMirror() {
        this._mirror = !this._mirror;
        this._settings.set_boolean('mirror', this._mirror);
        this._applyMirror(true);
    }

    _applyMirror(animate = false) {
        const target = this._mirror ? -1 : 1;
        if (animate) {
            this._scroll.ease({
                scale_x: target,
                duration: 260,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
        } else {
            this._scroll.scale_x = target;
        }
        if (this._mirror)
            this._mirrorBtn.add_style_class_name('tp-active');
        else
            this._mirrorBtn.remove_style_class_name('tp-active');
    }

    // ------------------------------------------------------------------
    // Pintasan keyboard
    // ------------------------------------------------------------------

    _bindKeys() {
        const handlers = {
            'toggle-window': () => this._toggleWindow(),
            'toggle-play': () => this._togglePlay(),
            'speed-up': () => this._changeSpeed(+SPEED_STEP),
            'speed-down': () => this._changeSpeed(-SPEED_STEP),
            'next-line': () => this._jump(+1),
            'prev-line': () => this._jump(-1),
            'restart': () => this._restart(),
            'reload': () => this._loadScript(false),
            'panic-hide': () => this._togglePanic(),
            'interrupt': () => this._toggleInterrupt(),
            'click-through': () => this._toggleClickThrough(),
            'opacity-up': () => this._changeOpacity(5),
            'opacity-down': () => this._changeOpacity(-5),
            'next-heading': () => this._jumpHeading(1),
            'prev-heading': () => this._jumpHeading(-1),
            'center-window': () => this._centerWindow(),
            'quick-edit': () => this._toggleQuickEdit(),
            'cycle-theme': () => this._cycleTheme(),
            'next-script': () => this._cycleScript(),
            'suggest': () => this._requestSuggestion(),
            'voice-follow': () => this._toggleVoiceFollow(),
            'simple-mode': () => this._toggleSimpleMode(),
        };

        this._boundKeys = [];
        for (const name of KEY_NAMES) {
            Main.wm.addKeybinding(
                name,
                this._settings,
                Meta.KeyBindingFlags.NONE,
                Shell.ActionMode.ALL,
                handlers[name]);
            this._boundKeys.push(name);
        }
    }
}
