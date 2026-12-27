/**
 * =====================================================================
 *  🎬 Streaming DPC — Menú Interactivo Multi-Año / Multi-Carpeta
 * =====================================================================
 *  Permite elegir libremente carpetas de origen (2026, 2027 o cualquier
 *  ruta personalizada) y destino (videos/...) para:
 *    1. Sincronizar estrenos
 *    2. Eliminar días o carpetas antiguas
 *    3. Publicar estrenos en Estados de WhatsApp
 *    4. Cambiar / Configurar carpetas por defecto (persistidas en sync-config.json)
 */

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawnSync } = require('child_process');

const CONFIG_PATH = path.join(__dirname, 'sync-config.json');
const VIDEO_EXT_RE = /\.(mp4|webm|mov)$/i;
const MONTH_NAMES = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

const DEFAULT_CONFIG = {
    sourceRoot: 'D:\\Varios\\Netflix\\Netflix y Prime\\Enero 2024\\Proyectos\\Publicidad',
    defaultYear: '2027',
    videosRoot: path.join(__dirname, 'videos'),
    lastSourceFolder: '',
    lastLocalFolder: ''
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
    try {
        fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
    } catch (e) {
        console.warn('⚠️ No se pudo guardar sync-config.json:', e.message);
    }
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

function cleanUserPath(raw) {
    return String(raw || '').trim().replace(/^["']+|["']+$/g, '');
}

function detectMonthName(folderOrName) {
    const segs = normalizeRelFolder(folderOrName).split('/').filter(Boolean);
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

function monthOrder(m) {
    const idx = MONTH_NAMES.findIndex(n => n.toLowerCase() === String(m || '').toLowerCase());
    return idx >= 0 ? idx : -1;
}

function listSubdirs(absDir) {
    if (!fs.existsSync(absDir)) return [];
    try {
        return fs.readdirSync(absDir, { withFileTypes: true })
            .filter(d => d.isDirectory())
            .map(d => d.name)
            .sort((a, b) => {
                // Poner años primero (2027, 2026) y meses en orden de calendario
                const ya = /^20\d{2}$/.test(a);
                const yb = /^20\d{2}$/.test(b);
                if (ya && yb) return Number(b) - Number(a);
                if (ya !== yb) return ya ? -1 : 1;
                const ma = monthOrder(a);
                const mb = monthOrder(b);
                if (ma >= 0 && mb >= 0) return ma - mb;
                return a.localeCompare(b);
            });
    } catch (_) {
        return [];
    }
}

function isDayFolderName(name) {
    if (!/^\d{1,2}$/.test(String(name))) return false;
    const n = Number(name);
    return n >= 1 && n <= 31;
}

function inspectFolder(absDir) {
    const days = [];
    let looseVideos = 0;
    let totalVideos = 0;
    let totalBytes = 0;
    if (!fs.existsSync(absDir)) return { days, looseVideos, totalVideos, sizeMb: 0 };

    let entries = [];
    try { entries = fs.readdirSync(absDir, { withFileTypes: true }); } catch (_) { return { days, looseVideos, totalVideos, sizeMb: 0 }; }

    for (const ent of entries) {
        const full = path.join(absDir, ent.name);
        if (ent.isDirectory() && isDayFolderName(ent.name)) {
            days.push(Number(ent.name));
            try {
                for (const sf of fs.readdirSync(full)) {
                    if (VIDEO_EXT_RE.test(sf)) {
                        totalVideos++;
                        try { totalBytes += fs.statSync(path.join(full, sf)).size; } catch (_) {}
                    }
                }
            } catch (_) {}
        } else if (ent.isFile() && VIDEO_EXT_RE.test(ent.name)) {
            looseVideos++;
            totalVideos++;
            try { totalBytes += fs.statSync(full).size; } catch (_) {}
        }
    }
    days.sort((a, b) => b - a);
    return { days, looseVideos, totalVideos, sizeMb: totalBytes / (1024 * 1024) };
}

function scanLocalVideoFolders(videosRoot, maxDepth = 2) {
    const results = [];
    if (!fs.existsSync(videosRoot)) return results;

    function walk(absDir, relPosix, depth) {
        if (depth > maxDepth) return;
        let entries = [];
        try { entries = fs.readdirSync(absDir, { withFileTypes: true }); } catch (_) { return; }

        if (relPosix) {
            const st = inspectFolder(absDir);
            if (st.days.length > 0 || st.looseVideos > 0) {
                results.push({
                    folder: relPosix,
                    absPath: absDir,
                    days: st.days,
                    daysCount: st.days.length,
                    looseCount: st.looseVideos,
                    videoCount: st.totalVideos,
                    sizeMb: st.sizeMb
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
        const yDiff = Number(detectYear(b.folder, 2026)) - Number(detectYear(a.folder, 2026));
        if (yDiff !== 0) return yDiff;
        const mDiff = monthOrder(detectMonthName(b.folder)) - monthOrder(detectMonthName(a.folder));
        if (mDiff !== 0) return mDiff;
        return a.folder.localeCompare(b.folder);
    });
    return results;
}

function runNodeScript(scriptName, scriptArgs) {
    const res = spawnSync(process.execPath, [path.join(__dirname, scriptName), ...scriptArgs], {
        cwd: __dirname,
        stdio: 'inherit'
    });
    return res.status === 0;
}

function runGitPushPrompt(ask, relFolder, dayInput, commitLabel) {
    return ask('\n¿Deseas subir estos cambios a GitHub y Render ahora? (S/n): ').then(ans => {
        const norm = ans.trim().toLowerCase();
        if (norm === 'n' || norm === 'no') {
            console.log('ℹ️ Cambios guardados localmente. No se ejecutó git push.');
            return;
        }
        console.log('\nSubiendo cambios a GitHub y Render...');
        const filesToAdd = [
            'banners-month.json',
            'sync-video.js',
            'estrenos-menu.js',
            'sync-config.json',
            'post-status-cli.js',
            'actualizar-estrenos.bat',
            'subir-estados.bat',
            'admin.html'
        ].filter(f => fs.existsSync(path.join(__dirname, f)));

        if (relFolder && !dayInput) {
            const p = `videos/${relFolder}`;
            if (fs.existsSync(path.join(__dirname, p))) filesToAdd.push(p);
            else filesToAdd.push('videos');
        } else if (relFolder && dayInput && /^\d+$/.test(dayInput.trim())) {
            const p = `videos/${relFolder}/${dayInput.trim()}`;
            if (fs.existsSync(path.join(__dirname, p))) filesToAdd.push(p);
            else filesToAdd.push('videos');
        } else {
            filesToAdd.push('videos');
        }

        const addRes = spawnSync('git', ['add', '-A', '--', ...filesToAdd], { cwd: __dirname, stdio: 'inherit' });
        if (addRes.status !== 0) {
            console.error('❌ Error al ejecutar git add.');
            return;
        }
        const commitRes = spawnSync('git', ['commit', '-m', commitLabel], { cwd: __dirname, stdio: 'inherit' });
        if (commitRes.status !== 0) {
            console.log('ℹ️ No habia cambios nuevos para hacer commit.');
        }
        const pushRes = spawnSync('git', ['push', 'origin', 'main'], { cwd: __dirname, stdio: 'inherit' });
        if (pushRes.status === 0) {
            console.log('\n================================================================');
            console.log('   TODO LISTO!');
            console.log('   Los cambios ya se subieron a GitHub y Render.');
            console.log('   Ve a tu panel Admin (pestana Banners) y presiona:');
            console.log('   "Cargar Banners del Mes Automaticamente"');
            console.log('================================================================\n');
        } else {
            console.error('❌ No se pudo completar git push. Revisa el mensaje arriba.');
        }
    });
}

function createPrompt() {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = (q) => new Promise(resolve => rl.question(q, ans => resolve(ans)));
    return { ask, close: () => rl.close() };
}

function printHeader(cfg) {
    console.log('');
    console.log('================================================================');
    console.log('   Sincronizador y Limpiador de Estrenos - Streaming DPC');
    console.log('================================================================');
    console.log(`  Origen raiz : ${cfg.sourceRoot}`);
    console.log(`  Ano defecto : ${cfg.defaultYear}`);
    console.log(`  Destino     : ${cfg.videosRoot}`);
    console.log('----------------------------------------------------------------');
}

async function pickSourceFolder(ask, cfg) {
    console.log('\n----------------------------------------------------------------');
    console.log('  PASO 1: Elige la carpeta de ORIGEN (Disco D: o personalizada)');
    console.log(`  Raiz actual: ${cfg.sourceRoot}`);
    console.log('----------------------------------------------------------------');

    const rootDirs = listSubdirs(cfg.sourceRoot);
    let defaultIdx = rootDirs.findIndex(d => d.toLowerCase() === String(cfg.defaultYear).toLowerCase());
    if (defaultIdx === -1 && rootDirs.length > 0) defaultIdx = 0;

    if (rootDirs.length > 0) {
        rootDirs.forEach((d, i) => {
            const mark = i === defaultIdx ? '  [ENTER]' : '';
            console.log(`  [${i + 1}] ${d}${mark}`);
        });
    } else {
        console.log('  (No se encontraron subcarpetas en la raiz de origen actual)');
    }
    console.log('  [C] Escribir ruta completa personalizada');
    console.log('  [0] Cancelar');

    const choice1 = (await ask('\nSelecciona una carpeta (numero, C o ENTER): ')).trim();
    if (choice1 === '0') return null;

    let selectedBase = '';
    if (choice1.toLowerCase() === 'c') {
        const custom = cleanUserPath(await ask('Pega la ruta completa de la carpeta origen: '));
        if (!custom || !fs.existsSync(custom)) {
            console.log(`❌ La carpeta no existe: ${custom}`);
            return null;
        }
        selectedBase = custom;
    } else if (choice1 === '' && defaultIdx >= 0) {
        selectedBase = path.join(cfg.sourceRoot, rootDirs[defaultIdx]);
    } else {
        const idx = Number(choice1) - 1;
        if (!isNaN(idx) && idx >= 0 && idx < rootDirs.length) {
            selectedBase = path.join(cfg.sourceRoot, rootDirs[idx]);
        } else {
            const typedDirect = cleanUserPath(choice1);
            if (fs.existsSync(typedDirect)) {
                selectedBase = typedDirect;
            } else if (fs.existsSync(path.join(cfg.sourceRoot, typedDirect))) {
                selectedBase = path.join(cfg.sourceRoot, typedDirect);
            } else {
                console.log('❌ Opcion invalida.');
                return null;
            }
        }
    }

    // Revisar si selectedBase contiene subcarpetas de meses/proyectos (no solo dias numericos 1..31)
    const childDirs = listSubdirs(selectedBase);
    const nonNumericChildren = childDirs.filter(d => !isDayFolderName(d));
    let finalSource = selectedBase;

    if (nonNumericChildren.length > 0) {
        console.log(`\n----------------------------------------------------------------`);
        console.log(`  Subcarpetas dentro de: ${selectedBase}`);
        console.log('----------------------------------------------------------------');
        const curMonth = MONTH_NAMES[new Date().getMonth()].toLowerCase();
        let mDefaultIdx = nonNumericChildren.findIndex(d => d.toLowerCase() === curMonth);
        if (mDefaultIdx === -1) mDefaultIdx = 0;

        nonNumericChildren.forEach((d, i) => {
            const mark = i === mDefaultIdx ? '  [ENTER]' : '';
            console.log(`  [${i + 1}] ${d}${mark}`);
        });
        console.log('  [U] Usar la carpeta actual directamente');
        console.log('  [C] Escribir otro nombre / ruta');
        console.log('  [0] Cancelar');

        const choice2 = (await ask('\nSelecciona el mes o subcarpeta: ')).trim();
        if (choice2 === '0') return null;

        if (choice2.toLowerCase() === 'u') {
            finalSource = selectedBase;
        } else if (choice2.toLowerCase() === 'c') {
            const other = cleanUserPath(await ask('Escribe el nombre de la subcarpeta o ruta completa: '));
            const cand = path.isAbsolute(other) ? other : path.join(selectedBase, other);
            if (!fs.existsSync(cand)) {
                console.log(`❌ La carpeta no existe: ${cand}`);
                return null;
            }
            finalSource = cand;
        } else if (choice2 === '') {
            finalSource = path.join(selectedBase, nonNumericChildren[mDefaultIdx]);
        } else {
            const idx = Number(choice2) - 1;
            if (!isNaN(idx) && idx >= 0 && idx < nonNumericChildren.length) {
                finalSource = path.join(selectedBase, nonNumericChildren[idx]);
            } else {
                const cand = path.join(selectedBase, choice2);
                if (fs.existsSync(cand)) finalSource = cand;
                else {
                    console.log('❌ Opcion invalida.');
                    return null;
                }
            }
        }
    }

    const yearStr = detectYear(finalSource, cfg.defaultYear);
    const monthName = detectMonthName(finalSource);
    const baseName = path.basename(finalSource);

    // Sugerencia inteligente de destino dentro de videos/
    const legacyExists = fs.existsSync(path.join(cfg.videosRoot, baseName));
    const suggestedDest = (yearStr === '2026' && legacyExists)
        ? baseName
        : `${yearStr}/${baseName}`;

    return { sourceDir: finalSource, yearStr, monthName, suggestedDest };
}

async function pickLocalVideoFolder(ask, cfg, headerLabel) {
    console.log('\n----------------------------------------------------------------');
    console.log(`  ${headerLabel}`);
    console.log(`  Carpeta base: ${cfg.videosRoot}`);
    console.log('----------------------------------------------------------------');

    const folders = scanLocalVideoFolders(cfg.videosRoot, 2);
    if (folders.length > 0) {
        folders.forEach((f, i) => {
            const info = [];
            if (f.daysCount > 0) info.push(`${f.daysCount} dia(s)`);
            if (f.looseCount > 0) info.push(`${f.looseCount} suelto(s)`);
            console.log(`  [${i + 1}] videos\\${f.folder.replace(/\//g, '\\')}  (${info.join(', ')}, ${f.videoCount} video(s), ${f.sizeMb.toFixed(1)} MB)`);
        });
    } else {
        console.log('  (No se encontraron carpetas con videos en videos\\)');
    }
    console.log('  [C] Escribir nombre de carpeta manual (ej: 2027/Enero o Diciembre)');
    console.log('  [0] Volver');

    const choice = (await ask('\nSelecciona una carpeta (numero o C): ')).trim();
    if (choice === '0' || choice === '') return null;

    if (choice.toLowerCase() === 'c') {
        const manual = normalizeRelFolder(await ask('Escribe la subcarpeta relativa dentro de videos\\ (ej: 2027/Enero): '));
        if (!manual) return null;
        return { folder: manual, days: [], looseCount: 0, videoCount: 0 };
    }

    const idx = Number(choice) - 1;
    if (!isNaN(idx) && idx >= 0 && idx < folders.length) {
        return folders[idx];
    }

    const typed = normalizeRelFolder(choice);
    const match = folders.find(f => f.folder.toLowerCase() === typed.toLowerCase());
    return match || (typed ? { folder: typed, days: [], looseCount: 0, videoCount: 0 } : null);
}

async function handleSync(ask, cfg) {
    const picked = await pickSourceFolder(ask, cfg);
    if (!picked) return;

    console.log(`\nOrigen seleccionado: ${picked.sourceDir}`);
    const destInput = (await ask(`Carpeta destino dentro de videos\\ [ENTER = ${picked.suggestedDest}]: `)).trim();
    const relDest = normalizeRelFolder(destInput || picked.suggestedDest);
    if (!relDest) {
        console.log('❌ Destino invalido.');
        return;
    }

    const srcStats = inspectFolder(picked.sourceDir);
    console.log('\n================================================================');
    console.log(`  ORIGEN  : ${picked.sourceDir}`);
    console.log(`  DESTINO : ${path.join(cfg.videosRoot, ...relDest.split('/'))}`);
    if (srcStats.days.length > 0) {
        console.log(`  DIAS    : ${srcStats.days.join(', ')} (${srcStats.totalVideos} video(s))`);
    } else if (srcStats.looseVideos > 0) {
        console.log(`  VIDEOS  : ${srcStats.looseVideos} video(s) suelto(s) en la carpeta`);
    } else {
        console.log('  AVISO   : No se detectaron videos (.mp4/.webm/.mov) en esta carpeta.');
    }
    console.log('================================================================');

    let dayArg = '';
    if (srcStats.days.length > 0) {
        dayArg = (await ask('\nIngresa el dia o rango (ej: 1, 1,2,3, 1-5) o ENTER para TODO: ')).trim();
    }

    const syncArgs = [
        '--source', picked.sourceDir,
        '--dest', relDest,
        '--year', picked.yearStr,
        '--month', picked.monthName,
        '--videos-dir', cfg.videosRoot
    ];
    if (dayArg) syncArgs.push(dayArg);
    else syncArgs.push('--all');

    const ok = runNodeScript('sync-video.js', syncArgs);
    if (!ok) {
        console.log('\n❌ Ocurrio un error al sincronizar.');
        return;
    }

    cfg.lastSourceFolder = picked.sourceDir;
    cfg.lastLocalFolder = relDest;
    saveConfig(cfg);

    const label = dayArg
        ? `chore: actualizar estrenos ${relDest} dia ${dayArg}`
        : `chore: actualizar estrenos ${relDest}`;
    await runGitPushPrompt(ask, relDest, dayArg, label);
}

async function handleDelete(ask, cfg) {
    const chosen = await pickLocalVideoFolder(ask, cfg, 'ELIMINAR DIAS O CARPETA COMPLETA');
    if (!chosen) return;

    console.log(`\n================================================================`);
    console.log(`  CARPETA SELECCIONADA: videos\\${chosen.folder.replace(/\//g, '\\')}`);
    console.log('================================================================');
    runNodeScript('sync-video.js', [
        '--folder', chosen.folder,
        '--videos-dir', cfg.videosRoot,
        '--list-days'
    ]);
    console.log('----------------------------------------------------------------');
    console.log('Puedes escribir:');
    console.log('  - Un solo dia: 1');
    console.log('  - Varios dias separados por coma: 1, 2, 3');
    console.log('  - Un rango de dias: 1-5');
    console.log('  - Escribir TODO para eliminar la CARPETA COMPLETA');
    console.log('');

    const delInput = (await ask(`Que deseas eliminar en videos\\${chosen.folder.replace(/\//g, '\\')}?: `)).trim();
    if (!delInput) {
        console.log('Operacion cancelada.');
        return;
    }

    if (delInput.toUpperCase() === 'TODO') {
        const confirm = (await ask(`⚠️ ¿Seguro que deseas BORRAR TODA la carpeta videos\\${chosen.folder.replace(/\//g, '\\')} y sus banners? (S/n): `)).trim().toLowerCase();
        if (confirm === 'n' || confirm === 'no') {
            console.log('Operacion cancelada.');
            return;
        }
        const ok = runNodeScript('sync-video.js', [
            '--folder', chosen.folder,
            '--videos-dir', cfg.videosRoot,
            '--delete-folder'
        ]);
        if (!ok) return;
        await runGitPushPrompt(ask, chosen.folder, '', `chore: eliminar carpeta ${chosen.folder}`);
    } else {
        const ok = runNodeScript('sync-video.js', [
            '--folder', chosen.folder,
            '--videos-dir', cfg.videosRoot,
            '--delete', delInput
        ]);
        if (!ok) return;
        await runGitPushPrompt(ask, chosen.folder, '', `chore: limpiar dias ${delInput} en ${chosen.folder}`);
    }
}

async function handleWhatsApp(ask, cfg) {
    console.log('\n================================================================');
    console.log('   Publicador a Estados de WhatsApp - Streaming DPC');
    console.log('================================================================');
    const chosen = await pickLocalVideoFolder(ask, cfg, 'ELIGE LA CARPETA PARA PUBLICAR EN ESTADOS');
    if (!chosen) return;

    const folderDisplay = `videos\\${chosen.folder.replace(/\//g, '\\')}`;
    const monthName = detectMonthName(chosen.folder);
    const yearStr = detectYear(chosen.folder, cfg.defaultYear);

    console.log('\n================================================================');
    console.log(`  CARPETA DE ESTADOS: ${folderDisplay}`);
    console.log('================================================================');
    console.log(`  1. Subir TODOS los videos de ${folderDisplay} (De mayor a menor dia)`);
    console.log(`  2. Subir los videos de UN DIA especifico de ${folderDisplay}`);
    console.log(`  3. Subir los videos de un RANGO de dias de ${folderDisplay} (ej: 1-4)`);
    console.log(`  4. Subir solo los ultimos N videos de ${folderDisplay} (ej: 10)`);
    console.log(`  5. Subir 1 video de prueba de ${folderDisplay} (el mas reciente)`);
    console.log('  0. Volver');

    const sub = (await ask('\nSelecciona una opcion (1-5): ')).trim();
    if (sub === '0' || sub === '') return;

    const baseArgs = [
        '--folder', chosen.folder,
        '--month', monthName,
        '--year', yearStr,
        '--videos-dir', cfg.videosRoot
    ];

    if (sub === '1') {
        runNodeScript('post-status-cli.js', [...baseArgs, '--all']);
    } else if (sub === '2') {
        const d = (await ask('Ingresa el numero del dia a publicar (ej: 1): ')).trim();
        if (!d) return console.log('Operacion cancelada.');
        runNodeScript('post-status-cli.js', [...baseArgs, '--day', d]);
    } else if (sub === '3') {
        const r = (await ask('Ingresa el rango de dias a publicar (ej: 1-4): ')).trim();
        if (!r) return console.log('Operacion cancelada.');
        runNodeScript('post-status-cli.js', [...baseArgs, '--range', r]);
    } else if (sub === '4') {
        const n = (await ask('Ingresa la cantidad de videos a publicar (ej: 10): ')).trim();
        if (!n) return console.log('Operacion cancelada.');
        runNodeScript('post-status-cli.js', [...baseArgs, n]);
    } else if (sub === '5') {
        runNodeScript('post-status-cli.js', [...baseArgs, '1']);
    } else {
        console.log('Opcion invalida.');
    }
}

async function handleConfig(ask, cfg) {
    while (true) {
        console.log('\n================================================================');
        console.log('   Configurar Carpetas - Streaming DPC');
        console.log('================================================================');
        console.log(`  1. Cambiar carpeta raiz de origen`);
        console.log(`     Actual: ${cfg.sourceRoot}`);
        console.log(`  2. Cambiar ano / carpeta por defecto dentro del origen`);
        console.log(`     Actual: ${cfg.defaultYear}`);
        console.log(`  3. Cambiar carpeta destino de videos`);
        console.log(`     Actual: ${cfg.videosRoot}`);
        console.log('  4. Restaurar rutas originales por defecto (2027)');
        console.log('  0. Volver al menu principal');

        const opt = (await ask('\nSelecciona una opcion (0-4): ')).trim();
        if (opt === '0' || opt === '') return;

        if (opt === '1') {
            const newPath = cleanUserPath(await ask('Pega la nueva carpeta raiz de origen: '));
            if (!newPath) continue;
            if (!fs.existsSync(newPath)) {
                console.log(`❌ La carpeta no existe: ${newPath}`);
                continue;
            }
            cfg.sourceRoot = path.resolve(newPath);
            saveConfig(cfg);
            console.log(`✅ Carpeta raiz actualizada a: ${cfg.sourceRoot}`);
        } else if (opt === '2') {
            const dirs = listSubdirs(cfg.sourceRoot);
            if (dirs.length > 0) {
                console.log('\nCarpetas disponibles en el origen:');
                dirs.forEach((d, i) => console.log(`  [${i + 1}] ${d}`));
                const pick = (await ask('Elige numero o escribe el nombre (ej: 2027): ')).trim();
                const idx = Number(pick) - 1;
                const chosen = (!isNaN(idx) && idx >= 0 && idx < dirs.length) ? dirs[idx] : pick;
                if (chosen) {
                    cfg.defaultYear = chosen;
                    saveConfig(cfg);
                    console.log(`✅ Ano/carpeta por defecto actualizado a: ${cfg.defaultYear}`);
                }
            } else {
                const yr = (await ask('Escribe el ano/carpeta por defecto (ej: 2027): ')).trim();
                if (yr) {
                    cfg.defaultYear = yr;
                    saveConfig(cfg);
                    console.log(`✅ Ano/carpeta por defecto actualizado a: ${cfg.defaultYear}`);
                }
            }
        } else if (opt === '3') {
            const newDest = cleanUserPath(await ask('Pega la nueva carpeta destino de videos: '));
            if (!newDest) continue;
            const resolved = path.resolve(newDest);
            if (!fs.existsSync(resolved)) {
                const mk = (await ask(`La carpeta no existe. ¿Deseas crearla? (${resolved}) (S/n): `)).trim().toLowerCase();
                if (mk === 'n' || mk === 'no') continue;
                fs.mkdirSync(resolved, { recursive: true });
            }
            cfg.videosRoot = resolved;
            saveConfig(cfg);
            console.log(`✅ Carpeta destino actualizada a: ${cfg.videosRoot}`);
        } else if (opt === '4') {
            cfg.sourceRoot = DEFAULT_CONFIG.sourceRoot;
            cfg.defaultYear = DEFAULT_CONFIG.defaultYear;
            cfg.videosRoot = DEFAULT_CONFIG.videosRoot;
            saveConfig(cfg);
            console.log('✅ Configuracion restaurada a los valores por defecto (2027).');
        } else {
            console.log('Opcion invalida.');
        }
    }
}

async function main() {
    const args = process.argv.slice(2);
    const { ask, close } = createPrompt();
    const cfg = loadConfig();

    try {
        if (args.includes('--whatsapp')) {
            await handleWhatsApp(ask, cfg);
            return;
        }

        while (true) {
            printHeader(cfg);
            console.log('  1. Sincronizar estrenos (elegir carpeta origen y destino)');
            console.log('  2. Eliminar dias o carpetas antiguas (liberar espacio y web)');
            console.log('  3. Publicar estrenos en Estados de WhatsApp (elegir carpeta)');
            console.log('  4. Cambiar / Configurar carpetas (Origen D:\\ y Destino videos\\)');
            console.log('  0. Salir');
            console.log('');

            const opt = (await ask('Selecciona una opcion (1, 2, 3, 4 o 0): ')).trim();
            if (opt === '1') {
                await handleSync(ask, cfg);
            } else if (opt === '2') {
                await handleDelete(ask, cfg);
            } else if (opt === '3') {
                await handleWhatsApp(ask, cfg);
            } else if (opt === '4') {
                await handleConfig(ask, cfg);
            } else if (opt === '0') {
                console.log('\nHasta pronto!');
                break;
            } else {
                console.log('\nOpcion invalida. Intenta nuevamente.');
            }
        }
    } finally {
        close();
    }
}

main().catch(err => {
    console.error('❌ Error:', err.message);
    process.exit(1);
});
