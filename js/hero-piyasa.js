(function () {
    var KEYS = ['hasAltin', 'dolar', 'gumus', 'onsAltin'];
    var heroMarket = null;

    function triggerHeroSearch() {
        var input = document.getElementById('heroArama');
        if (!input) return;
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    }

    function isEmptyValue(text) {
        if (text == null) return true;
        var t = String(text).trim();
        return !t || t === '—' || t === '-' || t === '0' || t === '0,00' || t === '0.00';
    }

    function setWaiting(row) {
        var valueEl = row.querySelector('[data-hero-quote-value]');
        var deltaEl = row.querySelector('[data-hero-quote-delta]');
        var quoteId = row.getAttribute('data-hero-quote');
        if (quoteId === 'onsAltin') {
            row.setAttribute('hidden', '');
            if (valueEl) valueEl.textContent = '—';
            if (deltaEl) {
                deltaEl.textContent = '—';
                deltaEl.classList.remove('hero--ticaret__rate-delta--up', 'hero--ticaret__rate-delta--down');
            }
            return;
        }
        row.removeAttribute('hidden');
        if (valueEl) valueEl.textContent = '—';
        if (deltaEl) {
            deltaEl.textContent = '—';
            deltaEl.classList.remove('hero--ticaret__rate-delta--up', 'hero--ticaret__rate-delta--down');
        }
        row.classList.remove('hero--ticaret__rate--flash');
    }

    function flashValue(el) {
        if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        el.classList.remove('hero--ticaret__rate-value--flash');
        void el.offsetWidth;
        el.classList.add('hero--ticaret__rate-value--flash');
    }

    function applyQuotes(quotes) {
        var map = {};
        (quotes || []).forEach(function (q) { if (q && q.id) map[q.id] = q; });
        var stamp = document.getElementById('heroTodayStamp');
        var updated = document.getElementById('heroTodayUpdated');
        var now = new Date();
        var timeText = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
        var any = false;

        KEYS.forEach(function (id) {
            var row = document.querySelector('.hero--ticaret__rate[data-hero-quote="' + id + '"]');
            if (!row) return;
            var q = map[id];
            var valueEl = row.querySelector('[data-hero-quote-value]');
            var deltaEl = row.querySelector('[data-hero-quote-delta]');
            if (!q || isEmptyValue(q.deger)) {
                setWaiting(row);
                return;
            }
            any = true;
            row.removeAttribute('hidden');
            var nextVal = q.deger + (q.birim ? ' ' + q.birim : '');
            if (valueEl) {
                var prev = valueEl.textContent;
                valueEl.textContent = nextVal;
                if (prev && prev !== nextVal && prev !== '—') flashValue(valueEl);
            }
            if (deltaEl) {
                deltaEl.textContent = q.degisim || '—';
                deltaEl.classList.toggle('hero--ticaret__rate-delta--up', q.yon === 'up');
                deltaEl.classList.toggle('hero--ticaret__rate-delta--down', q.yon === 'down');
            }
        });

        if (stamp) {
            stamp.textContent = any ? timeText : '--:--';
            stamp.dateTime = any ? now.toISOString() : '';
        }
        if (updated) {
            updated.textContent = any ? ('Son güncelleme: bugün ' + timeText) : 'Son güncelleme: —';
        }
    }

    function bindMarket() {
        if (!window.MarketService || typeof MarketService.create !== 'function') {
            setTimeout(bindMarket, 200);
            return;
        }
        if (heroMarket) return;
        heroMarket = MarketService.create('live', { intervalMs: 60000 });
        heroMarket.subscribe(applyQuotes);
        heroMarket.start();
        var snap = heroMarket.getSnapshot && heroMarket.getSnapshot();
        if (snap && snap.length) applyQuotes(snap);
    }

    function bind() {
        var form = document.getElementById('heroAramaForm');
        var btn = document.getElementById('heroAramaBtn');
        if (form) {
            form.addEventListener('submit', function (e) {
                e.preventDefault();
                triggerHeroSearch();
            });
        }
        if (btn) {
            btn.addEventListener('click', function (e) {
                e.preventDefault();
                triggerHeroSearch();
            });
        }
        bindMarket();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bind);
    } else {
        bind();
    }
})();
