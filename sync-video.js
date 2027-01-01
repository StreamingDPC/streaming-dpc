/**
 * =====================================================================
 *  🎬 Streaming DPC — Sincronizador Automático de Banners Multi-Año/Carpeta
 * =====================================================================
 *  ▸ Lee cualquier carpeta de origen (2026, 2027 o ruta personalizada)
 *  ▸ Guarda en cualquier subcarpeta dentro de videos/ (ej: 2027/Enero, Diciembre)
 *  ▸ Ordena los estrenos de MAYOR a MENOR (Año > Mes > Día > Título)
 *  ▸ Genera 'banners-month.json' listo para importar al carrusel en 1 clic
 *
 *  USO:
 *    node sync-video.js --list-folders [--json]
 *    node sync-video.js --folder "2027/Enero" --list-days
 *    node sync-video.js --source "D:\...\2027\Enero" --dest "2027/Enero" --year 2027 --month Enero --all
 *    node sync-video.js --folder "2027/Enero" --delete 1-5
 *    node sync-video.js --folder "2027/Enero" --delete-folder
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

const MONTH_NAMES = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];
const MONTH_ABBRS = [
    'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
    'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'
];
const VIDEO_EXT_RE = /\.(mp4|webm|mov)$/i;

const MP4_CONTAINER_BOXES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf', 'udta', 'meta']);

function _patchMp4ChunkOffsets(buf, start, end, delta) {
    let pos = start;
    while (pos + 8 <= end) {
        let size = buf.readUInt32BE(pos);
        const type = buf.toString('ascii', pos + 4, pos + 8);
        let headerSize = 8;
        if (size === 1 && pos + 16 <= end) {
            size = Number(buf.readBigUInt64BE(pos + 8));
            headerSize = 16;
        } else if (size === 0) {
            size = end - pos;
        }
        if (size < headerSize || pos + size > end) break;
        if (type === 'stco') {
            const count = buf.readUInt32BE(pos + headerSize + 4);
            let entryPos = pos + headerSize + 8;
            for (let i = 0; i < count; i++, entryPos += 4) {
                buf.writeUInt32BE(buf.readUInt32BE(entryPos) + delta, entryPos);
            }
        } else if (type === 'co64') {
            const count = buf.readUInt32BE(pos + headerSize + 4);
            let entryPos = pos + headerSize + 8;
            for (let i = 0; i < count; i++, entryPos += 8) {
                buf.writeBigUInt64BE(buf.readBigUInt64BE(entryPos) + BigInt(delta), entryPos);
            }
        } else if (MP4_CONTAINER_BOXES.has(type)) {
            _patchMp4ChunkOffsets(buf, pos + headerSize + (type === 'meta' ? 4 : 0), pos + size, delta);
        }
        pos += size;
    }
}

function ensureMp4Faststart(filePath) {
    try {
        if (!/\.mp4$/i.test(filePath) || !fs.existsSync(filePath)) return;
        const buf = fs.readFileSync(filePath);
        const boxes = [];
        let pos = 0;
        while (pos + 8 <= buf.length) {
            let size = buf.readUInt32BE(pos);
            const type = buf.toString('ascii', pos + 4, pos + 8);
            if (size === 1 && pos + 16 <= buf.length) size = Number(buf.readBigUInt64BE(pos + 8));
            else if (size === 0) size = buf.length - pos;
            if (size < 8 || pos + size > buf.length) return;
            boxes.push({ type, start: pos, size });
            pos += size;
        }
        const ftypIdx = boxes.findIndex(b => b.type === 'ftyp');
        const moovIdx = boxes.findIndex(b => b.type === 'moov');
        const mdatIdx = boxes.findIndex(b => b.type === 'mdat');
        if (moovIdx === -1 || mdatIdx === -1 || moovIdx < mdatIdx) return;
        const moovBox = boxes[moovIdx];
        const moovBuf = Buffer.from(buf.subarray(moovBox.start, moovBox.start + moovBox.size));
        _patchMp4ChunkOffsets(moovBuf, 0, moovBuf.length, moovBox.size);
        const outChunks = [];
        for (let i = 0; i < boxes.length; i++) {
            if (i === moovIdx) continue;
            outChunks.push(buf.subarray(boxes[i].start, boxes[i].start + boxes[i].size));
            if (i === ftypIdx) outChunks.push(moovBuf);
        }
        if (ftypIdx === -1) outChunks.unshift(moovBuf);
        const outBuf = Buffer.concat(outChunks);
        if (outBuf.length === buf.length) {
            fs.writeFileSync(filePath, outBuf);
            console.log(`   ⚡ FastStart aplicado (arranque instantáneo en web): ${path.basename(filePath)}`);
        }
    } catch (_) {}
}

const DEFAULT_CONFIG = {
    sourceRoot: 'D:\\Varios\\Netflix\\Netflix y Prime\\Enero 2024\\Proyectos\\Publicidad',
    defaultYear: '2027',
    videosRoot: path.join(__dirname, 'videos'),
    lastSourceFolder: '',
    lastLocalFolder: ''
};

function loadConfig() {
    const cfgPath = path.join(__dirname, 'sync-config.json');
    try {
        if (fs.existsSync(cfgPath)) {
            const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8') || '{}');
            return Object.assign({}, DEFAULT_CONFIG, parsed);
        }
    } catch (_) {}
    return Object.assign({}, DEFAULT_CONFIG);
}

function getArgValue(args, flags) {
    for (let i = 0; i < args.length; i++) {
        if (flags.includes(args[i]) && i + 1 < args.length) {
            return String(args[i + 1]).trim();
        }
    }
    return null;
}

function normalizeRelFolder(raw) {
    if (!raw) return '';
    return String(raw)
        .replace(/\\/g, '/')
        .replace(/^\.\/+/, '')
        .replace(/^\/+|\/+$/g, '')
        .split('/')
        .filter(seg => seg && seg !== '.' && seg !== '..')
        .join('/');
}

function resolveInsideRoot(rootDir, relPosix) {
    const resolvedRoot = path.resolve(rootDir);
    const resolvedTarget = relPosix
        ? path.resolve(resolvedRoot, ...relPosix.split('/'))
        : resolvedRoot;
    const lowerRoot = resolvedRoot.toLowerCase();
    const lowerTarget = resolvedTarget.toLowerCase();
    if (lowerTarget !== lowerRoot && !lowerTarget.startsWith(lowerRoot + path.sep)) {
        throw new Error(`Ruta destino fuera de la carpeta videos permitida: ${relPosix}`);
    }
    return resolvedTarget;
}

function capitalizeMonth(str) {
    const s = String(str || '').trim();
    if (!s) return '';
    return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function detectMonthFromFolder(relFolderPosix, fallbackMonth) {
    const parts = normalizeRelFolder(relFolderPosix).split('/').filter(Boolean);
    for (let i = parts.length - 1; i >= 0; i--) {
        const hit = MONTH_NAMES.find(m => m.toLowerCase() === parts[i].toLowerCase());
        if (hit) return hit;
    }
    return parts.length > 0 ? capitalizeMonth(parts[parts.length - 1]) : fallbackMonth;
}

function detectYearFromFolderOrPath(relFolderPosix, sourceDir, fallbackYear) {
    const combined = `${relFolderPosix || ''} ${sourceDir || ''}`;
    const match = combined.match(/(?:^|[\\/])(20\d{2})(?:[\\/]|$)/);
    if (match) return Number(match[1]);
    const fb = Number(fallbackYear);
    return !isNaN(fb) && fb >= 2000 ? fb : new Date().getFullYear();
}

function monthOrder(m) {
    const idx = MONTH_NAMES.findIndex(n => n.toLowerCase() === String(m || '').toLowerCase());
    return idx >= 0 ? idx : -1;
}

function fetchFirebaseBanners() {
    return new Promise((resolve) => {
        https.get('https://streamingdpc-7e7fa-default-rtdb.firebaseio.com/storeConfig/mainBanners.json', (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    resolve(JSON.parse(data || '[]'));
                } catch (_) {
                    resolve([]);
                }
            });
        }).on('error', () => resolve([]));
    });
}

function formatTitle(filename) {
    return filename
        .replace(VIDEO_EXT_RE, '')
        .replace(/[_\-]+/g, ' ')
        .trim()
        .split(/\s+/)
        .map(w => {
            if (/^(t\d+|hd|4k|2d|3d)$/i.test(w)) return w.toUpperCase();
            return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
        })
        .join(' ');
}

function parseDaysList(input) {
    const days = new Set();
    const parts = String(input).split(/[\s,]+/);
    parts.forEach(p => {
        if (!p) return;
        if (p.includes('-')) {
            const [start, end] = p.split('-').map(Number);
            if (!isNaN(start) && !isNaN(end)) {
                const min = Math.min(start, end);
                const max = Math.max(start, end);
                for (let i = min; i <= max; i++) days.add(i);
            }
        } else {
            const num = Number(p);
            if (!isNaN(num)) days.add(num);
        }
    });
    return Array.from(days);
}

function inferBannerFolder(b) {
    if (!b) return '';
    if (b.folder) return normalizeRelFolder(b.folder);
    const link = String(b.btnLink || '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (link.startsWith('videos/')) {
        const rest = link.slice('videos/'.length);
        const segs = rest.split('/').filter(Boolean);
        // videos/2027/Enero/5/file.mp4 -> 2027/Enero
        // videos/Diciembre/31/file.mp4 -> Diciembre
        if (segs.length >= 3 && !isNaN(Number(segs[segs.length - 2]))) {
            return segs.slice(0, segs.length - 2).join('/');
        }
        if (segs.length >= 2) {
            return segs.slice(0, segs.length - 1).join('/');
        }
    }
    return b.month ? normalizeRelFolder(b.month) : '';
}

function bannerMatchesFolder(b, relFolderPosix, monthName) {
    if (!b) return false;
    const targetLower = normalizeRelFolder(relFolderPosix).toLowerCase();
    if (!targetLower) {
        return !b.month || String(b.month).toLowerCase() === String(monthName || '').toLowerCase();
    }
    const bFolder = inferBannerFolder(b).toLowerCase();
    if (bFolder === targetLower) return true;
    const linkLower = String(b.btnLink || '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
    if (linkLower.startsWith(`videos/${targetLower}/`)) return true;
    return false;
}

function sortDayBanners(arr) {
    return arr.slice().sort((a, b) => {
        const yDiff = (Number(b.year) || 2026) - (Number(a.year) || 2026);
        if (yDiff !== 0) return yDiff;
        const mDiff = monthOrder(b.month) - monthOrder(a.month);
        if (mDiff !== 0) return mDiff;
        const dDiff = (Number(b.day) || 0) - (Number(a.day) || 0);
        if (dDiff !== 0) return dDiff;
        return String(a.title || '').localeCompare(String(b.title || ''));
    });
}

function isDayFolderName(name) {
    if (!/^\d{1,2}$/.test(String(name))) return false;
    const n = Number(name);
    return n >= 1 && n <= 31;
}

function inspectVideoFolderStats(absDir) {
    let dayFolders = [];
    let looseVideos = [];
    let videoCount = 0;
    let totalBytes = 0;

    let entries = [];
    try { entries = fs.readdirSync(absDir, { withFileTypes: true }); } catch (_) { return null; }

    for (const ent of entries) {
        const full = path.join(absDir, ent.name);
        if (ent.isDirectory() && isDayFolderName(ent.name)) {
            dayFolders.push(Number(ent.name));
            try {
                const subFiles = fs.readdirSync(full);
                for (const sf of subFiles) {
                    if (VIDEO_EXT_RE.test(sf)) {
                        videoCount++;
                        try { totalBytes += fs.statSync(path.join(full, sf)).size; } catch (_) {}
                    }
                }
            } catch (_) {}
        } else if (ent.isFile() && VIDEO_EXT_RE.test(ent.name)) {
            looseVideos.push(ent.name);
            videoCount++;
            try { totalBytes += fs.statSync(full).size; } catch (_) {}
        }
    }

    dayFolders.sort((a, b) => b - a);
    return { dayFolders, looseVideos, videoCount, totalBytes };
}

function scanVideoFolders(videosRoot, maxDepth = 2) {
    const results = [];
    if (!fs.existsSync(videosRoot)) return results;

    function walk(absDir, relPosix, depth) {
        if (depth > maxDepth) return;
        let entries = [];
        try { entries = fs.readdirSync(absDir, { withFileTypes: true }); } catch (_) { return; }

        if (relPosix) {
            const stats = inspectVideoFolderStats(absDir);
            if (stats && (stats.dayFolders.length > 0 || stats.looseVideos.length > 0)) {
                results.push({
                    folder: relPosix,
                    absPath: absDir,
                    daysCount: stats.dayFolders.length,
                    days: stats.dayFolders,
                    looseCount: stats.looseVideos.length,
                    videoCount: stats.videoCount,
                    sizeMb: Number((stats.totalBytes / (1024 * 1024)).toFixed(2))
                });
            }
        }

        if (depth < maxDepth) {
            for (const ent of entries) {
                if (!ent.isDirectory()) continue;
                // No bajar dentro de carpetas numéricas de días (1..31), pero SÍ dentro de años (2026, 2027...)
                if (isDayFolderName(ent.name)) continue;
                const nextRel = relPosix ? `${relPosix}/${ent.name}` : ent.name;
                walk(path.join(absDir, ent.name), nextRel, depth + 1);
            }
        }
    }

    walk(videosRoot, '', 0);
    results.sort((a, b) => {
        const yA = detectYearFromFolderOrPath(a.folder, '', 2026);
        const yB = detectYearFromFolderOrPath(b.folder, '', 2026);
        if (yB !== yA) return yB - yA;
        const mA = monthOrder(detectMonthFromFolder(a.folder, ''));
        const mB = monthOrder(detectMonthFromFolder(b.folder, ''));
        if (mB !== mA) return mB - mA;
        return a.folder.localeCompare(b.folder);
    });
    return results;
}

function removeDirRecursiveStats(absDir) {
    let deletedFiles = 0;
    let totalBytes = 0;
    if (!fs.existsSync(absDir)) return { deletedFiles, totalBytes };

    const entries = fs.readdirSync(absDir, { withFileTypes: true });
    for (const ent of entries) {
        const full = path.join(absDir, ent.name);
        if (ent.isDirectory()) {
            const sub = removeDirRecursiveStats(full);
            deletedFiles += sub.deletedFiles;
            totalBytes += sub.totalBytes;
        } else {
            try {
                const st = fs.statSync(full);
                totalBytes += st.size;
                fs.unlinkSync(full);
                deletedFiles++;
            } catch (err) {
                console.warn(`   ⚠️ No se pudo eliminar ${full}: ${err.message}`);
            }
        }
    }
    try { fs.rmdirSync(absDir); } catch (_) {}
    return { deletedFiles, totalBytes };
}

function cleanupEmptyParentDirs(startDir, stopRoot) {
    const rootResolved = path.resolve(stopRoot).toLowerCase();
    let cur = path.resolve(startDir);
    while (cur.toLowerCase() !== rootResolved && cur.toLowerCase().startsWith(rootResolved + path.sep)) {
        try {
            const rem = fs.readdirSync(cur);
            if (rem.length === 0) {
                fs.rmdirSync(cur);
                cur = path.dirname(cur);
            } else {
                break;
            }
        } catch (_) {
            break;
        }
    }
}

function readBannersFile(bannersJsonPath) {
    if (!fs.existsSync(bannersJsonPath)) return [];
    try {
        const data = JSON.parse(fs.readFileSync(bannersJsonPath, 'utf8') || '[]');
        return Array.isArray(data) ? data : [];
    } catch (_) {
        return [];
    }
}

function writeBannersFile(bannersJsonPath, banners) {
    fs.writeFileSync(bannersJsonPath, JSON.stringify(banners, null, 2), 'utf8');
}

async function run() {
    const args = process.argv.slice(2);
    const config = loadConfig();

    const customVideosDir = getArgValue(args, ['--videos-dir']);
    const localVideosDir = customVideosDir ? path.resolve(customVideosDir) : path.resolve(config.videosRoot || path.join(__dirname, 'videos'));
    const customBannersPath = getArgValue(args, ['--banners-json']);
    const bannersJsonPath = customBannersPath ? path.resolve(customBannersPath) : path.join(__dirname, 'banners-month.json');

    const now = new Date();
    const defaultMonthName = MONTH_NAMES[now.getMonth()];
    const rawYearArg = getArgValue(args, ['--year', '-y']);
    const rawSourceArg = getArgValue(args, ['--source']);
    const rawDestArg = getArgValue(args, ['--dest', '--folder', '-f']);
    const rawMonthArg = getArgValue(args, ['--month', '-m']);
    const asJson = args.includes('--json');

    // 0. Listar carpetas disponibles dentro de videos/
    if (args.includes('--list-folders')) {
        const folders = scanVideoFolders(localVideosDir, 2);
        if (asJson) {
            console.log(JSON.stringify(folders, null, 2));
            return;
        }
        console.log(`\n📂 Carpetas de videos en: ${localVideosDir}`);
        if (folders.length === 0) {
            console.log('   (No hay carpetas con videos aún)');
            return;
        }
        folders.forEach((f, idx) => {
            const parts = [];
            if (f.daysCount > 0) parts.push(`${f.daysCount} día(s)`);
            if (f.looseCount > 0) parts.push(`${f.looseCount} video(s) suelto(s)`);
            console.log(`   [${idx + 1}] videos/${f.folder.replace(/\//g, '\\')} — ${parts.join(', ')} · ${f.videoCount} video(s) (${f.sizeMb.toFixed(2)} MB)`);
        });
        return;
    }

    // Determinar mes, año y carpeta destino relativa
    let relFolderPosix = normalizeRelFolder(rawDestArg || '');
    let currentMonthName = rawMonthArg
        ? capitalizeMonth(rawMonthArg)
        : (relFolderPosix ? detectMonthFromFolder(relFolderPosix, defaultMonthName) : defaultMonthName);

    const targetYear = String(
        rawYearArg
        || (relFolderPosix || rawSourceArg ? detectYearFromFolderOrPath(relFolderPosix, rawSourceArg, config.defaultYear || now.getFullYear()) : (config.defaultYear || now.getFullYear()))
    );

    if (!relFolderPosix) {
        // Retrocompatibilidad: si pasan --year explícito y no --folder, usar <year>/<month>;
        // si NO pasan --year, usar <month> si existe en disco o <year>/<month>
        if (rawYearArg) {
            relFolderPosix = `${targetYear}/${currentMonthName}`;
        } else {
            const legacyMonthDir = path.join(localVideosDir, currentMonthName);
            relFolderPosix = fs.existsSync(legacyMonthDir) ? currentMonthName : `${targetYear}/${currentMonthName}`;
        }
    }

    const localTargetDir = resolveInsideRoot(localVideosDir, relFolderPosix);
    const localDisplayLabel = `videos\\${relFolderPosix.replace(/\//g, '\\')}`;
    const mIdx = monthOrder(currentMonthName);
    const monthAbbr = mIdx >= 0 ? MONTH_ABBRS[mIdx] : currentMonthName.slice(0, 3);
    const todayDay = now.getDate();

    // 1. Listar días activos
    if (args.includes('--list-days')) {
        console.log(`   📂 Carpeta activa: ${localDisplayLabel}`);
        const diskDays = new Set();
        const diskStats = inspectVideoFolderStats(localTargetDir);
        if (diskStats) diskStats.dayFolders.forEach(d => diskDays.add(d));

        const currentBanners = readBannersFile(bannersJsonPath);
        const byFolder = {};
        currentBanners.forEach(b => {
            if (!b || !b.day) return;
            const fKey = inferBannerFolder(b) || b.month || defaultMonthName;
            if (!byFolder[fKey]) byFolder[fKey] = new Set();
            byFolder[fKey].add(Number(b.day));
        });

        const matchingDays = byFolder[relFolderPosix] ? Array.from(byFolder[relFolderPosix]) : [];
        diskDays.forEach(d => { if (!matchingDays.includes(d)) matchingDays.push(d); });
        matchingDays.sort((a, b) => b - a);

        if (matchingDays.length > 0) {
            console.log(`   • ${localDisplayLabel}: días ${matchingDays.join(', ')}`);
        } else if (diskStats && diskStats.looseVideos.length > 0) {
            console.log(`   • ${localDisplayLabel}: ${diskStats.looseVideos.length} video(s) suelto(s) (sin subcarpetas de día)`);
        } else {
            console.log(`   (Sin días registrados en ${localDisplayLabel})`);
        }

        const otherKeys = Object.keys(byFolder).filter(k => k.toLowerCase() !== relFolderPosix.toLowerCase());
        if (otherKeys.length > 0) {
            console.log('   Otras carpetas en banners-month.json:');
            otherKeys.forEach(k => {
                const ds = Array.from(byFolder[k]).sort((a, b) => b - a);
                console.log(`   • videos\\${k.replace(/\//g, '\\')}: días ${ds.join(', ')}`);
            });
        }
        return;
    }

    // 2. Eliminar una carpeta completa (--delete-folder)
    if (args.includes('--delete-folder')) {
        console.log(`\n📂 Carpeta a eliminar por completo: ${localDisplayLabel}`);
        let deletedFiles = 0;
        let totalBytes = 0;

        if (fs.existsSync(localTargetDir)) {
            const res = removeDirRecursiveStats(localTargetDir);
            deletedFiles = res.deletedFiles;
            totalBytes = res.totalBytes;
            cleanupEmptyParentDirs(path.dirname(localTargetDir), localVideosDir);
        }

        const currentBanners = readBannersFile(bannersJsonPath);
        const remainingBanners = currentBanners.filter(b => !bannerMatchesFolder(b, relFolderPosix, currentMonthName));
        const removedBanners = currentBanners.length - remainingBanners.length;
        writeBannersFile(bannersJsonPath, remainingBanners);

        console.log(`\n✅ Carpeta eliminada: ${localDisplayLabel}`);
        console.log(`   • Videos/archivos eliminados: ${deletedFiles}`);
        console.log(`   • Espacio total liberado: ${(totalBytes / (1024 * 1024)).toFixed(2)} MB`);
        console.log(`   • Banners removidos: ${removedBanners}`);
        console.log(`   • Banners restantes en carrusel: ${remainingBanners.length}`);
        return;
    }

    // 3. Eliminar días específicos (--delete)
    const deleteVal = getArgValue(args, ['--delete', '-d']);
    if (deleteVal) {
        const daysToDelete = parseDaysList(deleteVal);
        if (daysToDelete.length === 0) {
            console.log('❌ No se especificaron días válidos para eliminar.');
            process.exit(1);
        }

        console.log(`\n📂 Carpeta activa: ${localDisplayLabel}`);
        console.log(`🗑️ Eliminando días [${daysToDelete.join(', ')}] en ${localDisplayLabel}...`);

        const currentBanners = readBannersFile(bannersJsonPath);
        let deletedFiles = 0;
        let totalMbFreed = 0;

        daysToDelete.forEach(d => {
            const dirsToCheck = [{ dir: path.join(localTargetDir, String(d)), label: `${relFolderPosix}/${d}` }];
            const rootDayDir = path.join(localVideosDir, String(d));
            if (fs.existsSync(rootDayDir) && !relFolderPosix.includes('/')) {
                dirsToCheck.push({ dir: rootDayDir, label: `${d}` });
            }
            dirsToCheck.forEach(({ dir, label }) => {
                if (!fs.existsSync(dir)) return;
                const res = removeDirRecursiveStats(dir);
                if (res.deletedFiles > 0) {
                    console.log(`   🗑️ Carpeta eliminada: videos/${label}/ (${res.deletedFiles} archivo(s), ${(res.totalBytes / (1024 * 1024)).toFixed(2)} MB liberados)`);
                }
                deletedFiles += res.deletedFiles;
                totalMbFreed += res.totalBytes / (1024 * 1024);
            });
        });

        const remainingBanners = [];
        currentBanners.forEach(b => {
            const sameFolder = bannerMatchesFolder(b, relFolderPosix, currentMonthName);
            if (sameFolder && b.day && daysToDelete.includes(Number(b.day))) {
                const link = String(b.btnLink || '').replace(/\\/g, '/').replace(/^\.\//, '');
                if (link.startsWith('videos/')) {
                    const rel = link.slice('videos/'.length);
                    try {
                        const filePath = resolveInsideRoot(localVideosDir, rel);
                        if (fs.existsSync(filePath)) {
                            const mb = fs.statSync(filePath).size / (1024 * 1024);
                            totalMbFreed += mb;
                            fs.unlinkSync(filePath);
                            console.log(`   🗑️ Video eliminado: ${rel} (${mb.toFixed(2)} MB liberados)`);
                            deletedFiles++;
                        }
                    } catch (_) {}
                }
            } else {
                remainingBanners.push(b);
            }
        });

        cleanupEmptyParentDirs(localTargetDir, localVideosDir);
        writeBannersFile(bannersJsonPath, remainingBanners);

        console.log(`\n✅ Limpieza completada en ${localDisplayLabel}:`);
        console.log(`   • Videos eliminados: ${deletedFiles}`);
        console.log(`   • Espacio total liberado: ${totalMbFreed.toFixed(2)} MB`);
        console.log(`   • Banners restantes en carrusel: ${remainingBanners.length}`);
        return;
    }

    // 4. Sincronizar videos
    const isAll = args.includes('--all') || args.includes('-a');
    const isScanLocal = args.includes('--scan-local');
    const noFirebase = args.includes('--no-firebase');

    const defaultSourceDir = path.join(config.sourceRoot || DEFAULT_CONFIG.sourceRoot, targetYear, currentMonthName);
    let sourceDir = rawSourceArg ? path.resolve(rawSourceArg) : defaultSourceDir;

    if (!rawSourceArg && (isScanLocal || (!fs.existsSync(sourceDir) && fs.existsSync(localTargetDir)))) {
        sourceDir = localTargetDir;
    } else if (isScanLocal && fs.existsSync(localTargetDir)) {
        sourceDir = localTargetDir;
    }

    console.log(`\n================================================================`);
    console.log(`  📂 CARPETA: ${currentMonthName.toUpperCase()} (${targetYear})`);
    console.log(`  📁 Origen:  ${sourceDir}`);
    console.log(`  💾 Destino: ${localTargetDir} (${localDisplayLabel})`);
    console.log(`================================================================`);

    if (!fs.existsSync(sourceDir)) {
        console.error(`❌ No se encontró la carpeta de origen: ${sourceDir}`);
        console.error(`💡 Verifica la ruta o usa la opción 4 del menú para cambiar la carpeta origen.`);
        process.exit(1);
    }

    if (!fs.existsSync(localTargetDir)) {
        fs.mkdirSync(localTargetDir, { recursive: true });
        console.log(`📁 Carpeta destino creada: ${localTargetDir}`);
    }

    const srcStats = inspectVideoFolderStats(sourceDir);
    const dayEntries = srcStats ? srcStats.dayFolders : [];
    const looseVideos = srcStats ? srcStats.looseVideos : [];

    // Cargar banners existentes para no perder otras carpetas activas ni banners especiales
    let existingBanners = [];
    if (!noFirebase) {
        console.log(`\n📡 Consultando banners actuales en Firebase...`);
        existingBanners = await fetchFirebaseBanners();
    }
    const baseBanners = readBannersFile(bannersJsonPath);
    const specialFromCloud = (Array.isArray(existingBanners) ? existingBanners : [])
        .filter(b => b && b.badge && b.badge.toLowerCase().includes('ruleta'));
    const specialFromBase = baseBanners.filter(b => b && (!b.day && !(b.btnLink && b.btnLink.startsWith('videos/')) || (b.badge && b.badge.toLowerCase().includes('ruleta'))));
    const specialsMap = new Map();
    [...specialFromCloud, ...specialFromBase].forEach(b => {
        const k = `${b.badge || ''}|${b.title || ''}`;
        if (!specialsMap.has(k)) specialsMap.set(k, b);
    });
    const specials = Array.from(specialsMap.values());

    // Flag/argumento de días
    const valuedFlags = new Set(['--month', '-m', '--year', '-y', '--source', '--dest', '--folder', '-f', '--delete', '-d', '--videos-dir', '--banners-json']);
    const dayArg = args.find((a, idx) => {
        if (a.startsWith('-')) return false;
        if (idx > 0 && valuedFlags.has(args[idx - 1])) return false;
        return /^[\d\s,\-]+$/.test(a.trim());
    });

    const processedNewBanners = [];
    let daysToProcess = [];

    if (dayEntries.length > 0) {
        console.log(`\n📅 Días encontrados (mayor a menor): ${dayEntries.join(', ')}`);
        if (isAll) {
            daysToProcess = dayEntries;
        } else if (dayArg) {
            const parsed = parseDaysList(dayArg);
            daysToProcess = dayEntries.filter(d => parsed.includes(d));
            if (daysToProcess.length === 0) {
                console.error(`❌ No se encontraron carpetas para los días (${dayArg}) en ${sourceDir}.`);
                process.exit(1);
            }
        } else {
            daysToProcess = dayEntries.filter(d => d <= todayDay);
            if (daysToProcess.length === 0) daysToProcess = dayEntries;
        }

        console.log(`\n🎬 Procesando días: ${daysToProcess.join(', ')}...`);

        daysToProcess.forEach(d => {
            const dPath = path.join(sourceDir, String(d));
            if (!fs.existsSync(dPath)) return;
            const files = fs.readdirSync(dPath).filter(f => VIDEO_EXT_RE.test(f)).sort((a, b) => a.localeCompare(b));
            if (files.length === 0) return;

            const localDayDir = path.join(localTargetDir, String(d));
            if (!fs.existsSync(localDayDir)) fs.mkdirSync(localDayDir, { recursive: true });

            files.forEach(mainFile => {
                const srcFile = path.join(dPath, mainFile);
                const destFile = path.join(localDayDir, mainFile);

                if (path.resolve(sourceDir) !== path.resolve(localTargetDir)) {
                    if (!fs.existsSync(destFile)) {
                        const sizeMb = (fs.statSync(srcFile).size / (1024 * 1024)).toFixed(2);
                        console.log(`   📦 Copiando [${targetYear} · ${currentMonthName} · Día ${d}] ${mainFile} (${sizeMb} MB) -> videos/${relFolderPosix}/${d}/`);
                        fs.copyFileSync(srcFile, destFile);
                        ensureMp4Faststart(destFile);
                    } else {
                        ensureMp4Faststart(destFile);
                        console.log(`   ⚡ [${targetYear} · ${currentMonthName} · Día ${d}] Ya existe: videos/${relFolderPosix}/${d}/${mainFile}`);
                    }
                }

                processedNewBanners.push({
                    badge: `Estreno ${d} ${monthAbbr}`,
                    title: formatTitle(mainFile),
                    desc: `Estreno exclusivo del ${d} de ${currentMonthName} ${targetYear} • Streaming DPC`,
                    img: '',
                    btnText: 'Ver Video',
                    btnLink: `videos/${relFolderPosix}/${d}/${mainFile}`,
                    day: d,
                    month: currentMonthName,
                    monthAbbr: monthAbbr,
                    year: Number(targetYear),
                    folder: relFolderPosix
                });
            });
        });
    } else if (looseVideos.length > 0) {
        console.log(`\n🎬 Sincronizando ${looseVideos.length} video(s) suelto(s) desde ${sourceDir}...`);
        looseVideos.sort((a, b) => a.localeCompare(b)).forEach(mainFile => {
            const srcFile = path.join(sourceDir, mainFile);
            const destFile = path.join(localTargetDir, mainFile);
            if (path.resolve(sourceDir) !== path.resolve(localTargetDir)) {
                if (!fs.existsSync(destFile)) {
                    const sizeMb = (fs.statSync(srcFile).size / (1024 * 1024)).toFixed(2);
                    console.log(`   📦 Copiando ${mainFile} (${sizeMb} MB) -> videos/${relFolderPosix}/`);
                    fs.copyFileSync(srcFile, destFile);
                    ensureMp4Faststart(destFile);
                } else {
                    ensureMp4Faststart(destFile);
                    console.log(`   ⚡ Ya existe: videos/${relFolderPosix}/${mainFile}`);
                }
            }
            processedNewBanners.push({
                badge: `Estreno ${monthAbbr} ${targetYear}`,
                title: formatTitle(mainFile),
                desc: `Estreno exclusivo • ${currentMonthName} ${targetYear} • Streaming DPC`,
                img: '',
                btnText: 'Ver Video',
                btnLink: `videos/${relFolderPosix}/${mainFile}`,
                day: 0,
                month: currentMonthName,
                monthAbbr: monthAbbr,
                year: Number(targetYear),
                folder: relFolderPosix
            });
        });
    } else {
        console.log(`⚠️ No se encontraron videos (.mp4/.webm/.mov) ni subcarpetas de días en ${sourceDir}.`);
    }

    // Fusión segura: reemplaza solo la carpeta/días procesados, preservando otras carpetas activas
    // y descartando automáticamente enlaces huérfanos cuyo archivo ya no existe en videos/
    const daysSet = new Set(daysToProcess);
    const keptDayBanners = baseBanners.filter(b => {
        const cleanLink = String((b && b.btnLink) || '').replace(/\\/g, '/').replace(/^\.\//, '');
        if (!b || !cleanLink.startsWith('videos/')) return false;
        if (b.badge && b.badge.toLowerCase().includes('ruleta')) return false;
        try {
            const localFile = resolveInsideRoot(localVideosDir, cleanLink.slice('videos/'.length));
            if (!fs.existsSync(localFile)) return false;
        } catch (_) {
            return false;
        }
        const sameFolder = bannerMatchesFolder(b, relFolderPosix, currentMonthName);
        if (!sameFolder) return true;
        if (isAll || dayEntries.length === 0) return false;
        return !daysSet.has(Number(b.day));
    });

    const mergedDayBanners = sortDayBanners([...keptDayBanners, ...processedNewBanners]);
    const finalBanners = [...specials, ...mergedDayBanners];
    writeBannersFile(bannersJsonPath, finalBanners);

    console.log(`\n✅ ¡Generados ${finalBanners.length} banner(s) en '${path.basename(bannersJsonPath)}'!`);
    console.log(`\n📋 Primeros banners en carrusel (Año > Mes > Día):`);
    finalBanners.slice(0, 25).forEach((b, i) => {
        console.log(`   ${i + 1}. [${b.badge}] ${b.title} -> ${b.btnLink}`);
    });
    if (finalBanners.length > 25) {
        console.log(`   ... y ${finalBanners.length - 25} banner(s) más.`);
    }
    console.log(`\n💡 Abre tu panel de Admin → pestaña Banners y pulsa '⚡ Cargar Banners del Mes Automáticamente'.\n`);
}

if (require.main === module) {
    run().catch(err => {
        console.error('❌ Error:', err.message);
        process.exit(1);
    });
}
