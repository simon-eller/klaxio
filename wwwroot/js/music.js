(function () {
    'use strict';

    const send = (cmd, data) => window.wsClient.send(cmd, data);

    /* Playlist handling */
    /** Make sure the configured playlist is loaded into the YouTube player. */
    async function ensurePlaylist() {
        const url = window.appState.config.playlistUrl;
        if (!url) return false;
        if (window.ytPlayer.hasPlaylist(url)) return true;
        try {
            await window.ytPlayer.loadPlaylist(url);
        } catch (e) {
            window.ui.toast(window.i18n.t(e.message));
            return false;
        }
        return ensurePlaylist();   // the host may have picked another one while this was loading
    }

    /** Lock a button while something runs that can take a few seconds. */
    async function whileBusy(id, task) {
        const btn = document.getElementById(id);
        btn.disabled = true;
        try     { return await task(); }
        finally { btn.disabled = false; }
    }

    /**
     * Fetch the curated playlists once per page load. A failure is not fatal -
     * the settings screen then simply offers the URL field on its own.
     */
    async function loadPresets() {
        const s = window.appState;
        window.ui.renderPlaylistPresets();
        if (s.playlistCatalog) return;

        try {
            const res = await fetch('/api/playlists');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            s.playlistCatalog = await res.json();
        } catch (e) {
            console.error('[music] playlist catalogue failed', e);
            s.playlistCatalog = { categories: [] };
        }
        window.ui.renderPlaylistPresets();
        window.ui.render();
    }

    /** Clicking a tile just fills the URL field - Save still applies it. */
    function selectPreset(url) {
        const field = document.getElementById('playlist-url');
        if (!field) return;
        field.value = url;
        window.ui.clearPlaylistFeedback();
        window.ui.markSelectedPreset();
    }

    async function validatePlaylist() {
        const url = document.getElementById('playlist-url').value.trim();
        if (!url) { window.ui.showPlaylistError(window.i18n.t('errNoUrl')); return; }
        try {
            const res = await whileBusy('btn-validate', () => window.ytPlayer.loadPlaylist(url));
            window.ui.showPlaylistOk(window.i18n.t('musicLoaded', res.count));
            window.appState.savePlaylistUrl(url);
        } catch (e) {
            window.ui.showPlaylistError(window.i18n.t(e.message));
        }
    }

    /** Persist the settings form and go back to where it was opened from. */
    function saveSettings() {
        const url    = document.getElementById('playlist-url').value.trim();
        const rounds = parseInt(document.getElementById('rounds-slider').value, 10);

        if (!url) { window.ui.showPlaylistError(window.i18n.t('errNoUrl')); return; }

        window.appState.savePlaylistUrl(url);
        send('music_config', { playlistUrl: url, rounds });
        window.ui.toast(window.i18n.t('musicSaved'));
        window.nav.go(window.appState.returnScreen);
    }

    /* Host actions */
    async function startGame() {
        if (await whileBusy('btn-music-start', ensurePlaylist)) send('music_start');
    }

    function play()    { send('music_play'); }
    function skip()    { send('music_skip'); }
    function reveal()  { send('music_reveal'); }
    function correct() { send('music_correct'); }
    function wrong()   { send('music_wrong'); }
    function restart() { send('music_restart'); }
    function finish() {
        if (confirm(window.i18n.t('confirmFinish'))) send('music_finish');
    }

    /* Server events */
    function handleConfig(msg) {
        const s       = window.appState;
        const changed = s.config.playlistUrl !== msg.config.playlistUrl;

        s.config = msg.config;
        s.savePlaylistUrl(s.config.playlistUrl);

        window.ui.render();
        if (!changed) return;

        // Drop the playlist we hold, unless Validate already loaded the new one,
        // and read the new one ahead: a long playlist takes a few seconds.
        if (!window.ytPlayer.hasPlaylist(s.config.playlistUrl)) window.ytPlayer.reset();
        ensurePlaylist();
    }

    function handleState(msg) {
        const s    = window.appState;
        const prev = s.music.phase;

        s.players           = msg.players;
        s.music.phase       = msg.phase;
        s.music.round       = msg.round;
        s.music.totalRounds = msg.totalRounds;
        s.music.buzzerId    = msg.buzzerId;
        s.music.outcome     = msg.outcome === 'correct' || msg.outcome === 'wrong' ? msg.outcome : null;

        if (msg.outcome === 'start') {
            s.resetTracks();
            window.ui.setProgress(0);
            // Starting the game already opens round one, and startSong loads the
            // playlist itself - only fetch it here when no song is coming up.
            if (msg.phase !== 'playing') ensurePlaylist();
        }

        if (msg.phase === 'playing' && prev !== 'playing') startSong();
        if (msg.phase === 'buzzed'  && prev !== 'buzzed')  pauseForBuzz(msg);
        if (msg.phase === 'reveal'  && prev !== 'reveal')  revealTrack();

        // A skipped song is revealed too - it has to be read before finishRound
        // stops the player and moves on to the next entry.
        if (msg.outcome === 'skip') revealTrack(true);

        if (msg.outcome === 'correct' || msg.outcome === 'wrong' || msg.outcome === 'skip')
            finishRound(msg.outcome, msg.buzzerName);

        if (msg.phase === 'over') {
            if (prev !== 'over') s.ceremonyDue = 'music';
            window.ytPlayer.stop();
            window.ui.setWave(false);
        }

        route(msg.phase);
        window.ui.bumpScores(msg.bump, 'music');
    }

    /** Keep the visible screen in sync with the music phase. */
    function route(phase) {
        const s          = window.appState;
        const onMusicFlow = s.screen === 'screen-music' || s.screen === 'screen-results';

        if (phase === 'over' && onMusicFlow) {
            s.resultsMode = 'music';
            window.ui.showScreen('screen-results');
        } else if (phase !== 'over' && s.screen === 'screen-results' && s.resultsMode === 'music') {
            window.ui.showScreen('screen-music');
        } else {
            window.ui.render();
        }
    }

    async function startSong() {
        const s = window.appState;
        s.currentTrack  = null;
        s.trackRevealed = false;
        s.skipRevealed  = false;
        window.ui.setProgress(0);

        // A browser that just joined may not hold the playlist yet.
        if (!(await ensurePlaylist())) {
            if (!s.config.playlistUrl) window.ui.toast(window.i18n.t('errNoPlaylist'));
            return;
        }
        window.ytPlayer.playCurrent();
    }

    function pauseForBuzz(msg) {
        window.ytPlayer.pause();
        window.ui.setWave(false);
        if (msg.buzzerName) window.ui.toast(window.i18n.t('toastBuzzed', msg.buzzerName));
    }

    /** Unmask the running song and add it to the history. */
    function revealTrack(skipped) {
        const s = window.appState;

        // The meta event may not have fired yet - read it on demand.
        if (!s.currentTrack) s.currentTrack = window.ytPlayer.getMeta();
        s.trackRevealed = true;

        // A skipped song still gets its reveal card, just without an evaluation.
        if (skipped) s.skipRevealed = !!(s.currentTrack && s.currentTrack.title);

        if (s.currentTrack && !s.currentTrack.logged) {
            s.playedTracks.push({
                title:   s.currentTrack.title,
                artist:  s.currentTrack.artist,
                thumb:   s.currentTrack.thumb,
                videoId: s.currentTrack.videoId,
                skipped: !!skipped,
            });
            s.currentTrack.logged = true;
        }
    }

    /** "Title - Artist" of the current track, or null while nothing is known. */
    function trackLabel() {
        const track = window.appState.currentTrack;
        if (!track || !track.title) return null;
        return track.artist ? `${track.title} - ${track.artist}` : track.title;
    }

    function finishRound(outcome, buzzerName) {
        const skippedLabel = outcome === 'skip' ? trackLabel() : null;

        window.ytPlayer.stop();
        window.ui.setWave(false);

        if (outcome === 'correct')   window.ui.toast(window.i18n.t('toastMusicCorrect', buzzerName));
        else if (outcome === 'wrong') window.ui.toast(window.i18n.t('toastWrongOthers'));
        else if (skippedLabel)        window.ui.toast(window.i18n.t('toastMusicSkippedTrack', skippedLabel));
        else                          window.ui.toast(window.i18n.t('toastMusicSkipped'));

        window.ytPlayer.advance(1);
        window.ui.setProgress(0);
    }

    /* YouTube Player wiring */
    function wireYouTube() {
        const yt = window.ytPlayer;

        yt.on('playing', () => window.ui.setWave(true));
        yt.on('paused',  () => window.ui.setWave(false));

        // Song ran out without anybody buzzing: move on automatically.
        yt.on('ended', () => {
            window.ui.setWave(false);
            if (window.appState.music.phase === 'playing') skip();
        });

        yt.on('progress', ({ pct }) => window.ui.setProgress(pct));

        // Metadata is kept on state but stays masked until the reveal.
        yt.on('meta', meta => {
            window.appState.currentTrack = Object.assign({ logged: false }, meta);
            window.ui.render();
        });

        yt.on('error', err => {
            window.ui.showYtError(window.i18n.t(err.key));
            setTimeout(() => {
                yt.advance(1);
                if (window.appState.music.phase === 'playing') yt.playCurrent();
            }, 1500);
        });
    }

    /* Host shortcuts */
    function handleKey(e) {
        if (window.appState.screen !== 'screen-music') return;
        const phase = window.appState.music.phase;

        if (e.code === 'Space' || e.code === 'Enter') {
            e.preventDefault();
            if (phase === 'waiting')     play();
            else if (phase === 'buzzed') reveal();
            return;
        }

        const k = e.key.toLowerCase();
        if (phase === 'waiting' && k === 'a') play();
        else if (phase === 'reveal' && (k === '+' || k === '1' || k === 'c')) correct();
        else if (phase === 'reveal' && (k === '-' || k === '0' || k === 'w')) wrong();
        else if (phase === 'playing' && k === 's') skip();
        else if (phase === 'buzzed'  && k === 'r') reveal();
    }

    /** Close the reveal card of a skipped song without starting the next one. */
    function dismissSkipReveal() {
        window.appState.skipRevealed = false;
        window.ui.render();
    }

    window.music = {
        ensurePlaylist, validatePlaylist, saveSettings, startGame,
        loadPresets, selectPreset,
        play, skip, reveal, correct, wrong, restart, finish,
        dismissSkipReveal,
        handleState, handleConfig, wireYouTube, handleKey,
    };
})();
