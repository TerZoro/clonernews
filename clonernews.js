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
        let inThrottle = false;
        return function() {
            if (!inThrottle) {
                func.apply(this, arguments);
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
            postsEl.textContent = '';
            const loadingDiv = document.createElement('div');
            loadingDiv.className = 'loading';
            loadingDiv.textContent = 'Loading...';
            postsEl.appendChild(loadingDiv);

            allIds = await fetchFeedIds();
            idx    = 0;
            fetched.clear();
            postsEl.textContent = '';
            banner.style.display = 'none';
            if (allIds.length === 0) {
                const errorDiv = document.createElement('div');
                errorDiv.className = 'error';
                errorDiv.textContent = 'No posts found or error loading data.';
                postsEl.appendChild(errorDiv);
                return;
            }
            loadBatch();
        } catch (error) {
            console.error('Error in resetAndLoad:', error);
            postsEl.textContent = '';
            const errorDiv = document.createElement('div');
            errorDiv.className = 'error';
            errorDiv.textContent = 'Error loading posts. Please try again.';
            postsEl.appendChild(errorDiv);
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

            // Fetch all post data for the batch
            const postsData = await Promise.all(slice.map(async id => {
                const data = await fetchItem(id);
                return { id, data };
            }));

            // Always sort by time (newest first)
            postsData.sort((a, b) => (b.data?.time || 0) - (a.data?.time || 0));

            // Render in sorted order
            for (const post of postsData) {
                if (post.data) {
                    await renderPost(post.id);
                }
            }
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

            // Title and link
            const h2 = document.createElement('h2');
            const a = document.createElement('a');
            a.href = data.url || `https://news.ycombinator.com/item?id=${id}`;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.textContent = data.title || '(no title)';
            h2.appendChild(a);
            art.appendChild(h2);

            // Meta info
            const meta = document.createElement('div');
            meta.className = 'meta';
            let metaText = `${data.score || 0} points by ${data.by || 'unknown'} \u2022 ${new Date(data.time * 1000).toLocaleString()} \u2022 ${data.descendants || 0} comments`;
            if (mode === 'polls') {
                metaText += ` \u2022 ${data.descendants || 0} votes`;
            }
            meta.textContent = metaText;
            art.appendChild(meta);

            // Text (if any)
            if (data.text) {
                const textDiv = document.createElement('div');
                textDiv.className = 'text';
                textDiv.innerHTML = data.text; // data.text is already sanitized HTML from HN API
                art.appendChild(textDiv);
            }

            // Comments container
            const commentsContainer = document.createElement('div');
            commentsContainer.id = `comments-${id}`;
            commentsContainer.className = 'comments-container';
            art.appendChild(commentsContainer);

            postsEl.appendChild(art);

            if (data.kids && data.kids.length > 0) {
                loadComments(data.kids, commentsContainer);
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
                // Use DOM methods for comment content
                const metaDiv = document.createElement('div');
                metaDiv.className = 'meta';
                metaDiv.textContent = `${c.by || 'unknown'} • ${new Date(c.time * 1000).toLocaleString()}`;
                el.appendChild(metaDiv);
                const textDiv = document.createElement('div');
                textDiv.className = 'comment-text';
                textDiv.innerHTML = c.text || '';
                el.appendChild(textDiv);
                const nestedDiv = document.createElement('div');
                nestedDiv.id = `comments-${c.id}`;
                nestedDiv.className = 'nested-comments';
                el.appendChild(nestedDiv);
                container.appendChild(el);
                if (c.kids && c.kids.length > 0) {
                    loadComments(c.kids, nestedDiv);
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
