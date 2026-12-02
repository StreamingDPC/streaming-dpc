/* =====================================================
   ANIMACIÓN NAVIDEÑA: SANTA VOLANDO + REGALOS + SONIDO
   Streaming DPC - No intrusivo, ligero y configurable
   ===================================================== */

(function () {
    'use strict';

    const DEFAULTS = {
        enabled: true,
        soundEnabled: true,
        intervalSec: 75,
        durationSec: 11,
        imageSrc: 'assets/santa-sleigh.png?v=1.0.0'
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
    let activeFlightAnim = null;
    let audioCtx = null;
    let audioUnlocked = false;
    let firstFlightDone = false;
    let pendingSoundOnUnlock = false;
    let activeSoundGain = null;
    let soundLoopTimer = null;
    let activeOscillators = [];

    const GIFT_EMOJIS = ['🎁', '🎀', '⭐', '🎄', '🎁', '❄️'];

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
                startChristmasSoundLoop(false);
            }
        } catch (e) { }
    }

    ['pointerdown', 'keydown', 'touchstart'].forEach(evt => {
        window.addEventListener(evt, unlockAudio, { once: true, passive: true });
    });

    function stopChristmasSoundLoop() {
        if (soundLoopTimer) {
            clearTimeout(soundLoopTimer);
            soundLoopTimer = null;
        }
        pendingSoundOnUnlock = false;
        const oscList = activeOscillators;
        activeOscillators = [];
        const gNode = activeSoundGain;
        activeSoundGain = null;

        try {
            if (gNode && audioCtx) {
                const now = audioCtx.currentTime;
                gNode.gain.cancelScheduledValues(now);
                gNode.gain.setValueAtTime(Math.max(0.0001, gNode.gain.value || 0.085), now);
                gNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
                setTimeout(() => {
                    oscList.forEach(o => { try { o.stop(); } catch (e) { } });
                    try { gNode.disconnect(); } catch (e) { }
                }, 260);
            } else {
                oscList.forEach(o => { try { o.stop(); } catch (e) { } });
            }
        } catch (e) { }
    }

    // Sonido navideño continuo mientras el trineo está en pantalla (se apaga al salir)
    function startChristmasSoundLoop(forcePreview) {
        stopChristmasSoundLoop();
        if (!forcePreview && (!config.soundEnabled || isUserMuted())) return;
        try {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return;
            if (!audioCtx) audioCtx = new AC();
            if (audioCtx.state === 'suspended') {
                audioCtx.resume().then(() => {
                    if (audioCtx.state === 'running' && isFlying) scheduleJinglePhrase(forcePreview);
                }).catch(() => {
                    pendingSoundOnUnlock = true;
                });
                return;
            }
            scheduleJinglePhrase(forcePreview);
        } catch (e) { }
    }

    function scheduleJinglePhrase(forcePreview) {
        if (!isFlying || !audioCtx || audioCtx.state !== 'running') return;
        if (!forcePreview && (!config.soundEnabled || isUserMuted())) return;

        const now = audioCtx.currentTime + 0.03;
        if (!activeSoundGain) {
            activeSoundGain = audioCtx.createGain();
            activeSoundGain.gain.setValueAtTime(0.0001, now);
            activeSoundGain.gain.exponentialRampToValueAtTime(0.085, now + 0.14);
            activeSoundGain.connect(audioCtx.destination);
        }
        const master = activeSoundGain;

        // Melodía completa de Jingle Bells (frase de ~5.2s que se repite mientras el trineo vuela)
        const notes = [
            { f: 659.25, t: 0.00, d: 0.16 }, // E5
            { f: 659.25, t: 0.19, d: 0.16 }, // E5
            { f: 659.25, t: 0.38, d: 0.32 }, // E5
            { f: 659.25, t: 0.76, d: 0.16 }, // E5
            { f: 659.25, t: 0.95, d: 0.16 }, // E5
            { f: 659.25, t: 1.14, d: 0.32 }, // E5
            { f: 659.25, t: 1.52, d: 0.16 }, // E5
            { f: 783.99, t: 1.71, d: 0.16 }, // G5
            { f: 523.25, t: 1.90, d: 0.22 }, // C5
            { f: 587.33, t: 2.15, d: 0.14 }, // D5
            { f: 659.25, t: 2.32, d: 0.45 }, // E5
            { f: 698.46, t: 2.86, d: 0.16 }, // F5
            { f: 698.46, t: 3.05, d: 0.16 }, // F5
            { f: 698.46, t: 3.24, d: 0.20 }, // F5
            { f: 698.46, t: 3.46, d: 0.14 }, // F5
            { f: 698.46, t: 3.63, d: 0.16 }, // F5
            { f: 659.25, t: 3.82, d: 0.16 }, // E5
            { f: 659.25, t: 4.01, d: 0.16 }, // E5
            { f: 659.25, t: 4.20, d: 0.14 }, // E5
            { f: 783.99, t: 4.37, d: 0.16 }, // G5
            { f: 783.99, t: 4.56, d: 0.16 }, // G5
            { f: 698.46, t: 4.75, d: 0.16 }, // F5
            { f: 587.33, t: 4.94, d: 0.16 }, // D5
            { f: 523.25, t: 5.13, d: 0.42 }  // C5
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
            activeOscillators.push(osc, overtone);
        });

        // Cascabeles suaves rítmicos durante toda la frase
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
                activeOscillators.push(osc);
            });
        }

        // Repetir automáticamente mientras Santa siga volando
        soundLoopTimer = setTimeout(() => {
            activeOscillators = [];
            if (isFlying) scheduleJinglePhrase(forcePreview);
        }, 5650);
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

    function ensureDOM() {
        if (!stageEl) {
            stageEl = document.createElement('div');
            stageEl.id = 'santa-fly-stage';
            stageEl.setAttribute('aria-hidden', 'true');

            runnerEl = document.createElement('div');
            runnerEl.id = 'santa-fly-runner';
            runnerEl.innerHTML = `
                <div class="santa-sleigh-bob">
                    <div class="santa-sleigh-glow"></div>
                    <img class="santa-sleigh-img" src="${config.imageSrc}" alt="" loading="lazy" decoding="async">
                </div>
            `;
            stageEl.appendChild(runnerEl);
            document.body.appendChild(stageEl);
        }

        if (!ctrlEl) {
            ctrlEl = document.createElement('div');
            ctrlEl.id = 'santa-mini-ctrl';
            ctrlEl.setAttribute('role', 'region');
            ctrlEl.setAttribute('aria-label', 'Controles de animación navideña');
            ctrlEl.innerHTML = `
                <button type="button" id="santa-btn-sound" title="Activar o silenciar sonido navideño"></button>
                <button type="button" id="santa-btn-pause" title="Pausar o reactivar animación de Santa"></button>
            `;
            document.body.appendChild(ctrlEl);

            ctrlEl.querySelector('#santa-btn-sound').addEventListener('click', () => {
                const nextMuted = !isUserMuted();
                setUserMuted(nextMuted);
                if (nextMuted) {
                    stopChristmasSoundLoop();
                } else if (isFlying && config.soundEnabled) {
                    startChristmasSoundLoop(false);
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
        const shouldShowCtrl = config.enabled && !prefersReducedMotion();
        ctrlEl.classList.toggle('santa-ctrl-visible', shouldShowCtrl);

        const btnSound = ctrlEl.querySelector('#santa-btn-sound');
        const btnPause = ctrlEl.querySelector('#santa-btn-pause');
        if (btnSound) {
            const muted = isUserMuted() || !config.soundEnabled;
            btnSound.style.display = config.soundEnabled ? 'inline-flex' : 'none';
            btnSound.textContent = muted ? '🔇' : '🔔';
            btnSound.setAttribute('aria-label', muted ? 'Activar sonido navideño' : 'Silenciar sonido navideño');
        }
        if (btnPause) {
            const paused = isUserPaused();
            btnPause.textContent = paused ? '🎅 Reanudar' : '🎅 Pausar';
            btnPause.setAttribute('aria-label', paused ? 'Reanudar animación de Santa' : 'Pausar animación de Santa');
        }
    }

    function spawnGiftFromSleigh() {
        if (!stageEl || !runnerEl || !isFlying) return;
        const rect = runnerEl.getBoundingClientRect();
        if (rect.right < 20 || rect.left > window.innerWidth - 20) return;

        // Soltar desde la parte trasera del trineo (lado derecho del sprite que mira a la izquierda)
        const startX = rect.left + rect.width * 0.72;
        const startY = rect.top + rect.height * 0.62;

        const gift = document.createElement('span');
        gift.className = 'santa-gift-drop';
        gift.textContent = GIFT_EMOJIS[Math.floor(Math.random() * GIFT_EMOJIS.length)];
        stageEl.appendChild(gift);

        const driftX = (Math.random() - 0.35) * 90;
        const fallY = 140 + Math.random() * 110;
        const rot = (Math.random() - 0.5) * 95;
        const dur = 2200 + Math.random() * 800;

        if (typeof gift.animate === 'function') {
            const anim = gift.animate([
                { transform: `translate3d(${startX}px, ${startY}px, 0) scale(0.5) rotate(0deg)`, opacity: 0 },
                { transform: `translate3d(${startX + driftX * 0.25}px, ${startY + fallY * 0.22}px, 0) scale(1.05) rotate(${rot * 0.3}deg)`, opacity: 0.92, offset: 0.18 },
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
        const startY = rect.top + rect.height * (0.35 + Math.random() * 0.4);

        const sp = document.createElement('span');
        sp.className = 'santa-sparkle';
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

    function stopCurrentFlight() {
        isFlying = false;
        stopChristmasSoundLoop();
        if (giftInterval) { clearInterval(giftInterval); giftInterval = null; }
        if (sparkleInterval) { clearInterval(sparkleInterval); sparkleInterval = null; }
        if (activeFlightAnim) {
            try { activeFlightAnim.cancel(); } catch (e) { }
            activeFlightAnim = null;
        }
        if (runnerEl) {
            runnerEl.classList.remove('santa-flying');
            runnerEl.style.opacity = '0';
        }
        if (stageEl) {
            stageEl.querySelectorAll('.santa-gift-drop, .santa-sparkle').forEach(el => el.remove());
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

        const durMs = Math.max(6, Math.min(22, Number(config.durationSec) || 11)) * 1000;
        const startX = window.innerWidth + 60;
        const endX = -(runnerEl.offsetWidth || 260) - 80;
        const arcPeak = -16;

        startChristmasSoundLoop(isPreview);

        // Soltar regalitos y estela dorada durante el vuelo
        giftInterval = setInterval(spawnGiftFromSleigh, 1050);
        sparkleInterval = setInterval(spawnSparkleFromSleigh, 190);
        setTimeout(spawnGiftFromSleigh, 750);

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
        config = {
            enabled: nextEnabled,
            soundEnabled: storeConfig.santaFlySound !== false && storeConfig.santaFlySound !== 'false',
            intervalSec: Math.max(20, Math.min(600, parseInt(storeConfig.santaFlyIntervalSec, 10) || DEFAULTS.intervalSec)),
            durationSec: Math.max(6, Math.min(22, parseInt(storeConfig.santaFlyDurationSec, 10) || DEFAULTS.durationSec)),
            imageSrc: DEFAULTS.imageSrc
        };

        ensureDOM();
        updateCtrlUI();

        if (!config.enabled) {
            stopCurrentFlight();
            clearScheduledFlight();
            return;
        }

        if (!firstFlightDone && !isFlying && !flightTimer && !isUserPaused()) {
            // Primer vuelo suave 4.5s después de cargar la página para no competir con la carga inicial
            scheduleNextFlight(4500);
        }
    }

    function previewSantaFly(customCfg) {
        if (customCfg && typeof customCfg === 'object') {
            config = {
                ...config,
                soundEnabled: customCfg.soundEnabled !== false,
                durationSec: Math.max(6, Math.min(22, parseInt(customCfg.durationSec, 10) || DEFAULTS.durationSec))
            };
        }
        unlockAudio();
        startFlight(true);
    }

    window.syncSantaFlyConfig = syncSantaFlyConfig;
    window.previewSantaFly = previewSantaFly;
})();
