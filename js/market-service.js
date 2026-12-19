/**
 * AURIX — Kuyumcu piyasa veri katmanı (canlı kaynak: finans.truncgil.com)
 */
(function (window) {
    'use strict';

    var API_URL = 'https://finans.truncgil.com/v4/today.json';
    var FETCH_TIMEOUT_MS = 12000;
    /* Kaynak saati bu süreden eskiyse "CANLI" yerine son güncelleme saati yazılır */
    var STALE_MS = 15 * 60 * 1000;

    var TAB_INSTRUMENTS = {
        kuyumcu: [
            'aurixEsnafAlis', 'aurixEsnafSatis',
            'kapalicarsiAlis', 'kapalicarsiSatis',
            'hasAltin', 'ayar24', 'ayar22', 'ayar18', 'ayar14', 'ayar8',
            'gramAltin',
            'ceyrekAltin', 'yarimAltin', 'tamAltin', 'cumhuriyetAltini',
            'ataAltin', 'resatAltini', 'hediyelikAltin',
            'gumus'
        ],
        doviz: [
            'dolar', 'euro', 'sterlin', 'frank', 'yen', 'riyal', 'dirhem',
            'kanada', 'avustralya', 'ruble', 'manat', 'yuan'
        ],
        altin: [
            'onsAltin', 'hasAltin', 'gramAltin', 'ceyrekAltin', 'yarimAltin',
            'tamAltin', 'cumhuriyetAltini', 'ayar22', 'ayar14'
        ]
    };

    var QUOTE_ORDER = [
        'aurixEsnafAlis', 'aurixEsnafSatis',
        'kapalicarsiAlis', 'kapalicarsiSatis',
        'hasAltin', 'ayar24', 'ayar22', 'ayar18', 'ayar14', 'ayar8', 'gramAltin',
        'ceyrekAltin', 'yarimAltin', 'tamAltin', 'cumhuriyetAltini',
        'ataAltin', 'resatAltini', 'hediyelikAltin',
        'gumus', 'dolar', 'euro', 'sterlin', 'frank', 'yen', 'riyal', 'dirhem',
        'kanada', 'avustralya', 'ruble', 'manat', 'yuan', 'onsAltin'
    ];

    var ESNAF_MARJ = { alis: 4, satis: 6 };

    /* Tek değerli (yalnızca alış ya da yalnızca satış) satırlar */
    var TEK_YON = {
        kapalicarsiAlis: 'alis',
        kapalicarsiSatis: 'satis',
        aurixEsnafAlis: 'alis',
        aurixEsnafSatis: 'satis'
    };

    var INSTRUMENT_META = {
        kapalicarsiAlis: {
            etiket: 'Kapalıçarşı Alış', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'kapali'
        },
        kapalicarsiSatis: {
            etiket: 'Kapalıçarşı Satış', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'kapali'
        },
        aurixEsnafAlis: {
            etiket: 'Aurix Esnaf Alış', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'aurix', derived: true, premium: true
        },
        aurixEsnafSatis: {
            etiket: 'Aurix Esnaf Satış', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'aurix', derived: true, premium: true
        },
        hasAltin: {
            etiket: 'Has Altın', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'altin'
        },
        gramAltin: {
            etiket: 'Gram Altın', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'altin'
        },
        ayar24: {
            etiket: '24 Ayar', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'altin'
        },
        ayar22: {
            etiket: '22 Ayar', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'altin'
        },
        ayar18: {
            etiket: '18 Ayar', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'altin'
        },
        ayar14: {
            etiket: '14 Ayar', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'altin'
        },
        ayar8: {
            etiket: '8 Ayar', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'altin'
        },
        ceyrekAltin: {
            etiket: 'Çeyrek Altın', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'altin'
        },
        yarimAltin: {
            etiket: 'Yarım Altın', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'altin'
        },
        tamAltin: {
            etiket: 'Tam Altın', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'altin'
        },
        cumhuriyetAltini: {
            etiket: 'Cumhuriyet Altını', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'altin'
        },
        ataAltin: {
            etiket: 'Ata Altını', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'altin'
        },
        resatAltini: {
            etiket: 'Reşat Altını', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'altin'
        },
        hediyelikAltin: {
            etiket: 'Hediyelik Altın', birim: 'TL', decimals: 0, degisimDecimals: 0,
            thousands: true, grup: 'altin'
        },
        gumus: {
            etiket: 'Gümüş', birim: 'TL', decimals: 2, degisimDecimals: 2,
            thousands: false, grup: 'kapali'
        },
        dolar: {
            etiket: 'USD', birim: 'TL', decimals: 2, degisimDecimals: 2,
            thousands: false, grup: 'doviz'
        },
        euro: {
            etiket: 'EUR', birim: 'TL', decimals: 2, degisimDecimals: 2,
            thousands: false, grup: 'doviz'
        },
        sterlin: {
            etiket: 'GBP', birim: 'TL', decimals: 2, degisimDecimals: 2,
            thousands: false, grup: 'doviz'
        },
        frank: {
            etiket: 'CHF', birim: 'TL', decimals: 2, degisimDecimals: 2,
            thousands: false, grup: 'doviz'
        },
        yen: {
            etiket: 'JPY', birim: 'TL', decimals: 2, degisimDecimals: 2,
            thousands: false, grup: 'doviz'
        },
        riyal: {
            etiket: 'SAR', birim: 'TL', decimals: 2, degisimDecimals: 2,
            thousands: false, grup: 'doviz'
        },
        dirhem: {
            etiket: 'AED', birim: 'TL', decimals: 2, degisimDecimals: 2,
            thousands: false, grup: 'doviz'
        },
        kanada: {
            etiket: 'CAD', birim: 'TL', decimals: 2, degisimDecimals: 2,
            thousands: false, grup: 'doviz'
        },
        avustralya: {
            etiket: 'AUD', birim: 'TL', decimals: 2, degisimDecimals: 2,
            thousands: false, grup: 'doviz'
        },
        ruble: {
            etiket: 'RUB', birim: 'TL', decimals: 2, degisimDecimals: 2,
            thousands: false, grup: 'doviz'
        },
        manat: {
            etiket: 'AZN', birim: 'TL', decimals: 2, degisimDecimals: 2,
            thousands: false, grup: 'doviz'
        },
        yuan: {
            etiket: 'CNY', birim: 'TL', decimals: 2, degisimDecimals: 2,
            thousands: false, grup: 'doviz'
        },
        onsAltin: {
            etiket: 'Ons Altın', birim: '$', decimals: 0, degisimDecimals: 1,
            thousands: true, grup: 'altin'
        }
    };

    /* alis / satis: API'den gelen ayrı değerler (yoksa null). pct: API'nin yüzde değişimi. */
    function makeRaw(id, alis, satis, pct) {
        var meta = INSTRUMENT_META[id];
        return {
            id: id,
            etiket: meta.etiket,
            birim: meta.birim,
            alis: alis != null ? alis : null,
            satis: satis != null ? satis : null,
            pct: pct || 0
        };
    }

    function num(v) {
        var n = Number(v);
        return isFinite(n) ? n : null;
    }

    function mid(row) {
        if (!row || typeof row !== 'object') return null;
        var b = num(row.Buying);
        var s = num(row.Selling);
        if (b != null && s != null) return (b + s) / 2;
        if (s != null) return s;
        if (b != null) return b;
        return null;
    }

    function changeAbs(row, deger) {
        var pct = num(row && row.Change);
        if (pct == null || deger == null) return 0;
        return deger * (pct / 100);
    }

    function pair(row) {
        if (!row || typeof row !== 'object') return null;
        var b = num(row.Buying);
        var s = num(row.Selling);
        if (b == null && s == null) return null;
        return {
            alis: b != null ? b : s,
            satis: s != null ? s : b,
            hasAlis: b != null,
            hasSatis: s != null,
            change: num(row.Change) || 0
        };
    }

    /* API'deki alış/satışı olduğu gibi al (ortalama yok) */
    function fromPair(id, p) {
        if (!p) return makeRaw(id, null, null, 0);
        return makeRaw(id, p.hasAlis ? p.alis : null, p.hasSatis ? p.satis : null, p.change);
    }

    /* API'de karşılığı olmayan kalemler: dayanak fiyatın çarpanla ölçeklenmiş hali */
    function fromScaled(id, base, factor) {
        return makeRaw(id, base.alis * factor, base.satis * factor, base.change);
    }

    function buildStateFromApi(data) {
        var gra = pair(data.GRA);
        var has = pair(data.HAS);
        var yia = pair(data.YIA);
        var a18 = pair(data['18AYARALTIN']);
        var a14 = pair(data['14AYARALTIN']);
        var gumus = pair(data.GUMUS);
        var usd = pair(data.USD);
        var eur = pair(data.EUR);
        var gbp = pair(data.GBP);
        var chf = pair(data.CHF);
        var jpy = pair(data.JPY);
        var sar = pair(data.SAR);
        var aed = pair(data.AED);
        var cad = pair(data.CAD);
        var aud = pair(data.AUD);
        var rub = pair(data.RUB);
        var azn = pair(data.AZN);
        var cny = pair(data.CNY);
        var ons = pair(data.ONS);
        var ceyrek = pair(data.CEYREKALTIN);
        var yarim = pair(data.YARIMALTIN);
        var tam = pair(data.TAMALTIN);
        var cumhuriyet = pair(data.CUMHURIYETALTINI);
        var ata = pair(data.ATAALTIN);
        var resat = pair(data.RESATALTIN);

        if (!has && !gra && !usd) return null;

        var base = has || gra;
        if (!base) return null;

        var kap = gra || has;

        var state = {
            kapalicarsiAlis: makeRaw('kapalicarsiAlis', kap.alis, null, kap.change),
            kapalicarsiSatis: makeRaw('kapalicarsiSatis', null, kap.satis, kap.change),
            gumus: fromPair('gumus', gumus),
            dolar: fromPair('dolar', usd),
            euro: fromPair('euro', eur),
            sterlin: fromPair('sterlin', gbp),
            frank: fromPair('frank', chf),
            yen: fromPair('yen', jpy),
            riyal: fromPair('riyal', sar),
            dirhem: fromPair('dirhem', aed),
            kanada: fromPair('kanada', cad),
            avustralya: fromPair('avustralya', aud),
            ruble: fromPair('ruble', rub),
            manat: fromPair('manat', azn),
            yuan: fromPair('yuan', cny),
            onsAltin: fromPair('onsAltin', ons)
        };

        state.aurixEsnafAlis = makeRaw('aurixEsnafAlis', kap.alis + ESNAF_MARJ.alis, null, kap.change);
        state.aurixEsnafSatis = makeRaw('aurixEsnafSatis', null, kap.satis + ESNAF_MARJ.satis, kap.change);

        state.hasAltin = fromPair('hasAltin', base);
        state.ayar24 = fromPair('ayar24', base);

        state.ayar22 = yia ? fromPair('ayar22', yia) : fromScaled('ayar22', base, 22 / 24);
        state.ayar18 = a18 ? fromPair('ayar18', a18) : fromScaled('ayar18', base, 18 / 24);
        state.ayar14 = a14 ? fromPair('ayar14', a14) : fromScaled('ayar14', base, 14 / 24);
        state.ayar8 = fromScaled('ayar8', base, 8 / 24);

        state.gramAltin = fromPair('gramAltin', gra || base);

        function coin(id, p, factor) {
            state[id] = p ? fromPair(id, p) : fromScaled(id, base, factor);
        }

        coin('ceyrekAltin', ceyrek, 1.632);
        coin('yarimAltin', yarim, 3.264);
        coin('tamAltin', tam, 7.216);
        coin('cumhuriyetAltini', cumhuriyet, 6.696);
        coin('ataAltin', ata, 7.390);
        coin('resatAltini', resat, 7.320);
        state.hediyelikAltin = fromScaled('hediyelikAltin', base, 1.050);

        return state;
    }

    function formatTrNumber(numVal, meta) {
        meta = meta || { decimals: 2, thousands: false };
        var n = Number(numVal);
        if (!isFinite(n)) n = 0;
        if (meta.decimals === 0) {
            var intStr = String(Math.round(n));
            return meta.thousands ? intStr.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : intStr;
        }
        var fixed = n.toFixed(meta.decimals);
        var pairParts = fixed.split('.');
        var intPart = pairParts[0];
        if (meta.thousands) intPart = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
        return intPart + ',' + pairParts[1];
    }

    function formatDegisimPct(pctVal) {
        var pct = Number(pctVal) || 0;
        if (!isFinite(pct) || Math.abs(pct) < 0.005) {
            return { text: '0,00%', yon: 'flat' };
        }
        var sign = pct > 0 ? '+' : '';
        return {
            text: sign + pct.toFixed(2).replace('.', ',') + '%',
            yon: pct > 0 ? 'up' : 'down'
        };
    }

    function fmtDeger(v, meta) {
        return v == null ? '—' : formatTrNumber(v, meta);
    }

    function toDisplayQuote(raw) {
        var meta = INSTRUMENT_META[raw.id] || {};
        var deg = formatDegisimPct(raw.pct);
        var alis = fmtDeger(raw.alis, meta);
        var satis = fmtDeger(raw.satis, meta);
        return {
            id: raw.id,
            etiket: raw.etiket,
            alis: alis,
            satis: satis,
            /* eski alan: tek değer gereken yerler için (satış, yoksa alış) */
            deger: satis !== '—' ? satis : alis,
            tek: TEK_YON[raw.id] || null,
            birim: raw.birim,
            degisim: deg.text,
            yon: deg.yon,
            grup: meta.grup || 'doviz',
            premium: !!meta.premium
        };
    }

    function filterQuotesByTab(quotes, tab) {
        var ids = TAB_INSTRUMENTS[tab] || TAB_INSTRUMENTS.kuyumcu;
        var map = {};
        quotes.forEach(function (q) { map[q.id] = q; });
        return ids.map(function (id) { return map[id]; }).filter(Boolean);
    }

    function getQuotesArray(state) {
        return QUOTE_ORDER.map(function (id) {
            return toDisplayQuote(state[id]);
        });
    }

    /* ---- API güncelleme zamanı ---- */

    var ZAMAN_ANAHTARLARI = [
        'Update_Date', 'update_date', 'UpdateDate', 'updateDate', 'Updated', 'updated',
        'Last_Update', 'lastUpdate', 'Date', 'date', 'Timestamp', 'timestamp'
    ];

    function parseApiTime(v) {
        if (v == null || v === '') return null;
        var d = null;
        if (typeof v === 'number') {
            d = new Date(v < 1e12 ? v * 1000 : v);
            return isNaN(d.getTime()) ? null : d;
        }
        var s = String(v).trim();
        var m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/);
        var iso = null;
        if (m) {
            var tz = m[7];
            if (!tz) tz = '+03:00';
            else if (tz !== 'Z' && tz.length === 5) tz = tz.slice(0, 3) + ':' + tz.slice(3);
            iso = m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + (m[6] || '00') + tz;
        } else {
            m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
            if (m) {
                iso = m[3] + '-' + m[2] + '-' + m[1] + 'T' + m[4] + ':' + m[5] + ':' + (m[6] || '00') + '+03:00';
            }
        }
        if (!iso) return null;
        d = new Date(iso);
        return isNaN(d.getTime()) ? null : d;
    }

    function zamanBul(obj) {
        if (!obj || typeof obj !== 'object') return null;
        for (var i = 0; i < ZAMAN_ANAHTARLARI.length; i++) {
            var d = parseApiTime(obj[ZAMAN_ANAHTARLARI[i]]);
            if (d) return d;
        }
        return null;
    }

    /* Önce JSON'un kendi güncelleme zamanı; yoksa HAS / GRA / USD satırlarındaki en yeni zaman */
    function findApiTime(data) {
        var top = zamanBul(data);
        if (top) return top;
        var best = null;
        ['HAS', 'GRA', 'USD'].forEach(function (k) {
            var d = zamanBul(data && data[k]);
            if (d && (!best || d.getTime() > best.getTime())) best = d;
        });
        return best;
    }

    var TR_ZONE = 'Europe/Istanbul';

    function trGunAnahtari(d) {
        return new Intl.DateTimeFormat('tr-TR', {
            timeZone: TR_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
        }).format(d);
    }

    /* Bugünse "SS:DD", başka bir günse "GG.AA SS:DD" (hafta sonu piyasa kapalı) */
    function formatClock(d, withSeconds) {
        if (!d) return null;
        var opts = { timeZone: TR_ZONE, hour: '2-digit', minute: '2-digit', hour12: false };
        if (withSeconds) opts.second = '2-digit';
        var saat = new Intl.DateTimeFormat('tr-TR', opts).format(d);
        if (trGunAnahtari(d) === trGunAnahtari(new Date())) return saat;
        var gun = new Intl.DateTimeFormat('tr-TR', { timeZone: TR_ZONE, day: '2-digit', month: '2-digit' }).format(d);
        return gun + ' ' + saat;
    }

    function fetchJson(url) {
        var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var timer = null;
        var opts = { method: 'GET', cache: 'no-store' };
        if (ctrl) {
            opts.signal = ctrl.signal;
            timer = setTimeout(function () {
                try { ctrl.abort(); } catch (e) { /* ignore */ }
            }, FETCH_TIMEOUT_MS);
        }
        return fetch(url, opts).then(function (res) {
            if (timer) clearTimeout(timer);
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
        }).catch(function (err) {
            if (timer) clearTimeout(timer);
            throw err;
        });
    }

    function LiveMarketService(options) {
        options = options || {};
        this.intervalMs = options.intervalMs || 60000;
        this.listeners = [];
        this._timer = null;
        this._state = null;
        this._fetching = false;
        this._lastOk = false;
        this._lastError = null;
        this._lastUpdate = null;
        this._dataTime = null;
        this._checked = false;
    }

    LiveMarketService.prototype.subscribe = function (fn) {
        if (typeof fn === 'function') this.listeners.push(fn);
        return function () {
            this.listeners = this.listeners.filter(function (l) { return l !== fn; });
        }.bind(this);
    };

    LiveMarketService.prototype._emit = function (quotes) {
        this.listeners.forEach(function (fn) {
            try { fn(quotes); } catch (e) { console.error('[LiveMarketService]', e); }
        });
    };

    LiveMarketService.prototype._applyError = function (err) {
        this._checked = true;
        this._lastOk = false;
        this._lastError = err ? String(err.message || err) : 'fetch failed';
        this._state = null;
        this._emit([]);
    };

    LiveMarketService.prototype._applyOk = function (state, dataTime) {
        this._checked = true;
        this._lastOk = true;
        this._lastError = null;
        this._lastUpdate = new Date().toISOString();
        this._dataTime = dataTime || null;
        this._state = state;
        this._emit(getQuotesArray(state));
    };

    LiveMarketService.prototype._fetch = function () {
        var self = this;
        if (self._fetching) return;
        self._fetching = true;
        fetchJson(API_URL).then(function (data) {
            self._fetching = false;
            var state = buildStateFromApi(data || {});
            if (!state) {
                self._applyError(new Error('incomplete payload'));
                return;
            }
            self._applyOk(state, findApiTime(data));
        }).catch(function (err) {
            self._fetching = false;
            self._applyError(err);
        });
    };

    LiveMarketService.prototype.start = function () {
        this.stop();
        this._fetch();
        this._timer = setInterval(this._fetch.bind(this), this.intervalMs);
    };

    LiveMarketService.prototype.stop = function () {
        if (this._timer) {
            clearInterval(this._timer);
            this._timer = null;
        }
    };

    LiveMarketService.prototype.getSnapshot = function () {
        return this._state ? getQuotesArray(this._state) : [];
    };

    /**
     * Veri tazeliği: kaynağın verdiği güncelleme zamanına göre.
     * durum: 'canli' | 'eski' | 'bilinmiyor' (kaynak saat vermiyor) | 'hata'
     * saat: "SS:DD" (başka günse "GG.AA SS:DD")
     */
    LiveMarketService.prototype.getFreshness = function () {
        if (!this._lastOk) {
            return { durum: 'hata', canli: false, kaynakSaati: false, saat: null, saniyeli: null };
        }
        var kaynakSaati = !!this._dataTime;
        var t = this._dataTime || (this._lastUpdate ? new Date(this._lastUpdate) : null);
        var eski = kaynakSaati ? (Date.now() - t.getTime() > STALE_MS) : false;
        return {
            durum: kaynakSaati ? (eski ? 'eski' : 'canli') : 'bilinmiyor',
            canli: kaynakSaati && !eski,
            kaynakSaati: kaynakSaati,
            saat: formatClock(t, false),
            saniyeli: formatClock(t, true)
        };
    };

    LiveMarketService.prototype.getStatus = function () {
        return {
            ok: this._lastOk,
            checked: this._checked,
            lastUpdate: this._lastUpdate,
            dataTime: this._dataTime ? this._dataTime.toISOString() : null,
            detail: this._lastOk
                ? 'Canlı kaynak aktif'
                : (this._lastError ? ('Kaynak hatası: ' + this._lastError) : 'Henüz kontrol edilmedi'),
            source: API_URL
        };
    };

    function create(type, options) {
        return new LiveMarketService(options);
    }

    window.MarketService = {
        create: create,
        LiveMarketService: LiveMarketService,
        TAB_INSTRUMENTS: TAB_INSTRUMENTS,
        filterQuotesByTab: filterQuotesByTab,
        STALE_MS: STALE_MS
    };
}(window));
