(function () {
    'use strict';

    function $(id) { return document.getElementById(id); }

    const send = (cmd, data) => window.wsClient.send(cmd, data);

    /* Navigation */
    const SETTINGS = ['screen-register', 'screen-music-settings'];

    /**
     * Switch screens and tell the server what the Echo Buttons should do:
     * register a seat, buzz for Klaxio, or buzz for Klaxio Music.
     */
    function navigate(id) {
        const s    = window.appState;
        const from = s.screen;

        if (SETTINGS.includes(id) && !SETTINGS.includes(from)) s.returnScreen = from;

        if (from === 'screen-register' && id !== 'screen-register') {
            s.registerOpen = false;
            send('register_close');
        }

        switch (id) {
            case 'screen-register':
                s.registerOpen = true;
                send('register_open');
                break;
            case 'screen-quiz':
                s.mode = 'quiz';
                send('set_mode', { mode: 'quiz' });
                break;
            case 'screen-music':
                s.mode = 'music';
                send('set_mode', { mode: 'music' });
                break;
            case 'screen-music-settings':
                window.ui.clearPlaylistFeedback();
                window.ui.fillMusicSettings();
                window.music.loadPresets();
                break;
        }

        window.ui.showScreen(id);
    }

    /** Enter a game through its door: back to the board, or to its results once it is over. */
    function openGame(mode) {
        const s = window.appState;
        navigate(mode === 'music' ? 'screen-music' : 'screen-quiz');
        if (s.gameStatus(mode) === 'over') {
            s.resultsMode = mode;
            navigate('screen-results');
        }
    }

    let initialised = false;

    /** Land on the start screen, unless a reload interrupted a game or the connection just came back. */
    function enterApp() {
        const s     = window.appState;
        const first = !initialised;
        initialised = true;

        if (first) {
            if (s.gameStatus(s.mode) === 'idle') navigate('screen-home');
            else                                 openGame(s.mode);
        } else if (s.screen === 'screen-results') {
            openGame(s.resultsMode);
        } else {
            navigate(s.screen);
        }
    }

    /* Server events */
    function handleServerEvent(msg) {
        const s = window.appState;

        switch (msg.event) {
            case 'init':
                s.buttons = msg.buttons;
                window.i18n.apply(msg.lang, msg.strings);
                s.players = msg.players;
                s.mode    = msg.mode;
                s.config  = msg.config;
                s.registerOpen = msg.registerOpen;

                s.quiz.phase    = msg.quiz.phase;
                s.quiz.winnerId = msg.quiz.winnerId;

                s.music.phase       = msg.music.phase;
                s.music.round       = msg.music.round;
                s.music.totalRounds = msg.music.totalRounds;
                s.music.buzzerId    = msg.music.buzzerId;
                s.music.outcome     = null;

                window.ui.fillMusicSettings();

                // A reload during a music game loses the loaded playlist - fetch it again.
                if (s.music.phase !== 'idle' && s.config.playlistUrl) window.music.ensurePlaylist();

                window.music.loadPresets();   // the start screen shows the playlist by name
                enterApp();

                // Said here and not on "open", because the strings arrive with this message.
                if (s.screen !== 'screen-home') window.ui.toast(window.i18n.t('toastConnected'));
                break;

            case 'strings':
                window.i18n.apply(msg.lang, msg.strings);
                s.players = msg.players;
                window.ui.render();
                break;

            case 'buttons_state':
                s.buttons = msg.buttons;
                window.ui.renderButtonStatus();
                break;

            case 'player_registered':
                s.players = msg.players;
                window.ui.render();
                window.ui.highlightPlayer(msg.id);
                {
                    const p = s.findPlayer(msg.id);
                    if (p) window.ui.toast(window.i18n.t('toastRegistered', p.name));
                }
                break;

            case 'button_known':
                window.ui.highlightPlayer(msg.id);
                {
                    const p = s.findPlayer(msg.id);
                    if (p) window.ui.toast(window.i18n.t('toastButtonKnown', p.name));
                }
                break;

            case 'players_updated':
                s.players = msg.players;
                window.ui.render();
                break;

            case 'register_state':
                s.registerOpen = msg.open;
                s.players      = msg.players;
                window.ui.render();
                break;

            case 'mode_changed':
                s.mode = msg.mode;
                break;

            case 'quiz_state':
                window.quiz.handleState(msg);
                break;

            case 'music_state':
                window.music.handleState(msg);
                break;

            case 'music_config':
                window.music.handleConfig(msg);
                break;
        }
    }

    /* Wiring */
    function wireNavigation() {
        document.addEventListener('click', e => {
            const btn = e.target.closest('[data-nav]');
            if (btn) { navigate(btn.dataset.nav); return; }

            const door = e.target.closest('[data-game]');
            if (door) openGame(door.dataset.game);
        });

        $('btn-language').addEventListener('click', () => {
            send(window.i18n.lang === 'de' ? 'lang_en' : 'lang_de');
        });
    }

    function wireRegisterScreen() {
        $('btn-register-done').addEventListener('click', () => navigate(window.appState.returnScreen));

        const list = $('register-list');

        list.addEventListener('change', e => {
            const input = e.target.closest('[data-rename-id]');
            if (input) send('rename_player', { id: input.dataset.renameId, name: input.value });
        });

        list.addEventListener('click', e => {
            const toggle = e.target.closest('[data-toggle-id]');
            if (toggle) { send('toggle_player', { id: toggle.dataset.toggleId }); return; }

            const remove = e.target.closest('[data-remove-id]');
            if (!remove) return;
            const player = window.appState.findPlayer(remove.dataset.removeId);
            if (!player) return;
            if (confirm(window.i18n.t('confirmRemove', player.name)))
                send('remove_player', { id: player.id });
        });
    }

    function wireQuizScreen() {
        $('btn-arm').addEventListener('click',     window.quiz.arm);
        $('btn-correct').addEventListener('click', window.quiz.correct);
        $('btn-wrong').addEventListener('click',   window.quiz.wrong);
        $('btn-reset').addEventListener('click',   window.quiz.reset);
        $('btn-scores').addEventListener('click',  window.quiz.resetScores);
        $('btn-finish').addEventListener('click',  window.quiz.finish);
    }

    function wireMusicScreen() {
        $('btn-music-start').addEventListener('click',  window.music.startGame);
        $('btn-play').addEventListener('click',         window.music.play);
        $('btn-skip').addEventListener('click',         window.music.skip);
        $('btn-music-finish').addEventListener('click', window.music.finish);

        $('btn-reveal').addEventListener('click',         window.music.reveal);
        $('btn-reveal-correct').addEventListener('click', window.music.correct);
        $('btn-reveal-wrong').addEventListener('click',   window.music.wrong);
        $('btn-reveal-close').addEventListener('click',   window.music.dismissSkipReveal);
        $('btn-reveal-next').addEventListener('click',    () => {
            window.music.dismissSkipReveal();
            window.music.play();
        });

        $('progress-wrap').addEventListener('click', e => {
            if (!window.ytPlayer.isPlaying()) return;
            const rect = e.currentTarget.getBoundingClientRect();
            window.ytPlayer.seekRelative((e.clientX - rect.left) / rect.width);
        });
    }

    function wireMusicSettings() {
        $('btn-validate').addEventListener('click',   window.music.validatePlaylist);
        $('btn-music-save').addEventListener('click', window.music.saveSettings);

        const slider = $('rounds-slider');
        slider.addEventListener('input', () => { $('rounds-val').textContent = slider.value; });

        $('playlist-url').addEventListener('input', () => {
            window.ui.clearPlaylistFeedback();
            window.ui.markSelectedPreset();   // typing may match (or leave) a tile
        });

        $('playlist-presets').addEventListener('click', e => {
            const tile = e.target.closest('[data-preset-url]');
            if (tile) window.music.selectPreset(tile.dataset.presetUrl);
        });
    }

    /** The license texts are only fetched once somebody opens an entry. */
    async function loadLicense(entry) {
        const text = entry.querySelector('.license-text');
        if (text.textContent) return;
        try {
            const res = await fetch(`/licenses/${entry.dataset.license}.txt`);
            if (!res.ok) throw new Error('HTTP ' + res.status);
            text.textContent = await res.text();
        } catch (e) {
            console.error('[about] license failed', e);
            window.ui.toast(window.i18n.t('aboutLicenseError'));
        }
    }

    function wireAboutScreen() {
        // "toggle" does not bubble, so catch it on the way down
        $('screen-about').addEventListener('toggle', e => {
            if (e.target.open) loadLicense(e.target);
        }, true);
    }

    function wireResultsScreen() {
        $('btn-results-again').addEventListener('click', () => {
            if (window.appState.resultsMode === 'music') window.music.restart();
            else                                         window.quiz.restart();
        });

        $('btn-results-back').addEventListener('click', () => {
            navigate(window.appState.resultsMode === 'music' ? 'screen-music' : 'screen-quiz');
        });
    }

    function wireKeyboard() {
        document.addEventListener('keydown', e => {
            if (e.target.closest('input, textarea, select, button, a, [contenteditable]')) return;
            if (e.ctrlKey || e.altKey || e.metaKey) return;   // Ctrl+C copies, it does not judge an answer
            window.quiz.handleKey(e);
            window.music.handleKey(e);
        });
    }

    function wireWebSocket() {
        window.wsClient.on('open', () => {
            window.ui.setConnState(true);
        });
        window.wsClient.on('close',   () => window.ui.setConnState(false));
        window.wsClient.on('message', handleServerEvent);
    }

    // Screen changes that also have to tell the server what the buttons are for
    // must go through navigate() rather than ui.showScreen().
    window.nav = { go: navigate };

    document.addEventListener('DOMContentLoaded', () => {
        wireNavigation();
        wireRegisterScreen();
        wireQuizScreen();
        wireMusicScreen();
        wireMusicSettings();
        wireAboutScreen();
        wireResultsScreen();
        wireKeyboard();
        wireWebSocket();

        window.music.wireYouTube();
        window.ui.render();
        window.wsClient.connect();
    });
})();
