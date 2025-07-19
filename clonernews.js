// clonernews.js
(() => {
    const API       = 'https://hacker-news.firebaseio.com/v0';
    const BATCH     = 10;
    const TYPE_FEED = {
        stories: 'newstories',
        jobs:    'jobstories',
        // polls handled specially below
    };

    let mode       = 'stories';     // 'stories' | 'jobs' | 'polls'
    let allIds     = [];
    let idx        = 0;
    let fetched    = new Set();
    let loading    = false;
    let lastUpdate = 0;

    const sel       = document.getElementById('typeSelector');
    const banner    = document.getElementById('liveUpdate');
    const postsEl   = document.getElementById('posts');
    const sentinel  = document.getElementById('sentinel');

    // Throttling function to prevent API abuse
    function throttle(func, limit) {
        let inThrottle;
        return function() {
            const args = arguments;
            const context = this;
            if (!inThrottle) {
                func.apply(context, args);
                inThrottle = true;
                setTimeout(() => inThrottle = false, limit);
            }
        }
    }

    sel.addEventListener('change', () => {
        mode = sel.value;
        resetAndLoad();
    });

    async function fetchFeedIds() {
        try {
            if (mode !== 'polls') {
                const feed = TYPE_FEED[mode];
                const response = await fetch(`${API}/${feed}.json`);
                if (!response.ok) {
                    throw new Error(`HTTP error! status: ${response.status}`);
                }
                const ids = await response.json();
                return Array.isArray(ids) ? ids : [];
            }
            // --- polls: fetch recent updates and filter ---
            const response = await fetch(`${API}/updates.json`);
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            const upd = await response.json();
            const pollIds = [];
            for (let id of upd.items || []) {
                const it = await fetchItem(id);
                if (it && it.type === 'poll') {
                    pollIds.push(id);
                    if (pollIds.length >= BATCH) break;
                }
            }
            return pollIds;
        } catch (error) {
            console.error('Error fetching feed IDs:', error);
            return [];
        }
    }

    async function resetAndLoad() {
        try {
            postsEl.innerHTML = '<div class="loading">Loading...</div>';
            allIds = await fetchFeedIds();
            idx    = 0;
            fetched.clear();
            postsEl.innerHTML = '';
            banner.style.display = 'none';
            if (allIds.length === 0) {
                postsEl.innerHTML = '<div class="error">No posts found or error loading data.</div>';
                return;
            }
            loadBatch();
        } catch (error) {
            console.error('Error in resetAndLoad:', error);
            postsEl.innerHTML = '<div class="error">Error loading posts. Please try again.</div>';
        }
    }

    const throttledLoadBatch = throttle(async function() {
        if (loading) return;
        loading = true;

        try {
            const slice = allIds.slice(idx, idx + BATCH);
            if (slice.length === 0) {
                loading = false;
                return;
            }
            
            await Promise.all(slice.map(renderPost));
            idx += slice.length;
        } catch (error) {
            console.error('Error loading batch:', error);
        } finally {
            loading = false;
        }
    }, 1000); // Throttle to 1 request per second

    async function loadBatch() {
        await throttledLoadBatch();
    }

    async function renderPost(id) {
        if (fetched.has(id)) return;
        fetched.add(id);

        try {
            const data = await fetchItem(id);
            if (!data || data.deleted) return;

            const art = document.createElement('article');
            art.className = 'post';
            
            const title = data.title || '(no title)';
            const url = data.url || `https://news.ycombinator.com/item?id=${id}`;
            const time = new Date(data.time * 1000).toLocaleString();
            const score = data.score || 0;
            const descendants = data.descendants || 0;
            
            art.innerHTML = `
                <h2>
                    <a href="${url}" target="_blank" rel="noopener noreferrer">${title}</a>
                </h2>
                <div class="meta">
                    ${score} points by ${data.by || 'unknown'} &bull;
                    ${time} &bull;
                    ${descendants} comments
                    ${mode === 'polls' ? `&bull; ${data.descendants || 0} votes` : ''}
                </div>
                ${data.text ? `<div class="text">${data.text}</div>` : ''}
                <div id="comments-${id}" class="comments-container"></div>
            `;
            postsEl.appendChild(art);

            if (data.kids && data.kids.length > 0) {
                loadComments(data.kids, art.querySelector(`#comments-${id}`));
            }
        } catch (error) {
            console.error(`Error rendering post ${id}:`, error);
        }
    }

    async function loadComments(ids, container) {
        try {
            // Sort comments by time (newest first)
            const comments = [];
            for (let cid of ids) {
                const c = await fetchItem(cid);
                if (c && !c.deleted) {
                    comments.push(c);
                }
            }
            
            comments.sort((a, b) => b.time - a.time);
            
            for (let c of comments) {
                const el = document.createElement('div');
                el.className = 'comment';
                el.innerHTML = `
                    <div class="meta">
                        ${c.by || 'unknown'} &bull;
                        ${new Date(c.time * 1000).toLocaleString()}
                    </div>
                    <div class="comment-text">${c.text || ''}</div>
                    <div id="comments-${c.id}" class="nested-comments"></div>
                `;
                container.appendChild(el);
                if (c.kids && c.kids.length > 0) {
                    loadComments(c.kids, el.querySelector(`#comments-${c.id}`));
                }
            }
        } catch (error) {
            console.error('Error loading comments:', error);
        }
    }

    async function fetchItem(id) {
        try {
            const response = await fetch(`${API}/item/${id}.json`);
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            return await response.json();
        } catch (error) {
            console.error(`Error fetching item ${id}:`, error);
            return null;
        }
    }

    // infinite scroll
    new IntersectionObserver(e => {
        if (e[0].isIntersecting) loadBatch();
    }, { rootMargin: '200px' })
    .observe(sentinel);

    // live-update banner with throttling
    const checkForUpdates = throttle(async () => {
        try {
            const fresh = await fetchFeedIds();
            if (fresh.length > 0 && fresh[0] && !fetched.has(fresh[0])) {
                banner.style.display = 'block';
                banner.textContent = `New posts available (${fresh.length} new). Click to refresh.`;
            }
        } catch (error) {
            console.error('Error checking for updates:', error);
        }
    }, 5000); // Check every 5 seconds

    setInterval(checkForUpdates, 5000);

    banner.addEventListener('click', resetAndLoad);

    // start
    resetAndLoad();
})();
