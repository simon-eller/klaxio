(function () {
    'use strict';

    const QUIZ_PHASE_KEY = {
        waiting: 'phaseReady', armed:   'phaseArmed', buzzed: 'phaseBuzzed',
        correct: 'phaseCorrect', wrong: 'phaseWrong', over:   'phaseOver',
    };

    const MUSIC_PHASE_KEY = {
        idle:    'phaseReady',        waiting: 'phaseReady', playing: 'musicPhasePlaying',
        buzzed:  'phaseBuzzed',       reveal:  'musicPhaseReveal', over: 'phaseOver',
        correct: 'phaseCorrect',      wrong:   'phaseWrong',
    };

    // What an arch says about its player, and the icon that goes with it
    const PLAYER_STATUS = {
        ready:   ['playerReady'],
        armed:   ['playerArmed'],
        buzzed:  ['playerBuzzed'],
        waiting: ['playerWaiting'],
        point:   ['playerPoint'],
        correct: ['btnCorrect', 'check'],
        wrong:   ['btnWrong', 'close'],
    };

    function $(id) { return document.getElementById(id); }

    function escHtml(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function show(el, visible) {
        if (el) el.classList.toggle('d-none', !visible);
    }

    /* Screen routing */
    function showScreen(id) {
        const s = window.appState;
        if (!$(id)) return;
        s.screen = id;
        if (id !== 'screen-music') s.skipRevealed = false;   // do not pop up again on the way back
        if (id !== 'screen-results')               endCeremony();
        else if (s.ceremonyDue === s.resultsMode)  startCeremony();
        render();
        $(id).scrollTop = 0;
    }

    /* Connection indicator */
    function setConnState(connected) {
        window.appState.connected = connected;
        document.body.classList.toggle('is-offline', !connected);   // marks the home button during a game
        renderButtonStatus();
    }

    /** Status line of the start screen: the Echo Buttons, unless Klaxio itself is out of reach. */
    function renderButtonStatus() {
        const s       = window.appState;
        const buttons = s.buttons;
        const text    = window.i18n.t({
            searching:   'buttonsSearching',
            found:       'buttonsFound',
            none:        'buttonsNone',
            unavailable: 'buttonsUnavailable',
        }[buttons.search], buttons.connected, buttons.paired);

        const complete = buttons.search === 'found' && buttons.connected === buttons.paired;
        const partial  = buttons.search === 'searching' || buttons.connected > 0;
        $('conn-dot').classList.toggle('ok',   s.connected && complete);
        $('conn-dot').classList.toggle('busy', s.connected && !complete && partial);
        $('conn-text').textContent = s.connected ? text : window.i18n.t('connReconnecting');

        $('register-buttons').textContent = text;

        const hint = { none: 'buttonsNoneHint', unavailable: 'buttonsUnavailableHint' }[buttons.search];
        $('register-hint').textContent = hint ? window.i18n.t(hint) : '';
        show($('register-hint'), !!hint);
    }

    /* Toast */
    let toastTimer;
    function toast(msg) {
        const el = $('toast');
        if (!el) return;
        el.textContent = msg;
        el.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
    }

    /* Focus preservation */
    //Re-rendering the register list while somebody is typing a name would drop the caret, so we put it back afterwards.
    function withPreservedFocus(fn) {
        const active = document.activeElement;
        const key    = active && active.dataset ? active.dataset.renameId : null;
        const start  = key ? active.selectionStart : null;
        const end    = key ? active.selectionEnd   : null;

        fn();

        if (!key) return;
        const restored = document.querySelector(`[data-rename-id="${key}"]`);
        if (!restored) return;
        restored.focus();
        try { restored.setSelectionRange(start, end); } catch (e) { /* unsupported type */ }
    }

    /* Start screen */
    const DOOR_ACTION = { idle: 'btnPlay', running: 'btnResume', over: 'resultsTitle' };

    function renderHome() {
        const s = window.appState;
        const t = (key, ...args) => window.i18n.t(key, ...args);
        if (window.i18n.strings.appName == null) return;   // nothing received from the server yet

        const seats    = s.activePlayers().length;
        const hasList  = !!s.config.playlistUrl;
        const playlist = s.playlistName() || t('homeOwnPlaylist');

        $('door-quiz-info').textContent  = seats ? t('homePlayers', seats) : t('noPlayersTitle');
        $('door-music-info').textContent = hasList ? t('homePlaylist', playlist, s.config.rounds) : t('musicNoPlaylist');

        ['quiz', 'music'].forEach(mode => {
            $(`door-${mode}-action`).textContent = t(DOOR_ACTION[s.gameStatus(mode)]);
        });

        $('home-players-value').textContent  = seats;
        $('home-playlist-value').textContent = hasList ? playlist : '';

        // Point at whatever still has to be set up before a game can start.
        $('home-players').classList.toggle('needs-setup', seats < 2);
        $('home-playlist').classList.toggle('needs-setup', seats >= 2 && !hasList);
    }

    /* Player arches */
    // A wrong answer scores for everybody else, so their arches celebrate too.
    function playerStatus(phase, playerId, focusId) {
        const isFocus = !!focusId && playerId === focusId;
        switch (phase) {
            case 'armed':
            case 'playing': return 'armed';
            case 'buzzed':
            case 'reveal':  return isFocus ? 'buzzed'  : 'waiting';
            case 'correct': return isFocus ? 'correct' : 'waiting';
            case 'wrong':   return isFocus ? 'wrong'   : 'point';
            default:        return 'ready';
        }
    }

    /** Arches stand side by side as long as they fit, more than that share two rows. */
    function gridColumns(count, perRow) {
        return count <= perRow ? count : Math.ceil(count / 2);
    }

    function renderPlayers(containerId, mode, phase, focusId) {
        const wrap = $(containerId);
        if (!wrap) return;
        const s       = window.appState;
        const players = s.activePlayers();

        wrap.style.setProperty('--columns', gridColumns(players.length, 6));
        wrap.style.setProperty('--columns-narrow', gridColumns(players.length, 4));
        wrap.classList.toggle('is-dense', players.length > 6);

        wrap.innerHTML = players.map(p => {
            const score       = s.scoreOf(p, mode);
            const status      = playerStatus(phase, p.id, focusId);
            const [key, icon] = PLAYER_STATUS[status];
            return `
            <div class="arch player-arch is-${status}" id="${mode}-panel-${escHtml(p.id)}">
                <div class="arch-door">
                    <div class="player-score score-badge ${score > 9 ? 'is-long' : ''}" id="${mode}-score-${escHtml(p.id)}">${score}</div>
                    <div class="player-name text-truncate">${escHtml(p.name)}</div>
                    <div class="player-status">
                        ${icon ? `<span class="material-symbols-outlined" aria-hidden="true">${icon}</span>` : ''}
                        ${escHtml(window.i18n.t(key))}
                    </div>
                </div>
            </div>`;
        }).join('');
    }

    /** Replay the score bump animation for the given players. */
    function bumpScores(ids, mode) {
        (ids || []).forEach(id => {
            const el = $(`${mode}-score-${id}`);
            if (!el) return;
            el.classList.remove('bump');
            void el.offsetWidth;      // force reflow so the animation restarts
            el.classList.add('bump');
        });
    }

    /* Klaxio (classic) */
    function renderQuiz() {
        const s        = window.appState;
        const hasSeats = s.players.length > 0;

        show($('quiz-empty'), !hasSeats);
        show($('quiz-stage'), hasSeats);
        if (!hasSeats) return;

        renderPlayers('quiz-players', 'quiz', s.quiz.phase, s.quiz.winnerId);

        $('quiz-phase-label').textContent = window.i18n.t(QUIZ_PHASE_KEY[s.quiz.phase] || 'phaseReady');
    }

    /* Klaxio Music */
    /** A song round is in flight - "idle" and "over" both mean "no game on the board". */
    function musicRunning() {
        const phase = window.appState.music.phase;
        return phase !== 'idle' && phase !== 'over';
    }

    function renderMusic() {
        const s          = window.appState;
        const phase      = s.music.phase;
        const running    = musicRunning();
        const hasList    = !!s.config.playlistUrl;
        const enoughSeats = s.activePlayers().length >= 2;

        show($('music-empty-playlist'), !running && !hasList);
        show($('music-empty-players'),  !running && hasList && !enoughSeats);
        show($('music-ready'),          !running && hasList && enoughSeats);
        show($('music-stage'),          running);

        if (!running) {
            $('music-ready-hint').textContent =
                window.i18n.t('musicReadyHint', s.config.rounds, s.activePlayers().length);
            return;
        }

        // Keep the verdict on the board until the next song starts.
        const shown = phase === 'waiting' && s.music.outcome ? s.music.outcome : phase;
        renderPlayers('music-players', 'music', shown, s.music.buzzerId);

        $('music-phase-label').textContent = window.i18n.t(MUSIC_PHASE_KEY[shown] || 'phaseReady');
    }

    /* Track bar */
    function renderTrackBar() {
        const s       = window.appState;
        const visible = s.screen === 'screen-music' && musicRunning();
        show($('track-bar'), visible);
        if (!visible) return;

        $('round-badge').textContent = window.i18n.t('musicRoundBadge', s.music.round, s.music.totalRounds);

        const track = s.currentTrack;
        const dash  = '—';

        if (!track) {
            $('track-title').textContent  = dash;
            $('track-artist').textContent = dash;
        } else if (s.trackRevealed) {
            $('track-title').textContent  = track.title  || dash;
            $('track-artist').textContent = track.artist || dash;
        } else {
            // A song is running: never leak title, artist or cover art.
            $('track-title').textContent  = window.i18n.t('musicUnknown');
            $('track-artist').textContent = window.i18n.t('musicGuess');
        }

        const showCover = !!(track && s.trackRevealed && track.thumb);
        show($('track-thumb'), showCover);
        show($('track-thumb-mask'), !showCover);
        if (showCover) $('track-thumb').src = track.thumb;
    }

    function setProgress(pct) {
        const el = $('progress-fill');
        if (el) el.style.width = `${pct}%`;
    }

    function setWave(on) {
        const el = $('wave-bars');
        if (el) el.classList.toggle('show', on);
    }

    function showYtError(msg) {
        $('yt-error-text').textContent = msg;
        $('yt-error').classList.add('show');
        setTimeout(() => $('yt-error').classList.remove('show'), 6000);
    }

    /* Overlays*/
    function renderOverlays() {
        const s       = window.appState;
        const onMusic = s.screen === 'screen-music';
        const phase   = s.music.phase;
        const buzzer  = s.findPlayer(s.music.buzzerId);

        const buzzedOv = $('buzzed-overlay');
        const buzzed   = onMusic && phase === 'buzzed';
        buzzedOv.classList.toggle('show', buzzed);
        if (buzzed) {
            const name = buzzer ? buzzer.name : '—';
            $('buzzed-name').textContent = name;
            // Lets the font size follow the longest word, so that none has to be broken
            $('buzzed-name').style.setProperty('--longest', Math.max(...name.split(/[\s-]+/).map(w => w.length)) + 1);
        }

        // A skipped song is revealed on the same card, minus the evaluation buttons.
        const revealOv  = $('reveal-overlay');
        const skipShown = onMusic && phase === 'waiting' && s.skipRevealed;
        const reveal    = onMusic && (phase === 'reveal' || skipShown);
        revealOv.classList.toggle('show', reveal);
        if (reveal) {
            const track = s.currentTrack || {};
            const dash  = '—';

            show($('reveal-buzzer'),       !skipShown);
            show($('reveal-actions'),      !skipShown);
            show($('reveal-skipped'),      skipShown);
            show($('reveal-skip-actions'), skipShown);

            $('reveal-buzzer-name').textContent = buzzer ? buzzer.name : dash;
            $('reveal-artist').textContent      = track.artist || dash;

            const link = $('reveal-title');
            const url  = s.trackUrl(track.videoId);
            link.textContent = track.title || dash;
            if (url) { link.href = url; link.title = trackOpenHint(); }
            else     { link.removeAttribute('href'); link.removeAttribute('title'); }

            const img = $('reveal-thumb');
            if (track.thumb) { img.src = track.thumb; img.classList.remove('d-none'); }
            else             { img.classList.add('d-none'); }
        }
    }

    /* Players and Buttons screen */
    function renderRegister() {
        const s    = window.appState;
        const list = $('register-list');

        $('register-count').textContent =
            window.i18n.t('registerCount', s.activePlayers().length, s.players.length);

        show($('register-empty'), s.players.length === 0);

        list.innerHTML = s.players.map(p => {
            const toggleHint = escHtml(window.i18n.t(p.active ? 'registerDeactivate' : 'registerActivate'));
            const removeHint = escHtml(window.i18n.t('registerRemove'));
            return `
            <div class="register-row ${p.active ? '' : 'is-inactive'}" id="register-row-${escHtml(p.id)}">
                <span class="material-symbols-outlined register-icon" aria-hidden="true">${p.active ? 'person' : 'person_off'}</span>

                <div class="register-name">
                    <input type="text" class="form-control"
                           data-rename-id="${escHtml(p.id)}" value="${escHtml(p.name)}"
                           aria-label="${escHtml(window.i18n.t('registerName'))}">
                    <div class="register-button text-truncate">
                        ${escHtml(p.button)}${p.active ? '' : ' · ' + escHtml(window.i18n.t('statusInactive'))}
                    </div>
                </div>

                <button type="button" class="icon-btn" data-toggle-id="${escHtml(p.id)}"
                        title="${toggleHint}" aria-label="${toggleHint}">
                    <span class="material-symbols-outlined" aria-hidden="true">${p.active ? 'person_off' : 'person_add'}</span>
                </button>

                <button type="button" class="icon-btn is-danger" data-remove-id="${escHtml(p.id)}"
                        title="${removeHint}" aria-label="${removeHint}">
                    <span class="material-symbols-outlined" aria-hidden="true">delete</span>
                </button>
            </div>`;
        }).join('');
    }

    /** Briefly outline the seat that already owns a pressed button. */
    function highlightPlayer(id) {
        const row = $(`register-row-${id}`);
        if (!row) return;
        row.classList.add('highlight');
        setTimeout(() => row.classList.remove('highlight'), 1200);
    }

    /* Playlist settings */
    function fillMusicSettings() {
        const s = window.appState;
        $('playlist-url').value      = s.config.playlistUrl || s.loadPlaylistUrl();
        $('rounds-slider').value     = s.config.rounds;
        $('rounds-val').textContent  = s.config.rounds;
    }

    /**
     * The curated playlists from playlists.json, grouped by category.
     * A tile carries its playlist URL, which is what selecting one fills in.
     */
    function renderPlaylistPresets() {
        const wrap = $('playlist-presets');
        if (!wrap) return;

        const catalog = window.appState.playlistCatalog;
        if (!catalog) {
            wrap.innerHTML = `<div class="preset-note">${escHtml(window.i18n.t('musicPresetsLoading'))}</div>`;
            return;
        }

        const categories = (catalog.categories || []).filter(c => (c.playlists || []).length);
        if (!categories.length) {
            wrap.innerHTML = `<div class="preset-note">${escHtml(window.i18n.t('musicPresetsEmpty'))}</div>`;
            return;
        }

        wrap.innerHTML = categories.map(category => {
            const heading = category.name
                ? `<h2 class="preset-group-title">
                       <span class="material-symbols-outlined" aria-hidden="true">${escHtml(category.icon || 'queue_music')}</span>
                       <span>${escHtml(category.name)}</span>
                   </h2>`
                : '';
            return `<div class="preset-group">${heading}
                        <div class="preset-grid">${category.playlists.map(presetTile).join('')}</div>
                    </div>`;
        }).join('');

        markSelectedPreset();
    }

    function presetTile(entry) {
        const name = entry.name || entry.url;
        const cover = entry.thumbnail
            ? `<img src="${escHtml(entry.thumbnail)}" alt="" loading="lazy" onerror="this.remove()">`
            : '';
        return `
            <button type="button" class="preset-tile" data-preset-url="${escHtml(entry.url)}" title="${escHtml(name)}">
                <span class="preset-cover">
                    ${cover}
                    <span class="material-symbols-outlined preset-cover-icon" aria-hidden="true">music_note</span>
                    <span class="material-symbols-outlined preset-check" aria-hidden="true">check_circle</span>
                </span>
                <span class="preset-name text-truncate">${escHtml(name)}</span>
            </button>`;
    }

    /** Outline the tile whose playlist is the one currently in the URL field. */
    function markSelectedPreset() {
        const field   = $('playlist-url');
        const current = field ? field.value.trim() : '';

        document.querySelectorAll('#playlist-presets .preset-tile').forEach(tile => {
            tile.classList.toggle('selected', !!current && tile.dataset.presetUrl === current);
        });
    }

    function showPlaylistOk(text) {
        $('playlist-ok-text').textContent = text;
        show($('playlist-ok'), true);
        show($('playlist-err'), false);
    }

    function showPlaylistError(msg) {
        $('playlist-err').textContent = msg;
        show($('playlist-err'), true);
        show($('playlist-ok'), false);
    }

    function clearPlaylistFeedback() {
        show($('playlist-ok'), false);
        show($('playlist-err'), false);
    }

    /* Results */
    /** Tooltip for a track link - the playlist decides which service it opens. */
    function trackOpenHint() {
        return window.i18n.t(window.appState.isMusicPlaylist() ? 'trackOpenYtMusic' : 'trackOpenYt');
    }

    /**
     * Dense ranking (1, 1, 3, ...) over the players of one game.
     * Somebody who is sitting out only shows up if they scored before that.
     */
    function rankPlayers(mode) {
        const s      = window.appState;
        const sorted = s.players
            .filter(p => p.active || s.scoreOf(p, mode) > 0)
            .sort((a, b) => s.scoreOf(b, mode) - s.scoreOf(a, mode));

        let rank = 1;
        return sorted.map((p, i) => {
            if (i > 0 && s.scoreOf(p, mode) < s.scoreOf(sorted[i - 1], mode)) rank = i + 1;
            return { player: p, rank, score: s.scoreOf(p, mode) };
        });
    }

    function renderResults() {
        const s      = window.appState;
        const mode   = s.resultsMode;
        const ranked = rankPlayers(mode);

        renderWinnerLine(ranked);
        renderPodium(ranked);
        renderRanking(ranked);

        const tracks = mode === 'music' ? s.playedTracks : [];
        show($('results-tracks-wrap'), tracks.length > 0);
        if (tracks.length) renderTrackHistory(tracks);

        applyCeremony();
    }

    /* Award ceremony */
    // Third, second, first: every place rises with its result still hidden and opens a moment later.
    // The stage counts these steps, so a repaint in between picks up where the ceremony is.
    const CEREMONY_DONE = 7;
    const riseStage     = rank => (3 - rank) * 2 + 1;
    const openStage     = rank => riseStage(rank) + 1;

    let ceremonyStage  = CEREMONY_DONE;
    let ceremonyTimers = [];

    function startCeremony() {
        const s     = window.appState;
        const taken = new Set(rankPlayers(s.resultsMode).map(r => r.rank));

        endCeremony();
        s.ceremonyDue = null;
        ceremonyStage = 0;

        let at = 500;
        const next = (stage, pause) => {
            ceremonyTimers.push(setTimeout(() => { ceremonyStage = stage; applyCeremony(); }, at));
            at += pause;
        };

        [3, 2, 1].filter(rank => taken.has(rank)).forEach(rank => {
            next(riseStage(rank), rank === 1 ? 2400 : 900);   // the winner keeps everybody waiting
            next(openStage(rank), rank === 1 ? 1800 : 1300);
        });
        next(CEREMONY_DONE, 0);
    }

    /** Jump to the finished podium. */
    function endCeremony() {
        ceremonyTimers.forEach(clearTimeout);
        ceremonyTimers = [];
        ceremonyStage  = CEREMONY_DONE;
    }

    function applyCeremony() {
        document.querySelectorAll('.podium-arch').forEach(arch => {
            const rank = Number(arch.dataset.rank);
            arch.classList.toggle('is-down',   ceremonyStage < riseStage(rank));
            arch.classList.toggle('is-closed', ceremonyStage < openStage(rank));
        });
        $('results-winner').classList.toggle('is-pending', ceremonyStage < openStage(1));
        $('results-tracks-wrap').classList.toggle('is-pending', ceremonyStage < CEREMONY_DONE);
        $('ranking').classList.toggle('is-pending', ceremonyStage < CEREMONY_DONE);
    }

    function renderWinnerLine(ranked) {
        const el      = $('results-winner');
        const winners = ranked.filter(r => r.rank === 1);

        if (!winners.length || winners[0].score === 0) {
            el.textContent = window.i18n.t('resultsNoScore');
            return;
        }
        const names = winners.map(r => r.player.name);
        el.textContent = names.length === 1
            ? window.i18n.t('resultsWinner', names[0])
            : window.i18n.t('resultsWinners', names.join(', '));
    }

    function renderPodium(ranked) {
        const cont = $('podium');

        // Group by rank so players on equal scores share one step
        const byRank = new Map();
        ranked.forEach(r => {
            if (!byRank.has(r.rank)) byRank.set(r.rank, []);
            byRank.get(r.rank).push(r);
        });

        // Visual order: second | first | third - everybody else is listed below
        cont.innerHTML = [2, 1, 3].filter(r => byRank.has(r)).map(rank => {
            const group = byRank.get(rank);
            const names = group.map(r => `<div class="podium-name">${escHtml(r.player.name)}</div>`).join('');
            return `
                <div class="arch is-lit podium-arch rank-${rank} ${group.length > 2 ? 'is-crowded' : ''}" data-rank="${rank}">
                    <div class="arch-door">
                        <div class="podium-place">${escHtml(window.i18n.t('podiumPlace', rank))}</div>
                        <div class="podium-score ${group[0].score > 9 ? 'is-long' : ''}">${group[0].score}</div>
                        ${names}
                    </div>
                </div>`;
        }).join('');
    }

    /** Everybody who did not make it onto the podium. */
    function renderRanking(ranked) {
        const pts = window.i18n.t('rankPoints');
        $('ranking').innerHTML = ranked.filter(r => r.rank > 3).map(r => `
            <span class="ranking-entry"><b>${r.rank}.</b> ${escHtml(r.player.name)} <b>${r.score} ${escHtml(pts)}</b></span>`).join('');
    }

    function renderTrackHistory(tracks) {
        const s       = window.appState;
        const openOn  = trackOpenHint();
        const skipped = window.i18n.t('musicSkippedBadge');

        $('results-tracks').innerHTML = tracks.map((t, i) => {
            const url   = s.trackUrl(t.videoId);
            const title = escHtml(t.title || window.i18n.t('musicUnknown'));

            // The whole row is the link, so the cover art is clickable too.
            const open = url
                ? `<a class="track-row is-linked" href="${escHtml(url)}"
                      target="_blank" rel="noopener noreferrer" title="${escHtml(openOn)}">`
                : `<div class="track-row">`;

            return `${open}
                <span class="track-number">${i + 1}</span>
                ${t.thumb ? `<img src="${escHtml(t.thumb)}" alt="" onerror="this.remove()">` : ''}
                <span class="track-text">
                    <span class="track-link track-name">${title}</span>
                    <span class="track-meta">
                        <span class="track-artist text-truncate">${escHtml(t.artist)}</span>
                        ${t.skipped ? `<span class="track-skipped">${escHtml(skipped)}</span>` : ''}
                    </span>
                </span>
            ${url ? '</a>' : '</div>'}`;
        }).join('');
    }

    /* Chrome: home button and action bar */
    function renderFooter() {
        const s       = window.appState;
        const onQuiz  = s.screen === 'screen-quiz'  && s.players.length > 0;
        const onMusic = s.screen === 'screen-music' && musicRunning();

        const visible = {
            'footer-home':     s.screen === 'screen-home',
            'footer-quiz':     onQuiz,
            'footer-music':    onMusic,
            'footer-register': s.screen === 'screen-register',
            'footer-playlist': s.screen === 'screen-music-settings',
            'footer-about':    s.screen === 'screen-about',
            'footer-results':  s.screen === 'screen-results',
        };
        Object.keys(visible).forEach(id => show($(id), visible[id]));
        show($('app-footer'), Object.values(visible).some(Boolean));
        show($('btn-home'), s.screen !== 'screen-home');

        if (onQuiz) {
            const phase   = s.quiz.phase;
            const hasSeat = s.activePlayers().length > 0;
            $('btn-arm').disabled     = !hasSeat || ['armed', 'buzzed', 'over'].includes(phase);
            $('btn-correct').disabled = phase !== 'buzzed';
            $('btn-wrong').disabled   = phase !== 'buzzed';
            $('btn-reset').disabled   = ['waiting', 'armed', 'over'].includes(phase);
            $('btn-finish').disabled  = phase === 'over';
        }

        if (onMusic) {
            const phase = s.music.phase;
            $('btn-play').disabled         = phase !== 'waiting';
            $('btn-skip').disabled         = phase !== 'playing';
            $('btn-music-finish').disabled = phase === 'over';
        }
    }

    function renderScreens() {
        const s = window.appState;
        document.querySelectorAll('.screen').forEach(sec => {
            sec.classList.toggle('active', sec.id === s.screen);
        });
    }

    /* Full repaint */
    function render() {
        withPreservedFocus(() => {
            const s = window.appState;
            renderScreens();
            renderTrackBar();
            renderFooter();

            switch (s.screen) {
                case 'screen-home':     renderHome();     break;
                case 'screen-quiz':     renderQuiz();     break;
                case 'screen-music':    renderMusic();    break;
                case 'screen-register': renderRegister(); break;
                case 'screen-results':  renderResults();  break;
            }

            renderOverlays();
        });
    }

    // These texts are filled in here and not by data-i18n, so a language switch has to repeat it.
    window.i18n.onChange(() => {
        renderButtonStatus();
        renderPlaylistPresets();
    });

    window.ui = {
        render,
        showScreen,
        setConnState,
        renderButtonStatus,
        toast,
        bumpScores,
        highlightPlayer,
        fillMusicSettings,
        renderPlaylistPresets,
        markSelectedPreset,
        showPlaylistOk,
        showPlaylistError,
        clearPlaylistFeedback,
        setProgress,
        setWave,
        showYtError,
        escHtml,
    };
})();
