(function () {
    'use strict';

    const URL_KEY = 'klaxio_lastPlaylistUrl';

    const state = {
        screen:  'screen-home',   // currently visible section
        mode:    'quiz',          // which game the buttons belong to: quiz | music
        connected: false,

        // Echo Buttons known to Windows; search: searching | found | none | unavailable
        buttons: { search: 'searching', paired: 0, connected: 0 },

        players: [],              // [{ id, name, button, active, quizScore, musicScore }]

        quiz: {
            phase:    'waiting',  // waiting | armed | buzzed | correct | wrong | over
            winnerId: null,
        },

        music: {
            phase:       'idle',  // idle | waiting | playing | buzzed | reveal | over
            round:       0,
            totalRounds: 10,
            buzzerId:    null,
            outcome:     null,    // correct | wrong while the last round is still on the board
        },

        config: { playlistUrl: '', rounds: 10 },

        // Curated playlists from playlists.json; null until fetched once
        playlistCatalog: null,

        registerOpen: false,

        // Klaxio Music track handling: metadata is kept hidden until the reveal
        currentTrack: null,       // { title, artist, thumb, videoId }
        trackRevealed: false,
        skipRevealed: false,      // showing the answer of a song nobody guessed
        playedTracks: [],         // revealed tracks of the running game
                                  // [{ title, artist, thumb, videoId, skipped }]

        resultsMode:  'quiz',        // which game the results screen is showing
        ceremonyDue:  null,          // game that just ended and whose podium nobody has seen yet
        returnScreen: 'screen-home', // where a settings screen leads back to

        /** Score of a player in the currently rendered game. */
        scoreOf(player, mode) {
            return (mode || this.mode) === 'music' ? player.musicScore : player.quizScore;
        },

        /** idle | running | over - what the door to a game on the start screen offers. */
        gameStatus(mode) {
            const phase = this[mode].phase;
            if (phase === 'over') return 'over';
            if (mode === 'music') return phase === 'idle' ? 'idle' : 'running';
            return phase !== 'waiting' || this.players.some(p => p.quizScore > 0) ? 'running' : 'idle';
        },

        activePlayers() { return this.players.filter(p => p.active); },

        findPlayer(id) { return this.players.find(p => p.id === id) || null; },

        /** True when the configured playlist lives on YouTube Music rather than plain YouTube. */
        isMusicPlaylist() {
            return (this.config.playlistUrl || '').indexOf('music.youtube.com') !== -1;
        },

        /** Deep link to a played track, on the same service the playlist came from. */
        trackUrl(videoId) {
            if (!videoId) return '';
            const host = this.isMusicPlaylist() ? 'music.youtube.com' : 'www.youtube.com';
            return `https://${host}/watch?v=${encodeURIComponent(videoId)}`;
        },

        /** Name of the configured playlist, or '' if it is not one of the curated ones. */
        playlistName() {
            const url = this.config.playlistUrl;
            for (const category of (this.playlistCatalog && this.playlistCatalog.categories) || []) {
                const entry = (category.playlists || []).find(p => p.url === url);
                if (entry) return entry.name || '';
            }
            return '';
        },

        /* Remember the last playlist so a restart does not mean retyping the URL. */
        savePlaylistUrl(url) {
            try { localStorage.setItem(URL_KEY, url || ''); } catch (e) { /* private mode */ }
        },
        loadPlaylistUrl() {
            try { return localStorage.getItem(URL_KEY) || ''; } catch (e) { return ''; }
        },

        resetTracks() {
            this.currentTrack  = null;
            this.trackRevealed = false;
            this.skipRevealed  = false;
            this.playedTracks  = [];
        },
    };

    window.appState = state;
})();
