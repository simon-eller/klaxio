(function () {
    'use strict';

    let player        = null;
    let isReady       = false;
    let playlistIds   = [];
    let playlistUrl   = null;    // where playlistIds came from
    let pending       = null;    // { url, result } of the playlist being loaded
    let currentIndex  = 0;
    let currentId     = null;    // video id of the song that was started last
    let playing       = false;
    let progressTimer = null;
    let metaEmittedFor = null;   // video id the "meta" event already fired for

    const listeners = {
        ready:    [],
        playing:  [],
        paused:   [],
        ended:    [],
        progress: [],   // { position, duration, pct }
        meta:     [],   // { title, artist, thumb, videoId }
        error:    [],   // { code, key }
    };

    // YouTube error code -> i18n key
    const ERROR_KEYS = {
        2:   'errYtInvalid',
        5:   'errYtHtml5',
        100: 'errYtNotFound',
        101: 'errYtEmbed',
        150: 'errYtEmbed',
    };

    function emit(event, data) {
        (listeners[event] || []).forEach(fn => {
            try { fn(data); } catch (e) { console.error(`[yt] listener ${event} failed`, e); }
        });
    }

    /*
     * Connecting to YouTube
     *
     * The API script and the player behind it come from the internet. When one of
     * them does not get through, it is asked for again until the player is ready.
     */
    const RETRY_MS = 2000;        // pause after a script that failed to load
    let patienceMs = 8000;        // how long an attempt may take, grows for slow connections
    let retryTimer = null;
    let script     = null;        // API script of the current attempt
    let failed     = false;       // the current attempt is not worth waiting for any longer

    function connect() {
        clearTimeout(retryTimer);
        failed = false;

        // Whatever is left of an earlier attempt
        player = null;
        script = null;
        document.getElementById('yt-container').innerHTML = '<div id="yt-player"></div>';

        if (window.YT && window.YT.Player) createPlayer();
        else                               injectScript();

        retryTimer = setTimeout(() => {
            patienceMs = Math.min(patienceMs * 2, 30000);
            connect();
        }, patienceMs);
    }

    function injectScript() {
        // The script does nothing as long as it finds the YT object of an earlier try.
        window.YT = undefined;

        const s = script = document.createElement('script');
        s.src = 'https://www.youtube.com/iframe_api';
        s.onerror = () => {
            if (script !== s) return;   // a newer attempt is already on its way
            console.warn('[yt] API script failed to load');
            failed = true;
            clearTimeout(retryTimer);
            retryTimer = setTimeout(connect, RETRY_MS);
        };
        document.head.appendChild(s);
    }

    // Called by the API script. A late one must not replace a player that is already there.
    window.onYouTubeIframeAPIReady = () => { if (!player) createPlayer(); };

    function onReady() {
        clearTimeout(retryTimer);
        isReady = true;
        console.log('[yt] ready');
        emit('ready');
    }

    function createPlayer() {
        const created = player = new YT.Player('yt-player', {
            height: '1', width: '1',
            playerVars: {
                autoplay:       0,
                controls:       0,
                disablekb:      1,
                fs:             0,
                modestbranding: 1,
                rel:            0,
                origin:         location.origin,
            },
            events: {
                onReady:       () => { if (player === created) onReady(); },
                onStateChange: onStateChange,
                onError:       e => emit('error', { code: e.data, key: ERROR_KEYS[e.data] || 'errYtOther' }),
            },
        });
    }

    function onStateChange(e) {
        switch (e.data) {
            case YT.PlayerState.PLAYING:
                playing = true;
                tryEmitMeta();
                startProgressTimer();
                emit('playing');
                break;

            case YT.PlayerState.PAUSED:
                playing = false;
                stopProgressTimer();
                emit('paused');
                break;

            case YT.PlayerState.ENDED:
                playing = false;
                stopProgressTimer();
                emit('ended');
                break;

            case YT.PlayerState.BUFFERING:
                emit('playing');
                break;
        }
    }

    /* Metadata */
    function readMeta() {
        if (!player || typeof player.getVideoData !== 'function') return null;
        try {
            const d  = player.getVideoData();
            const id = currentId || d.video_id;
            return {
                title:   d.title  || '',
                artist:  d.author || '',
                thumb:   id ? `https://img.youtube.com/vi/${id}/mqdefault.jpg` : '',
                videoId: id,
            };
        } catch (e) {
            console.warn('[yt] readMeta failed', e);
            return null;
        }
    }

    function tryEmitMeta() {
        const meta = readMeta();
        if (!meta || !meta.videoId) return;
        if (meta.videoId === metaEmittedFor) return;
        metaEmittedFor = meta.videoId;
        emit('meta', meta);
    }

    /* Progress */
    function startProgressTimer() {
        stopProgressTimer();
        progressTimer = setInterval(() => {
            if (!player || !playing) return;
            try {
                const pos = player.getCurrentTime();
                const dur = player.getDuration();
                if (dur > 0) emit('progress', { position: pos, duration: dur, pct: pos / dur * 100 });
            } catch (e) { /* player not ready */ }
        }, 800);
    }

    function stopProgressTimer() {
        clearInterval(progressTimer);
        progressTimer = null;
    }

    /* Helpers */
    function extractPlaylistId(url) {
        try {
            const list = new URL(url.trim()).searchParams.get('list');
            if (list) return list;
        } catch (e) { /* not an absolute URL - fall through to the regex */ }
        const m = url.match(/[?&]list=([A-Za-z0-9_-]+)/);
        return m ? m[1] : null;
    }

    function shuffle(arr) {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
    }

    function waitReady(timeoutMs) {
        return new Promise((resolve, reject) => {
            if (isReady) return resolve();
            if (failed) connect();   // the host asks again, so do not sit out the timer
            const t0 = Date.now();
            const iv = setInterval(() => {
                if (isReady) { clearInterval(iv); resolve(); }
                else if (Date.now() - t0 > timeoutMs) { clearInterval(iv); failed = true; reject(new Error('errPlayerReady')); }
            }, 100);
        });
    }

    /**
     * Every video id of a playlist, read by the server because the player stops at 200.
     * "complete" is false when some of them may be missing.
     */
    async function fetchPlaylistIds(id) {
        try {
            const res = await fetch('/api/playlist-tracks?list=' + encodeURIComponent(id));
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return await res.json();
        } catch (e) {
            console.warn('[yt] playlist lookup failed', e);
            return { ids: [], complete: false };
        }
    }

    /** What the player itself knows about a playlist: 200 videos at most. */
    async function cuePlaylistIds(id) {
        player.cuePlaylist({ listType: 'playlist', list: id, index: 0 });

        // Give the player a moment to populate the playlist metadata
        await new Promise(r => setTimeout(r, 1500));
        return player.getPlaylist() || [];
    }

    async function readPlaylist(url) {
        const id = extractPlaylistId(url || '');
        if (!id) throw new Error('errPlaylistId');

        try { await waitReady(10000); }
        catch (e) { throw new Error('errPlayerReady'); }

        const all = await fetchPlaylistIds(id);
        const ids = all.complete ? all.ids : [...new Set([...all.ids, ...await cuePlaylistIds(id)])];
        if (ids.length === 0) throw new Error('errPlaylistEmpty');
        return ids;
    }

    /* Public API */
    window.ytPlayer = {
        on(event, fn) {
            if (!listeners[event]) listeners[event] = [];
            listeners[event].push(fn);
        },

        isReady()      { return isReady; },
        isPlaying()    { return playing; },
        hasPlaylist(url) { return playlistIds.length > 0 && playlistUrl === url; },
        trackCount()   { return playlistIds.length; },
        getMeta()      { return readMeta(); },

        /**
         * Load and shuffle a YouTube playlist.
         * Resolves with { count }; rejects with an Error whose message is an i18n key.
         */
        loadPlaylist(url) {
            if (pending && pending.url === url) return pending.result;

            const load = { url };
            load.result = readPlaylist(url).then(ids => {
                // Unless another playlist was asked for in the meantime
                if (pending === load) {
                    playlistIds  = shuffle(ids);
                    playlistUrl  = url;
                    currentIndex = 0;
                }
                return { count: ids.length };
            }).finally(() => { if (pending === load) pending = null; });

            pending = load;
            return load.result;
        },

        playCurrent() {
            if (!isReady || !playlistIds.length) return;
            metaEmittedFor = null;                 // allow a fresh meta event
            currentId      = playlistIds[currentIndex % playlistIds.length];
            player.loadVideoById({ videoId: currentId, startSeconds: 0 });
        },

        pause()  { if (player && playing) player.pauseVideo(); },
        resume() { if (player) player.playVideo(); },

        stop() {
            if (player) { try { player.stopVideo(); } catch (e) { /* not loaded */ } }
            stopProgressTimer();
            playing = false;
        },

        seekRelative(pct) {
            if (!isReady) return;
            try {
                const dur = player.getDuration();
                if (dur > 0) player.seekTo(pct * dur, true);
            } catch (e) { /* nothing loaded */ }
        },

        advance(delta) {
            if (!playlistIds.length) return;
            const step = delta == null ? 1 : delta;
            currentIndex = (currentIndex + step + playlistIds.length) % playlistIds.length;
        },

        reset() {
            this.stop();
            pending        = null;
            playlistIds    = [];
            playlistUrl    = null;
            currentIndex   = 0;
            metaEmittedFor = null;
        },
    };

    connect();
})();
