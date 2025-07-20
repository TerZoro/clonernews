// clonernews.js
(() => {
    const API       = 'https://hacker-news.firebaseio.com/v0';
    const BATCH     = 15;
    const TYPE_FEED = {
        stories: 'newstories',
        jobs:    'jobstories'
    };

    let mode    = 'stories';    // 'stories' | 'jobs' | 'polls'
    let allIds  = [];
    let idx     = 0;
    let fetched = new Set();
    let loading = false;

    const sel      = document.getElementById('typeSelector');
    const banner   = document.getElementById('liveUpdate');
    const postsEl  = document.getElementById('posts');
    const sentinel = document.getElementById('sentinel');

    // Throttle helper
    function throttle(func, limit) {
        let inThrottle = false;
        return function() {
            if (!inThrottle) {
                func.apply(this, arguments);
                inThrottle = true;
                setTimeout(() => inThrottle = false, limit);
            }
        };
    }

    sel.addEventListener('change', () => {
        mode = sel.value;
        resetAndLoad();
    });

    // Fetch feed IDs, with special logic for polls
    async function fetchFeedIds() {
        try {
            if (mode !== 'polls') {
                const feed = TYPE_FEED[mode];
                const res  = await fetch(`${API}/${feed}.json`);
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const ids = await res.json();
                return Array.isArray(ids) ? ids : [];
            }
            // polls: fetch newest stories and filter for type==='poll'
            const res  = await fetch(`${API}/newstories.json`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const ids = await res.json();
            const pollIds = [];
            for (let id of ids) {
                if (pollIds.length >= BATCH) break;
                const it = await fetchItem(id);
                if (it && it.type === 'poll') {
                    pollIds.push(id);
                }
            }
            return pollIds;
        } catch (e) {
            console.error('fetchFeedIds error:', e);
            return [];
        }
    }

    // Main loader
    async function resetAndLoad() {
        try {
            postsEl.innerHTML = '<div class="loading">Loading...</div>';
            const ids = await fetchFeedIds();
            if (!ids.length) {
                postsEl.innerHTML = '<div class="error">No posts found or error loading data.</div>';
                return;
            }
            allIds = ids;
            idx    = 0;
            fetched.clear();
            postsEl.textContent = '';
            banner.style.display = 'none';
            loadBatch();
        } catch (e) {
            console.error('resetAndLoad error:', e);
            postsEl.innerHTML += '<div class="error">Error loading posts. Please try again.</div>';
        }
    }

    // Batched loading (throttled)
    const loadBatch = throttle(async () => {
        if (loading) return;
        loading = true;
        try {
            const slice = allIds.slice(idx, idx + BATCH);
            if (!slice.length) return;

            // Fetch & sort
            const postsData = await Promise.all(
                slice.map(async id => ({ id, data: await fetchItem(id) }))
            );
            postsData.sort((a, b) => (b.data?.time || 0) - (a.data?.time || 0));

            // Batch DOM insert
            const frag = document.createDocumentFragment();
            for (const { id, data } of postsData) {
                if (data && !data.deleted) {
                    frag.appendChild(renderPostElement(id, data));
                }
            }
            postsEl.appendChild(frag);
            idx += slice.length;
        } catch (e) {
            console.error('loadBatch error:', e);
        } finally {
            loading = false;
        }
    }, 1000);

    // Simple sanitizer
    function sanitizeHTML(html) {
        const whitelist = ['b','i','em','strong','a','pre','code','p','ul','ol','li','blockquote'];
        const div = document.createElement('div');
        div.innerHTML = html;
        function walk(node) {
            if (node.nodeType === 1) {
                if (!whitelist.includes(node.tagName.toLowerCase())) {
                    const frag = document.createDocumentFragment();
                    while (node.firstChild) frag.appendChild(node.firstChild);
                    node.parentNode.replaceChild(frag, node);
                } else {
                    Array.from(node.childNodes).forEach(walk);
                }
            }
        }
        Array.from(div.childNodes).forEach(walk);
        return div.innerHTML;
    }

    // Create post element
    function renderPostElement(id, data) {
        const art = document.createElement('article');
        art.className = 'post';

        const h2 = document.createElement('h2');
        const a  = document.createElement('a');
        a.href   = data.url || `https://news.ycombinator.com/item?id=${id}`;
        a.target = '_blank';
        a.rel    = 'noopener noreferrer';
        a.textContent = data.title || '(no title)';
        h2.appendChild(a);
        art.appendChild(h2);

        const meta = document.createElement('div');
        meta.className = 'meta';
        let text = `${data.score || 0} points by ${data.by || 'unknown'} • `
                 + `${new Date(data.time * 1000).toLocaleString()} • `
                 + `${data.descendants || 0} comments`;
        if (mode === 'polls') text += ` • ${data.descendants || 0} votes`;
        meta.textContent = text;
        art.appendChild(meta);

        if (data.text) {
            const txt = document.createElement('div');
            txt.className = 'text';
            txt.innerHTML = sanitizeHTML(data.text);
            art.appendChild(txt);
        }

        const commentsContainer = document.createElement('div');
        commentsContainer.id        = `comments-${id}`;
        commentsContainer.className = 'comments-container';
        art.appendChild(commentsContainer);

        // Defer comment loading to after insertion
        setTimeout(() => {
            if (data.kids) loadComments(data.kids, commentsContainer);
        }, 0);

        return art;
    }

    // Load comments in parallel
    async function loadComments(ids, container) {
        try {
            const items = await Promise.all(ids.map(fetchItem));
            const comments = items
                .filter(c => c && !c.deleted)
                .sort((a, b) => b.time - a.time);

            const frag = document.createDocumentFragment();
            for (const c of comments) {
                const el = document.createElement('div');
                el.className = 'comment';

                const m = document.createElement('div');
                m.className = 'meta';
                m.textContent = `${c.by || 'unknown'} • ${new Date(c.time * 1000).toLocaleString()}`;
                el.appendChild(m);

                const t = document.createElement('div');
                t.className = 'comment-text';
                t.innerHTML = sanitizeHTML(c.text || '');
                el.appendChild(t);

                const nested = document.createElement('div');
                nested.id       = `comments-${c.id}`;
                nested.className = 'nested-comments';
                el.appendChild(nested);

                frag.appendChild(el);
                if (c.kids) loadComments(c.kids, nested);
            }
            container.appendChild(frag);
        } catch (e) {
            console.error('loadComments error:', e);
        }
    }

    // Fetch any item
    async function fetchItem(id) {
        try {
            const res = await fetch(`${API}/item/${id}.json`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return await res.json();
        } catch (e) {
            console.error(`fetchItem(${id}) error:`, e);
            return null;
        }
    }

    // Infinite scroll
    new IntersectionObserver(entries => {
        if (entries[0].isIntersecting) loadBatch();
    }, { rootMargin: '200px' }).observe(sentinel);

    // Live-update check
    const checkForUpdates = throttle(async () => {
        try {
            const fresh = await fetchFeedIds();
            if (fresh[0] && !fetched.has(fresh[0])) {
                banner.style.display  = 'block';
                banner.textContent    = `New posts available (${fresh.length} new). Click to refresh.`;
            }
        } catch (e) {
            console.error('checkForUpdates error:', e);
        }
    }, 5000);

    banner.addEventListener('click', resetAndLoad);

    // Bootstrap: handle immediate or deferred start
    function boot() {
        resetAndLoad();
        setInterval(checkForUpdates, 5000);
    }
    if (document.readyState !== 'loading') {
        boot();
    } else {
        document.addEventListener('DOMContentLoaded', boot);
    }
})();
