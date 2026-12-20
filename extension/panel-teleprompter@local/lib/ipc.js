// IPC client for the extension <-> engine (Soup 3 WebSocket, see docs/protocol.md).
// Reads host/port/token from ~/.config/panel-teleprompter/config.toml.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup';

const BACKOFF_MIN = 1000;
const BACKOFF_MAX = 10000;
const STATE_MIN_INTERVAL_MS = 100;

export function readEngineConfig() {
    const path = GLib.build_filenamev([
        GLib.get_home_dir(), '.config', 'panel-teleprompter', 'config.toml',
    ]);
    try {
        const [ok, bytes] = Gio.File.new_for_path(path).load_contents(null);
        if (!ok)
            return null;
        const text = new TextDecoder().decode(bytes);
        const get = (key, fallback) => {
            const m = text.match(new RegExp(`^\\s*${key}\\s*=\\s*"?([^"\\n]+)"?`, 'm'));
            return m ? m[1].trim() : fallback;
        };
        const host = get('host', '127.0.0.1');
        const port = parseInt(get('port', '8765'), 10) || 8765;
        const token = get('token', '');
        if (!token)
            return null;
        const wsHost = (host === '0.0.0.0' || host === '::') ? '127.0.0.1' : host;
        return {
            wsUrl: `ws://${wsHost}:${port}/ws?token=${encodeURIComponent(token)}`,
            httpBase: `http://${wsHost}:${port}`,
            token,
            port,
            host: wsHost,
        };
    } catch (_e) {
        return null;
    }
}

export class TeleprompterIpc {
    constructor({onCmd, onStatus, onMessage} = {}) {
        this._onCmd = onCmd ?? (() => {});
        this._onStatus = onStatus ?? (() => {});
        this._onMessage = onMessage ?? (() => {});
        this._session = new Soup.Session();
        this._conn = null;
        this._cancellable = null;
        this._retryId = 0;
        this._backoff = BACKOFF_MIN;
        this._url = null;
        this._lastScript = null;
        this._lastState = null;
        this._lastStateSent = 0;
        this._pendingStateId = 0;
        this._stopped = true;
    }

    start() {
        this._stopped = false;
        this._cfg = readEngineConfig();
        this._url = this._cfg?.wsUrl ?? null;
        if (!this._url) {
            console.log('panel-teleprompter: engine config/token not found, IPC disabled');
            return;
        }
        this._connect();
    }

    stop() {
        this._stopped = true;
        if (this._retryId)
            GLib.Source.remove(this._retryId);
        if (this._pendingStateId)
            GLib.Source.remove(this._pendingStateId);
        this._retryId = this._pendingStateId = 0;
        this._cancellable?.cancel();
        this._cancellable = null;
        try {
            this._conn?.close(Soup.WebsocketCloseCode.NORMAL_CLOSURE, 'bye');
        } catch (_e) { /* sudah tertutup */ }
        this._conn = null;
    }

    _scheduleRetry() {
        if (this._stopped || this._retryId)
            return;
        console.log(`panel-teleprompter: IPC disconnected, retrying in ${this._backoff}ms`);
        this._retryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._backoff, () => {
            this._retryId = 0;
            this._backoff = Math.min(this._backoff * 2, BACKOFF_MAX);
            this._connect();
            return GLib.SOURCE_REMOVE;
        });
    }

    async _connect() {
        if (this._stopped || !this._url)
            return;
        this._cancellable = Gio.Cancellable.new();
        try {
            const msg = Soup.Message.new('GET', this._url);
            const conn = await new Promise((resolve, reject) => {
                // Soup3: (msg, origin, protocols, io_priority, cancellable, callback)
                this._session.websocket_connect_async(
                    msg, null, null, GLib.PRIORITY_DEFAULT, this._cancellable,
                    (session, res) => {
                        try {
                            resolve(session.websocket_connect_finish(res));
                        } catch (e) {
                            reject(e);
                        }
                    });
            });
            if (this._stopped) {
                conn.close(Soup.WebsocketCloseCode.NORMAL_CLOSURE, 'bye');
                return;
            }
            this._conn = conn;
            this._backoff = BACKOFF_MIN;
            conn.connect('message', (_c, _type, data) => {
                try {
                    const text = new TextDecoder().decode(data.get_data());
                    const msg = JSON.parse(text);
                    if (msg.type === 'cmd')
                        this._onCmd(msg);
                    else if (msg.type === 'ping')
                        this._send({type: 'pong'});
                    else
                        this._onMessage(msg);
                } catch (e) {
                    console.log(`panel-teleprompter: invalid IPC message: ${e}`);
                }
            });
            conn.connect('closed', () => {
                this._conn = null;
                this._onStatus(false);
                this._scheduleRetry();
            });
            conn.connect('error', (_c, err) => {
                console.log(`panel-teleprompter: IPC error: ${err.message}`);
            });
            this._send({type: 'hello', role: 'ext', version: '3.0'});
            if (this._lastScript)
                this._send(this._lastScript);
            if (this._lastState)
                this._send(this._lastState);
            this._onStatus(true);
            console.log('panel-teleprompter: IPC connected to engine');
        } catch (e) {
            if (!this._stopped)
                console.log(`panel-teleprompter: failed to connect to engine: ${e.message ?? e}`);
            this._scheduleRetry();
        }
    }

    _send(obj) {
        if (!this._conn)
            return;
        try {
            this._conn.send_text(JSON.stringify({v: 1, ...obj}));
        } catch (_e) { /* soket sedang menutup; state terakhir terkirim ulang saat reconnect */ }
    }

    sendCommand(action, extra = {}) {
        this._send({type: 'cmd', action, ...extra});
    }

    sendScript(items, rev) {
        this._lastScript = {type: 'script', rev, items};
        this._send(this._lastScript);
    }

    sendState(state) {
        this._lastState = {type: 'state', ...state};
        if (!this._conn || this._pendingStateId)
            return;
        const now = GLib.get_monotonic_time() / 1000;
        const wait = Math.max(0, STATE_MIN_INTERVAL_MS - (now - this._lastStateSent));
        this._pendingStateId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, wait, () => {
            this._pendingStateId = 0;
            if (this._lastState) {
                this._send(this._lastState);
                this._lastStateSent = GLib.get_monotonic_time() / 1000;
            }
            return GLib.SOURCE_REMOVE;
        });
    }
}
