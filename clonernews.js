(() => {
    const API = 'https://hacker-news.firebaseio.com/v0';
    const BATCH = 15;
    const TYPE_FEED = {
        stories: 'newstories',
        jobs: 'jobstories'
    };

    let mode = 'stories';
    let allIds = [];
    let idx = 0;
    let loading = false;
    let fetched = new Set();

    const sel = document.getElementById('typeSelector');
    const banner = document.getElementById('liveUpdate');
    const postsEl = document.getElementById('posts');
    const sentinel = document.getElementById('sentinel');

    // Simple cache
    const cache = new Map();
    const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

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

    // URL state management
    function updateURL() {
        const url = new URL(window.location);
        url.searchParams.set('mode', mode);
        window.history.replaceState({}, '', url);
    }

    function loadModeFromURL() {
        const url = new URL(window.location);
        const urlMode = url.searchParams.get('mode');
        if (urlMode && ['stories', 'jobs', 'polls'].includes(urlMode)) {
            mode = urlMode;
            sel.value = mode;
        }
    }

    sel.addEventListener('change', () => {
        mode = sel.value;
        updateURL();
        cache.clear();
        resetAndLoad();
    });

    // Fetch item with caching
    async function fetchItem(id) {
        const cached = cache.get(id);
        if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
            return cached.data;
        }

        try {
            const response = await fetch(`${API}/item/${id}.json`);
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            const item = await response.json();
            
            if (item) {
                cache.set(id, {
                    data: item,
                    timestamp: Date.now()
                });
            }
            return item;
        } catch (error) {
            console.error(`fetchItem(${id}) error:`, error);
            return null;
        }
    }

    // Generate ID range from maxitem (ONLY for polls)
    async function generateIdRange(count = 1000) {
        try {
            const maxItemId = await fetch(`${API}/maxitem.json`).then(res => res.json());
            
            if (!maxItemId || typeof maxItemId !== 'number') {
                console.error("Failed to fetch max item ID");
                return [];
            }

            console.log(`Max item ID: ${maxItemId}, generating ${count} IDs`);
            
            const itemIds = [];
            for (let i = 0; i < count; i++) {
                const currentId = maxItemId - i;
                if (currentId <= 0) break;
                itemIds.push(currentId);
            }
            
            return itemIds;
        } catch (error) {
            console.error('generateIdRange error:', error);
            return [];
        }
    }

    // Fetch polls using ID range approach (ONLY for polls)
    async function fetchPollsFromIdRange() {
        console.log('Fetching polls using ID range approach...');
        
        try {
            // Generate a range of recent IDs
            const allIds = await generateIdRange(1000); // Check last 1000 items
            if (allIds.length === 0) {
                console.log('No IDs generated');
                return [];
            }

            console.log(`Generated ${allIds.length} IDs, now filtering for polls...`);
            
            const pollIds = [];
            const batchSize = 20; // Process in smaller batches to avoid overwhelming API
            
            // Process IDs in batches
            for (let i = 0; i < allIds.length && pollIds.length < 50; i += batchSize) {
                const batch = allIds.slice(i, i + batchSize);
                console.log(`Processing batch ${Math.floor(i/batchSize) + 1}, IDs ${batch[0]} to ${batch[batch.length-1]}`);
                
                // Fetch all items in this batch in parallel
                const items = await Promise.all(
                    batch.map(async id => {
                        try {
                            const item = await fetchItem(id);
                            return { id, item };
                        } catch (e) {
                            return { id, item: null };
                        }
                    })
                );
                
                // Filter for polls
                const batchPolls = items
                    .filter(({ item }) => item && item.type === 'poll')
                    .map(({ id }) => id);
                
                pollIds.push(...batchPolls);
                
                if (batchPolls.length > 0) {
                    console.log(`Found ${batchPolls.length} polls in this batch: ${batchPolls}`);
                }
                
                // Add small delay between batches
                if (i + batchSize < allIds.length && pollIds.length < 50) {
                    await new Promise(resolve => setTimeout(resolve, 200));
                }
            }

            console.log(`Finished processing. Found ${pollIds.length} polls total`);
            return pollIds; // Already in newest-first order
        } catch (error) {
            console.error('fetchPollsFromIdRange error:', error);
            return [];
        }
    }

    // Fetch feed IDs
    async function fetchFeedIds() {
        console.log(`=== Fetching feed IDs for mode: ${mode} ===`);
        
        try {
            if (mode === 'polls') {
                // Use ID range approach ONLY for polls
                return await fetchPollsFromIdRange();
            } else {
                // Use regular endpoints for stories and jobs
                const feed = TYPE_FEED[mode];
                console.log(`Fetching ${feed}...`);
                const response = await fetch(`${API}/${feed}.json`);
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }
                const ids = await response.json();
                console.log(`Got ${ids?.length || 0} ${mode} IDs`);
                return Array.isArray(ids) ? ids : [];
            }
        } catch (error) {
            console.error('fetchFeedIds error:', error);
            return [];
        }
    }

    // Main reset and load function
    async function resetAndLoad() {
        console.log(`=== RESET AND LOAD: ${mode} ===`);
        
        try {
            loading = false;
            postsEl.innerHTML = '<div class="loading">Loading...</div>';
            banner.style.display = 'none';
            
            const ids = await fetchFeedIds();
            
            if (!ids || ids.length === 0) {
                console.log('No IDs found');
                postsEl.innerHTML = '<div class="error">No posts found. Please try again.</div>';
                return;
            }

            console.log(`Got ${ids.length} IDs, starting to load posts...`);
            allIds = ids;
            idx = 0;
            fetched.clear();
            postsEl.innerHTML = '';
            
            await loadBatch();
        } catch (error) {
            console.error('resetAndLoad error:', error);
            postsEl.innerHTML = '<div class="error">Error loading posts. Please try again.</div>';
        }
    }

    // Load batch of posts
    async function loadBatch() {
        if (loading) return;
        
        loading = true;
        console.log(`=== LOADING BATCH starting at index ${idx} ===`);
        
        try {
            const slice = allIds.slice(idx, idx + BATCH);
            if (slice.length === 0) {
                console.log('No more items to load');
                return;
            }

            console.log(`Loading ${slice.length} items:`, slice);

            const postsData = await Promise.all(
                slice.map(async id => {
                    try {
                        const data = await fetchItem(id);
                        return { id, data };
                    } catch (e) {
                        return { id, data: null };
                    }
                })
            );

            const validPosts = postsData.filter(({ data }) => data && !data.deleted);
            console.log(`Successfully loaded ${validPosts.length} valid posts out of ${slice.length} attempted`);

            if (validPosts.length === 0) {
                idx += slice.length;
                if (idx < allIds.length) {
                    setTimeout(() => loadBatch(), 100);
                } else if (postsEl.children.length === 0) {
                    postsEl.innerHTML = '<div class="error">No valid posts found. Please try again.</div>';
                }
                return;
            }

            // Sort by time (newest first)
            validPosts.sort((a, b) => (b.data.time || 0) - (a.data.time || 0));

            const fragment = document.createDocumentFragment();
            validPosts.forEach(({ id, data }) => {
                fetched.add(id);
                fragment.appendChild(renderPostElement(id, data));
            });
            
            postsEl.appendChild(fragment);
            idx += slice.length;
            
            console.log(`Batch complete. Rendered ${validPosts.length} posts. Next index: ${idx}`);
        } catch (error) {
            console.error('loadBatch error:', error);
            if (postsEl.children.length === 0) {
                postsEl.innerHTML = '<div class="error">Error loading posts. Please try again.</div>';
            }
        } finally {
            loading = false;
        }
    }

    const throttledLoadBatch = throttle(loadBatch, 1000);

    function sanitizeHTML(html) {
        if (!html) return '';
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

    function renderPostElement(id, data) {
        const article = document.createElement('article');
        article.className = 'post';

        const h2 = document.createElement('h2');
        const link = document.createElement('a');
        link.href = data.url || `https://news.ycombinator.com/item?id=${id}`;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = data.title || '(no title)';
        h2.appendChild(link);
        article.appendChild(h2);

        const meta = document.createElement('div');
        meta.className = 'meta';
        let metaText = `${data.score || 0} points by ${data.by || 'unknown'} • `;
        metaText += `${new Date(data.time * 1000).toLocaleString()} • `;
        metaText += `${data.descendants || 0} comments`;
        if (mode === 'polls') {
            metaText += ` • poll`;
            if (data.parts && data.parts.length > 0) {
                metaText += ` (${data.parts.length} options)`;
            }
        }
        meta.textContent = metaText;
        article.appendChild(meta);

        if (data.text) {
            const textDiv = document.createElement('div');
            textDiv.className = 'text';
            textDiv.innerHTML = sanitizeHTML(data.text);
            article.appendChild(textDiv);
        }

        const commentsContainer = document.createElement('div');
        commentsContainer.id = `comments-${id}`;
        commentsContainer.className = 'comments-container';
        article.appendChild(commentsContainer);

        setTimeout(() => {
            if (data.kids && data.kids.length > 0) {
                loadComments(data.kids, commentsContainer);
            }
        }, 0);

        return article;
    }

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
                nested.id = `comments-${c.id}`;
                nested.className = 'nested-comments';
                el.appendChild(nested);

                frag.appendChild(el);
                if (c.kids && c.kids.length > 0) {
                    loadComments(c.kids, nested);
                }
            }
            container.appendChild(frag);
        } catch (e) {
            console.error('loadComments error:', e);
        }
    }

    // Infinite scroll observer
    const observer = new IntersectionObserver(entries => {
        if (entries[0].isIntersecting && !loading) {
            console.log('Sentinel visible, loading more...');
            throttledLoadBatch();
        }
    }, { rootMargin: '200px' });
    
    observer.observe(sentinel);

    // Banner click handler
    banner.addEventListener('click', resetAndLoad);

    // Initialize
    function init() {
        console.log('=== INITIALIZING ===');
        loadModeFromURL();
        resetAndLoad();
    }

    // Start when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
