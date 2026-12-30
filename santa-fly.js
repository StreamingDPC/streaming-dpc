/* =====================================================
   ANIMACIÓN FLOTANTE DE CAMPAÑA MULTI-TEMA
   (Navidad · Año Nuevo 2027 · Descuentos · Personalizado)
   Streaming DPC - No intrusivo, ligero y configurable
   ===================================================== */

(function () {
    'use strict';

    const THEME_PRESETS = {
        navidad: {
            label: 'Navidad',
            ctrlEmoji: '🎅',
            soundIcon: '🔔',
            soundStyle: 'navidad',
            imageSrc: 'assets/santa-sleigh.png?v=1.0.0',
            title: '¡Feliz Navidad!',
            subtitle: 'Te desea Streaming DPC',
            badge: '🎄 NAVIDAD',
            color: '#fbbf24',
            emojis: ['🎁', '🎀', '⭐', '🎄', '🎁', '❄️'],
            fireworks: false
        },
        anonuevo: {
            label: 'Año Nuevo 2027',
            ctrlEmoji: '🎆',
            soundIcon: '🎇',
            soundStyle: 'anonuevo',
            imageSrc: 'assets/newyear-2027-fly.png?v=2.1.0',
            title: '¡Feliz Año Nuevo 2027!',
            subtitle: 'Te desea Streaming DPC',
            badge: '🎆 AÑO NUEVO 2027',
            color: '#fbbf24',
            emojis: ['🎆', '🎇', '🥂', '🎉', '✨', '🎊', '⭐'],
            fireworks: true
        },
        descuentos: {
            label: 'Descuentos Flash',
            ctrlEmoji: '🔥',
            soundIcon: '📣',
            soundStyle: 'promo',
            imageSrc: '',
            title: '¡Súper Descuentos Hoy!',
            subtitle: 'Combos Streaming DPC al mejor precio',
            badge: '🔥 OFERTA FLASH',
            color: '#ff4757',
            emojis: ['🔥', '💥', '🏷️', '⚡', '💎', '✨'],
            fireworks: false
        },
        personalizado: {
            label: 'Campaña Especial',
            ctrlEmoji: '✨',
            soundIcon: '🎵',
            soundStyle: 'promo',
            imageSrc: '',
            title: '¡Promoción Especial!',
            subtitle: 'Streaming DPC · Entretenimiento Sin Límites',
            badge: '✨ DESTACADO',
            color: '#38bdf8',
            emojis: ['✨', '🎬', '🍿', '⭐', '💎', '🚀'],
            fireworks: false
        }
    };

    const DEFAULTS = {
        enabled: true,
        soundEnabled: true,
        intervalSec: 75,
        durationSec: 12,
        theme: 'navidad',
        soundStyle: 'auto',
        title: '',
        subtitle: '',
        badge: '',
        color: '',
        emojis: '',
        customImage: ''
    };

    const STORAGE_USER_PAUSED = 'dpc_santa_user_paused';
    const STORAGE_USER_MUTED = 'dpc_santa_user_muted';

    let config = { ...DEFAULTS };
    let stageEl = null;
    let runnerEl = null;
    let ctrlEl = null;
    let isFlying = false;
    let flightTimer = null;
    let giftInterval = null;
    let sparkleInterval = null;
    let fireworkInterval = null;
    let activeFlightAnim = null;
    let audioCtx = null;
    let audioUnlocked = false;
    let firstFlightDone = false;
    let pendingSoundOnUnlock = false;
    let activeSoundGain = null;
    let soundLoopTimer = null;
    let rocketTimer = null;
    let activeAudioNodes = [];

    function prefersReducedMotion() {
        return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    function isUserPaused() {
        try { return sessionStorage.getItem(STORAGE_USER_PAUSED) === '1'; } catch (e) { return false; }
    }

    function setUserPaused(val) {
        try { sessionStorage.setItem(STORAGE_USER_PAUSED, val ? '1' : '0'); } catch (e) { }
    }

    function isUserMuted() {
        try { return sessionStorage.getItem(STORAGE_USER_MUTED) === '1'; } catch (e) { return false; }
    }

    function setUserMuted(val) {
        try { sessionStorage.setItem(STORAGE_USER_MUTED, val ? '1' : '0'); } catch (e) { }
    }

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function getActivePreset() {
        const key = THEME_PRESETS[config.theme] ? config.theme : 'navidad';
        return { key, ...THEME_PRESETS[key] };
    }

    function getEffectiveSoundStyle() {
        if (!config.soundEnabled) return 'none';
        if (config.soundStyle && config.soundStyle !== 'auto') return config.soundStyle;
        return getActivePreset().soundStyle || 'navidad';
    }

    function getEffectiveEmojis() {
        const raw = String(config.emojis || '').trim();
        if (raw) {
            const parsed = raw.split(/[\s,]+/).map(s => s.trim()).filter(Boolean);
            if (parsed.length > 0) return parsed;
        }
        return getActivePreset().emojis;
    }

    function getEffectiveColor() {
        const c = String(config.color || '').trim();
        return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c) ? c : getActivePreset().color;
    }

    function hexToRgba(hex, alpha) {
        let h = String(hex || '#fbbf24').replace('#', '');
        if (h.length === 3) h = h.split('').map(ch => ch + ch).join('');
        const num = parseInt(h, 16);
        if (isNaN(num)) return `rgba(251,191,36,${alpha})`;
        const r = (num >> 16) & 255;
        const g = (num >> 8) & 255;
        const b = num & 255;
        return `rgba(${r},${g},${b},${alpha})`;
    }

    // Desbloquear Web Audio tras la primera interacción del cliente
    function unlockAudio() {
        if (audioUnlocked) return;
        try {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return;
            if (!audioCtx) audioCtx = new AC();
            if (audioCtx.state === 'suspended') {
                audioCtx.resume().catch(() => { });
            }
            audioUnlocked = true;
            if (pendingSoundOnUnlock && isFlying && config.soundEnabled && !isUserMuted()) {
                pendingSoundOnUnlock = false;
                startThemeSoundLoop(false);
            }
        } catch (e) { }
    }

    ['pointerdown', 'keydown', 'touchstart'].forEach(evt => {
        window.addEventListener(evt, unlockAudio, { once: true, passive: true });
    });

    function stopThemeSoundLoop() {
        if (soundLoopTimer) { clearTimeout(soundLoopTimer); soundLoopTimer = null; }
        if (rocketTimer) { clearTimeout(rocketTimer); rocketTimer = null; }
        pendingSoundOnUnlock = false;
        const nodes = activeAudioNodes;
        activeAudioNodes = [];
        const gNode = activeSoundGain;
        activeSoundGain = null;

        try {
            if (gNode && audioCtx) {
                const now = audioCtx.currentTime;
                gNode.gain.cancelScheduledValues(now);
                gNode.gain.setValueAtTime(Math.max(0.0001, gNode.gain.value || 0.085), now);
                gNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
                setTimeout(() => {
                    nodes.forEach(n => { try { n.stop(); } catch (e) { } });
                    try { gNode.disconnect(); } catch (e) { }
                }, 260);
            } else {
                nodes.forEach(n => { try { n.stop(); } catch (e) { } });
            }
        } catch (e) { }
    }

    function ensureMasterGain(vol) {
        const now = audioCtx.currentTime + 0.02;
        if (!activeSoundGain) {
            activeSoundGain = audioCtx.createGain();
            activeSoundGain.gain.setValueAtTime(0.0001, now);
            activeSoundGain.gain.exponentialRampToValueAtTime(vol || 0.09, now + 0.14);
            activeSoundGain.connect(audioCtx.destination);
        }
        return activeSoundGain;
    }

    // ── SONIDO 1: NAVIDAD (Jingle Bells + Cascabeles) ──
    function scheduleJinglePhrase(forcePreview) {
        if (!isFlying || !audioCtx || audioCtx.state !== 'running') return;
        if (!forcePreview && (!config.soundEnabled || isUserMuted())) return;

        const now = audioCtx.currentTime + 0.03;
        const master = ensureMasterGain(0.085);

        const notes = [
            { f: 659.25, t: 0.00, d: 0.16 }, { f: 659.25, t: 0.19, d: 0.16 }, { f: 659.25, t: 0.38, d: 0.32 },
            { f: 659.25, t: 0.76, d: 0.16 }, { f: 659.25, t: 0.95, d: 0.16 }, { f: 659.25, t: 1.14, d: 0.32 },
            { f: 659.25, t: 1.52, d: 0.16 }, { f: 783.99, t: 1.71, d: 0.16 }, { f: 523.25, t: 1.90, d: 0.22 },
            { f: 587.33, t: 2.15, d: 0.14 }, { f: 659.25, t: 2.32, d: 0.45 },
            { f: 698.46, t: 2.86, d: 0.16 }, { f: 698.46, t: 3.05, d: 0.16 }, { f: 698.46, t: 3.24, d: 0.20 },
            { f: 698.46, t: 3.46, d: 0.14 }, { f: 698.46, t: 3.63, d: 0.16 }, { f: 659.25, t: 3.82, d: 0.16 },
            { f: 659.25, t: 4.01, d: 0.16 }, { f: 659.25, t: 4.20, d: 0.14 }, { f: 783.99, t: 4.37, d: 0.16 },
            { f: 783.99, t: 4.56, d: 0.16 }, { f: 698.46, t: 4.75, d: 0.16 }, { f: 587.33, t: 4.94, d: 0.16 },
            { f: 523.25, t: 5.13, d: 0.42 }
        ];

        notes.forEach(n => {
            const osc = audioCtx.createOscillator();
            const overtone = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(n.f, now + n.t);
            overtone.type = 'sine';
            overtone.frequency.setValueAtTime(n.f * 2, now + n.t);
            gain.gain.setValueAtTime(0.0001, now + n.t);
            gain.gain.exponentialRampToValueAtTime(0.85, now + n.t + 0.015);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d + 0.24);
            const overGain = audioCtx.createGain();
            overGain.gain.setValueAtTime(0.22, now + n.t);
            osc.connect(gain);
            overtone.connect(overGain);
            overGain.connect(gain);
            gain.connect(master);
            osc.start(now + n.t);
            overtone.start(now + n.t);
            osc.stop(now + n.t + n.d + 0.28);
            overtone.stop(now + n.t + n.d + 0.28);
            activeAudioNodes.push(osc, overtone);
        });

        for (let bt = 0; bt <= 5.3; bt += 0.38) {
            [3135.96, 4186.01, 5274.04].forEach((bf, idx) => {
                const osc = audioCtx.createOscillator();
                const g = audioCtx.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(bf + idx * 140, now + bt);
                g.gain.setValueAtTime(0.0001, now + bt);
                g.gain.exponentialRampToValueAtTime(0.13 / (idx + 1), now + bt + 0.01);
                g.gain.exponentialRampToValueAtTime(0.0001, now + bt + 0.15);
                osc.connect(g);
                g.connect(master);
                osc.start(now + bt);
                osc.stop(now + bt + 0.17);
                activeAudioNodes.push(osc);
            });
        }

        soundLoopTimer = setTimeout(() => {
            activeAudioNodes = [];
            if (isFlying) scheduleJinglePhrase(forcePreview);
        }, 5650);
    }

    // ── EFECTO DE COHETE + EXPLOSIÓN + CHISPORROTEO DE FUEGOS ARTIFICIALES ──
    function playFireworkRocketSound(master, delaySec) {
        if (!audioCtx || audioCtx.state !== 'running') return;
        const t0 = audioCtx.currentTime + (delaySec || 0.02);

        // 1. Silbido ascendente del cohete (whoosh/whistle)
        const whistle = audioCtx.createOscillator();
        const wGain = audioCtx.createGain();
        whistle.type = 'sine';
        whistle.frequency.setValueAtTime(420 + Math.random() * 180, t0);
        whistle.frequency.exponentialRampToValueAtTime(1650 + Math.random() * 500, t0 + 0.42);
        wGain.gain.setValueAtTime(0.0001, t0);
        wGain.gain.exponentialRampToValueAtTime(0.28, t0 + 0.08);
        wGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.44);
        whistle.connect(wGain);
        wGain.connect(master);
        whistle.start(t0);
        whistle.stop(t0 + 0.46);
        activeAudioNodes.push(whistle);

        // 2. Explosión / Boom de fuego artificial (ruido blanco filtrado pasa-bajos + golpe sub)
        const boomT = t0 + 0.43;
        const sampleRate = audioCtx.sampleRate;
        const noiseLen = Math.floor(sampleRate * 0.72);
        const noiseBuf = audioCtx.createBuffer(1, noiseLen, sampleRate);
        const ch = noiseBuf.getChannelData(0);
        for (let i = 0; i < noiseLen; i++) {
            const env = Math.pow(1 - i / noiseLen, 2.2);
            ch[i] = (Math.random() * 2 - 1) * env;
        }
        const noiseSrc = audioCtx.createBufferSource();
        noiseSrc.buffer = noiseBuf;
        const lp = audioCtx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1100, boomT);
        lp.frequency.exponentialRampToValueAtTime(160, boomT + 0.65);
        const bGain = audioCtx.createGain();
        bGain.gain.setValueAtTime(0.0001, boomT);
        bGain.gain.exponentialRampToValueAtTime(1.15, boomT + 0.015);
        bGain.gain.exponentialRampToValueAtTime(0.0001, boomT + 0.70);
        noiseSrc.connect(lp);
        lp.connect(bGain);
        bGain.connect(master);
        noiseSrc.start(boomT);
        activeAudioNodes.push(noiseSrc);

        // 3. Chisporroteo brillante (crackles) tras la explosión
        for (let k = 0; k < 6; k++) {
            const ct = boomT + 0.09 + k * 0.065 + Math.random() * 0.04;
            const sparkOsc = audioCtx.createOscillator();
            const sGain = audioCtx.createGain();
            sparkOsc.type = 'triangle';
            sparkOsc.frequency.setValueAtTime(2200 + Math.random() * 2600, ct);
            sGain.gain.setValueAtTime(0.0001, ct);
            sGain.gain.exponentialRampToValueAtTime(0.16, ct + 0.008);
            sGain.gain.exponentialRampToValueAtTime(0.0001, ct + 0.075);
            sparkOsc.connect(sGain);
            sGain.connect(master);
            sparkOsc.start(ct);
            sparkOsc.stop(ct + 0.085);
            activeAudioNodes.push(sparkOsc);
        }
    }

    // ── SONIDO 2: AÑO NUEVO (Música festiva "Auld Lang Syne" + Cohetes y Fuegos Artificiales) ──
    function scheduleNewYearPhrase(forcePreview) {
        if (!isFlying || !audioCtx || audioCtx.state !== 'running') return;
        if (!forcePreview && (!config.soundEnabled || isUserMuted())) return;

        const now = audioCtx.currentTime + 0.03;
        const master = ensureMasterGain(0.105);

        // Melodía alegre de Año Nuevo (Auld Lang Syne en Do Mayor con brillo de campanas festivas)
        const notes = [
            { f: 392.00, t: 0.00, d: 0.28 }, // G4
            { f: 523.25, t: 0.30, d: 0.42 }, // C5
            { f: 523.25, t: 0.76, d: 0.22 }, // C5
            { f: 523.25, t: 1.00, d: 0.32 }, // C5
            { f: 659.25, t: 1.36, d: 0.34 }, // E5
            { f: 587.33, t: 1.74, d: 0.42 }, // D5
            { f: 523.25, t: 2.20, d: 0.22 }, // C5
            { f: 587.33, t: 2.46, d: 0.32 }, // D5
            { f: 659.25, t: 2.82, d: 0.34 }, // E5
            { f: 523.25, t: 3.20, d: 0.34 }, // C5
            { f: 523.25, t: 3.58, d: 0.28 }, // C5
            { f: 659.25, t: 3.90, d: 0.30 }, // E5
            { f: 783.99, t: 4.24, d: 0.36 }, // G5
            { f: 880.00, t: 4.64, d: 0.72 }  // A5 (clímax festivo)
        ];

        notes.forEach(n => {
            const osc = audioCtx.createOscillator();
            const chime = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(n.f, now + n.t);
            chime.type = 'sine';
            chime.frequency.setValueAtTime(n.f * 2, now + n.t);

            gain.gain.setValueAtTime(0.0001, now + n.t);
            gain.gain.exponentialRampToValueAtTime(0.68, now + n.t + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d + 0.32);

            const cGain = audioCtx.createGain();
            cGain.gain.setValueAtTime(0.26, now + n.t);

            osc.connect(gain);
            chime.connect(cGain);
            cGain.connect(gain);
            gain.connect(master);

            osc.start(now + n.t);
            chime.start(now + n.t);
            osc.stop(now + n.t + n.d + 0.36);
            chime.stop(now + n.t + n.d + 0.36);
            activeAudioNodes.push(osc, chime);
        });

        // Lanzar 3 cohetes con explosión y chispas durante la frase musical
        playFireworkRocketSound(master, 0.15);
        playFireworkRocketSound(master, 2.05);
        playFireworkRocketSound(master, 4.15);

        soundLoopTimer = setTimeout(() => {
            activeAudioNodes = [];
            if (isFlying) scheduleNewYearPhrase(forcePreview);
        }, 5650);
    }

    // ── SONIDO 3: PROMOCIONES / DESCUENTOS FLASH (Fanfarria brillante) ──
    function schedulePromoPhrase(forcePreview) {
        if (!isFlying || !audioCtx || audioCtx.state !== 'running') return;
        if (!forcePreview && (!config.soundEnabled || isUserMuted())) return;

        const now = audioCtx.currentTime + 0.03;
        const master = ensureMasterGain(0.085);

        const notes = [
            { f: 523.25, t: 0.00, d: 0.14 }, // C5
            { f: 659.25, t: 0.15, d: 0.14 }, // E5
            { f: 783.99, t: 0.30, d: 0.14 }, // G5
            { f: 1046.50, t: 0.46, d: 0.38 }, // C6
            { f: 783.99, t: 0.92, d: 0.14 }, // G5
            { f: 1046.50, t: 1.08, d: 0.48 }, // C6
            { f: 659.25, t: 1.85, d: 0.14 }, // E5
            { f: 783.99, t: 2.00, d: 0.14 }, // G5
            { f: 880.00, t: 2.15, d: 0.14 }, // A5
            { f: 1046.50, t: 2.32, d: 0.55 }  // C6
        ];

        notes.forEach(n => {
            const osc = audioCtx.createOscillator();
            const over = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(n.f, now + n.t);
            over.type = 'sine';
            over.frequency.setValueAtTime(n.f * 2, now + n.t);
            gain.gain.setValueAtTime(0.0001, now + n.t);
            gain.gain.exponentialRampToValueAtTime(0.75, now + n.t + 0.015);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d + 0.25);
            const oGain = audioCtx.createGain();
            oGain.gain.setValueAtTime(0.24, now + n.t);
            osc.connect(gain);
            over.connect(oGain);
            oGain.connect(gain);
            gain.connect(master);
            osc.start(now + n.t);
            over.start(now + n.t);
            osc.stop(now + n.t + n.d + 0.28);
            over.stop(now + n.t + n.d + 0.28);
            activeAudioNodes.push(osc, over);
        });

        soundLoopTimer = setTimeout(() => {
            activeAudioNodes = [];
            if (isFlying) schedulePromoPhrase(forcePreview);
        }, 3600);
    }

    function dispatchSoundPhrase(forcePreview) {
        const style = getEffectiveSoundStyle();
        if (style === 'none') return;
        if (style === 'anonuevo') return scheduleNewYearPhrase(forcePreview);
        if (style === 'promo') return schedulePromoPhrase(forcePreview);
        return scheduleJinglePhrase(forcePreview);
    }

    function startThemeSoundLoop(forcePreview) {
        stopThemeSoundLoop();
        const style = getEffectiveSoundStyle();
        if (style === 'none') return;
        if (!forcePreview && (!config.soundEnabled || isUserMuted())) return;
        try {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return;
            if (!audioCtx) audioCtx = new AC();
            if (audioCtx.state === 'suspended') {
                audioCtx.resume().then(() => {
                    if (audioCtx.state === 'running' && isFlying) dispatchSoundPhrase(forcePreview);
                }).catch(() => {
                    pendingSoundOnUnlock = true;
                });
                return;
            }
            dispatchSoundPhrase(forcePreview);
        } catch (e) { }
    }

    // Detectar si hay un modal importante abierto para NO molestar en el pago o ruleta
    function isAnyBlockingModalOpen() {
        const modalIds = ['cart-modal', 'success-modal', 'ruleta-modal', 'client-portal-modal', 'seller-login-modal'];
        for (const id of modalIds) {
            const el = document.getElementById(id);
            if (el && el.style.display && el.style.display !== 'none') return true;
        }
        const fp = document.getElementById('fp-overlay');
        if (fp && fp.classList.contains('fp-open')) return true;
        return false;
    }

    function buildRunnerMarkup() {
        const preset = getActivePreset();
        const accent = getEffectiveColor();
        const glow = hexToRgba(accent, 0.45);
        let customImg = String(config.customImage || '').trim();
        if (/^assets\/newyear-2027-fly\.png(\?.*)?$/i.test(customImg)) {
            customImg = preset.imageSrc;
        }
        const useImage = customImg || preset.imageSrc;

        runnerEl.className = isFlying ? `santa-flying santa-theme-${preset.key}` : `santa-theme-${preset.key}`;
        runnerEl.style.setProperty('--fly-accent', accent);
        runnerEl.style.setProperty('--fly-glow', glow);

        if (useImage) {
            runnerEl.innerHTML = `
                <div class="santa-sleigh-bob">
                    <div class="santa-sleigh-glow"></div>
                    <img class="santa-sleigh-img" src="${escapeHtml(useImage)}" alt="" loading="lazy" decoding="async">
                </div>
            `;
        } else {
            const title = (config.title || '').trim() || preset.title;
            const subtitle = (config.subtitle || '').trim() || preset.subtitle;
            const badge = (config.badge || '').trim() || preset.badge;
            const iconEmoji = preset.ctrlEmoji || '✨';
            runnerEl.innerHTML = `
                <div class="santa-sleigh-bob">
                    <div class="santa-sleigh-glow"></div>
                    <div class="santa-campaign-card">
                        <div class="santa-campaign-card-icon">${iconEmoji}</div>
                        <div class="santa-campaign-card-body">
                            ${badge ? `<div class="santa-campaign-card-badge">${escapeHtml(badge)}</div>` : ''}
                            <div class="santa-campaign-card-title">${escapeHtml(title)}</div>
                            ${subtitle ? `<div class="santa-campaign-card-sub">${escapeHtml(subtitle)}</div>` : ''}
                        </div>
                    </div>
                </div>
            `;
        }
    }

    function ensureDOM() {
        if (!stageEl) {
            stageEl = document.createElement('div');
            stageEl.id = 'santa-fly-stage';
            stageEl.setAttribute('aria-hidden', 'true');

            runnerEl = document.createElement('div');
            runnerEl.id = 'santa-fly-runner';
            stageEl.appendChild(runnerEl);
            document.body.appendChild(stageEl);
        }
        buildRunnerMarkup();

        if (!ctrlEl) {
            ctrlEl = document.createElement('div');
            ctrlEl.id = 'santa-mini-ctrl';
            ctrlEl.setAttribute('role', 'region');
            ctrlEl.setAttribute('aria-label', 'Controles de animación promocional');
            ctrlEl.innerHTML = `
                <button type="button" id="santa-btn-sound" title="Activar o silenciar sonido"></button>
                <button type="button" id="santa-btn-pause" title="Pausar o reactivar animación"></button>
            `;
            document.body.appendChild(ctrlEl);

            ctrlEl.querySelector('#santa-btn-sound').addEventListener('click', () => {
                const nextMuted = !isUserMuted();
                setUserMuted(nextMuted);
                if (nextMuted) {
                    stopThemeSoundLoop();
                } else if (isFlying && config.soundEnabled) {
                    startThemeSoundLoop(false);
                }
                updateCtrlUI();
            });

            ctrlEl.querySelector('#santa-btn-pause').addEventListener('click', () => {
                const nextPaused = !isUserPaused();
                setUserPaused(nextPaused);
                if (nextPaused) {
                    stopCurrentFlight();
                    clearScheduledFlight();
                } else {
                    scheduleNextFlight(2000);
                }
                updateCtrlUI();
            });
        }
        updateCtrlUI();
    }

    function updateCtrlUI() {
        if (!ctrlEl) return;
        const preset = getActivePreset();
        const shouldShowCtrl = config.enabled && !prefersReducedMotion();
        ctrlEl.classList.toggle('santa-ctrl-visible', shouldShowCtrl);
        ctrlEl.style.setProperty('--fly-accent', hexToRgba(getEffectiveColor(), 0.45));

        const btnSound = ctrlEl.querySelector('#santa-btn-sound');
        const btnPause = ctrlEl.querySelector('#santa-btn-pause');
        if (btnSound) {
            const muted = isUserMuted() || !config.soundEnabled || getEffectiveSoundStyle() === 'none';
            btnSound.style.display = (config.soundEnabled && getEffectiveSoundStyle() !== 'none') ? 'inline-flex' : 'none';
            btnSound.textContent = muted ? '🔇' : (preset.soundIcon || '🔔');
            btnSound.setAttribute('aria-label', muted ? 'Activar sonido de campaña' : 'Silenciar sonido de campaña');
        }
        if (btnPause) {
            const paused = isUserPaused();
            const ic = preset.ctrlEmoji || '✨';
            btnPause.textContent = paused ? `${ic} Reanudar` : `${ic} Pausar`;
            btnPause.setAttribute('aria-label', paused ? 'Reanudar animación' : 'Pausar animación');
        }
    }

    function spawnGiftFromSleigh() {
        if (!stageEl || !runnerEl || !isFlying) return;
        const rect = runnerEl.getBoundingClientRect();
        if (rect.right < 20 || rect.left > window.innerWidth - 20) return;

        const emojis = getEffectiveEmojis();
        const startX = rect.left + rect.width * (0.35 + Math.random() * 0.45);
        const startY = rect.top + rect.height * 0.65;

        const gift = document.createElement('span');
        gift.className = 'santa-gift-drop';
        gift.textContent = emojis[Math.floor(Math.random() * emojis.length)];
        stageEl.appendChild(gift);

        const driftX = (Math.random() - 0.35) * 95;
        const fallY = 135 + Math.random() * 115;
        const rot = (Math.random() - 0.5) * 95;
        const dur = 2100 + Math.random() * 850;

        if (typeof gift.animate === 'function') {
            const anim = gift.animate([
                { transform: `translate3d(${startX}px, ${startY}px, 0) scale(0.5) rotate(0deg)`, opacity: 0 },
                { transform: `translate3d(${startX + driftX * 0.25}px, ${startY + fallY * 0.22}px, 0) scale(1.08) rotate(${rot * 0.3}deg)`, opacity: 0.94, offset: 0.18 },
                { transform: `translate3d(${startX + driftX * 0.7}px, ${startY + fallY * 0.72}px, 0) scale(0.92) rotate(${rot * 0.75}deg)`, opacity: 0.65, offset: 0.72 },
                { transform: `translate3d(${startX + driftX}px, ${startY + fallY}px, 0) scale(0.65) rotate(${rot}deg)`, opacity: 0 }
            ], { duration: dur, easing: 'cubic-bezier(0.25, 0.46, 0.45, 0.94)', fill: 'forwards' });
            anim.onfinish = () => gift.remove();
            anim.oncancel = () => gift.remove();
        } else {
            gift.remove();
        }
    }

    function spawnSparkleFromSleigh() {
        if (!stageEl || !runnerEl || !isFlying) return;
        const rect = runnerEl.getBoundingClientRect();
        if (rect.right < 10 || rect.left > window.innerWidth - 10) return;

        const startX = rect.left + rect.width * (0.55 + Math.random() * 0.38);
        const startY = rect.top + rect.height * (0.25 + Math.random() * 0.5);

        const sp = document.createElement('span');
        sp.className = 'santa-sparkle';
        const palette = config.theme === 'anonuevo'
            ? ['#fbbf24', '#38bdf8', '#f472b6', '#4ade80', '#ffffff']
            : [getEffectiveColor(), '#ffffff'];
        sp.style.setProperty('--spark-color', palette[Math.floor(Math.random() * palette.length)]);
        stageEl.appendChild(sp);

        const driftX = 35 + Math.random() * 55;
        const driftY = (Math.random() - 0.3) * 45;

        if (typeof sp.animate === 'function') {
            const anim = sp.animate([
                { transform: `translate3d(${startX}px, ${startY}px, 0) scale(0.4)`, opacity: 0.95 },
                { transform: `translate3d(${startX + driftX}px, ${startY + driftY}px, 0) scale(1.25)`, opacity: 0 }
            ], { duration: 950 + Math.random() * 450, easing: 'ease-out', fill: 'forwards' });
            anim.onfinish = () => sp.remove();
            anim.oncancel = () => sp.remove();
        } else {
            sp.remove();
        }
    }

    // ── EXPLOSIONES VISUALES DE FUEGOS ARTIFICIALES (AÑO NUEVO) ──
    function spawnFireworkBurst() {
        if (!stageEl || !runnerEl || !isFlying) return;
        const rect = runnerEl.getBoundingClientRect();
        const cx = (rect.left > 40 && rect.right < window.innerWidth - 40)
            ? (rect.left + rect.width * (0.2 + Math.random() * 0.7))
            : (80 + Math.random() * (window.innerWidth - 160));
        const cy = Math.max(45, rect.top + (Math.random() - 0.25) * 95);

        const colors = ['#fbbf24', '#38bdf8', '#f43f5e', '#4ade80', '#c084fc', '#fde047'];
        const mainColor = colors[Math.floor(Math.random() * colors.length)];

        // Onda expansiva de luz
        const ring = document.createElement('span');
        ring.className = 'santa-fw-ring';
        ring.style.left = `${cx}px`;
        ring.style.top = `${cy}px`;
        ring.style.setProperty('--fw-color', mainColor);
        stageEl.appendChild(ring);
        if (typeof ring.animate === 'function') {
            const rAnim = ring.animate([
                { transform: 'scale(0.3)', opacity: 0.95 },
                { transform: 'scale(5.2)', opacity: 0 }
            ], { duration: 750, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' });
            rAnim.onfinish = () => ring.remove();
            rAnim.oncancel = () => ring.remove();
        } else {
            ring.remove();
        }

        // 12 chispas radiales brillantes
        const count = 12;
        for (let i = 0; i < count; i++) {
            const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
            const dist = 36 + Math.random() * 44;
            const dx = Math.cos(angle) * dist;
            const dy = Math.sin(angle) * dist + 14;
            const col = i % 3 === 0 ? '#ffffff' : mainColor;

            const pt = document.createElement('span');
            pt.className = 'santa-fw-particle';
            pt.style.background = col;
            pt.style.boxShadow = `0 0 8px ${col}`;
            stageEl.appendChild(pt);

            if (typeof pt.animate === 'function') {
                const pAnim = pt.animate([
                    { transform: `translate3d(${cx}px, ${cy}px, 0) scale(1.1)`, opacity: 1 },
                    { transform: `translate3d(${cx + dx * 0.72}px, ${cy + dy * 0.65}px, 0) scale(0.95)`, opacity: 0.9, offset: 0.6 },
                    { transform: `translate3d(${cx + dx}px, ${cy + dy}px, 0) scale(0.2)`, opacity: 0 }
                ], { duration: 850 + Math.random() * 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
                pAnim.onfinish = () => pt.remove();
                pAnim.oncancel = () => pt.remove();
            } else {
                pt.remove();
            }
        }
    }

    function stopCurrentFlight() {
        isFlying = false;
        stopThemeSoundLoop();
        if (giftInterval) { clearInterval(giftInterval); giftInterval = null; }
        if (sparkleInterval) { clearInterval(sparkleInterval); sparkleInterval = null; }
        if (fireworkInterval) { clearInterval(fireworkInterval); fireworkInterval = null; }
        if (activeFlightAnim) {
            try { activeFlightAnim.cancel(); } catch (e) { }
            activeFlightAnim = null;
        }
        if (runnerEl) {
            runnerEl.classList.remove('santa-flying');
            runnerEl.style.opacity = '0';
        }
        if (stageEl) {
            stageEl.querySelectorAll('.santa-gift-drop, .santa-sparkle, .santa-fw-particle, .santa-fw-ring').forEach(el => el.remove());
        }
    }

    function clearScheduledFlight() {
        if (flightTimer) {
            clearTimeout(flightTimer);
            flightTimer = null;
        }
    }

    function startFlight(isPreview) {
        if (prefersReducedMotion() && !isPreview) return;
        if (!isPreview && (!config.enabled || isUserPaused())) return;
        if (!isPreview && (document.hidden || isAnyBlockingModalOpen())) {
            scheduleNextFlight(12000);
            return;
        }
        if (isFlying) {
            if (!isPreview) return;
            stopCurrentFlight();
        }

        ensureDOM();
        isFlying = true;
        firstFlightDone = true;
        runnerEl.classList.add('santa-flying');
        runnerEl.style.opacity = '1';

        const durMs = Math.max(6, Math.min(25, Number(config.durationSec) || 12)) * 1000;
        const startX = window.innerWidth + 60;
        const endX = -(runnerEl.offsetWidth || 300) - 90;
        const arcPeak = -16;

        startThemeSoundLoop(isPreview);

        // Soltar emojis y chispas durante el vuelo
        giftInterval = setInterval(spawnGiftFromSleigh, 950);
        sparkleInterval = setInterval(spawnSparkleFromSleigh, 180);
        setTimeout(spawnGiftFromSleigh, 650);

        // Fuegos artificiales visuales si es Año Nuevo (o sonido de Año Nuevo)
        if (config.theme === 'anonuevo' || getEffectiveSoundStyle() === 'anonuevo') {
            setTimeout(spawnFireworkBurst, 550);
            fireworkInterval = setInterval(spawnFireworkBurst, 1550);
        }

        if (typeof runnerEl.animate === 'function') {
            activeFlightAnim = runnerEl.animate([
                { transform: `translate3d(${startX}px, 12px, 0)`, opacity: 0 },
                { transform: `translate3d(${startX - (startX - endX) * 0.08}px, 4px, 0)`, opacity: 1, offset: 0.08 },
                { transform: `translate3d(${startX - (startX - endX) * 0.45}px, ${arcPeak}px, 0)`, opacity: 1, offset: 0.45 },
                { transform: `translate3d(${startX - (startX - endX) * 0.9}px, 6px, 0)`, opacity: 1, offset: 0.9 },
                { transform: `translate3d(${endX}px, 14px, 0)`, opacity: 0 }
            ], {
                duration: durMs,
                easing: 'linear',
                fill: 'forwards'
            });

            const onDone = () => {
                stopCurrentFlight();
                if (!isPreview && config.enabled && !isUserPaused()) {
                    const nextMs = Math.max(20, Number(config.intervalSec) || 75) * 1000;
                    scheduleNextFlight(nextMs);
                }
            };
            activeFlightAnim.onfinish = onDone;
            activeFlightAnim.oncancel = () => { isFlying = false; };
        } else {
            stopCurrentFlight();
        }
    }

    function scheduleNextFlight(delayMs) {
        clearScheduledFlight();
        if (!config.enabled || isUserPaused() || prefersReducedMotion()) return;
        flightTimer = setTimeout(() => startFlight(false), delayMs);
    }

    function syncSantaFlyConfig(storeConfig) {
        if (!storeConfig || typeof storeConfig !== 'object') return;
        const isMaintenance = storeConfig.maintenanceMode === true;

        const nextEnabled = !isMaintenance && (storeConfig.santaFlyEnabled !== false && storeConfig.santaFlyEnabled !== 'false');
        const nextTheme = THEME_PRESETS[storeConfig.santaFlyTheme] ? storeConfig.santaFlyTheme : 'navidad';
        config = {
            enabled: nextEnabled,
            soundEnabled: storeConfig.santaFlySound !== false && storeConfig.santaFlySound !== 'false',
            intervalSec: Math.max(20, Math.min(600, parseInt(storeConfig.santaFlyIntervalSec, 10) || DEFAULTS.intervalSec)),
            durationSec: Math.max(6, Math.min(25, parseInt(storeConfig.santaFlyDurationSec, 10) || DEFAULTS.durationSec)),
            theme: nextTheme,
            soundStyle: storeConfig.santaFlySoundStyle || 'auto',
            title: storeConfig.santaFlyTitle || '',
            subtitle: storeConfig.santaFlySubtitle || '',
            badge: storeConfig.santaFlyBadge || '',
            color: storeConfig.santaFlyColor || '',
            emojis: storeConfig.santaFlyEmojis || '',
            customImage: storeConfig.santaFlyCustomImage || ''
        };

        ensureDOM();
        updateCtrlUI();

        if (!config.enabled) {
            stopCurrentFlight();
            clearScheduledFlight();
            return;
        }

        if (!firstFlightDone && !isFlying && !flightTimer && !isUserPaused()) {
            scheduleNextFlight(4500);
        }
    }

    function previewSantaFly(customCfg) {
        if (customCfg && typeof customCfg === 'object') {
            const nextTheme = THEME_PRESETS[customCfg.theme] ? customCfg.theme : config.theme;
            config = {
                ...config,
                soundEnabled: customCfg.soundEnabled !== false,
                durationSec: Math.max(6, Math.min(25, parseInt(customCfg.durationSec, 10) || DEFAULTS.durationSec)),
                theme: nextTheme,
                soundStyle: customCfg.soundStyle || 'auto',
                title: customCfg.title !== undefined ? customCfg.title : config.title,
                subtitle: customCfg.subtitle !== undefined ? customCfg.subtitle : config.subtitle,
                badge: customCfg.badge !== undefined ? customCfg.badge : config.badge,
                color: customCfg.color !== undefined ? customCfg.color : config.color,
                emojis: customCfg.emojis !== undefined ? customCfg.emojis : config.emojis,
                customImage: customCfg.customImage !== undefined ? customCfg.customImage : config.customImage
            };
        }
        unlockAudio();
        startFlight(true);
    }

    window.SANTA_FLY_THEME_PRESETS = THEME_PRESETS;
    window.syncSantaFlyConfig = syncSantaFlyConfig;
    window.previewSantaFly = previewSantaFly;
})();
