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
            row.classList.remove('hero--ticaret__rate--cift');
            if (valueEl) {
                valueEl.removeAttribute('data-sig');
                valueEl.textContent = '—';
            }
            if (deltaEl) {
                deltaEl.textContent = '—';
                deltaEl.classList.remove('hero--ticaret__rate-delta--up', 'hero--ticaret__rate-delta--down');
            }
            return;
        }
        row.removeAttribute('hidden');
        row.classList.remove('hero--ticaret__rate--cift');
        if (valueEl) {
            valueEl.removeAttribute('data-sig');
            valueEl.textContent = '—';
        }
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

    function hasText(v) {
        return v != null && v !== '—' && !isEmptyValue(v);
    }

    function el(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    }

    /* Alış ve Satış ayrı satırlarda (ortalama yok). Dönüş: {cift, degisti} */
    function fillValue(valueEl, q) {
        var parts = [];
        var birim = q.birim ? ' ' + q.birim : '';
        if (q.tek) {
            if (hasText(q.deger)) parts.push({ ad: '', v: q.deger });
        } else {
            if (hasText(q.alis)) parts.push({ ad: 'Alış', v: q.alis });
            if (hasText(q.satis)) parts.push({ ad: 'Satış', v: q.satis });
        }
        var sig = parts.map(function (p) { return p.ad + ':' + p.v; }).join('|') + birim;
        var prev = valueEl.getAttribute('data-sig');
        if (prev === sig) return { cift: parts.length > 1, degisti: false };
        while (valueEl.firstChild) valueEl.removeChild(valueEl.firstChild);
        parts.forEach(function (p) {
            var line = el('span', 'hero--ticaret__rate-line');
            if (p.ad) line.appendChild(el('small', 'hero--ticaret__rate-lbl', p.ad));
            line.appendChild(document.createTextNode(p.v + birim));
            valueEl.appendChild(line);
        });
        valueEl.setAttribute('data-sig', sig);
        return { cift: parts.length > 1, degisti: prev !== null };
    }

    /* "Canlı" etiketi ve saat: tarayıcı saati değil, kaynağın verdiği güncelleme zamanı */
    function updateFreshness() {
        var stamp = document.getElementById('heroTodayStamp');
        var updated = document.getElementById('heroTodayUpdated');
        var live = document.getElementById('heroTodayCanli');
        var liveText = document.getElementById('heroTodayCanliMetin');
        var fr = heroMarket && typeof heroMarket.getFreshness === 'function' ? heroMarket.getFreshness() : null;
        var st = heroMarket && typeof heroMarket.getStatus === 'function' ? heroMarket.getStatus() : null;
        var durum = fr ? fr.durum : 'hata';
        var canli = durum === 'canli';

        if (live) live.classList.toggle('hero--ticaret__live--eski', !canli);
        if (liveText) {
            liveText.textContent = canli ? 'Canlı'
                : (durum === 'eski' ? ('Son güncelleme: ' + fr.saat)
                    : (durum === 'bilinmiyor' ? 'Saat bilgisi yok' : 'Veri yok'));
        }
        if (stamp) {
            var kaynakSaat = fr && fr.kaynakSaati ? fr.saat : null;
            stamp.textContent = kaynakSaat || '--:--';
            stamp.dateTime = kaynakSaat && st && st.dataTime ? st.dataTime : '';
        }
        if (updated) {
            if (durum === 'canli' || durum === 'eski') {
                updated.textContent = 'Kaynak güncellemesi: ' + fr.saat;
            } else if (durum === 'bilinmiyor') {
                updated.textContent = 'Kaynak saat bilgisi vermiyor (son çekim: ' + fr.saat + ')';
            } else {
                updated.textContent = 'Son güncelleme: —';
            }
        }
    }

    function applyQuotes(quotes) {
        var map = {};
        (quotes || []).forEach(function (q) { if (q && q.id) map[q.id] = q; });

        KEYS.forEach(function (id) {
            var row = document.querySelector('.hero--ticaret__rate[data-hero-quote="' + id + '"]');
            if (!row) return;
            var q = map[id];
            var valueEl = row.querySelector('[data-hero-quote-value]');
            var deltaEl = row.querySelector('[data-hero-quote-delta]');
            if (!q || (!hasText(q.alis) && !hasText(q.satis))) {
                setWaiting(row);
                return;
            }
            row.removeAttribute('hidden');
            if (valueEl) {
                var res = fillValue(valueEl, q);
                row.classList.toggle('hero--ticaret__rate--cift', res.cift);
                if (res.degisti) flashValue(valueEl);
            }
            if (deltaEl) {
                deltaEl.textContent = q.degisim || '—';
                deltaEl.classList.toggle('hero--ticaret__rate-delta--up', q.yon === 'up');
                deltaEl.classList.toggle('hero--ticaret__rate-delta--down', q.yon === 'down');
            }
        });

        updateFreshness();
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
        setInterval(updateFreshness, 30000);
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
