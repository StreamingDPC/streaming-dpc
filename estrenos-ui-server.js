/**
 * =====================================================================
 *  🎬 Streaming DPC — Servidor Visual de 1 Clic (http://127.0.0.1:3120)
 * =====================================================================
 *  Sirve el panel visual (estrenos-panel.html) y conecta con:
 *   - Selector nativo de carpetas de Windows (PowerShell FolderBrowserDialog)
 *   - sync-video.js (sincronizar y eliminar días o carpetas)
 *   - post-status-cli.js / CMR WhatsApp (publicar en Estados)
 *   - GitHub / Render (git add / commit / push en 1 clic)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');

const HOST = '127.0.0.1';
const PORT = 3120;
const CONFIG_PATH = path.join(__dirname, 'sync-config.json');
const PANEL_HTML_PATH = path.join(__dirname, 'estrenos-panel.html');
const BANNERS_JSON_PATH = path.join(__dirname, 'banners-month.json');
const VIDEO_EXT_RE = /\.(mp4|webm|mov)$/i;
const IMAGE_EXT_RE = /\.(jpe?g|png|webp)$/i;
const MONTH_NAMES = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

const DEFAULT_CONFIG = {
    sourceRoot: 'D:\\Varios\\Netflix\\Netflix y Prime\\Enero 2024\\Proyectos\\Publicidad',
    imagesRoot: 'D:\\Varios\\Netflix\\Netflix y Prime\\Enero 2024\\Proyectos\\Imagen\\2027',
    defaultYear: '2027',
    videosRoot: path.join(__dirname, 'videos'),
    lastSourceFolder: 'D:\\Varios\\Netflix\\Netflix y Prime\\Enero 2024\\Proyectos\\Publicidad\\2027\\Enero',
    lastLocalFolder: '2027/Enero'
};

function loadConfig() {
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8') || '{}');
            return Object.assign({}, DEFAULT_CONFIG, parsed);
        }
    } catch (_) {}
    return Object.assign({}, DEFAULT_CONFIG);
}

function saveConfig(cfg) {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

function isDayFolderName(name) {
    if (!/^\d{1,2}$/.test(String(name))) return false;
    const n = Number(name);
    return n >= 1 && n <= 31;
}

function monthOrder(m) {
    const idx = MONTH_NAMES.findIndex(n => n.toLowerCase() === String(m || '').toLowerCase());
    return idx >= 0 ? idx : -1;
}

function normalizeRelFolder(raw) {
    if (!raw) return '';
    return String(raw)
        .replace(/\\/g, '/')
        .replace(/^\.\/+/, '')
        .replace(/^\/+|\/+$/g, '')
        .split('/')
        .filter(s => s && s !== '.' && s !== '..')
        .join('/');
}

function detectMonthName(str) {
    const segs = normalizeRelFolder(str).split('/').filter(Boolean);
    for (let i = segs.length - 1; i >= 0; i--) {
        const hit = MONTH_NAMES.find(m => m.toLowerCase() === segs[i].toLowerCase());
        if (hit) return hit;
    }
    const last = segs[segs.length - 1] || MONTH_NAMES[new Date().getMonth()];
    return last.charAt(0).toUpperCase() + last.slice(1).toLowerCase();
}

function detectYear(str, fallbackYear) {
    const m = String(str || '').match(/(?:^|[\\/])(20\d{2})(?:[\\/]|$)/);
    if (m) return m[1];
    return String(fallbackYear || new Date().getFullYear());
}

function sortDirNames(names) {
    return names.slice().sort((a, b) => {
        const ya = /^20\d{2}$/.test(a);
        const yb = /^20\d{2}$/.test(b);
        if (ya && yb) return Number(b) - Number(a);
        if (ya !== yb) return ya ? -1 : 1;
        const ma = monthOrder(a);
        const mb = monthOrder(b);
        if (ma >= 0 && mb >= 0) return ma - mb;
        return a.localeCompare(b);
    });
}

function inspectDirectory(absDir) {
    const subdirs = [];
    const days = [];
    const looseVideos = [];
    let totalVideos = 0;
    let totalBytes = 0;

    if (!absDir || !fs.existsSync(absDir)) {
        return { exists: false, subdirs, days, looseVideos, totalVideos, sizeMb: 0 };
    }

    let entries = [];
    try {
        entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch (_) {
        return { exists: false, subdirs, days, looseVideos, totalVideos, sizeMb: 0 };
    }

    for (const ent of entries) {
        const full = path.join(absDir, ent.name);
        if (ent.isDirectory()) {
            if (isDayFolderName(ent.name)) {
                let dayVideos = 0;
                let dayBytes = 0;
                const videoNames = [];
                try {
                    for (const sf of fs.readdirSync(full)) {
                        if (VIDEO_EXT_RE.test(sf)) {
                            dayVideos++;
                            videoNames.push(sf);
                            try { dayBytes += fs.statSync(path.join(full, sf)).size; } catch (_) {}
                        }
                    }
                } catch (_) {}
                totalVideos += dayVideos;
                totalBytes += dayBytes;
                days.push({
                    day: Number(ent.name),
                    videoCount: dayVideos,
                    sizeMb: Number((dayBytes / (1024 * 1024)).toFixed(2)),
                    videos: videoNames.sort((a, b) => a.localeCompare(b))
                });
            } else {
                subdirs.push(ent.name);
            }
        } else if (ent.isFile() && VIDEO_EXT_RE.test(ent.name)) {
            let b = 0;
            try { b = fs.statSync(full).size; } catch (_) {}
            looseVideos.push({ name: ent.name, sizeMb: Number((b / (1024 * 1024)).toFixed(2)) });
            totalVideos++;
            totalBytes += b;
        }
    }

    days.sort((a, b) => b.day - a.day);
    looseVideos.sort((a, b) => a.name.localeCompare(b.name));
    return {
        exists: true,
        subdirs: sortDirNames(subdirs),
        days,
        looseVideos,
        totalVideos,
        sizeMb: Number((totalBytes / (1024 * 1024)).toFixed(2))
    };
}

function scanLocalVideoFolders(videosRoot, maxDepth = 2) {
    const results = [];
    if (!videosRoot || !fs.existsSync(videosRoot)) return results;

    function walk(absDir, relPosix, depth) {
        if (depth > maxDepth) return;
        let entries = [];
        try { entries = fs.readdirSync(absDir, { withFileTypes: true }); } catch (_) { return; }

        if (relPosix) {
            const info = inspectDirectory(absDir);
            if (info.days.length > 0 || info.looseVideos.length > 0) {
                results.push({
                    folder: relPosix,
                    absPath: absDir,
                    days: info.days,
                    daysCount: info.days.length,
                    looseCount: info.looseVideos.length,
                    looseVideos: info.looseVideos,
                    videoCount: info.totalVideos,
                    sizeMb: info.sizeMb,
                    year: detectYear(relPosix, '2026'),
                    month: detectMonthName(relPosix)
                });
            }
        }
        if (depth < maxDepth) {
            for (const ent of entries) {
                if (!ent.isDirectory() || isDayFolderName(ent.name)) continue;
                walk(path.join(absDir, ent.name), relPosix ? `${relPosix}/${ent.name}` : ent.name, depth + 1);
            }
        }
    }

    walk(videosRoot, '', 0);
    results.sort((a, b) => {
        const yDiff = Number(b.year) - Number(a.year);
        if (yDiff !== 0) return yDiff;
        const mDiff = monthOrder(b.month) - monthOrder(a.month);
        if (mDiff !== 0) return mDiff;
        return a.folder.localeCompare(b.folder);
    });
    return results;
}

function inspectImagesDirectory(absDir) {
    const subdirs = [];
    const images = [];
    let totalBytes = 0;

    if (!absDir || !fs.existsSync(absDir)) {
        return { exists: false, subdirs, images, totalImages: 0, sizeMb: 0 };
    }

    let entries = [];
    try { entries = fs.readdirSync(absDir, { withFileTypes: true }); } catch (_) {
        return { exists: false, subdirs, images, totalImages: 0, sizeMb: 0 };
    }

    for (const ent of entries) {
        const full = path.join(absDir, ent.name);
        if (ent.isDirectory()) {
            subdirs.push(ent.name);
        } else if (ent.isFile() && IMAGE_EXT_RE.test(ent.name)) {
            let b = 0;
            try { b = fs.statSync(full).size; } catch (_) {}
            totalBytes += b;
            const m = ent.name.trim().match(/^(\d{1,3})\b/);
            const comboNum = m ? parseInt(m[1], 10) : 9999;
            images.push({
                name: ent.name,
                comboNum,
                label: comboNum < 9999 ? `Combo ${comboNum}` : ent.name.replace(IMAGE_EXT_RE, ''),
                absPath: full,
                sizeKb: Math.max(1, Math.round(b / 1024))
            });
        }
    }

    // Ordenar estrictamente de menor a mayor: Combo 1 -> Combo 2 -> ... -> Combo 15
    images.sort((a, b) => {
        if (a.comboNum !== b.comboNum) return a.comboNum - b.comboNum;
        return a.name.localeCompare(b.name, undefined, { numeric: true });
    });

    return {
        exists: true,
        subdirs: sortDirNames(subdirs),
        images,
        totalImages: images.length,
        sizeMb: Number((totalBytes / (1024 * 1024)).toFixed(2))
    };
}

function postJsonToWhatsAppBot(payload) {
    return new Promise((resolve, reject) => {
        const postData = JSON.stringify(payload);
        const req = http.request('http://127.0.0.1:3088/api/post-status', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(postData)
            }
        }, (res) => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => {
                try { resolve({ status: res.statusCode, json: JSON.parse(data) }); }
                catch (_) { resolve({ status: res.statusCode, json: { raw: data } }); }
            });
        });
        req.on('error', reject);
        req.setTimeout(10000, () => {
            req.destroy(new Error('Tiempo de espera agotado conectando con CMR WhatsApp (puerto 3088).'));
        });
        req.write(postData);
        req.end();
    });
}

function checkWhatsAppStatus() {
    return new Promise((resolve) => {
        const req = http.get('http://127.0.0.1:3088/status', (res) => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => {
                try {
                    const j = JSON.parse(data);
                    resolve(Boolean(j.online && j.ready));
                } catch (_) {
                    resolve(false);
                }
            });
        });
        req.on('error', () => resolve(false));
        req.setTimeout(1500, () => {
            req.destroy();
            resolve(false);
        });
    });
}

function runCommandAsync(cmd, args, cwd = __dirname) {
    return new Promise((resolve) => {
        execFile(cmd, args, { cwd, windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
            const output = [stdout || '', stderr || ''].filter(Boolean).join('\n').trim();
            resolve({
                ok: !err,
                code: err && typeof err.code === 'number' ? err.code : 0,
                output
            });
        });
    });
}

async function runGitPublish(relFolder, commitMessage) {
    const filesToAdd = [
        'banners-month.json',
        'sync-video.js',
        'estrenos-menu.js',
        'estrenos-ui-server.js',
        'estrenos-panel.html',
        'sync-config.json',
        'post-status-cli.js',
        'actualizar-estrenos.bat',
        'subir-estados.bat',
        'admin.html',
        'videos'
    ].filter(f => fs.existsSync(path.join(__dirname, f)));

    const logs = [];
    const addRes = await runCommandAsync('git', ['add', '-A', '--', ...filesToAdd]);
    if (addRes.output) logs.push(addRes.output);
    if (!addRes.ok) {
        return { ok: false, output: 'Error en git add:\n' + logs.join('\n') };
    }

    const commitRes = await runCommandAsync('git', ['commit', '-m', commitMessage || `chore: actualizar estrenos (${relFolder || 'videos'})`]);
    if (commitRes.output) logs.push(commitRes.output);

    const pushRes = await runCommandAsync('git', ['push', 'origin', 'main']);
    if (pushRes.output) logs.push(pushRes.output);

    return {
        ok: pushRes.ok,
        output: logs.join('\n').trim() || (pushRes.ok ? 'Cambios subidos a GitHub y Render.' : 'Error al subir cambios.')
    };
}

function pickFolderWindowsDialog(initialPath) {
    return new Promise((resolve) => {
        const safeInit = String(initialPath || '').replace(/'/g, "''");
        const psScript = `
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = 'Selecciona una carpeta para Streaming DPC'
$dlg.ShowNewFolderButton = $true
if ('${safeInit}' -and (Test-Path -LiteralPath '${safeInit}')) {
    $dlg.SelectedPath = '${safeInit}'
}
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$result = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    Write-Output $dlg.SelectedPath
}
`;
        execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', psScript], { windowsHide: false }, (err, stdout) => {
            if (err) return resolve({ cancelled: true, path: '' });
            const picked = String(stdout || '').trim();
            if (!picked) return resolve({ cancelled: true, path: '' });
            resolve({ cancelled: false, path: picked });
        });
    });
}

function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        let body = '';
        req.on('data', chunk => {
            body += chunk;
            if (body.length > 2 * 1024 * 1024) {
                reject(new Error('Body demasiado grande'));
                req.destroy();
            }
        });
        req.on('end', () => {
            try {
                resolve(body ? JSON.parse(body) : {});
            } catch (_) {
                reject(new Error('JSON inválido'));
            }
        });
        req.on('error', reject);
    });
}

function sendJson(res, status, data) {
    const payload = JSON.stringify(data);
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
    });
    res.end(payload);
}

const server = http.createServer(async (req, res) => {
    try {
        const urlObj = new URL(req.url, `http://${HOST}:${PORT}`);
        const pathname = urlObj.pathname;

        // 1. Panel visual HTML
        if (pathname === '/' && req.method === 'GET') {
            if (!fs.existsSync(PANEL_HTML_PATH)) {
                res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                return res.end('No se encontró estrenos-panel.html');
            }
            const html = fs.readFileSync(PANEL_HTML_PATH, 'utf8');
            res.writeHead(200, {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store'
            });
            return res.end(html);
        }

        // 2. Estado completo del panel
        if (pathname === '/api/state' && req.method === 'GET') {
            const config = loadConfig();
            const rootInfo = inspectDirectory(config.sourceRoot);
            const localFolders = scanLocalVideoFolders(config.videosRoot, 2);
            const whatsappOnline = await checkWhatsAppStatus();
            let bannersCount = 0;
            try {
                if (fs.existsSync(BANNERS_JSON_PATH)) {
                    const arr = JSON.parse(fs.readFileSync(BANNERS_JSON_PATH, 'utf8') || '[]');
                    if (Array.isArray(arr)) bannersCount = arr.length;
                }
            } catch (_) {}

            return sendJson(res, 200, {
                ok: true,
                config,
                sourceRootExists: rootInfo.exists,
                sourceRootDirs: rootInfo.subdirs,
                localFolders,
                whatsappOnline,
                bannersCount
            });
        }

        // 3. Explorar carpeta de origen
        if (pathname === '/api/browse-source' && req.method === 'GET') {
            const config = loadConfig();
            const requested = urlObj.searchParams.get('path') || config.sourceRoot;
            const resolved = path.resolve(requested);
            const info = inspectDirectory(resolved);
            const detectedYear = detectYear(resolved, config.defaultYear);
            const detectedMonth = detectMonthName(resolved);
            const baseName = path.basename(resolved);
            const legacyExists = fs.existsSync(path.join(config.videosRoot, baseName));
            const suggestedDest = (detectedYear === '2026' && legacyExists)
                ? baseName
                : `${detectedYear}/${baseName}`;

            return sendJson(res, 200, {
                ok: true,
                path: resolved,
                parentPath: path.dirname(resolved),
                exists: info.exists,
                subdirs: info.subdirs,
                days: info.days,
                looseVideos: info.looseVideos,
                totalVideos: info.totalVideos,
                sizeMb: info.sizeMb,
                detectedYear,
                detectedMonth,
                suggestedDest,
                altDestFlat: baseName
            });
        }

        // 4. Selector nativo de carpetas de Windows
        if (pathname === '/api/pick-folder' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const config = loadConfig();
            const init = body.initialPath || config.sourceRoot;
            const picked = await pickFolderWindowsDialog(init);
            return sendJson(res, 200, Object.assign({ ok: true }, picked));
        }

        // 5. Abrir carpeta en el Explorador de Windows
        if (pathname === '/api/open-folder' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const config = loadConfig();
            const target = body.target === 'source'
                ? (body.path || config.sourceRoot)
                : (body.path || config.videosRoot);
            const resolved = path.resolve(target);
            if (!fs.existsSync(resolved)) {
                return sendJson(res, 404, { ok: false, error: `La carpeta no existe: ${resolved}` });
            }
            spawn('explorer.exe', [resolved], { detached: true, stdio: 'ignore' }).unref();
            return sendJson(res, 200, { ok: true, path: resolved });
        }

        // 6. Actualizar configuración de carpetas
        if (pathname === '/api/config' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const cfg = loadConfig();
            if (body.reset === true) {
                const fresh = Object.assign({}, DEFAULT_CONFIG);
                saveConfig(fresh);
                return sendJson(res, 200, { ok: true, config: fresh });
            }

            if (body.sourceRoot !== undefined) {
                const sr = path.resolve(String(body.sourceRoot).trim());
                if (!fs.existsSync(sr)) {
                    return sendJson(res, 400, { ok: false, error: `La carpeta origen no existe: ${sr}` });
                }
                cfg.sourceRoot = sr;
            }
            if (body.imagesRoot !== undefined) {
                const ir = path.resolve(String(body.imagesRoot).trim());
                if (!fs.existsSync(ir)) {
                    return sendJson(res, 400, { ok: false, error: `La carpeta de imágenes no existe: ${ir}` });
                }
                cfg.imagesRoot = ir;
            }
            if (body.defaultYear !== undefined && String(body.defaultYear).trim()) {
                cfg.defaultYear = String(body.defaultYear).trim();
            }
            if (body.videosRoot !== undefined) {
                const vr = path.resolve(String(body.videosRoot).trim());
                if (!fs.existsSync(vr)) {
                    fs.mkdirSync(vr, { recursive: true });
                }
                cfg.videosRoot = vr;
            }
            saveConfig(cfg);
            return sendJson(res, 200, { ok: true, config: cfg });
        }

        // 7. Sincronizar estrenos
        if (pathname === '/api/sync' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const cfg = loadConfig();
            const sourceDir = path.resolve(String(body.sourceDir || ''));
            const destFolder = normalizeRelFolder(body.destFolder || '');
            const year = String(body.year || detectYear(sourceDir, cfg.defaultYear));
            const month = String(body.month || detectMonthName(sourceDir));

            if (!sourceDir || !fs.existsSync(sourceDir)) {
                return sendJson(res, 400, { ok: false, error: `Carpeta origen no encontrada: ${sourceDir}` });
            }
            if (!destFolder) {
                return sendJson(res, 400, { ok: false, error: 'Debes indicar una carpeta destino dentro de videos.' });
            }

            const args = [
                path.join(__dirname, 'sync-video.js'),
                '--source', sourceDir,
                '--dest', destFolder,
                '--year', year,
                '--month', month,
                '--videos-dir', cfg.videosRoot
            ];
            if (body.all === true || !Array.isArray(body.days) || body.days.length === 0) {
                args.push('--all');
            } else {
                args.push(body.days.map(Number).filter(n => !isNaN(n)).join(','));
            }

            const syncRes = await runCommandAsync(process.execPath, args);
            if (!syncRes.ok) {
                return sendJson(res, 500, { ok: false, output: syncRes.output, error: 'Error al sincronizar estrenos.' });
            }

            cfg.lastSourceFolder = sourceDir;
            cfg.lastLocalFolder = destFolder;
            saveConfig(cfg);

            let pushRes = null;
            if (body.autoPush === true) {
                const dayLabel = (body.all || !Array.isArray(body.days) || body.days.length === 0)
                    ? 'todo'
                    : `dias ${body.days.join(',')}`;
                pushRes = await runGitPublish(destFolder, `chore: actualizar estrenos ${destFolder} (${dayLabel})`);
            }

            return sendJson(res, 200, {
                ok: pushRes ? pushRes.ok : true,
                output: syncRes.output,
                pushOutput: pushRes ? pushRes.output : '',
                pushed: Boolean(pushRes && pushRes.ok)
            });
        }

        // 8. Eliminar días o carpeta completa
        if (pathname === '/api/delete' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const cfg = loadConfig();
            const folder = normalizeRelFolder(body.folder || '');
            if (!folder) {
                return sendJson(res, 400, { ok: false, error: 'Selecciona una carpeta para eliminar.' });
            }

            const args = [
                path.join(__dirname, 'sync-video.js'),
                '--folder', folder,
                '--videos-dir', cfg.videosRoot
            ];
            if (body.deleteFolder === true) {
                args.push('--delete-folder');
            } else if (Array.isArray(body.days) && body.days.length > 0) {
                args.push('--delete', body.days.map(Number).filter(n => !isNaN(n)).join(','));
            } else {
                return sendJson(res, 400, { ok: false, error: 'Selecciona al menos un día o elige eliminar la carpeta completa.' });
            }

            const delRes = await runCommandAsync(process.execPath, args);
            if (!delRes.ok) {
                return sendJson(res, 500, { ok: false, output: delRes.output, error: 'Error al eliminar.' });
            }

            let pushRes = null;
            if (body.autoPush === true) {
                const msg = body.deleteFolder
                    ? `chore: eliminar carpeta ${folder}`
                    : `chore: limpiar dias ${body.days.join(',')} en ${folder}`;
                pushRes = await runGitPublish(folder, msg);
            }

            return sendJson(res, 200, {
                ok: pushRes ? pushRes.ok : true,
                output: delRes.output,
                pushOutput: pushRes ? pushRes.output : '',
                pushed: Boolean(pushRes && pushRes.ok)
            });
        }

        // 9. Publicar en Estados de WhatsApp
        if (pathname === '/api/whatsapp' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const cfg = loadConfig();
            const folder = normalizeRelFolder(body.folder || '');
            if (!folder) {
                return sendJson(res, 400, { ok: false, error: 'Selecciona una carpeta de videos.' });
            }
            const month = String(body.month || detectMonthName(folder));
            const year = String(body.year || detectYear(folder, cfg.defaultYear));

            const args = [
                path.join(__dirname, 'post-status-cli.js'),
                '--folder', folder,
                '--month', month,
                '--year', year,
                '--videos-dir', cfg.videosRoot
            ];

            if (body.mode === 'day') {
                if (!body.day) return sendJson(res, 400, { ok: false, error: 'Selecciona un día.' });
                args.push('--day', String(body.day));
            } else if (body.mode === 'range') {
                if (!body.fromDay || !body.toDay) return sendJson(res, 400, { ok: false, error: 'Selecciona el rango de días.' });
                args.push('--range', `${body.fromDay}-${body.toDay}`);
            } else if (body.mode === 'count') {
                const n = Number(body.count);
                if (!n || n < 1) return sendJson(res, 400, { ok: false, error: 'Indica una cantidad válida.' });
                args.push(String(n));
            } else {
                args.push('--all');
            }

            const waRes = await runCommandAsync(process.execPath, args);
            return sendJson(res, waRes.ok ? 200 : 400, {
                ok: waRes.ok,
                output: waRes.output,
                error: waRes.ok ? undefined : 'No se pudo enviar al robot de WhatsApp.'
            });
        }

        // 9B. Explorar carpeta de imágenes de Combos (orden Combo 1 -> Combo 15)
        if (pathname === '/api/browse-images' && req.method === 'GET') {
            const config = loadConfig();
            const requested = urlObj.searchParams.get('path') || config.imagesRoot || DEFAULT_CONFIG.imagesRoot;
            const resolved = path.resolve(requested);
            const info = inspectImagesDirectory(resolved);
            return sendJson(res, 200, {
                ok: true,
                path: resolved,
                parentPath: path.dirname(resolved),
                exists: info.exists,
                subdirs: info.subdirs,
                images: info.images,
                totalImages: info.totalImages,
                sizeMb: info.sizeMb,
                folderLabel: path.basename(resolved)
            });
        }

        // 9C. Miniatura segura de imagen local para previsualizar Combos en el panel
        if (pathname === '/api/image-file' && req.method === 'GET') {
            const reqPath = urlObj.searchParams.get('path') || '';
            const resolved = path.resolve(reqPath);
            if (!reqPath || !IMAGE_EXT_RE.test(resolved) || !fs.existsSync(resolved)) {
                res.writeHead(404);
                return res.end('Not found');
            }
            const ext = path.extname(resolved).toLowerCase();
            const mime = ext === '.png' ? 'image/png' : (ext === '.webp' ? 'image/webp' : 'image/jpeg');
            res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'private, max-age=300' });
            return fs.createReadStream(resolved).pipe(res);
        }

        // 9D. Publicar Imágenes de Combos en Estados de WhatsApp (orden Combo 1 -> Combo 15)
        if (pathname === '/api/whatsapp-images' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const folderPath = path.resolve(String(body.folderPath || ''));
            if (!folderPath || !fs.existsSync(folderPath)) {
                return sendJson(res, 400, { ok: false, error: `Carpeta de imágenes no encontrada: ${folderPath}` });
            }
            const info = inspectImagesDirectory(folderPath);
            let filesToSend = info.images.slice(); // ya ordenadas Combo 1 -> Combo 15

            if (body.mode === 'selected') {
                const chosen = new Set(Array.isArray(body.selectedPaths) ? body.selectedPaths.map(p => path.resolve(String(p))) : []);
                filesToSend = filesToSend.filter(img => chosen.has(path.resolve(img.absPath)));
            } else if (body.mode === 'range') {
                const fromC = Number(body.fromCombo);
                const toC = Number(body.toCombo);
                if (!fromC || !toC) {
                    return sendJson(res, 400, { ok: false, error: 'Selecciona un rango válido de combos.' });
                }
                const minC = Math.min(fromC, toC);
                const maxC = Math.max(fromC, toC);
                filesToSend = filesToSend.filter(img => img.comboNum >= minC && img.comboNum <= maxC);
            } else if (body.mode === 'single') {
                const chosen = String(body.singlePath || '');
                filesToSend = chosen
                    ? filesToSend.filter(img => path.resolve(img.absPath) === path.resolve(chosen))
                    : filesToSend.slice(0, 1);
            }

            if (filesToSend.length === 0) {
                return sendJson(res, 400, { ok: false, error: 'No hay imágenes seleccionadas para publicar.' });
            }

            const isOnline = await checkWhatsAppStatus();
            if (!isOnline) {
                return sendJson(res, 503, {
                    ok: false,
                    error: 'El Robot de WhatsApp NO está conectado. Abre "Arrancar_Robot.bat" en F:\\CMR Whatsapp y vuelve a intentar.'
                });
            }

            const folderLabel = String(body.folderLabel || path.basename(folderPath)).trim();
            const botResp = await postJsonToWhatsAppBot({
                mediaType: 'images',
                imagesDir: folderPath,
                folderLabel,
                includeCaption: Boolean(body.includeCaption),
                caption: typeof body.caption === 'string' ? body.caption : '',
                files: filesToSend.map(img => ({
                    path: img.absPath,
                    comboNum: img.comboNum,
                    title: img.label
                }))
            });

            const ok = botResp.status >= 200 && botResp.status < 300 && Boolean(botResp.json && botResp.json.success);
            const listSummary = filesToSend.map((img, i) => `  ${i + 1}. ${img.label} (${img.name} · ${img.sizeKb} KB)`).join('\n');
            const outText = ok
                ? `✅ ${botResp.json.message}\n\nOrden de subida (Combo 1 → ${filesToSend.length}):\n${listSummary}\n\n👀 Mira el progreso en tiempo real en tu ventana de CMR WhatsApp.`
                : `❌ Respuesta del robot: ${(botResp.json && botResp.json.error) || 'Error desconocido'}\n\n💡 Si acabas de actualizar el sistema, reinicia "Arrancar_Robot.bat" en F:\\CMR Whatsapp para activar el soporte de imágenes.`;

            return sendJson(res, ok ? 200 : 400, {
                ok,
                output: outText,
                error: ok ? undefined : ((botResp.json && botResp.json.error) || 'El robot no pudo iniciar la subida de imágenes.')
            });
        }

        // 10. Subir cambios pendientes a GitHub / Render manualmente
        if (pathname === '/api/git-push' && req.method === 'POST') {
            const pushRes = await runGitPublish('videos', 'chore: sincronizar estrenos y banners en nube');
            return sendJson(res, pushRes.ok ? 200 : 500, pushRes);
        }

        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Ruta no encontrada' }));
    } catch (err) {
        sendJson(res, 500, { ok: false, error: err.message });
    }
});

server.listen(PORT, HOST, () => {
    console.log('================================================================');
    console.log('   Streaming DPC — Gestor Visual de Estrenos ACTIVO');
    console.log(`   Panel web: http://${HOST}:${PORT}`);
    console.log('   (Mantén esta ventana abierta mientras usas el panel)');
    console.log('================================================================');
});
