/**
 * Aurix Beta v0.1 — Uygulama çekirdeği
 * StorageAdapter: localStorage (demo) → v1.0'da SupabaseAdapter ile değiştirilecek
 */
(function () {
    'use strict';

    var STORAGE_KEY = 'aurix_beta_v03_firms';
    // Admin: yalnızca profiles.role = 'admin' (AuthService.isAdmin).
    var ADMIN_PANEL_ENABLED = true;
    /** Tanıtım videosu sunum modu — yalnızca ?demoVideo=1 */
    var demoVideoMode = false;

    var esc = AurixUtils.escapeHtml;
    var safeUrl = AurixUtils.safeUrl;
    var safeImageUrl = AurixUtils.safeImageUrl;
    var safeCss = AurixUtils.safeCssClass;

    var state = {
        firmalar: [],
        isTalepleri: [],
        malzemeler: [],
        kullanicilar: [],
        aktifSayfa: 'ana-sayfa',
        piyasaTab: 'kuyumcu',
        adminArama: '',
        adminSilBekleyenId: null,
        filtre: { arama: '', grupId: '', kategoriId: '', sehir: '' },
        vitrin: { sayfa: 1, boyut: 9, siralama: 'yeni' },
        malzeme: { arama: '', kategoriId: '' },
        liveIstatistik: null,
        istatistikYukleniyor: true,
        liveFirmalar: [],
        firmalarHata: null,
        firmalarYukleniyor: true,
        liveIsTalepleri: [],
        isTalepleriHata: null,
        isTalepleriYukleniyor: true,
        isTalebiFiltre: { kategori: '', sehir: '', aciliyet: '' },
        adminBekleyenFirmalar: [],
        adminBekleyenHata: null,
        adminLokalRedler: {}
    };

    function cloneJson(obj) {
        return JSON.parse(JSON.stringify(obj));
    }

    /** İş/malzeme moderasyonu oturum içi; admin yetkisi localStorage'a yazılmaz.
     *  Ana sayfa açık iş talepleri örnek veriden gelmez — yalnızca Supabase. */
    function initModerationQueues() {
        var demo = AURIX_DATA.ADMIN_PANEL_DEMO || {};
        state.isTalepleri = [];
        (demo.bekleyenIsTalepleri || []).forEach(function (t) {
            var c = cloneJson(t);
            c.moderasyon = c.moderasyon || 'beklemede';
            state.isTalepleri.push(c);
        });

        /* Public malzeme vitrini örnek ürün göstermez — gerçek kaynak bağlanana kadar boş. */
        state.malzemeler = [];

        state.kullanicilar = cloneJson(demo.kullanicilar || []);
    }

    /** Ana sayfa: yalnızca Supabase durum=Acik kayıtları (örnek veri yok). */
    function onayliIsTalepleri() {
        return Array.isArray(state.liveIsTalepleri) ? state.liveIsTalepleri : [];
    }

    function onayliMalzemeler() {
        return state.malzemeler.filter(function (u) { return u.moderasyon === 'onaylandi'; });
    }

    function initDemoVideoMode() {
        var params = new URLSearchParams(window.location.search);
        demoVideoMode = params.get('demoVideo') === '1';
        if (!demoVideoMode) return;

        document.documentElement.classList.add('demo-video');
        if (document.body) document.body.classList.add('demo-video');

        var footerNot = document.querySelector('.footer__not');
        if (footerNot) footerNot.textContent = '© 2026 AURIX · Kuyumculuk İş Ağı';
    }

    function applyDemoVideoUi() {
        if (!demoVideoMode) return;
        document.documentElement.classList.add('demo-video');
        if (document.body) document.body.classList.add('demo-video');

        document.querySelectorAll('.panel-beta-bar, .admin-demo-info, .admin-demo-bar, .admin-demo-not').forEach(function (el) {
            el.hidden = true;
        });
    }

    function isDemoVideoMode() {
        return demoVideoMode;
    }

    function isAdminSession() {
        if (window.AuthService && typeof AuthService.isAdmin === 'function' && AuthService.isAdmin()) {
            return true;
        }
        return false;
    }

    /** Admin menü / sayfa DOM — yalnızca admin’e görünür. */
    function adminOnlyDomGuncelle(adminMi) {
        document.querySelectorAll('[data-admin-only]').forEach(function (el) {
            el.hidden = !adminMi;
            if (adminMi) el.removeAttribute('aria-hidden');
            else el.setAttribute('aria-hidden', 'true');
        });
    }

    /**
     * Admin erişimini oturum + is_admin RPC ile doğrular.
     * @returns {Promise<'ok'|'login'|'forbidden'>}
     */
    function adminErisimDogrula() {
        var ready = (window.AuthService && typeof AuthService.isReady === 'function')
            ? AuthService.isReady()
            : Promise.resolve(null);
        return ready.then(function () {
            var user = window.AuthService ? AuthService.getCurrentUser() : null;
            if (!user || !user.id) return 'login';
            if (typeof AuthService.verifyAdmin === 'function') {
                return AuthService.verifyAdmin().then(function (ok) {
                    return ok ? 'ok' : 'forbidden';
                });
            }
            return isAdminSession() ? 'ok' : 'forbidden';
        }).catch(function () {
            return 'forbidden';
        });
    }

    function adminErisimEngelle(sonuc) {
        if (window.AurixAdmin && typeof AurixAdmin.panelKapat === 'function') {
            AurixAdmin.panelKapat();
        }
        renderAdminUI();
        if (sonuc === 'login') {
            toast('Admin paneline erişmek için giriş yapın.', 'error');
            uyelikModalAc('giris');
            return;
        }
        toast('Bu alana erişim yetkiniz bulunmuyor.', 'error');
        if (state.aktifSayfa === 'admin') {
            state.aktifSayfa = 'ana-sayfa';
            document.querySelectorAll('[data-sayfa]').forEach(function (s) {
                s.classList.toggle('sayfa--aktif', s.getAttribute('data-sayfa') === 'ana-sayfa');
            });
        }
    }

    function adminRouteIsteniyorMu() {
        try {
            var path = String(window.location.pathname || '').replace(/\/+$/, '');
            if (/\/admin$/i.test(path)) return true;
            var hash = String(window.location.hash || '').replace(/^#/, '').split('?')[0];
            if (hash === 'admin') return true;
        } catch (e) { /* ignore */ }
        return false;
    }

    /** Açık firma profili deep-link: ?firma=ID | #firma/ID | #firma=ID */
    function parseFirmaRouteId() {
        try {
            var params = new URLSearchParams(window.location.search || '');
            var q = params.get('firma') || params.get('firmaId') || params.get('firma_id');
            if (q && String(q).trim()) return String(q).trim();
            var hash = String(window.location.hash || '').replace(/^#/, '');
            var m = hash.match(/^firma\/([^/?&#]+)/i) || hash.match(/^firma=([^&]+)/i);
            if (m && m[1]) return decodeURIComponent(m[1]);
        } catch (e) { /* ignore */ }
        return null;
    }

    function demoDegerlendirmeRouteIsteniyorMu() {
        try {
            return new URLSearchParams(window.location.search || '').get('demoDegerlendirme') === '1';
        } catch (e) {
            return false;
        }
    }

    function firmaProfilRouteIsteniyorMu() {
        return !!(parseFirmaRouteId() || demoDegerlendirmeRouteIsteniyorMu());
    }

    function demoFirmaKaydi() {
        return {
            id: 'demo-firma',
            supabaseId: 'demo-firma',
            ad: 'Örnek Atölye',
            kategoriId: 'dokum',
            hizmetKategoriler: ['dokum'],
            sehir: 'İstanbul',
            ilce: 'Kapalıçarşı',
            firmaTuru: 'Atölye',
            yetkiliAd: 'Örnek',
            kurulusYili: 2014,
            yayinDurumu: 'yayinda',
            tel: '',
            email: '',
            aciklama: 'Demo profil — değerlendirme arayüzünü incelemek için örnek kayıttır. Gerçek bir işlem geçmişi değildir.',
            logo: '',
            gorsel: '',
            galeri: [],
            calismaGorselleri: [],
            premium: false,
            sponsor: false,
            durum: 'onaylandi',
            dogrulanmis: true,
            guven_dogrulama_durumu: 'dogrulandi',
            guvenDogrulamaDurumu: 'dogrulandi',
            dogrulama: { guven: true },
            gizliIletisim: true,
            kaynak: 'demo',
            _demoProfil: true
        };
    }

    function firmaBulByRouteId(raw) {
        var id = String(raw == null ? '' : raw).trim();
        if (!id) return null;
        if (id === 'demo' || id === 'demo-firma') return demoFirmaKaydi();
        var list = onayliFirmalar().slice();
        if (isAdminSession() && Array.isArray(state.firmalar)) {
            state.firmalar.forEach(function (f) {
                if (!list.some(function (x) { return String(x.id) === String(f.id); })) list.push(f);
            });
        }
        var i;
        for (i = 0; i < list.length; i++) {
            var f = list[i];
            if (String(f.id) === id) return f;
            if (f.supabaseId != null && String(f.supabaseId) === id) return f;
            if (String(f.id) === 'sb-f-' + id) return f;
        }
        return null;
    }

    function syncFirmaUrl(firmaKey, opts) {
        opts = opts || {};
        try {
            var url = new URL(window.location.href);
            if (firmaKey) url.searchParams.set('firma', String(firmaKey));
            else url.searchParams.delete('firma');
            /* Hash sayfa route’unu koru; #firma/... ise temizle, diğer hash kalsın */
            var hash = String(url.hash || '').replace(/^#/, '');
            if (/^firma([/=]|$)/i.test(hash)) url.hash = '';
            var temiz = url.pathname + (url.search || '') + (url.hash || '');
            if (opts.replace !== false) window.history.replaceState({}, '', temiz);
            else window.history.pushState({}, '', temiz);
        } catch (e) { /* ignore */ }
    }

    function deepLinkFirmaProfilIsle() {
        if (!firmaProfilRouteIsteniyorMu()) return false;
        /* Firma profili isteniyorsa admin paneline otomatik düşme */
        if (window.AurixAdmin && typeof AurixAdmin.panelKapat === 'function') {
            AurixAdmin.panelKapat();
        }
        if (state.aktifSayfa === 'admin') {
            sayfaGoster('ana-sayfa');
        }

        var routeId = parseFirmaRouteId();
        var demoFlag = demoDegerlendirmeRouteIsteniyorMu();
        var firma = routeId ? firmaBulByRouteId(routeId) : null;

        if (!firma && demoFlag) {
            var liste = onayliFirmalar();
            firma = liste.length ? liste[0] : demoFirmaKaydi();
        }
        if (!firma && routeId) {
            toast('Firma profili bulunamadı.', 'error');
            return false;
        }
        if (!firma) return false;

        var urlKey = firma.supabaseId != null ? String(firma.supabaseId) : String(firma.id);
        syncFirmaUrl(urlKey, { replace: true });
        detayModalAc(firma.id);
        return true;
    }

    var marketService = null;
    var marketQuotes = [];

    /* Şifre sıfırlama bağlantısıyla gelindi: yeni şifre belirlenene kadar kullanıcı giriş yapmış sayılmaz */
    var sifreYenilemeBekliyor = false;

    function sifreYenilemeDevamMi() {
        if (sifreYenilemeBekliyor) return true;
        return !!(window.AuthService && typeof AuthService.peekAuthIntent === 'function' &&
            AuthService.peekAuthIntent() === 'recovery');
    }

    // ================================================================
    // STORAGE ADAPTER (Supabase'e geçişte sadece bu katman değişir)
    // ================================================================

    function firmaGorselTemizle(firma) {
        if (!firma) return firma;
        var temiz = Object.assign({}, firma);
        if (temiz.gorsel) {
            var g = safeImageUrl(temiz.gorsel, '');
            if (!g) delete temiz.gorsel;
            else temiz.gorsel = g;
        }
        if (temiz.logo) {
            var l = safeImageUrl(temiz.logo, '');
            if (!l) delete temiz.logo;
            else temiz.logo = l;
        }
        return temiz;
    }

    /** Ana sayfa / firmalar: örnek listeden beslenmez — yalnızca Supabase canlı kayıtları.
     *  state.firmalar admin demo / localStorage için kalır. */
    var StorageAdapter = {
        load: function () {
            try {
                var raw = localStorage.getItem(STORAGE_KEY);
                if (raw) return JSON.parse(raw);
            } catch (e) { /* demo mod */ }
            return null;
        },
        save: function (firmalar) {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(firmalar));
        },
        reset: function () {
            localStorage.removeItem(STORAGE_KEY);
            localStorage.removeItem('aurix_beta_v02_firms');
            localStorage.removeItem('aurix_beta_v01_firms');
        },
        init: function () {
            /* Public vitrin yalnızca Supabase. Eski örnek firma localStorage kalıntısını temizle. */
            this.reset();
            state.firmalar = [];
        }
    };

    // ================================================================
    // YARDIMCILAR
    // ================================================================

    function $(id) { return document.getElementById(id); }

    /* Ekranda görünen kategori: yeni sadeleştirilmiş liste önce, yoksa eski liste */
    function kategoriBul(id) {
        var yeni = (AURIX_DATA.FIRMA_KAYIT_KATEGORILERI || []).find(function (k) { return k.id === id; });
        if (yeni) return yeni;
        return AURIX_DATA.KATEGORILER.find(function (k) { return k.id === id; }) || { ad: id, ikon: '🏢' };
    }

    /* Veritabanına yazılan kategori adı: eski değerlerle uyum için eski listedeki ad */
    function kategoriKayitAd(id) {
        var eski = AURIX_DATA.KATEGORILER.find(function (k) { return k.id === id; });
        return eski && eski.ad ? eski.ad : id;
    }

    function yeniId() {
        return 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    }

    function telTemizle(tel) {
        return String(tel || '').replace(/\D/g, '');
    }

    /** Kullanıcı girişini 10 haneli TR cep (5XXXXXXXXX) hâline getirir */
    function normalizeTrCepDigits(ham) {
        var d = telTemizle(ham);
        if (d.indexOf('90') === 0 && d.length >= 12) d = d.slice(2);
        if (d.charAt(0) === '0') d = d.slice(1);
        if (d.indexOf('90') === 0 && d.length >= 12) d = d.slice(2);
        if (d.length > 10) d = d.slice(-10);
        return d.slice(0, 10);
    }

    function formatTrCepDisplay(digits) {
        var d = String(digits || '').replace(/\D/g, '').slice(0, 10);
        if (d.length <= 3) return d;
        if (d.length <= 6) return d.slice(0, 3) + ' ' + d.slice(3);
        if (d.length <= 8) return d.slice(0, 3) + ' ' + d.slice(3, 6) + ' ' + d.slice(6);
        return d.slice(0, 3) + ' ' + d.slice(3, 6) + ' ' + d.slice(6, 8) + ' ' + d.slice(8, 10);
    }

    function isValidTrCep(digits) {
        return /^5[0-9]{9}$/.test(String(digits || ''));
    }

    function toE164TrCep(digits) {
        return isValidTrCep(digits) ? ('+90' + digits) : '';
    }

    var TEL_HATA_MESAJ = 'Geçerli bir cep telefonu numarası girin. Örnek: 5XX XXX XX XX';
    var EMAIL_DOGRULAMA_MESAJ =
        'E-posta adresinize doğrulama bağlantısı gönderildi. E-postanızı doğruladıktan sonra giriş yapın.';
    var PENDING_FIRMA_KEY = 'pendingFirmaBasvurusu';
    var kayitBekleyenEmail = '';
    var pendingFirmaPromise = null;

    function authBtnYukle(btn, yukleniyor) {
        if (!btn) return;
        if (yukleniyor) {
            if (!btn.dataset.authLabel) {
                btn.dataset.authLabel = (btn.textContent || '').replace(/\s+/g, ' ').trim();
            }
            var loadingText = btn.getAttribute('data-auth-loading') || 'İşlem yapılıyor...';
            btn.disabled = true;
            btn.classList.add('is-loading');
            btn.setAttribute('aria-busy', 'true');
            btn.innerHTML =
                '<span class="auth-btn-spinner" aria-hidden="true"></span>' +
                '<span class="auth-btn-metin">' + esc(loadingText) + '</span>';
            return;
        }
        btn.disabled = false;
        btn.classList.remove('is-loading');
        btn.removeAttribute('aria-busy');
        btn.textContent = btn.dataset.authLabel || 'Gönder';
    }

    function authKullaniciMesaji(raw, fallback) {
        var fb = fallback || 'İşlem başarısız. Lütfen tekrar deneyin.';
        var msg = String(raw || '').trim();
        if (!msg) return fb;
        if (window.AuthService && typeof AuthService.turkceAuthHata === 'function' &&
            typeof raw === 'object' && raw !== null) {
            msg = String(AuthService.turkceAuthHata(raw) || '').trim() || msg;
        }
        if (/stack|exception|undefined|null is not|TypeError|ReferenceError|JWT|PGRST|postgres|supabase|ECONN|fetch failed|networkerror|rpc\b|column|schema cache|violates|permission denied/i.test(msg)) {
            return fb;
        }
        if (/^[A-Z_]{3,}$/i.test(msg)) return fb;
        if (msg.length > 160) return fb;
        if (/[A-Za-z]{4,}/.test(msg) && !/[çğıöşüÇĞİÖŞÜ]/.test(msg) &&
            /error|invalid|failed|token|password|email|user|request|limit/i.test(msg)) {
            return fb;
        }
        return msg;
    }

    function authAlanHataEl(input) {
        if (!input) return null;
        var grup = input.closest('.form-grup');
        if (!grup) return null;
        var el = grup.querySelector('.auth-alan-hata');
        if (!el) {
            el = document.createElement('p');
            el.className = 'auth-alan-hata';
            el.setAttribute('role', 'alert');
            el.hidden = true;
            var anchor = grup.querySelector('.email-domain-chips') ||
                grup.querySelector('.sifre-kurallar') ||
                input;
            if (anchor && anchor.parentNode === grup) {
                if (anchor.nextSibling) grup.insertBefore(el, anchor.nextSibling);
                else grup.appendChild(el);
            } else {
                grup.appendChild(el);
            }
        }
        return el;
    }

    function authFormBannerEl(form) {
        if (!form) return null;
        var el = form.querySelector('.auth-form-hata');
        if (!el) {
            el = document.createElement('p');
            el.className = 'auth-form-hata';
            el.setAttribute('role', 'alert');
            el.hidden = true;
            var btn = form.querySelector('[type="submit"]');
            if (btn) form.insertBefore(el, btn);
            else form.appendChild(el);
        }
        return el;
    }

    function authFormHataTemizle(form) {
        if (!form) return;
        Array.prototype.forEach.call(form.querySelectorAll('.auth-alan-hata, .auth-form-hata'), function (el) {
            el.hidden = true;
            el.textContent = '';
        });
        Array.prototype.forEach.call(form.querySelectorAll('.form-input--hata, .form-select--hata'), function (el) {
            el.classList.remove('form-input--hata', 'form-select--hata');
            el.removeAttribute('aria-invalid');
        });
    }

    function authAlanHata(inputOrId, mesaj) {
        var input = typeof inputOrId === 'string' ? $(inputOrId) : inputOrId;
        if (!input) return;
        var el = authAlanHataEl(input);
        var text = authKullaniciMesaji(mesaj, 'Bu alanı kontrol edin.');
        input.classList.add('form-input--hata');
        input.setAttribute('aria-invalid', 'true');
        if (el) {
            el.textContent = text;
            el.hidden = false;
        }
    }

    function authFormHata(form, mesaj) {
        var el = authFormBannerEl(form);
        var text = authKullaniciMesaji(mesaj, 'İşlem başarısız. Lütfen tekrar deneyin.');
        if (el) {
            el.textContent = text;
            el.hidden = false;
        }
    }

    function authHataYerlestir(ctx, mesaj) {
        var form = ctx && ctx.form;
        var text = authKullaniciMesaji(mesaj, 'İşlem başarısız. Lütfen tekrar deneyin.');
        if (form) authFormHataTemizle(form);
        var lower = text.toLocaleLowerCase('tr-TR');
        if (/ad soyad|en az 2 karakter/.test(lower) && ctx.adId) {
            authAlanHata(ctx.adId, text);
            return;
        }
        if (/eşleşmiyor|tekrar/.test(lower) && ctx.sifreTekrarId) {
            authAlanHata(ctx.sifreTekrarId, text);
            return;
        }
        if (/e-posta veya şifre/.test(lower)) {
            if (ctx.emailId) authAlanHata(ctx.emailId, text);
            if (ctx.sifreId) {
                var sifreInput = $(ctx.sifreId);
                if (sifreInput) {
                    sifreInput.classList.add('form-input--hata');
                    sifreInput.setAttribute('aria-invalid', 'true');
                }
            }
            if (form) authFormHata(form, text);
            return;
        }
        if (/e-posta|email/.test(lower) && ctx.emailId && !/şifre kurall|büyük harf|küçük harf|rakam/.test(lower)) {
            authAlanHata(ctx.emailId, text);
            return;
        }
        if (/şifre/.test(lower) && ctx.sifreId) {
            authAlanHata(ctx.sifreId, text);
            return;
        }
        if (form) authFormHata(form, text);
    }

    function authFormBusyMi(form, btn) {
        if (btn && (btn.disabled || btn.classList.contains('is-loading'))) return true;
        return !!(form && form.dataset.authSubmitting === '1');
    }

    function authFormBusyAyarla(form, on) {
        if (!form) return;
        if (on) form.dataset.authSubmitting = '1';
        else delete form.dataset.authSubmitting;
    }

    function authFormHataBagBag(form) {
        if (!form || form.dataset.authHataBound === '1') return;
        form.dataset.authHataBound = '1';
        form.addEventListener('input', function (e) {
            var t = e.target;
            if (!t || !t.classList || !t.classList.contains('form-input')) return;
            t.classList.remove('form-input--hata');
            t.removeAttribute('aria-invalid');
            var grup = t.closest('.form-grup');
            var hata = grup && grup.querySelector('.auth-alan-hata');
            if (hata) {
                hata.hidden = true;
                hata.textContent = '';
            }
            var banner = form.querySelector('.auth-form-hata');
            if (banner && !banner.hidden) {
                banner.hidden = true;
                banner.textContent = '';
            }
        });
    }

    function authBasariGoster(panelId, opts) {
        opts = opts || {};
        var panel = $(panelId);
        if (!panel) return;
        var baslik = panel.querySelector('.auth-basari__baslik');
        var metin = panel.querySelector('.auth-basari__metin');
        if (baslik && opts.baslik) baslik.textContent = opts.baslik;
        if (metin && opts.metin) metin.textContent = opts.metin;
        panel.hidden = false;
    }

    function sifreKurallarGuncelle(listeEl, password) {
        if (!listeEl) return false;
        var kurallar = (window.AuthService && typeof AuthService.sifreKurallari === 'function')
            ? AuthService.sifreKurallari(password)
            : { minLen: false, upper: false, lower: false, digit: false, ok: false };
        Array.prototype.forEach.call(listeEl.querySelectorAll('[data-rule]'), function (li) {
            var key = li.getAttribute('data-rule');
            var ok = !!(kurallar && kurallar[key]);
            li.classList.toggle('sifre-kurallar__ok', ok);
        });
        return !!(kurallar && kurallar.ok);
    }

    function baglaSifreKurallar(inputId, listeId) {
        var input = $(inputId);
        var liste = $(listeId);
        if (!input || !liste || input.dataset.sifreKurallarBag) return;
        input.dataset.sifreKurallarBound = '1';
        var guncelle = function () { sifreKurallarGuncelle(liste, input.value || ''); };
        input.addEventListener('input', guncelle);
        input.addEventListener('focus', guncelle);
        guncelle();
    }

    function pendingFirmaOku() {
        try {
            var ham = localStorage.getItem(PENDING_FIRMA_KEY);
            if (!ham) return null;
            var veri = JSON.parse(ham);
            if (!veri || typeof veri !== 'object') return null;
            return veri;
        } catch (e) {
            return null;
        }
    }

    function pendingFirmaKaydet(payload) {
        try {
            localStorage.setItem(PENDING_FIRMA_KEY, JSON.stringify(payload));
            return true;
        } catch (e) {
            return false;
        }
    }

    function pendingFirmaSil() {
        try {
            localStorage.removeItem(PENDING_FIRMA_KEY);
        } catch (e) { /* ignore */ }
    }

    function pendingFirmaGonder() {
        if (pendingFirmaPromise) return pendingFirmaPromise;
        var pending = pendingFirmaOku();
        if (!pending) return Promise.resolve({ ok: true, skipped: true });
        if (!window.AurixSupabase || typeof AurixSupabase.kaydetFirma !== 'function') {
            return Promise.resolve({ ok: false, error: 'Bağlantı kurulamadı. Sayfayı yenileyip tekrar deneyin.' });
        }
        pendingFirmaPromise = AurixSupabase.kaydetFirma(pending).then(function (res) {
            if (!res || !res.ok) {
                if (res && res.alreadyExists) {
                    pendingFirmaSil();
                    /* Normal akışta toast yok — mevcut profil açılır */
                    mevcutFirmaPanelProfilAc();
                    return res;
                }
                if (res && !res.needsAuth) {
                    toast((res && res.error) || 'Başvuru kaydedilemedi.', 'error');
                }
                return res || { ok: false, error: 'Başvuru kaydedilemedi.' };
            }
            pendingFirmaSil();
            toast('Firma hesabınız oluşturuldu. İnceleme sonrası yayınlanır.', 'success');
            if (typeof yukleCanliVerilerSupabase === 'function') yukleCanliVerilerSupabase({ force: true });
            if (window.AuthService && typeof AuthService.refreshProfile === 'function') {
                AuthService.refreshProfile();
            }
            if (window.PanelUI && typeof PanelUI.renderUserPanel === 'function') {
                PanelUI.renderUserPanel();
            }
            return res;
        }).catch(function (err) {
            try { console.error('pendingFirmaBasvurusu gönderim', err); } catch (e) { /* ignore */ }
            toast('Bağlantı hatası. Lütfen tekrar deneyin.', 'error');
            return { ok: false, error: 'Bağlantı hatası. Lütfen tekrar deneyin.' };
        }).then(function (res) {
            pendingFirmaPromise = null;
            return res;
        });
        return pendingFirmaPromise;
    }

    function toast(mesaj, tip) {
        var wrap = $('toastWrap');
        if (!wrap) return;
        if (!mesaj || typeof mesaj !== 'string') mesaj = 'Bir hata oluştu. Lütfen tekrar deneyin.';
        var el = document.createElement('div');
        el.className = 'toast toast--' + (tip || 'info');
        el.textContent = mesaj;
        wrap.appendChild(el);
        setTimeout(function () {
            el.classList.add('toast--hide');
            setTimeout(function () { el.remove(); }, 300);
        }, 3500);
    }

    function yildizGoster(puan) {
        if (!puan) return '—';
        var tam = Math.floor(puan);
        var yarim = puan - tam >= 0.5;
        var s = '';
        for (var i = 0; i < tam; i++) s += '★';
        if (yarim) s += '½';
        return s + ' ' + puan.toFixed(1);
    }

    var FIRMA_SEKTOR_TEMA = {
        dokumcu: 'dokum',
        mumcu: 'kalip',
        kalipci: 'kalip',
        ramat: 'dokum',
        cizimci: 'cad',
        matrix: 'cad',
        rhino: 'cad',
        mihlamaci: 'mihlama',
        tas: 'tas',
        lazer: 'lazer',
        makine: 'makine',
        malzeme: 'malzeme',
        polisaj: 'malzeme',
        sarf: 'malzeme',
        kimyasal: 'malzeme',
        tel: 'malzeme',
        lehim: 'malzeme',
        aparat: 'malzeme',
        kilit: 'malzeme',
        kutu: 'malzeme',
        toptanci: 'malzeme',
        vitrin: 'malzeme',
        ayar: 'malzeme',
        bilezik: 'malzeme',
        zincir: 'malzeme',
        tamir: 'malzeme'
    };

    var KAPAK_ALTERNATIF_HAVUZ = [
        'assets/images/dokum.png',
        'assets/images/cad.png',
        'assets/images/mihlama.png',
        'assets/images/tas.png',
        'assets/images/mum.png',
        'assets/images/makine.png?v=2',
        'assets/images/malzeme.jpg',
        'assets/images/lazer.png?v=2',
        'assets/images/kalip.png?v=2',
        'assets/images/firma.png'
    ];

    function firmaSektorTema(kategoriId) {
        return FIRMA_SEKTOR_TEMA[kategoriId] || 'genel';
    }

    function varsayilanFirmaGorseli() {
        return safeImageUrl(AURIX_DATA.VARSAYILAN_GORSEL, 'assets/images/firma.png');
    }

    function firmaKategoriGorseli(firma) {
        var map = AURIX_DATA.KATEGORI_KAPAK_GORSELLERI || {};
        var kat = firma && firma.kategoriId;
        if (kat && map[kat]) {
            return safeImageUrl(map[kat], '');
        }
        return varsayilanFirmaGorseli();
    }

    function firmaKapakGorsel(firma) {
        if (firma && firma.gorsel) {
            var yerel = safeImageUrl(firma.gorsel, '');
            if (yerel) return yerel;
        }
        return firmaKategoriGorseli(firma);
    }

    function firmaKapakAlternatif(firma, yasakSrc) {
        var birincil = firmaKapakGorsel(firma);
        var adaylar = [];
        var map = AURIX_DATA.KATEGORI_KAPAK_GORSELLERI || {};
        Object.keys(map).forEach(function (k) {
            var yol = safeImageUrl(map[k], '');
            if (yol && yol !== yasakSrc && yol !== birincil && adaylar.indexOf(yol) === -1) {
                adaylar.push(yol);
            }
        });
        KAPAK_ALTERNATIF_HAVUZ.forEach(function (yol) {
            var g = safeImageUrl(yol, '');
            if (g && g !== yasakSrc && g !== birincil && adaylar.indexOf(g) === -1) {
                adaylar.push(g);
            }
        });
        if (!adaylar.length) return '';
        var n = parseInt(String((firma && firma.id) || '').replace(/\D/g, ''), 10) || 1;
        return adaylar[n % adaylar.length];
    }

    /* Sıralamayı değiştirmez; yalnızca ardışık aynı kapak / placeholder'ı engeller. */
    function createKapakSirasi() {
        var oncekiSrc = '';
        var oncekiPh = false;
        return {
            attrs: function (firma) {
                var katGorsel = firmaKategoriGorseli(firma);
                var src = firmaKapakGorsel(firma);
                var forcePh = false;
                if (oncekiSrc && src === oncekiSrc) {
                    var alt = firmaKapakAlternatif(firma, oncekiSrc);
                    if (alt) {
                        src = alt;
                    } else {
                        forcePh = true;
                        src = '';
                    }
                }
                if (forcePh && oncekiPh) {
                    var alt2 = firmaKapakAlternatif(firma, oncekiSrc || katGorsel);
                    if (alt2) {
                        forcePh = false;
                        src = alt2;
                    }
                }
                oncekiPh = forcePh;
                oncekiSrc = forcePh ? '__aurix_logo_ph__' : src;
                return { src: src, katGorsel: katGorsel, forcePh: forcePh };
            }
        };
    }

    function firmaKapakImgAttrs(firma) {
        var katGorsel = firmaKategoriGorseli(firma);
        var src = firmaKapakGorsel(firma);
        return { src: src, katGorsel: katGorsel, forcePh: false };
    }

    function firmaSektorPlaceholderHtml() {
        return '<div class="firma-sektor-ph" aria-hidden="true">' +
            '<div class="firma-sektor-ph__bg"></div>' +
            '<img class="firma-sektor-ph__logo" src="assets/logo.png" alt="" width="160" height="160" loading="lazy" decoding="async">' +
            '<div class="firma-sektor-ph__frost"></div>' +
            '<div class="firma-sektor-ph__glow"></div>' +
            '</div>';
    }

    function firmaGorselAlaniHtml(firma, alt, opts) {
        opts = opts || {};
        var tema = firmaSektorTema(firma.kategoriId);
        var g = opts.kapakAttrs || firmaKapakImgAttrs(firma);
        var imgClass = opts.imgClass || 'firma-kart__kapak-img';
        var wrapCls = 'firma-gorsel-alan firma-gorsel-alan--' + safeCss(tema, 'genel');
        if (opts.wrapClass) wrapCls += ' ' + opts.wrapClass;
        if (g.forcePh) wrapCls += ' firma-gorsel-alan--ph';
        var fbSrc = (!g.forcePh && g.katGorsel && g.katGorsel !== g.src) ? g.katGorsel : '';
        var imgSrc = g.forcePh ? 'assets/logo.png' : g.src;
        return '<div class="' + wrapCls + '" data-sektor="' + esc(firma.kategoriId || '') + '">' +
            '<img class="' + esc(imgClass) + ' aurix-img-fallback" src="' + esc(imgSrc) + '" alt="' + esc(alt || '') + '"' +
            ' width="' + (opts.width || 400) + '" height="' + (opts.height || 200) + '" loading="eager" decoding="async"' +
            ' data-fallback-src="' + esc(fbSrc) + '" data-fallback-final="' + esc(AurixUtils.PH_MARKER) + '"' +
            (g.forcePh ? ' data-force-ph="1" data-fallback-applied="2"' : '') + '>' +
            firmaSektorPlaceholderHtml() +
            '</div>';
    }

    function firmaAnaKapakHtml(firma, alt, kapakAttrs) {
        return '<div class="firma-kart__thumb">' +
            firmaGorselAlaniHtml(firma, alt, {
                imgClass: 'firma-kart__thumb-img',
                width: 320,
                height: 64,
                wrapClass: 'firma-gorsel-alan--thumb',
                kapakAttrs: kapakAttrs
            }) +
            '</div>';
    }

    function firmaKapakImgHtml(firma, alt, kapakAttrs) {
        return firmaGorselAlaniHtml(firma, alt, {
            imgClass: 'firma-kart__kapak-img',
            width: 400,
            height: 200,
            kapakAttrs: kapakAttrs
        });
    }

    function detayGorselGuncelle(firma) {
        var wrap = $('detayGorselWrap');
        var img = $('detayGorsel');
        if (!wrap || !img) return;
        var g = firmaKapakImgAttrs(firma);
        var tema = firmaSektorTema(firma.kategoriId);
        var fbSrc = g.katGorsel && g.katGorsel !== g.src ? g.katGorsel : '';
        wrap.className = 'detay-gorsel-wrap firma-gorsel-alan firma-gorsel-alan--' + safeCss(tema, 'genel');
        wrap.setAttribute('data-sektor', firma.kategoriId || '');
        var ph = wrap.querySelector('.firma-sektor-ph');
        if (!ph) {
            ph = document.createElement('div');
            ph.className = 'firma-sektor-ph';
            ph.setAttribute('aria-hidden', 'true');
            wrap.appendChild(ph);
        }
        ph.innerHTML = '<div class="firma-sektor-ph__bg"></div>' +
            '<img class="firma-sektor-ph__logo" src="assets/logo.png" alt="" width="160" height="160" loading="lazy" decoding="async">' +
            '<div class="firma-sektor-ph__frost"></div>' +
            '<div class="firma-sektor-ph__glow"></div>';
        wrap.classList.remove('firma-gorsel-alan--ok', 'firma-gorsel-alan--ph');
        img.classList.add('aurix-img-fallback');
        img.dataset.fallbackApplied = '';
        img.setAttribute('data-fallback-src', fbSrc);
        img.setAttribute('data-fallback-final', AurixUtils.PH_MARKER);
        img.removeAttribute('data-force-ph');
        img.src = g.src;
        img.alt = firma.ad;
        if (img.complete && img.naturalWidth > 0) {
            wrap.classList.add('firma-gorsel-alan--ok');
        }
    }

    function heroKategoriFiltre(kategoriId, aramaMetni) {
        var grup = kategoriGrupBul(kategoriId);
        state.filtre.kategoriId = kategoriId;
        state.filtre.grupId = grup ? grup.id : '';
        state.filtre.arama = aramaMetni || '';
        guncelleFiltreChipAktif();
        vitrinSayfaSifirla();
        var aramaInput = $('aramaInput');
        if (aramaInput) aramaInput.value = state.filtre.arama;
        renderVitrin();
        sayfaGoster('firmalar');
    }

    function firmaDogrulamaVerisi(firma) {
        if (firma && firma.dogrulama) return firma.dogrulama;
        return {};
    }

    function firmaDogrulamaRozetleriHtml(firma, kompakt) {
        var d = firmaDogrulamaVerisi(firma);
        var alanlar = AURIX_DATA.DOGRULAMA_ALANLARI || [];
        return '<div class="firma-dogrulama' + (kompakt ? ' firma-dogrulama--kompakt' : '') + '">' +
            alanlar.map(function (a) {
                var aktif = d[a.id];
                return '<span class="firma-dogrulama__rozet' + (aktif ? ' firma-dogrulama__rozet--aktif' : '') + '" title="' + esc(a.etiket) + '">' +
                    (aktif ? '✓ ' : '') + esc(a.etiket) + '</span>';
            }).join('') +
            '</div>';
    }

    function detayGuvenPanelHtml(firma) {
        var FD = window.AurixFirmaDogrulama || {};
        var guvenOk = typeof FD.guvenRozetAktifMi === 'function'
            ? FD.guvenRozetAktifMi(firma)
            : String(firma.guven_dogrulama_durumu || firma.guvenDogrulamaDurumu || '') === 'dogrulandi';
        var tarih = firma.guven_dogrulama_tarihi || firma.guvenDogrulamaTarihi || '';
        var rozetMetin = (AURIX_DATA.icerik && AURIX_DATA.icerik.rozet_aciklama) ||
            'Firmanın kayıt ve başvuruda sunduğu belgeler AURIX tarafından kontrol edilmiştir. Bu doğrulama, firmanın tüm işlemlerinin risksiz olduğu veya AURIX tarafından garanti edildiği anlamına gelmez.';
        if (guvenOk) {
            return '<div class="detay-guven__kart">' +
                '<h4 class="detay-guven__baslik">AURIX Doğrulanmış Firma</h4>' +
                '<p class="detay-guven__metin">' + esc(rozetMetin) + '</p>' +
                (tarih ? '<p class="detay-guven__meta">Son doğrulama: ' + esc(String(tarih).slice(0, 10)) + '</p>' : '') +
                '<p class="detay-guven__not">Kontrol edilen başlıklar: vergi kaydı, oda/sicil, sahiplik/yetki. Format kontrolü tek başına rozet vermez.</p>' +
                '</div>';
        }
        return '<div class="detay-guven__kart detay-guven__kart--beklemede">' +
            '<h4 class="detay-guven__baslik">Güven doğrulaması</h4>' +
            '<p class="detay-guven__metin">Bu firmanın belge tabanlı güven doğrulaması henüz tamamlanmamıştır. Yayında olması “AURIX Doğrulanmış Firma” rozeti anlamına gelmez.</p>' +
            '</div>';
    }

    function detayBilgiGridHtml(firma, turAd, sehirMetin) {
        var FP = window.AurixFirmaProfil || {};
        var satirlar = [];
        function ekle(etiket, deger) {
            if (!deger) return;
            satirlar.push({ etiket: etiket, deger: String(deger) });
        }
        ekle('Firma Türü', turAd);
        ekle('Kuruluş', firma.kurulusYili ? String(firma.kurulusYili) : '');
        if (firma.yetkiliAd) {
            var yetkili = typeof FP.yetkiliPublicAd === 'function'
                ? FP.yetkiliPublicAd(firma.yetkiliAd)
                : firma.yetkiliAd;
            ekle('Yetkili', yetkili);
        }
        ekle('Şehir', sehirMetin);
        ekle('Çalışan', firma.calisanSayisi);
        ekle('Çalışma Saatleri', firma.calismaSaatleri);
        ekle('Kapasite', firma.kapasite);
        if (!satirlar.length) return '';
        return satirlar.map(function (s) {
            return '<div class="detay-bilgi-grid__oge">' +
                '<dt>' + esc(s.etiket) + '</dt>' +
                '<dd>' + esc(s.deger) + '</dd></div>';
        }).join('');
    }

    /* Firma profil modalı — sahte hizmet / iş listesi yok */
    function firmaProfilHizmetler(firma) {
        var FP = window.AurixFirmaProfil || {};
        var ids = firma.hizmetKategorileri || [];
        if (ids.length) {
            return ids.map(function (id) {
                var kat = kategoriBul(id);
                return kat && kat.ad ? kat.ad : (typeof FP.kategoriAdBul === 'function' ? FP.kategoriAdBul(id) : id);
            }).filter(Boolean);
        }
        var kat = kategoriBul(firma.kategoriId);
        return kat && kat.ad ? [kat.ad] : [];
    }

    function firmaProfilIsler() {
        return [];
    }

    function firmaProfilGaleri(firma) {
        if (firma.galeri && firma.galeri.length) return firma.galeri;
        var FP = window.AurixFirmaProfil || {};
        if (typeof FP.parseGaleri === 'function' && firma.calismaGorselleri) {
            return FP.parseGaleri({ calisma_gorselleri: firma.calismaGorselleri }).map(function (g) { return g.url; });
        }
        var birincil = firmaKapakGorsel(firma);
        return birincil ? [birincil] : [];
    }

    function galeriLightboxAc(src, tumGorseller) {
        var lb = $('galeriLightbox');
        if (!lb) return;
        var img = lb.querySelector('.galeri-lightbox__img');
        if (img) img.src = src;
        lb.classList.add('galeri-lightbox--acik');
        lb.dataset.galeriListe = JSON.stringify(tumGorseller || [src]);
        lb.dataset.galeriIndex = String((tumGorseller || []).indexOf(src));
    }

    function galeriLightboxKapat() {
        var lb = $('galeriLightbox');
        if (lb) lb.classList.remove('galeri-lightbox--acik');
    }

    function detayLogoGuncelle(firma) {
        var el = $('detayLogo');
        if (!el) return;
        var logoSrc = firma.logo ? safeImageUrl(firma.logo, '') : '';
        if (logoSrc) {
            el.innerHTML = '<img class="detay-logo__img aurix-img-fallback" src="' + esc(logoSrc) + '" alt="" width="88" height="88" loading="lazy" decoding="async" data-fallback-final="' + esc(AurixUtils.PH_MARKER) + '">';
        } else {
            el.innerHTML = '<span class="detay-logo__harf">' + esc(firmaBasHarfleri(firma.ad)) + '</span>';
        }
    }

    function detayHizmetlerGuncelle(firma) {
        var el = $('detayHizmetler');
        if (!el) return;
        var hizmetler = firmaProfilHizmetler(firma);
        var bolum = el.closest('.detay-bolum');
        if (!hizmetler.length) {
            el.innerHTML = '';
            if (bolum) bolum.hidden = true;
            return;
        }
        if (bolum) bolum.hidden = false;
        el.innerHTML = hizmetler.map(function (h) {
            return '<span class="detay-hizmet-chip">' + esc(h) + '</span>';
        }).join('');
    }

    function detayGaleriGuncelle(firma) {
        var el = $('detayGaleri');
        if (!el) return;
        var gorseller = firmaProfilGaleri(firma);
        var bolum = el.closest('.detay-bolum');
        if (!gorseller.length) {
            el.innerHTML = '';
            if (bolum) bolum.hidden = true;
            return;
        }
        if (bolum) bolum.hidden = false;
        var tema = firmaSektorTema(firma.kategoriId);
        el.innerHTML = gorseller.map(function (src, idx) {
            return '<button type="button" class="detay-galeri__oge firma-gorsel-alan firma-gorsel-alan--' + safeCss(tema, 'genel') + '" data-galeri-src="' + esc(src) + '" data-galeri-index="' + idx + '">' +
                '<img class="detay-galeri__img aurix-img-fallback" src="' + esc(src) + '" alt="" width="160" height="120" loading="lazy" decoding="async"' +
                ' data-fallback-final="' + esc(AurixUtils.PH_MARKER) + '">' +
                firmaSektorPlaceholderHtml() +
                '</button>';
        }).join('');
        el.querySelectorAll('[data-galeri-src]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                galeriLightboxAc(btn.getAttribute('data-galeri-src'), gorseller);
            });
        });
        AurixUtils.refreshFirmaGorselleri(el);
    }

    function detayIslerGuncelle(firma) {
        var el = $('detayIsler');
        if (!el) return;
        var isler = firmaProfilIsler(firma);
        var bolum = el.closest('.detay-bolum');
        if (!isler.length) {
            el.innerHTML = '';
            if (bolum) bolum.hidden = true;
            return;
        }
        if (bolum) bolum.hidden = false;
        el.innerHTML = isler.map(function (is) {
            return '<li class="detay-is">' +
                '<div class="detay-is__ust">' +
                '<strong class="detay-is__baslik">' + esc(is.baslik) + '</strong>' +
                '<span class="detay-is__tutar">' + esc(is.tutar) + '</span>' +
                '</div>' +
                '<div class="detay-is__alt">' +
                '<span>' + esc(is.musteri) + '</span>' +
                '<time>' + esc(is.tarih) + '</time>' +
                '</div></li>';
        }).join('');
    }

    function malzemeKategoriBul(id) {
        var list = AURIX_DATA.MALZEME_KATEGORILER || [];
        return list.find(function (k) { return k.id === id; }) || { ad: id, ikon: '📦' };
    }

    /** Firmalar sayfası / vitrin: yalnızca Supabase (örnek veri yok). */
    function onayliFirmalar() {
        return Array.isArray(state.liveFirmalar) ? state.liveFirmalar : [];
    }

    function kategoriGrupBul(kategoriId) {
        var gruplar = AURIX_DATA.FILTRE_GRUPLARI || [];
        for (var i = 0; i < gruplar.length; i++) {
            if (gruplar[i].kategoriler && gruplar[i].kategoriler.indexOf(kategoriId) !== -1) {
                return gruplar[i];
            }
        }
        return null;
    }

    function firmaFiltreUygun(firma) {
        var f = state.filtre;
        var kat = kategoriBul(firma.kategoriId);
        var arama = f.arama.toLowerCase();
        var metin = (firma.ad + ' ' + kat.ad + ' ' + firma.sehir + ' ' + firma.aciklama).toLowerCase();
        if (arama && metin.indexOf(arama) === -1) return false;
        if (f.kategoriId && firma.kategoriId !== f.kategoriId) return false;
        if (f.grupId && !f.kategoriId) {
            var grup = AURIX_DATA.FILTRE_GRUPLARI.find(function (g) { return g.id === f.grupId; });
            if (grup && grup.kategoriler && grup.kategoriler.indexOf(firma.kategoriId) === -1) return false;
        }
        if (f.sehir && firma.sehir !== f.sehir) return false;
        return true;
    }

    function filtreliFirmalar() {
        return onayliFirmalar().filter(firmaFiltreUygun);
    }

    function filtreAktifMi() {
        var f = state.filtre;
        return !!(f.arama || f.sehir || f.kategoriId || f.grupId);
    }

    var bolumScrollAnim = null;

    function bolumScrollIptal() {
        if (!bolumScrollAnim) return;
        if (bolumScrollAnim.raf) cancelAnimationFrame(bolumScrollAnim.raf);
        if (bolumScrollAnim.temizle) bolumScrollAnim.temizle();
        bolumScrollAnim = null;
    }

    function bolumScrollHedefY(el) {
        var margin = 0;
        try {
            margin = parseFloat(window.getComputedStyle(el).scrollMarginTop) || 0;
        } catch (e) { /* ignore */ }
        if (!margin) {
            var navH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--aurix-nav-h')) || 92;
            margin = navH + 12;
        }
        var y = window.pageYOffset + el.getBoundingClientRect().top - margin;
        return Math.max(0, Math.round(y));
    }

    function softScrollToElement(el) {
        if (!el) return;
        var hedefY = bolumScrollHedefY(el);
        var baslangicY = window.pageYOffset || document.documentElement.scrollTop || 0;
        var mesafe = hedefY - baslangicY;
        if (Math.abs(mesafe) < 1) return;

        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            bolumScrollIptal();
            window.scrollTo(0, hedefY);
            return;
        }

        bolumScrollIptal();

        var sure = 500;
        var t0 = performance.now();
        var aktif = true;

        function easeInOutCubic(t) {
            return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        }

        function kullaniciMudahalesi() {
            if (!aktif) return;
            aktif = false;
            bolumScrollIptal();
        }

        function klavyeMudahalesi(e) {
            var k = e.key;
            if (
                k === 'ArrowUp' || k === 'ArrowDown' ||
                k === 'PageUp' || k === 'PageDown' ||
                k === 'Home' || k === 'End' ||
                k === ' ' || k === 'Spacebar'
            ) {
                kullaniciMudahalesi();
            }
        }

        var pasif = { passive: true, capture: true };
        window.addEventListener('wheel', kullaniciMudahalesi, pasif);
        window.addEventListener('touchstart', kullaniciMudahalesi, pasif);
        window.addEventListener('keydown', klavyeMudahalesi, true);

        function temizle() {
            window.removeEventListener('wheel', kullaniciMudahalesi, pasif);
            window.removeEventListener('touchstart', kullaniciMudahalesi, pasif);
            window.removeEventListener('keydown', klavyeMudahalesi, true);
        }

        function kare(now) {
            if (!aktif || !bolumScrollAnim) return;
            var t = Math.min(1, (now - t0) / sure);
            window.scrollTo(0, baslangicY + mesafe * easeInOutCubic(t));
            if (t < 1) {
                bolumScrollAnim.raf = requestAnimationFrame(kare);
            } else {
                aktif = false;
                bolumScrollIptal();
            }
        }

        bolumScrollAnim = { raf: requestAnimationFrame(kare), temizle: temizle };
    }

    function scrollToBolum(id) {
        if (!id) return;
        var zatenAna = state.aktifSayfa === 'ana-sayfa';
        sayfaGoster('ana-sayfa', { skipScrollTop: true });
        navMenuKapat();

        function calistir() {
            var el = document.getElementById(id);
            if (el) softScrollToElement(el);
        }

        if (zatenAna) {
            calistir();
            return;
        }
        requestAnimationFrame(function () {
            requestAnimationFrame(calistir);
        });
    }

    function firmaBasHarfleri(ad) {
        var kelimeler = String(ad || '').trim().split(/\s+/).filter(Boolean);
        if (kelimeler.length >= 2) {
            return (kelimeler[0].charAt(0) + kelimeler[1].charAt(0)).toLocaleUpperCase('tr-TR');
        }
        return String(ad || 'A').slice(0, 2).toLocaleUpperCase('tr-TR');
    }

    function firmaOnerilenSira(a, b) {
        if (a.premium !== b.premium) return a.premium ? -1 : 1;
        if (a.sponsor !== b.sponsor) return a.sponsor ? -1 : 1;
        return (b.puan || 0) - (a.puan || 0);
    }

    function siraliVitrinFirmalari(list) {
        var siralama = state.vitrin.siralama || 'onerilen';
        var sorted = list.slice();
        if (siralama === 'puan') {
            sorted.sort(function (a, b) {
                var puanFark = (b.puan || 0) - (a.puan || 0);
                return puanFark !== 0 ? puanFark : firmaOnerilenSira(a, b);
            });
        } else if (siralama === 'yeni') {
            sorted.sort(function (a, b) {
                var aT = a.eklenmeTarihi ? new Date(a.eklenmeTarihi).getTime() : 0;
                var bT = b.eklenmeTarihi ? new Date(b.eklenmeTarihi).getTime() : 0;
                return bT - aT;
            });
        } else if (siralama === 'ad') {
            sorted.sort(function (a, b) {
                return a.ad.localeCompare(b.ad, 'tr');
            });
        } else {
            sorted.sort(firmaOnerilenSira);
        }
        return sorted;
    }

    function vitrinSayfaSifirla() {
        state.vitrin.sayfa = 1;
    }

    // ================================================================
    // RENDER
    // ================================================================

    function piyasaDegisimGoster(k) {
        var yon = k.yon || 'flat';
        var ok = yon === 'up' ? '▲ ' : (yon === 'down' ? '▼ ' : '');
        var cls = yon === 'up'
            ? 'piyasa-kart__degisim--up'
            : (yon === 'down' ? 'piyasa-kart__degisim--down' : 'piyasa-kart__degisim--flat');
        return { ok: ok, cls: cls, metin: k.degisim || '—' };
    }

    function piyasaDegerBos(v) {
        return v == null || String(v).trim() === '' || v === '—';
    }

    /* Alış ve Satış ayrı gösterilir (ortalama yok). */
    function piyasaDegerler(k) {
        var out = [];
        if (!piyasaDegerBos(k.alis)) out.push({ ad: 'Alış', v: k.alis });
        if (!piyasaDegerBos(k.satis)) out.push({ ad: 'Satış', v: k.satis });
        if (!out.length) out.push({ ad: '', v: '—' });
        return out;
    }

    function piyasaKartHtml(k) {
        var d = piyasaDegisimGoster(k);
        var grupCls = k.grup ? ' piyasa-kart--' + k.grup : '';
        var degerler = piyasaDegerler(k);
        var ciftCls = degerler.length > 1 ? ' piyasa-kart--cift' : '';
        var degerHtml = degerler.map(function (x) {
            return (x.ad ? '<span class="piyasa-kart__alt">' + esc(x.ad) + '</span>' : '') +
                '<span class="piyasa-kart__deger">' + esc(piyasaDegerBos(x.v) ? '—' : x.v) + '</span>';
        }).join('');
        return '<div class="piyasa-kart' + grupCls + ciftCls + '" data-piyasa="' + esc(k.id) + '">' +
            '<span class="piyasa-kart__etiket">' + esc(k.etiket) + '</span>' +
            '<div class="piyasa-kart__deger-satir">' +
            degerHtml +
            '<span class="piyasa-kart__birim">' + esc(k.birim || '') + '</span>' +
            '</div>' +
            '<span class="piyasa-kart__degisim ' + d.cls + '">' + d.ok + esc(d.metin) + '</span>' +
            '</div>';
    }

    function piyasaFiltreliKotasyonlar() {
        if (!marketQuotes.length) return [];
        if (window.MarketService && MarketService.filterQuotesByTab) {
            return MarketService.filterQuotesByTab(marketQuotes, state.piyasaTab);
        }
        return marketQuotes;
    }

    function piyasaTabSec(tab, skipRender) {
        if (!window.MarketService || !MarketService.TAB_INSTRUMENTS[tab]) tab = 'kuyumcu';
        state.piyasaTab = tab;
        document.querySelectorAll('[data-piyasa-tab]').forEach(function (btn) {
            var aktif = btn.getAttribute('data-piyasa-tab') === tab;
            btn.classList.toggle('hero-terminal__tab--aktif', btn.classList.contains('hero-terminal__tab') && aktif);
            btn.classList.toggle('piyasa-page-tab--aktif', btn.classList.contains('piyasa-page-tab') && aktif);
            btn.setAttribute('aria-selected', aktif ? 'true' : 'false');
        });
        if (!skipRender) {
            renderPiyasaBandi();
            renderHeroTerminal(marketQuotes);
        }
    }

    function initPiyasaTabs() {
        document.querySelectorAll('[data-piyasa-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                piyasaTabSec(btn.getAttribute('data-piyasa-tab'));
            });
        });
    }

    var piyasaYuklemeTimeout = null;
    var piyasaVeriGeldi = false;

    function listeSkeletonHtml(tip, adet) {
        var n = adet || 3;
        var cls = 'liste-skeleton-kart';
        if (tip === 'firma') cls += ' liste-skeleton-kart--firma';
        else if (tip === 'malzeme') cls += ' liste-skeleton-kart--malzeme';
        else if (tip === 'piyasa') cls += ' liste-skeleton-kart--piyasa';
        else cls += ' liste-skeleton-kart--is';
        var html = '<div class="liste-skeleton" role="status" aria-busy="true" aria-label="Yükleniyor">';
        var i;
        for (i = 0; i < n; i++) {
            html += '<div class="' + cls + '" aria-hidden="true">' +
                (tip === 'firma' || tip === 'malzeme'
                    ? '<div class="liste-skeleton__gorsel"></div>'
                    : '') +
                '<div class="liste-skeleton__govde">' +
                '<div class="liste-skeleton__cizgi liste-skeleton__cizgi--kisa"></div>' +
                '<div class="liste-skeleton__cizgi"></div>' +
                '<div class="liste-skeleton__cizgi liste-skeleton__cizgi--orta"></div>' +
                '</div></div>';
        }
        return html + '</div>';
    }

    function listeBosHtml(opts) {
        opts = opts || {};
        var html = '<div class="liste-bos bos-durum" role="status">' +
            '<p class="liste-bos__baslik">' + esc(opts.baslik || 'Kayıt bulunmuyor') + '</p>';
        if (opts.metin) {
            html += '<p class="liste-bos__metin">' + esc(opts.metin) + '</p>';
        }
        if (opts.ctaId && opts.ctaLabel) {
            html += '<button type="button" class="btn btn--primary btn--sm liste-bos__cta" id="' +
                esc(opts.ctaId) + '">' + esc(opts.ctaLabel) + '</button>';
        }
        return html + '</div>';
    }

    function piyasaBosMesaj() {
        return '<div class="piyasa-hata liste-bos" role="status">' +
            '<p class="liste-bos__baslik">Piyasa verisi yok</p>' +
            '<p class="liste-bos__metin">Şu an gösterilecek fiyat bulunmuyor. Biraz sonra tekrar deneyin.</p>' +
            '</div>';
    }

    function renderPiyasaBandi() {
        var quotes = piyasaFiltreliKotasyonlar();
        ['piyasaBandi', 'piyasaBandiAna'].forEach(function (id) {
            var wrap = $(id);
            if (!wrap) return;
            if (!quotes.length) {
                if (!piyasaVeriGeldi && wrap.querySelector('.piyasa-kart')) return;
                wrap.innerHTML = !piyasaVeriGeldi
                    ? listeSkeletonHtml('piyasa', 4)
                    : piyasaBosMesaj();
                return;
            }
            var kartlar = quotes.map(piyasaKartHtml).join('');
            wrap.innerHTML = kartlar + kartlar;
        });
    }

    /* Piyasa durumu takvimden gelir (açık / kapali). Kaynağın Update_Date alanı tazelik kanıtı değildir.
       Saat: bizim son başarılı çekimimiz. */
    function heroTerminalDurumGuncelle() {
        var saatEl = $('heroTerminalSaat');
        var canliEl = $('heroTerminalCanli');
        var canliMetin = $('heroTerminalCanliMetin');
        var guncellemeEl = $('heroTerminalGuncelleme');
        var fr = marketService && typeof marketService.getFreshness === 'function'
            ? marketService.getFreshness()
            : null;
        var durum = fr ? fr.durum : 'hata';
        var acik = durum === 'acik';
        if (canliEl) canliEl.classList.toggle('hero-terminal__canli--eski', !acik);
        if (canliMetin) {
            canliMetin.textContent = acik ? 'Piyasa açık'
                : (durum === 'kapali' ? 'Piyasa kapalı · Son bilinen fiyatlar' : 'Veri yok');
        }
        if (saatEl) saatEl.textContent = fr && fr.saat ? fr.saat : '--:--';
        if (guncellemeEl) {
            guncellemeEl.textContent = fr && fr.saat ? 'Son çekim: ' + fr.saat : 'Güncelleme: —';
        }
    }

    function terminalHucre(deger, sinif, birim) {
        var bos = piyasaDegerBos(deger);
        return '<span class="terminal-row__fiyat ' + sinif + (bos ? ' terminal-row__fiyat--bos' : '') + '">' +
            (bos ? '—' : esc(deger) + birim) + '</span>';
    }

    function renderHeroTerminal(quotes) {
        var body = $('heroTerminalBody');
        heroTerminalDurumGuncelle();
        if (!body) return;
        var filtered = quotes && quotes.length ? piyasaFiltreliKotasyonlar() : [];
        if (!filtered.length) {
            if (!piyasaVeriGeldi && body.querySelector('.terminal-row')) return;
            if (!piyasaVeriGeldi) {
                body.innerHTML = listeSkeletonHtml('piyasa', 3);
                return;
            }
            body.innerHTML = '<div class="hero-terminal__yukleniyor liste-bos" role="status">' +
                '<p class="liste-bos__baslik">Piyasa verisi yok</p>' +
                '<p class="liste-bos__metin">Şu an gösterilecek fiyat bulunmuyor.</p></div>';
            return;
        }
        body.innerHTML = filtered.map(function (q) {
            var yon = q.yon || 'flat';
            var cls = yon === 'up' ? 'terminal-row--up' : (yon === 'down' ? 'terminal-row--down' : 'terminal-row--flat');
            var ok = yon === 'up' ? '▲ ' : (yon === 'down' ? '▼ ' : '');
            var grupCls = q.grup ? ' terminal-row--' + esc(q.grup) : '';
            var birim = q.birim ? '<small>' + esc(q.birim) + '</small>' : '';
            return '<div class="terminal-row' + grupCls + ' ' + cls + '" data-quote="' + esc(q.id) + '">' +
                '<span class="terminal-row__sembol">' + esc(q.etiket || q.ad || '') + '</span>' +
                terminalHucre(q.alis, 'terminal-row__alis', birim) +
                terminalHucre(q.satis, 'terminal-row__satis', birim) +
                '<span class="terminal-row__degisim">' + ok + esc(q.degisim || '—') + '</span>' +
                '</div>';
        }).join('');
    }

    function heroTerminalSaatGuncelle() {
        if (!piyasaAktifMi() || !$('heroTerminalSaat')) return;
        heroTerminalDurumGuncelle();
    }

    function piyasaAktifMi() {
        return !!(window.MarketService && MarketService.aktif);
    }

    /* Piyasa kapalıyken (MarketService.aktif = false) piyasa arayüzü gizli kalır; açıksa gösterilir. */
    function piyasaArayuzuUygula() {
        var aktif = piyasaAktifMi();
        document.querySelectorAll('[data-piyasa-ui]').forEach(function (el) {
            el.hidden = !aktif;
        });
    }

    function initMarketService() {
        piyasaArayuzuUygula();
        if (!piyasaAktifMi()) return;
        if (!window.MarketService) {
            piyasaVeriGeldi = true;
            renderPiyasaBandi();
            renderHeroTerminal([]);
            return;
        }
        piyasaVeriGeldi = false;
        if (piyasaYuklemeTimeout) clearTimeout(piyasaYuklemeTimeout);
        piyasaYuklemeTimeout = setTimeout(function () {
            if (!marketQuotes.length) {
                piyasaVeriGeldi = true;
                renderPiyasaBandi();
                renderHeroTerminal([]);
            }
        }, 8000);
        marketService = MarketService.create('live', { intervalMs: 60000 });
        marketService.subscribe(function (quotes) {
            marketQuotes = quotes || [];
            piyasaVeriGeldi = true;
            if (piyasaYuklemeTimeout) {
                clearTimeout(piyasaYuklemeTimeout);
                piyasaYuklemeTimeout = null;
            }
            renderPiyasaBandi();
            renderHeroTerminal(quotes);
        });
        initPiyasaTabs();
        piyasaTabSec(state.piyasaTab, true);
        marketService.start();
        window.addEventListener('beforeunload', function () {
            if (marketService) marketService.stop();
            if (piyasaYuklemeTimeout) clearTimeout(piyasaYuklemeTimeout);
        });
    }

    function getMarketStatus() {
        if (!marketService || typeof marketService.getStatus !== 'function') {
            return { ok: false, checked: !!window.MarketService, detail: 'Piyasa servisi yok', lastUpdate: null };
        }
        return marketService.getStatus();
    }

    function sponsorFirmalar() {
        return onayliFirmalar().filter(function (f) { return f.sponsor; }).sort(function (a, b) {
            if (a.premium !== b.premium) return a.premium ? -1 : 1;
            return (b.puan || 0) - (a.puan || 0);
        });
    }

    function renderSponsorAnaSayfa() {
        var grid = $('sponsorAlaniGrid');
        var bolum = $('sponsorAlaniBolum');
        if (!grid) return;
        var list = sponsorFirmalar();
        if (bolum) bolum.hidden = !list.length;
        if (!list.length) {
            grid.innerHTML = '';
            return;
        }
        var kapak = createKapakSirasi();
        grid.innerHTML = list.slice(0, 3).map(function (f) {
            var kat = kategoriBul(f.kategoriId);
            var gorsel = firmaGorselAlaniHtml(f, f.ad, {
                imgClass: 'sponsor-alani-kart__img',
                width: 640,
                height: 360,
                kapakAttrs: kapak.attrs(f)
            });
            return '<article class="sponsor-alani-kart" data-detay="' + esc(f.id) + '">' +
                '<div class="sponsor-alani-kart__gorsel">' + gorsel + '</div>' +
                '<div class="sponsor-alani-kart__govde">' +
                    '<span class="sponsor-alani-kart__rozet">SPONSOR</span>' +
                    '<h3 class="sponsor-alani-kart__ad">' + esc(f.ad) + '</h3>' +
                    '<p class="sponsor-alani-kart__kat">' + kat.ikon + ' ' + esc(kat.ad) + ' · ' + esc(f.sehir) + '</p>' +
                    '<div class="sponsor-alani-kart__aksiyon">' +
                    '<button type="button" class="btn btn--ghost btn--sm" data-detay="' + esc(f.id) + '">Detayları Gör</button>' +
                    '</div>' +
                '</div>' +
            '</article>';
        }).join('');
        baglaKartEventleri(grid);
    }

    function firmaGuvenVerisi(firma) {
        return {
            tamamlananIs: typeof firma.tamamlananIs === 'number' ? firma.tamamlananIs : null,
            cevapSuresi: firma.cevapSuresi || null,
            uyelikYili: firma.uyelikYili || (firma.eklenmeTarihi ? new Date(firma.eklenmeTarihi).getFullYear() : null),
            sonAktif: firma.sonAktif || null
        };
    }

    function kategoriFirmaSayisiGoster(item) {
        /* Özel sayfa kartı (Malzeme Tedarik): kendi id'si firma kategorisi değil; malzeme ve aparat firmalarını say */
        var idler = item.ozelSayfa === 'malzeme' ? ['malzeme', 'aparat'] : [item.id];
        return onayliFirmalar().filter(function (f) { return idler.indexOf(f.kategoriId) !== -1; }).length;
    }

    function kategoriFirmaSayisi(kategoriId) {
        return onayliFirmalar().filter(function (f) { return f.kategoriId === kategoriId; }).length;
    }

    function kategoriIsSayisi(item) {
        return onayliIsTalepleri().filter(function (t) {
            return t.kategoriId === item.id;
        }).length;
    }

    function platformIstatistikleri() {
        return AURIX_DATA.PLATFORM_ISTATISTIK || [];
    }

    function parseIstatDeger(str) {
        var ham = String(str || '').trim();
        if (!ham) return { raw: str, numeric: null, suffix: '', decimal: false };
        var suffix = '';
        if (ham.charAt(ham.length - 1) === '+') {
            suffix = '+';
            ham = ham.slice(0, -1).trim();
        }
        var ondalik = ham.indexOf('.') !== -1 && ham.indexOf('.') >= ham.length - 2;
        var sayi = ondalik
            ? parseFloat(ham.replace(',', '.'))
            : parseFloat(ham.replace(/\./g, '').replace(',', '.'));
        if (isNaN(sayi)) return { raw: str, numeric: null, suffix: '', decimal: false };
        return { raw: str, numeric: sayi, suffix: suffix, decimal: ondalik };
    }

    function formatIstatDeger(n, parsed) {
        if (parsed.decimal) return n.toFixed(1) + parsed.suffix;
        return Math.round(n).toLocaleString('tr-TR') + parsed.suffix;
    }

    function initHeroIstatAnimasyon(container) {
        if (!container) return;
        var kutular = container.querySelectorAll('.hero-istat-kutu__deger[data-target]');
        if (!kutular.length) return;

        function degerleriYazdir() {
            kutular.forEach(function (el) {
                var parsed = parseIstatDeger(el.getAttribute('data-raw'));
                el.textContent = parsed.raw;
            });
        }

        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
            window.matchMedia('(max-width: 767px)').matches) {
            degerleriYazdir();
            return;
        }

        function animasyonuBaslat() {
            var sure = 1100;
            var baslangic = performance.now();
            kutular.forEach(function (el) {
                var hedef = parseFloat(el.getAttribute('data-target'));
                var parsed = parseIstatDeger(el.getAttribute('data-raw'));
                if (isNaN(hedef) || !parsed.numeric) {
                    el.textContent = parsed.raw;
                    return;
                }
                function kare(now) {
                    var t = Math.min((now - baslangic) / sure, 1);
                    var ease = 1 - Math.pow(1 - t, 3);
                    el.textContent = formatIstatDeger(hedef * ease, parsed);
                    if (t < 1) requestAnimationFrame(kare);
                }
                requestAnimationFrame(kare);
            });
        }

        if (!('IntersectionObserver' in window)) {
            animasyonuBaslat();
            return;
        }

        var basladi = false;
        var observer = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (entry.isIntersecting && !basladi) {
                    basladi = true;
                    animasyonuBaslat();
                    observer.disconnect();
                }
            });
        }, { threshold: 0.25 });
        observer.observe(container);
    }

    function renderHeroIstatistikler(overrides) {
        var el = $('heroIstatistikler');
        if (!el) return;
        if (overrides) {
            state.liveIstatistik = overrides;
            state.istatistikYukleniyor = false;
        }
        var live = state.liveIstatistik;
        var yukleniyor = state.istatistikYukleniyor && !live;
        var stats = [
            { key: 'firma', etiket: 'Firma', deger: live && typeof live.firma === 'number' ? live.firma : null },
            { key: 'isTalep', etiket: 'Açık İş Talebi', deger: live && typeof live.isTalep === 'number' ? live.isTalep : null }
        ];

        if (yukleniyor) {
            el.innerHTML = stats.map(function (stat) {
                return '<div class="hero-istat-kutu hero-istat-kutu--premium hero-istat-kutu--skeleton" role="listitem" aria-busy="true">' +
                    '<span class="hero-istat-kutu__deger hero-istat-skeleton" aria-hidden="true">&nbsp;</span>' +
                    '<span class="hero-istat-kutu__etiket">' + esc(stat.etiket) + '</span>' +
                    '</div>';
            }).join('');
            return;
        }

        if (!live) {
            el.innerHTML = '';
            return;
        }

        el.innerHTML = stats.map(function (stat) {
            var metin = typeof stat.deger === 'number' ? Number(stat.deger).toLocaleString('tr-TR') : '—';
            var parsed = parseIstatDeger(metin);
            var dataAttrs = parsed.numeric != null
                ? ' data-target="' + parsed.numeric + '" data-raw="' + esc(metin) + '"'
                : ' data-raw="' + esc(metin) + '"';
            return '<div class="hero-istat-kutu hero-istat-kutu--premium" role="listitem">' +
                '<span class="hero-istat-kutu__deger"' + dataAttrs + '>' + (parsed.numeric != null ? '0' : metin) + '</span>' +
                '<span class="hero-istat-kutu__etiket">' + esc(stat.etiket) + '</span>' +
                '</div>';
        }).join('');
        initHeroIstatAnimasyon(el);
    }

    function yukleHeroIstatistiklerSupabase() {
        state.istatistikYukleniyor = true;
        renderHeroIstatistikler();
        if (!window.AurixSupabase || typeof AurixSupabase.getirIstatistikler !== 'function') {
            state.istatistikYukleniyor = false;
            state.liveIstatistik = null;
            renderHeroIstatistikler();
            return;
        }
        AurixSupabase.getirIstatistikler().then(function (res) {
            state.istatistikYukleniyor = false;
            if (!res || !res.ok) {
                state.liveIstatistik = null;
                renderHeroIstatistikler();
                return;
            }
            renderHeroIstatistikler({ firma: res.firma, isTalep: res.isTalep });
        }).catch(function () {
            state.istatistikYukleniyor = false;
            state.liveIstatistik = null;
            renderHeroIstatistikler();
        });
    }

    function kategoriIdBul(adVeyaId) {
        if (!adVeyaId) return '';
        var ham = String(adVeyaId).trim();
        var list = (AURIX_DATA.KATEGORILER || []).concat(AURIX_DATA.FIRMA_KAYIT_KATEGORILERI || []);
        for (var i = 0; i < list.length; i++) {
            if (list[i].id === ham || list[i].ad === ham) return list[i].id;
            if (list[i].ad && list[i].ad.toLocaleLowerCase('tr-TR') === ham.toLocaleLowerCase('tr-TR')) {
                return list[i].id;
            }
        }
        return ham;
    }

    function supabaseFirmaMap(row) {
        var kategoriHam = row.kategori || '';
        var FP = window.AurixFirmaProfil || {};
        var hizmetHam = row.hizmet_kategorileri;
        var hizmetIds = [];
        if (Array.isArray(hizmetHam) && hizmetHam.length) {
            hizmetIds = hizmetHam.map(function (k) { return kategoriIdBul(String(k)); });
        }
        var birincilKat = hizmetIds.length ? hizmetIds[0] : kategoriIdBul(kategoriHam);
        var galeri = typeof FP.parseGaleri === 'function' ? FP.parseGaleri(row) : [];
        return {
            id: 'sb-f-' + (row.id != null ? row.id : Date.now()),
            supabaseId: row.id,
            ad: row.firma_adi || row.ad || '—',
            kategoriId: birincilKat,
            hizmetKategorileri: hizmetIds.length ? hizmetIds : (kategoriHam ? [kategoriIdBul(kategoriHam)] : []),
            sehir: row.sehir || '—',
            ilce: row.ilce || '',
            firmaTuru: row.firma_turu || '',
            yetkiliAd: row.yetkili_ad || '',
            kurulusYili: row.kurulus_yili || null,
            calisanSayisi: row.calisan_sayisi || '',
            calismaSaatleri: row.calisma_saatleri || '',
            kapasite: row.kapasite || '',
            yayinDurumu: row.yayin_durumu || '',
            /* telefon/email/adres public API'de yok */
            tel: '',
            email: '',
            aciklama: row.aciklama || '',
            logo: row.logo_url || '',
            gorsel: row.kapak_url || row.logo_url || '',
            galeri: galeri.map(function (g) { return g.url; }),
            calismaGorselleri: galeri,
            premium: false,
            sponsor: false,
            durum: row.durum === 'onaylandi' || row.dogrulanmis === true ? 'onaylandi' : (row.durum || 'beklemede'),
            puan: row.puan_ortalama != null ? Number(row.puan_ortalama) : 0,
            yorumSayisi: row.yorum_sayisi != null ? Number(row.yorum_sayisi) : 0,
            tamamlananIs: 0,
            cevapSuresi: '—',
            sonAktif: '—',
            eklenmeTarihi: row.created_at || new Date().toISOString(),
            kaynak: 'supabase',
            dogrulanmis: row.dogrulanmis === true,
            guven_dogrulama_durumu: row.guven_dogrulama_durumu || 'yok',
            guvenDogrulamaDurumu: row.guven_dogrulama_durumu || 'yok',
            guven_dogrulama_tarihi: row.guven_dogrulama_tarihi || null,
            guvenDogrulamaTarihi: row.guven_dogrulama_tarihi || null,
            dogrulama: {
                guven: row.guven_dogrulama_durumu === 'dogrulandi'
            },
            gizliIletisim: true
        };
    }

    function aciklamadanAlanCek(aciklama, etiket) {
        if (!aciklama) return '';
        var re = new RegExp(etiket + '\\s*:\\s*(.+)', 'i');
        var satirlar = String(aciklama).split(/\n+/);
        for (var i = 0; i < satirlar.length; i++) {
            var m = satirlar[i].match(re);
            if (m) return m[1].trim();
        }
        return '';
    }

    function formatMoneyTRShort(n, pb) {
        var num = Number(n);
        if (!isFinite(num)) return '';
        try {
            return new Intl.NumberFormat('tr-TR', {
                style: 'currency',
                currency: pb || 'TRY',
                maximumFractionDigits: 0
            }).format(num);
        } catch (e) {
            return Math.round(num) + ' ' + (pb || 'TRY');
        }
    }

    function formatBudgetTR(row) {
        var tip = row.butce_tipi || 'teklif_bekliyorum';
        var min = row.butce_min != null && row.butce_min !== '' ? Number(row.butce_min) : null;
        var max = row.butce_max != null && row.butce_max !== '' ? Number(row.butce_max) : null;
        var pb = row.para_birimi || 'TRY';
        if (tip === 'sabit' && (isFinite(max) && max != null || isFinite(min) && min != null)) {
            return 'Sabit ' + formatMoneyTRShort(max != null ? max : min, pb);
        }
        if (tip === 'tahmini' && min != null && max != null && isFinite(min) && isFinite(max)) {
            return formatMoneyTRShort(min, pb) + ' – ' + formatMoneyTRShort(max, pb);
        }
        return 'Teklif bekliyor';
    }

    function supabaseIsTalebiMap(row) {
        var aciklama = row.aciklama || row.aciklama_ozet || '';
        var created = row.yayinlanma_tarihi || row.created_at
            ? new Date(row.yayinlanma_tarihi || row.created_at)
            : null;
        var acilis = '—';
        if (created && !isNaN(created.getTime())) {
            acilis = created.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', year: 'numeric' });
        }
        var butceEtiket = formatBudgetTR(row);
        if (!butceEtiket) {
            butceEtiket = aciklamadanAlanCek(aciklama, 'Bütçe') || 'Teklif bekliyor';
        }
        var adet = row.adet != null && row.adet !== ''
            ? String(row.adet)
            : (aciklamadanAlanCek(aciklama, 'Adet\\s*/\\s*kapsam') || '—');
        var termin = row.teslim_tarihi
            ? String(row.teslim_tarihi)
            : (aciklamadanAlanCek(aciklama, 'Teslim süresi') || '—');
        var durumHam = String(row.durum || 'Acik');
        var durumEtiket = (durumHam === 'Acik' || durumHam === 'teklif_bekliyor')
            ? 'Teklif bekliyor'
            : durumHam;
        return {
            id: 'sb-it-' + (row.id != null ? row.id : Date.now()),
            supabaseId: row.id,
            kategoriId: kategoriIdBul(row.kategori),
            kategoriAd: row.kategori || '',
            baslik: row.baslik || '—',
            sehir: row.sehir || '—',
            adet: adet,
            termin: termin,
            butce: butceEtiket,
            aciliyet: row.aciliyet || 'standart',
            urunTuru: row.urun_turu || '',
            malzeme: row.malzeme || '',
            dosyaSayisi: row.dosya_sayisi != null ? Number(row.dosya_sayisi) : 0,
            sahipEtiket: row.sahip_etiket || '',
            teklifSayisi: 0,
            acilisTarihi: acilis,
            durum: durumEtiket,
            durumTip: 'bekliyor',
            sonGuncelleme: '—',
            aciklama: aciklama,
            moderasyon: 'onaylandi',
            kaynak: row._kaynak === 'demo' ? 'demo' : 'supabase'
        };
    }

    function teklifSayilariniUygula(counts) {
        counts = counts || {};
        (state.liveIsTalepleri || []).forEach(function (t) {
            var key = t.supabaseId != null ? String(t.supabaseId) : '';
            t.teklifSayisi = key && counts[key] != null ? counts[key] : 0;
        });
    }

    function yukleTeklifSayilariSupabase() {
        if (!window.AurixSupabase || typeof AurixSupabase.getirTeklifSayilari !== 'function') {
            return Promise.resolve();
        }
        if (!AurixSupabase.baglantiHazirMi()) return Promise.resolve();
        return AurixSupabase.getirTeklifSayilari().then(function (res) {
            if (res && res.ok) {
                teklifSayilariniUygula(res.counts);
                renderIsTalepleri();
            }
        }).catch(function () { /* sayılar opsiyonel */ });
    }

    var firmalarYukleInFlight = null;
    var isTalepleriYukleInFlight = null;

    function isTalebiDemoAktifMi() {
        if (window.AurixIsTalebi && typeof AurixIsTalebi.demoModAktifMi === 'function') {
            return !!AurixIsTalebi.demoModAktifMi();
        }
        try {
            var q = new URLSearchParams(window.location.search || '');
            if (q.get('demoIsTalebi') === '1') return true;
        } catch (e) { /* ignore */ }
        var host = String(window.location.hostname || '').toLowerCase();
        return host === 'localhost' || host === '127.0.0.1';
    }

    function yukleAcikIsTalepleriSupabase() {
        var varsayilanHata = 'Açık iş talepleri yüklenemedi. Lütfen daha sonra tekrar deneyin.';
        var filtre = state.isTalebiFiltre || {};

        function demoFallback() {
            if (!isTalebiDemoAktifMi() || !window.AurixIsTalebi ||
                typeof AurixIsTalebi.getDemoTalepler !== 'function') {
                return [];
            }
            return (AurixIsTalebi.getDemoTalepler() || []).map(function (d) {
                return supabaseIsTalebiMap(Object.assign({}, d, { _kaynak: 'demo' }));
            });
        }

        if (!window.AurixSupabase || typeof AurixSupabase.getirAcikIsTalepleri !== 'function') {
            state.isTalepleriYukleniyor = false;
            state.isTalepleriHata = null;
            state.liveIsTalepleri = demoFallback();
            if (!state.liveIsTalepleri.length) {
                state.isTalepleriHata = 'Bağlantı kurulamadı. Sayfayı yenileyip tekrar deneyin.';
            }
            renderIsTalepleri();
            return Promise.resolve();
        }
        if (!AurixSupabase.baglantiHazirMi()) {
            state.isTalepleriYukleniyor = false;
            state.isTalepleriHata = null;
            state.liveIsTalepleri = demoFallback();
            if (!state.liveIsTalepleri.length) {
                state.isTalepleriHata = 'Bağlantı kurulamadı. Sayfayı yenileyip tekrar deneyin.';
            }
            renderIsTalepleri();
            return Promise.resolve();
        }
        if (isTalepleriYukleInFlight) return isTalepleriYukleInFlight;

        state.isTalepleriYukleniyor = true;
        renderIsTalepleri();
        var listePromise;
        if (window.AurixIsTalebiService && typeof AurixIsTalebiService.listele === 'function') {
            listePromise = AurixIsTalebiService.listele({
                kategori: filtre.kategori || null,
                sehir: filtre.sehir || null,
                aciliyet: filtre.aciliyet || null,
                limit: 40,
                offset: 0
            }).then(function (res) {
                if (res && res.ok) {
                    var items = res.items || res.data || [];
                    return { ok: true, data: items };
                }
                return AurixSupabase.getirAcikIsTalepleri();
            }).catch(function () {
                return AurixSupabase.getirAcikIsTalepleri();
            });
        } else {
            listePromise = AurixSupabase.getirAcikIsTalepleri();
        }

        isTalepleriYukleInFlight = listePromise.then(function (res) {
            state.isTalepleriYukleniyor = false;
            isTalepleriYukleInFlight = null;
            if (!res || !res.ok) {
                var demo = demoFallback();
                if (demo.length) {
                    state.isTalepleriHata = null;
                    state.liveIsTalepleri = demo;
                    renderIsTalepleri();
                    return;
                }
                state.isTalepleriHata = (res && res.error) ? String(res.error) : varsayilanHata;
                state.liveIsTalepleri = [];
                renderIsTalepleri();
                return;
            }
            state.isTalepleriHata = null;
            state.liveIsTalepleri = (res.data || []).map(supabaseIsTalebiMap);
            renderIsTalepleri();
            return yukleTeklifSayilariSupabase();
        }).catch(function () {
            state.isTalepleriYukleniyor = false;
            isTalepleriYukleInFlight = null;
            state.isTalepleriHata = varsayilanHata;
            state.liveIsTalepleri = [];
            renderIsTalepleri();
        });
        return isTalepleriYukleInFlight;
    }

    function yukleFirmalarSupabase() {
        var varsayilanHata = 'Firmalar yüklenemedi. Lütfen daha sonra tekrar deneyin.';

        if (!window.AurixSupabase || typeof AurixSupabase.getirDogrulanmisFirmalar !== 'function') {
            state.firmalarYukleniyor = false;
            state.firmalarHata = 'Bağlantı kurulamadı. Sayfayı yenileyip tekrar deneyin.';
            state.liveFirmalar = [];
            renderVitrin();
            renderFirmaBolumleri();
            renderKategoriGruplari();
            renderSponsorAnaSayfa();
            return Promise.resolve();
        }
        if (!AurixSupabase.baglantiHazirMi()) {
            state.firmalarYukleniyor = false;
            state.firmalarHata = 'Bağlantı kurulamadı. Sayfayı yenileyip tekrar deneyin.';
            state.liveFirmalar = [];
            renderVitrin();
            renderFirmaBolumleri();
            renderKategoriGruplari();
            renderSponsorAnaSayfa();
            return Promise.resolve();
        }
        if (firmalarYukleInFlight) return firmalarYukleInFlight;

        state.firmalarYukleniyor = true;
        renderVitrin(false);
        renderFirmaBolumleri();
        firmalarYukleInFlight = AurixSupabase.getirDogrulanmisFirmalar().then(function (res) {
            state.firmalarYukleniyor = false;
            firmalarYukleInFlight = null;
            if (!res || !res.ok) {
                state.firmalarHata = (res && res.error) ? String(res.error) : varsayilanHata;
                state.liveFirmalar = [];
                renderVitrin();
                renderFirmaBolumleri();
                renderKategoriGruplari();
                renderSponsorAnaSayfa();
                return;
            }
            state.firmalarHata = null;
            state.liveFirmalar = (res.data || []).map(supabaseFirmaMap);
            renderVitrin();
            renderFirmaBolumleri();
            renderKategoriGruplari();
            renderSponsorAnaSayfa();
        }).catch(function () {
            state.firmalarYukleniyor = false;
            firmalarYukleInFlight = null;
            state.firmalarHata = varsayilanHata;
            state.liveFirmalar = [];
            renderVitrin();
            renderFirmaBolumleri();
            renderKategoriGruplari();
            renderSponsorAnaSayfa();
        });
        return firmalarYukleInFlight;
    }

    var canliVeriYuklendi = false;
    var canliVeriInFlight = null;

    function heroIstatistikCanliListeden() {
        state.istatistikYukleniyor = false;
        var firmaN = Array.isArray(state.liveFirmalar) ? state.liveFirmalar.length : 0;
        var isN = Array.isArray(state.liveIsTalepleri) ? state.liveIsTalepleri.length : 0;
        state.liveIstatistik = { firma: firmaN, isTalep: isN };
        renderHeroIstatistikler({ firma: firmaN, isTalep: isN });
    }

    function yukleCanliVerilerSupabase(opts) {
        opts = opts || {};
        /* Sayfa açılışında bir kez; zorla yenileme yalnızca opts.force ile */
        if (canliVeriYuklendi && !opts.force) {
            return canliVeriInFlight || Promise.resolve();
        }
        if (canliVeriInFlight) return canliVeriInFlight;
        canliVeriYuklendi = true;
        /* Ayrı istatistik COUNT yok — firmalar/is_talepleri en fazla 1’er GET */
        canliVeriInFlight = Promise.all([
            yukleFirmalarSupabase(),
            yukleAcikIsTalepleriSupabase()
        ]).then(function () {
            heroIstatistikCanliListeden();
            canliVeriInFlight = null;
            deepLinkFirmaProfilIsle();
        }).catch(function () {
            heroIstatistikCanliListeden();
            canliVeriInFlight = null;
            deepLinkFirmaProfilIsle();
        });
        return canliVeriInFlight;
    }

    function firmaKartAnaProHtml(firma, kapakAttrs) {
        var kat = kategoriBul(firma.kategoriId);
        var aciklama = (firma.aciklama || '').trim();

        return '<article class="firma-kart firma-kart--ana firma-kart--kompakt" data-id="' + esc(firma.id) + '">' +
            firmaAnaKapakHtml(firma, firma.ad, kapakAttrs) +
            '<div class="firma-kart__govde">' +
            '<div class="firma-kart__baslik-satir">' +
            '<h3 class="firma-kart__ad">' + esc(firma.ad) + '</h3>' +
            '<span class="firma-kart__dogrulandi firma-kart__dogrulandi--inline">Yayında</span>' +
            '</div>' +
            firmaPuanEtiketiHtml(firma) +
            '<p class="firma-kart__hizmet">' + esc(kat.ad) + '</p>' +
            '<p class="firma-kart__sehir">' + esc(firma.sehir) + '</p>' +
            (aciklama ? '<p class="firma-kart__aciklama firma-kart__aciklama--kisa">' + esc(aciklama) + '</p>' : '') +
            '<div class="firma-kart__aksiyon firma-kart__aksiyon--kompakt">' +
            '<button type="button" class="btn btn--primary btn--sm" data-teklif="' + esc(firma.id) + '">Teklif Al</button>' +
            '<button type="button" class="btn btn--ghost btn--sm" data-detay="' + esc(firma.id) + '">Profili Gör</button>' +
            '</div></div></article>';
    }

    function firmaPuanEtiketiHtml(firma) {
        if (!firma || !firma.yorumSayisi) return '';
        return '<span class="firma-kart__puan" title="' + esc(String(firma.yorumSayisi)) + ' değerlendirme">' +
            esc(yildizGoster(firma.puan)) + ' <span class="firma-kart__puan--sayi">(' +
            esc(String(firma.yorumSayisi)) + ')</span></span>';
    }

    function firmaGuvenHtml(firma) {
        var puanHtml = firmaPuanEtiketiHtml(firma);
        if (firma.durum === 'onaylandi') {
            return '<div class="firma-kart__puan-alan"><span class="firma-kart__dogrulandi">Yayında</span>' +
                puanHtml + '</div>';
        }
        if (puanHtml) {
            return '<div class="firma-kart__puan-alan">' + puanHtml + '</div>';
        }
        return '';
    }

    function firmaKartHtml(firma, opts) {
        opts = opts || {};
        var kapakAttrs = opts.kapakAttrs;
        if (opts.anaSayfa && firma.durum === 'onaylandi') {
            return firmaKartAnaProHtml(firma, kapakAttrs);
        }
        var kat = kategoriBul(firma.kategoriId);
        var anaSayfa = !!opts.anaSayfa;
        var premiumCls = (!anaSayfa && firma.premium) ? ' firma-kart--premium' : '';
        var partnerBadge = (!anaSayfa && firma.sponsor) ? '<span class="firma-kart__partner">ÖNE ÇIKAN</span>' : '';
        var dogrulandi = (!anaSayfa && firma.durum === 'onaylandi')
            ? '<span class="firma-kart__dogrulandi">Yayında</span>'
            : (anaSayfa ? '' : '');
        var premiumEtiket = (!anaSayfa && firma.premium) ? '<span class="firma-kart__premium">PREMIUM</span>' : '';
        var gorselIcerik = firmaGorselAlaniHtml(firma, firma.ad, {
            imgClass: 'firma-kart__gorsel-img',
            width: 400,
            height: 200,
            kapakAttrs: kapakAttrs
        });
        var guvenHtml = firmaGuvenHtml(firma);
        var birincilBtn = anaSayfa
            ? '<button type="button" class="btn btn--primary btn--sm" data-teklif="' + esc(firma.id) + '">Teklif Al</button>'
            : '<button type="button" class="btn btn--ghost btn--sm" data-detay="' + esc(firma.id) + '">Detayları Gör</button>';

        return '<article class="firma-kart' + premiumCls + (anaSayfa ? ' firma-kart--ana' : '') + '" data-id="' + esc(firma.id) + '">' +
            premiumEtiket + partnerBadge + dogrulandi +
            '<div class="firma-kart__gorsel">' + gorselIcerik + '</div>' +
            '<div class="firma-kart__govde">' +
            '<div class="firma-kart__kat-rozet">' +
            '<span class="firma-kart__kat-ikon">' + kat.ikon + '</span>' +
            '<span class="firma-kart__kat-ad">' + esc(kat.ad) + '</span>' +
            '</div>' +
            '<div class="firma-kart__ust">' +
            '<h3 class="firma-kart__ad">' + esc(firma.ad) + '</h3>' +
            '<span class="firma-kart__sehir">' + esc(firma.sehir) + '</span>' +
            '</div>' +
            guvenHtml +
            '<div class="firma-kart__aksiyon">' + birincilBtn +
            '</div></div></article>';
    }

    function firmaKartVitrinHtml(firma, kapakAttrs) {
        var kat = kategoriBul(firma.kategoriId);
        var gorselIcerik = firmaGorselAlaniHtml(firma, firma.ad, {
            imgClass: 'firma-kart__gorsel-img',
            width: 400,
            height: 200,
            kapakAttrs: kapakAttrs
        });
        var logoSrc = firma.logo ? safeUrl(firma.logo, '') : '';
        var logoIcerik = logoSrc
            ? '<img class="aurix-img-fallback" src="' + esc(logoSrc) + '" alt="" width="48" height="48" loading="lazy" decoding="async" data-remove-parent=".firma-kart__logo">'
            : '<span class="firma-kart__logo-harf">' + esc(firmaBasHarfleri(firma.ad)) + '</span>';
        var aciklama = (firma.aciklama || '').trim();
        var dogrulandiBadge = '<span class="firma-kart__dogrulandi firma-kart__dogrulandi--vitrin">Yayında</span>';

        return '<article class="firma-kart firma-kart--vitrin" data-id="' + esc(firma.id) + '">' +
            '<div class="firma-kart__gorsel">' + gorselIcerik + '</div>' +
            '<div class="firma-kart__govde">' +
            '<div class="firma-kart__kimlik">' +
            '<div class="firma-kart__logo">' + logoIcerik + '</div>' +
            '<div class="firma-kart__kimlik-metin">' +
            '<div class="firma-kart__baslik-satir">' +
            '<h3 class="firma-kart__ad">' + esc(firma.ad || '—') + '</h3>' +
            dogrulandiBadge +
            '</div>' +
            '<div class="firma-kart__meta">' +
            '<span class="firma-kart__sehir">' + esc(firma.sehir || '—') + '</span>' +
            '<span class="firma-kart__kat-rozet">' +
            '<span class="firma-kart__kat-ikon">' + kat.ikon + '</span>' +
            '<span class="firma-kart__kat-ad">' + esc(kat.ad || '—') + '</span>' +
            '</span>' + firmaPuanEtiketiHtml(firma) + '</div></div></div>' +
            '<p class="firma-kart__aciklama">' + esc(aciklama || '—') + '</p>' +
            '<div class="firma-kart__aksiyon">' +
            '<button type="button" class="btn btn--ghost btn--sm" data-detay="' + esc(firma.id) + '">Profili Gör</button>' +
            '<button type="button" class="btn btn--primary btn--sm" data-teklif="' + esc(firma.id) + '">Teklif Gönder</button>' +
            '</div></div></article>';
    }

    function renderVitrinSayfalama(toplam, aktifSayfa, sayfaBoyutu) {
        var nav = $('vitrinSayfalama');
        if (!nav) return;
        var toplamSayfa = Math.max(1, Math.ceil(toplam / sayfaBoyutu));
        if (toplamSayfa <= 1) {
            nav.innerHTML = '';
            nav.hidden = true;
            return;
        }
        nav.hidden = false;
        var html = '<button type="button" class="vitrin-sayfa-btn" data-sayfa="prev"' +
            (aktifSayfa <= 1 ? ' disabled' : '') + ' aria-label="Önceki sayfa">‹</button>';
        for (var i = 1; i <= toplamSayfa; i++) {
            html += '<button type="button" class="vitrin-sayfa-btn' +
                (i === aktifSayfa ? ' vitrin-sayfa-btn--aktif' : '') +
                '" data-sayfa="' + i + '" aria-label="Sayfa ' + i + '"' +
                (i === aktifSayfa ? ' aria-current="page"' : '') + '>' + i + '</button>';
        }
        html += '<button type="button" class="vitrin-sayfa-btn" data-sayfa="next"' +
            (aktifSayfa >= toplamSayfa ? ' disabled' : '') + ' aria-label="Sonraki sayfa">›</button>';
        nav.innerHTML = html;
    }

    function baglaVitrinSayfalama(toplam, sayfaBoyutu) {
        var nav = $('vitrinSayfalama');
        if (!nav) return;
        nav.querySelectorAll('.vitrin-sayfa-btn').forEach(function (btn) {
            btn.addEventListener('click', function () {
                if (btn.disabled) return;
                var hedef = btn.getAttribute('data-sayfa');
                var toplamSayfa = Math.max(1, Math.ceil(toplam / sayfaBoyutu));
                if (hedef === 'prev') state.vitrin.sayfa = Math.max(1, state.vitrin.sayfa - 1);
                else if (hedef === 'next') state.vitrin.sayfa = Math.min(toplamSayfa, state.vitrin.sayfa + 1);
                else state.vitrin.sayfa = parseInt(hedef, 10) || 1;
                renderVitrin(false);
                var grid = $('vitrinGrid');
                if (grid) grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
        });
    }

    function firmalariBolumeGore(kategoriIds, limit) {
        var list = onayliFirmalar().filter(function (f) {
            return kategoriIds.indexOf(f.kategoriId) !== -1;
        });
        list.sort(function (a, b) {
            if (a.premium !== b.premium) return a.premium ? -1 : 1;
            if (a.sponsor !== b.sponsor) return a.sponsor ? -1 : 1;
            return (b.puan || 0) - (a.puan || 0);
        });
        return typeof limit === 'number' ? list.slice(0, limit) : list;
    }

    function renderFirmaBolumleri() {
        if (!AURIX_DATA.FIRMA_BOLUMLERI) return;
        AURIX_DATA.FIRMA_BOLUMLERI.forEach(function (bolum, bolumSira) {
            var el = $(bolum.gridId);
            if (!el) return;
            if (state.firmalarYukleniyor) {
                if (el.querySelector('.firma-kart')) return;
                el.innerHTML = listeSkeletonHtml('firma', bolum.gridId === 'ureticilerGrid' ? 3 : 3);
                return;
            }
            if (state.firmalarHata && !onayliFirmalar().length) {
                el.innerHTML = '<p class="bolum-bos bolum-bos--hata" role="alert">' +
                    esc(state.firmalarHata) + '</p>';
                return;
            }
            var limit = bolum.gridId === 'ureticilerGrid' ? 3 : 6;
            var list = firmalariBolumeGore(bolum.kategoriler, limit);
            var kapak = createKapakSirasi();
            el.innerHTML = list.length
                ? list.map(function (f) {
                    return firmaKartHtml(f, {
                        anaSayfa: bolum.gridId === 'ureticilerGrid',
                        kapakAttrs: kapak.attrs(f)
                    });
                }).join('')
                : listeBosHtml({
                    baslik: 'Firmanızı kaydedin',
                    metin: 'Atölyenizi kaydedin; başvurunuz onaylandıktan sonra firmanız burada görünür.',
                    /* Tek düğme: yalnız ilk bölümde ve hiç onaylı firma yokken */
                    ctaId: (bolumSira === 0 && !onayliFirmalar().length) ? 'firmaBosCta_' + bolum.gridId : '',
                    ctaLabel: 'Firmanı Kaydet'
                });
            var firmaBosBtn = $('firmaBosCta_' + bolum.gridId);
            if (firmaBosBtn) firmaBosBtn.addEventListener('click', firmaBasvuruModalAc);
            baglaKartEventleri(el);
        });
    }

    function guncelleSehirChipAktif() {
        var sehir = state.filtre.sehir || '';
        document.querySelectorAll('#filtreSehirChips .filtre-chip').forEach(function (btn) {
            btn.classList.toggle('filtre-chip--aktif', (btn.getAttribute('data-sehir') || '') === sehir);
        });
    }

    function guncelleFiltreChipAktif() {
        var grupId = state.filtre.grupId || '';
        var katId = state.filtre.kategoriId || '';
        document.querySelectorAll('#filtreGrupChips .filtre-chip').forEach(function (btn) {
            var bg = btn.getAttribute('data-grup') || '';
            var bk = btn.getAttribute('data-kat') || '';
            var aktif = bk ? (bk === katId) : (!katId && bg === grupId);
            btn.classList.toggle('filtre-chip--aktif', aktif);
        });
        var sehirSel = $('filtreSehir');
        if (sehirSel) sehirSel.value = state.filtre.sehir || '';
        guncelleSehirChipAktif();
    }

    function renderSehirChips() {
        var el = $('filtreSehirChips');
        if (!el || !AURIX_DATA.SEHIRLER) return;

        var html = '<button type="button" class="filtre-chip filtre-chip--sehir' +
            (!state.filtre.sehir ? ' filtre-chip--aktif' : '') +
            '" data-sehir="">Tümü</button>';
        AURIX_DATA.SEHIRLER.forEach(function (s) {
            html += '<button type="button" class="filtre-chip filtre-chip--sehir' +
                (state.filtre.sehir === s ? ' filtre-chip--aktif' : '') +
                '" data-sehir="' + esc(s) + '">' + esc(s) + '</button>';
        });
        el.innerHTML = html;

        el.querySelectorAll('.filtre-chip').forEach(function (btn) {
            btn.addEventListener('click', function () {
                state.filtre.sehir = btn.getAttribute('data-sehir') || '';
                var sehirSel = $('filtreSehir');
                if (sehirSel) sehirSel.value = state.filtre.sehir;
                guncelleSehirChipAktif();
                vitrinSayfaSifirla();
                renderVitrin();
            });
        });
    }

    function renderFiltreChips() {
        var grupEl = $('filtreGrupChips');
        if (!grupEl) return;

        grupEl.innerHTML = (AURIX_DATA.FILTRE_GRUPLARI || []).map(function (g) {
            return '<button type="button" class="filtre-chip' + (!state.filtre.grupId && !state.filtre.kategoriId && g.id === '' ? ' filtre-chip--aktif' : '') + '" data-grup="' + g.id + '">' + g.baslik + '</button>';
        }).join('');

        grupEl.querySelectorAll('.filtre-chip').forEach(function (btn) {
            btn.addEventListener('click', function () {
                state.filtre.grupId = btn.getAttribute('data-grup') || '';
                state.filtre.kategoriId = '';
                guncelleFiltreChipAktif();
                vitrinSayfaSifirla();
                renderVitrin();
            });
        });

        guncelleFiltreChipAktif();
    }

    function renderVitrin(sayfaSifirla) {
        if (sayfaSifirla !== false) vitrinSayfaSifirla();
        var el = $('vitrinGrid');
        var sayac = $('vitrinSayac');
        var siralamaSel = $('vitrinSiralama');
        if (!el) return;

        if (siralamaSel && siralamaSel.value !== state.vitrin.siralama) {
            siralamaSel.value = state.vitrin.siralama;
        }

        if (state.firmalarHata) {
            if (sayac) sayac.textContent = '';
            el.innerHTML = '<p class="bolum-bos bolum-bos--hata" role="alert">' +
                esc(state.firmalarHata) + '</p>';
            renderVitrinSayfalama(0, 1, state.vitrin.boyut || 9);
            return;
        }

        if (state.firmalarYukleniyor) {
            if (sayac) sayac.textContent = '';
            if (el.querySelector('.firma-kart')) return;
            el.innerHTML = listeSkeletonHtml('firma', 6);
            renderVitrinSayfalama(0, 1, state.vitrin.boyut || 9);
            return;
        }

        var list = siraliVitrinFirmalari(filtreliFirmalar());
        var boyut = state.vitrin.boyut || 9;
        var toplamSayfa = Math.max(1, Math.ceil(list.length / boyut));
        if (state.vitrin.sayfa > toplamSayfa) state.vitrin.sayfa = toplamSayfa;
        if (state.vitrin.sayfa < 1) state.vitrin.sayfa = 1;

        var baslangic = (state.vitrin.sayfa - 1) * boyut;
        var sayfaList = list.slice(baslangic, baslangic + boyut);

        if (sayac) {
            if (!list.length) {
                if (!onayliFirmalar().length) {
                    sayac.textContent = '';
                } else if (filtreAktifMi()) {
                    sayac.textContent = 'Aramanıza uygun firma bulunamadı.';
                } else {
                    sayac.textContent = '';
                }
            } else if (list.length <= boyut) {
                sayac.textContent = list.length + ' firma listeleniyor';
            } else {
                sayac.textContent = list.length + ' firma · Sayfa ' + state.vitrin.sayfa + ' / ' + toplamSayfa;
            }
        }

        if (!sayfaList.length) {
            if (!onayliFirmalar().length) {
                el.innerHTML = listeBosHtml({
                    baslik: 'Firmanızı kaydedin',
                    metin: 'Atölyenizi kaydedin; başvurunuz onaylandıktan sonra firmanız burada görünür.',
                    ctaId: 'firmaBosCtaVitrin',
                    ctaLabel: 'Firmanı Kaydet'
                });
                var firmaBosVitrinBtn = $('firmaBosCtaVitrin');
                if (firmaBosVitrinBtn) firmaBosVitrinBtn.addEventListener('click', firmaBasvuruModalAc);
            } else {
                el.innerHTML = listeBosHtml({
                    baslik: 'Sonuç bulunamadı',
                    metin: 'Bu filtrelere uygun firma yok. Filtreleri değiştirip tekrar deneyin.'
                });
            }
            renderVitrinSayfalama(list.length, state.vitrin.sayfa, boyut);
            return;
        }

        var kapak = createKapakSirasi();
        el.innerHTML = sayfaList.map(function (f) { return firmaKartVitrinHtml(f, kapak.attrs(f)); }).join('');
        baglaKartEventleri(el);
        renderVitrinSayfalama(list.length, state.vitrin.sayfa, boyut);
        baglaVitrinSayfalama(list.length, boyut);
    }

    function renderKategoriGruplari() {
        var el = $('kategoriGruplari');
        if (!el) return;
        var anaListe = AURIX_DATA.ESNAF_ANA_KATEGORILER;

        if (anaListe && anaListe.length) {
            el.className = 'esnaf-kategori-grid kategori-gruplar--fuar esnaf-kategori-grid--adet-' + anaListe.length;
            el.innerHTML = anaListe.map(function (item) {
                var firmaSay = kategoriFirmaSayisiGoster(item);
                var isSay = kategoriIsSayisi(item);
                return '<button type="button" class="esnaf-kategori-kutu esnaf-kategori-kutu--pro" data-kat="' + item.id + '">' +
                    '<span class="esnaf-kategori-kutu__ikon-buyuk" aria-hidden="true">' + item.sembol + '</span>' +
                    '<span class="esnaf-kategori-kutu__ad">' + item.ad + '</span>' +
                    '<span class="esnaf-kategori-kutu__sayilar">' +
                    '<span><strong>' + firmaSay + '</strong> firma</span>' +
                    '<span><strong>' + isSay + '</strong> açık iş</span></span>' +
                    '<span class="esnaf-kategori-kutu__aciklama">' + (item.aciklama || '') + '</span></button>';
            }).join('');
        } else {
            el.className = 'kategori-gruplar kategori-gruplar--fuar';
            el.innerHTML = AURIX_DATA.KATEGORI_GRUPLARI.map(function (grup) {
                var chips = grup.kategoriler.map(function (kid) {
                    var k = kategoriBul(kid);
                    return '<button type="button" class="kategori-chip" data-kat="' + kid + '">' + k.ikon + ' ' + k.ad + '</button>';
                }).join('');
                return '<div class="kategori-grup">' +
                    '<div class="kategori-grup__baslik"><span class="kategori-grup__ikon">' + grup.ikon + '</span>' + grup.baslik + '</div>' +
                    '<div class="kategori-grup__liste">' + chips + '</div></div>';
            }).join('');
        }

        el.querySelectorAll('[data-kat]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var kid = btn.getAttribute('data-kat');
                var item = (AURIX_DATA.ESNAF_ANA_KATEGORILER || []).find(function (k) { return k.id === kid; });
                if (item && item.ozelSayfa === 'malzeme') {
                    sayfaGoster('malzeme');
                    return;
                }
                var grup = kategoriGrupBul(kid);
                state.filtre.kategoriId = kid;
                state.filtre.grupId = grup ? grup.id : '';
                guncelleFiltreChipAktif();
                vitrinSayfaSifirla();
                renderVitrin();
                sayfaGoster('firmalar');
            });
        });
    }

    function initIsTalebiFiltreler() {
        var wrap = $('isTalebiFiltreler');
        var katSel = $('isTalepFiltreKategori');
        var sehirSel = $('isTalepFiltreSehir');
        var acilSel = $('isTalepFiltreAciliyet');
        if (!wrap) return;
        wrap.hidden = false;
        if (katSel && !katSel.getAttribute('data-filled')) {
            var kats = (window.AurixIsTalebi && AurixIsTalebi.IS_KATEGORILERI) || [];
            var katGruplar = (window.AurixIsTalebi && AurixIsTalebi.IS_KATEGORI_GRUPLARI) || [];
            var katEkle = function (kap, k) {
                var opt = document.createElement('option');
                opt.value = k.ad;
                opt.textContent = k.ad;
                kap.appendChild(opt);
            };
            var katKullanilan = {};
            katGruplar.forEach(function (g) {
                var og = document.createElement('optgroup');
                og.label = g.ad;
                g.slugs.forEach(function (slug) {
                    kats.forEach(function (k) {
                        if (k.slug === slug) { katEkle(og, k); katKullanilan[slug] = true; }
                    });
                });
                if (og.children.length) katSel.appendChild(og);
            });
            /* Gruplarda olmayan kategori varsa düz olarak sona eklenir (kaybolmaz) */
            kats.forEach(function (k) {
                if (!katKullanilan[k.slug]) katEkle(katSel, k);
            });
            katSel.setAttribute('data-filled', '1');
        }
        if (sehirSel && !sehirSel.getAttribute('data-filled')) {
            (AURIX_DATA.SEHIRLER || []).forEach(function (s) {
                var opt = document.createElement('option');
                opt.value = s;
                opt.textContent = s;
                sehirSel.appendChild(opt);
            });
            sehirSel.setAttribute('data-filled', '1');
        }
        function uygula() {
            state.isTalebiFiltre = {
                kategori: (katSel && katSel.value) || '',
                sehir: (sehirSel && sehirSel.value) || '',
                aciliyet: (acilSel && acilSel.value) || ''
            };
            yukleAcikIsTalepleriSupabase();
        }
        if (katSel && !katSel.getAttribute('data-bound')) {
            katSel.addEventListener('change', uygula);
            katSel.setAttribute('data-bound', '1');
        }
        if (sehirSel && !sehirSel.getAttribute('data-bound')) {
            sehirSel.addEventListener('change', uygula);
            sehirSel.setAttribute('data-bound', '1');
        }
        if (acilSel && !acilSel.getAttribute('data-bound')) {
            acilSel.addEventListener('change', uygula);
            acilSel.setAttribute('data-bound', '1');
        }
    }

    function renderIsTalepleri() {
        var el = $('isTalepleriGrid');
        if (!el) return;

        if (state.isTalepleriHata) {
            el.innerHTML = '<p class="bolum-bos bolum-bos--hata" role="alert">' +
                esc(state.isTalepleriHata) + '</p>';
            return;
        }

        if (state.isTalepleriYukleniyor) {
            if (el.querySelector('.is-talep-kart')) return;
            el.innerHTML = listeSkeletonHtml('is', 3);
            return;
        }

        var liste = onayliIsTalepleri();
        if (!liste.length) {
            var aktifFiltre = state.isTalebiFiltre || {};
            var filtreVarMi = !!(aktifFiltre.kategori || aktifFiltre.sehir || aktifFiltre.aciliyet);
            if (filtreVarMi) {
                el.innerHTML = listeBosHtml({
                    baslik: 'Sonuç bulunamadı',
                    metin: 'Bu filtrelere uygun iş talebi yok. Filtreleri değiştirip tekrar deneyin.'
                });
            } else {
                el.innerHTML = listeBosHtml({
                    baslik: 'Henüz yayında iş talebi yok',
                    metin: 'İlk talebi siz oluşturun.',
                    ctaId: 'isTalepBosCta',
                    ctaLabel: 'İş Talebi Oluştur'
                });
                var ctaBtn = $('isTalepBosCta');
                if (ctaBtn) ctaBtn.addEventListener('click', isTalepModalAc);
            }
            return;
        }

        el.innerHTML = liste.map(function (talep) {
            var kat = kategoriBul(talep.kategoriId);
            var katAd = talep.kategoriAd || kat.ad || '—';
            var ozet = String(talep.aciklama || '')
                .split(/\n+/)
                .filter(function (s) { return s && !/^(Adet|Teslim|Bütçe)/i.test(s.trim()); })
                .join(' ')
                .trim();
            var aciliyet = String(talep.aciliyet || 'standart');
            var aciliyetEtiket = aciliyet === 'acil' ? 'Acil' : (aciliyet === 'oncelikli' ? 'Öncelikli' : 'Standart');
            var dosyaRozet = (talep.dosyaSayisi > 0)
                ? '<span class="is-talep-kart__rozet">Dosya var</span>'
                : '';
            var sahip = talep.sahipEtiket
                ? '<span class="is-talep-kart__sahip">' + esc(talep.sahipEtiket) + '</span>'
                : '';
            var detayId = talep.supabaseId != null ? String(talep.supabaseId) : String(talep.id);
            return '<article class="is-talep-kart is-talep-kart--pro" data-is-id="' + esc(talep.id) + '">' +
                '<div class="is-talep-kart__ust">' +
                '<div class="is-talep-kart__baslik-grup">' +
                '<h3 class="is-talep-kart__baslik">' + esc(talep.baslik || '—') + '</h3>' +
                '<span class="is-talep-kart__sehir">' + esc(talep.sehir || '—') + '</span></div>' +
                '<span class="is-talep-kart__kat">' + esc(katAd) + '</span></div>' +
                '<div class="is-talep-kart__meta-satir">' +
                '<span class="is-talep-kart__durum">' + esc(talep.durum || 'Teklif bekliyor') + '</span>' +
                '<span class="is-talep-kart__aciliyet is-talep-kart__aciliyet--' + esc(aciliyet) + '">' + esc(aciliyetEtiket) + '</span>' +
                dosyaRozet + sahip +
                '</div>' +
                (ozet ? '<p class="is-talep-kart__ozet">' + esc(ozet) + '</p>' : '') +
                '<ul class="is-talep-kart__detaylar is-talep-kart__detaylar--odak">' +
                '<li class="is-talep-kart__acilis"><span>Yayın</span><strong>' + esc(talep.acilisTarihi || '—') + '</strong></li>' +
                '<li><span>Teslim</span><strong>' + esc(talep.termin || '—') + '</strong></li>' +
                '<li><span>Bütçe</span><strong>' + esc(talep.butce || 'Teklif bekliyor') + '</strong></li>' +
                '</ul>' +
                '<div class="is-talep-kart__aksiyon">' +
                '<button type="button" class="btn btn--ghost btn--sm" data-is-detay="' + esc(detayId) + '">Detay</button>' +
                '<button type="button" class="btn btn--primary btn--sm is-talep-kart__btn" data-teklif-is="' + esc(talep.id) + '">Teklif Ver</button>' +
                '</div>' +
                '</article>';
        }).join('');
        el.querySelectorAll('[data-is-detay]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var id = btn.getAttribute('data-is-detay');
                if (window.AurixIsTalebi && typeof AurixIsTalebi.openDetail === 'function') {
                    AurixIsTalebi.openDetail(id);
                }
            });
        });
        el.querySelectorAll('[data-teklif-is]').forEach(function (btn) {
            btn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                var id = btn.getAttribute('data-teklif-is');
                teklifModalAc(id);
            });
        });
    }

    function renderCanliAktivite() {
        var el = $('canliAktiviteListe');
        if (!el) return;
        el.innerHTML = '';
        var bolum = el.closest('.bolum--canli-aktivite') || document.getElementById('canli-aktivite');
        if (bolum) bolum.hidden = true;
    }

    function initCanliAktiviteCanli() {
        /* Sahte canlı aktivite akışı kaldırıldı */
    }

    function malzemeUrunDurumEtiket(urun) {
        var ham = String(urun.urunDurum || urun.condition || '').trim().toLocaleLowerCase('tr-TR');
        if (!ham) return '';
        if (ham === 'sıfır' || ham === 'sifir' || ham === 'yeni') return 'Sıfır';
        if (ham === '2. el' || ham === '2 el' || ham === 'ikinci el' || ham === 'ikinciel') return '2. El';
        return '';
    }

    function malzemeKartHtml(urun) {
        var kat = malzemeKategoriBul(urun.kategoriId);
        var yedek = safeImageUrl('assets/images/malzeme.jpg', 'assets/images/malzeme.jpg');
        var gorsel = safeImageUrl(urun.gorsel, yedek);
        var durumEtiket = malzemeUrunDurumEtiket(urun);
        var sehir = (urun.sehir || '').trim();
        return '<article class="malzeme-kart" data-malzeme-id="' + esc(urun.id) + '">' +
            '<div class="malzeme-kart__gorsel">' +
            '<img class="aurix-img-fallback" src="' + esc(gorsel) + '" alt="' + esc(urun.baslik) + '" width="320" height="200" loading="lazy" decoding="async" data-fallback-src="' + esc(yedek) + '" data-fallback-final="' + esc(yedek) + '">' +
            (durumEtiket ? '<span class="malzeme-kart__urun-durum">' + esc(durumEtiket) + '</span>' : '') +
            '</div>' +
            '<div class="malzeme-kart__govde">' +
            '<span class="malzeme-kart__kat">' + esc(kat.ad) + '</span>' +
            '<h3 class="malzeme-kart__baslik">' + esc(urun.baslik) + '</h3>' +
            '<div class="malzeme-kart__meta">' +
            '<span class="malzeme-kart__fiyat">' + esc(urun.fiyat) + '</span>' +
            (sehir ? '<span class="malzeme-kart__sehir">' + esc(sehir) + '</span>' : '') +
            '</div>' +
            '<button type="button" class="btn btn--ghost btn--sm malzeme-kart__btn" data-malzeme-detay="' + esc(urun.id) + '">Detayları Gör</button>' +
            '</div></article>';
    }

    function filtreliMalzemeUrunleri() {
        var list = onayliMalzemeler();
        var arama = (state.malzeme.arama || '').toLocaleLowerCase('tr-TR');
        var katId = state.malzeme.kategoriId;
        return list.filter(function (u) {
            if (katId && u.kategoriId !== katId) return false;
            if (!arama) return true;
            var kat = malzemeKategoriBul(u.kategoriId);
            var metin = ((u.baslik || '') + ' ' + (u.satici || '') + ' ' + (u.sehir || '') + ' ' + kat.ad).toLocaleLowerCase('tr-TR');
            return metin.indexOf(arama) !== -1;
        });
    }

    function renderMalzemePazari() {
        var chipEl = $('malzemeKategoriChips');
        var grid = $('malzemeGrid');
        var sayac = $('malzemeSayac');
        if (!grid) return;

        if (chipEl) {
            var kategoriler = AURIX_DATA.MALZEME_KATEGORILER || [];
            chipEl.innerHTML = '<button type="button" class="malzeme-chip' + (!state.malzeme.kategoriId ? ' malzeme-chip--aktif' : '') + '" data-malzeme-kat="">Tümü</button>' +
                kategoriler.map(function (k) {
                    var aktif = state.malzeme.kategoriId === k.id;
                    return '<button type="button" class="malzeme-chip' + (aktif ? ' malzeme-chip--aktif' : '') + '" data-malzeme-kat="' + k.id + '">' + k.ikon + ' ' + k.ad + '</button>';
                }).join('');
            chipEl.querySelectorAll('[data-malzeme-kat]').forEach(function (btn) {
                btn.addEventListener('click', function () {
                    state.malzeme.kategoriId = btn.getAttribute('data-malzeme-kat') || '';
                    renderMalzemePazari();
                });
            });
        }

        var list = filtreliMalzemeUrunleri();
        if (sayac) {
            sayac.textContent = list.length
                ? (list.length + ' ürün listeleniyor')
                : '';
        }
        if (!list.length) {
            var aramaVar = !!(state.malzeme.arama || state.malzeme.kategoriId);
            grid.innerHTML = listeBosHtml(aramaVar
                ? {
                    baslik: 'Sonuç bulunamadı',
                    metin: 'Bu filtrelere uygun malzeme yok. Filtreleri değiştirip tekrar deneyin.'
                }
                : {
                    baslik: 'Henüz malzeme ilanı yok',
                    metin: 'Onaylı malzeme ilanları burada listelenir.'
                });
            return;
        }
        grid.innerHTML = list.map(malzemeKartHtml).join('');

        grid.querySelectorAll('[data-malzeme-detay]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var id = btn.getAttribute('data-malzeme-detay');
                var urun = onayliMalzemeler().find(function (u) { return String(u.id) === String(id); });
                if (!urun) return;
                var kat = malzemeKategoriBul(urun.kategoriId);
                var durum = malzemeUrunDurumEtiket(urun);
                toast(
                    urun.baslik +
                    ' · ' + kat.ad +
                    (urun.sehir ? ' · ' + urun.sehir : '') +
                    (durum ? ' · ' + durum : '') +
                    ' · ' + (urun.fiyat || ''),
                    'info'
                );
            });
        });
    }

    function renderNedenAurix() {
        var el = $('nedenGrid');
        if (!el || !AURIX_DATA.NEDEN_AURIX) return;
        el.innerHTML = AURIX_DATA.NEDEN_AURIX.map(function (item, i) {
            return '<article class="neden-kart" data-reveal style="--reveal-delay:' + (i * 80) + 'ms">' +
                '<div class="neden-kart__ikon neden-kart__ikon--' + item.ikon + '" aria-hidden="true"></div>' +
                '<h3 class="neden-kart__baslik">' + item.baslik + '</h3>' +
                '<p class="neden-kart__metin">' + item.metin + '</p></article>';
        }).join('');
        initScrollReveal(el);
    }

    function initScrollReveal(container) {
        if (!container) return;
        if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            container.querySelectorAll('[data-reveal]').forEach(function (el) {
                el.classList.add('is-visible');
            });
            return;
        }
        var observer = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (entry.isIntersecting) {
                    entry.target.classList.add('is-visible');
                    observer.unobserve(entry.target);
                }
            });
        }, { threshold: 0.12, rootMargin: '0px 0px -30px 0px' });
        container.querySelectorAll('[data-reveal]').forEach(function (el) {
            observer.observe(el);
        });
    }

    function renderKategoriSelectler() {
        var opts = AURIX_DATA.KATEGORILER.map(function (k) {
            return '<option value="' + k.id + '">' + k.ikon + ' ' + k.ad + '</option>';
        }).join('');
        var sehirOpts = AURIX_DATA.SEHIRLER.map(function (s) {
            return '<option value="' + s + '">' + s + '</option>';
        }).join('');

        var yeniKatOpts = (AURIX_DATA.FIRMA_KAYIT_KATEGORILERI || AURIX_DATA.KATEGORILER).map(function (k) {
            return '<option value="' + k.id + '">' + k.ikon + ' ' + k.ad + '</option>';
        }).join('');
        var firmaBasvuruKat = $('firmaBasvuruKategori');
        if (firmaBasvuruKat) firmaBasvuruKat.innerHTML = '<option value="" selected>Seçin</option>' + yeniKatOpts;
        var firmaBasvuruSehir = $('firmaBasvuruSehir');
        if (firmaBasvuruSehir) firmaBasvuruSehir.innerHTML = '<option value="" selected>Seçin</option>' + sehirOpts;

        var firmaProfilKat = $('firmaProfilKategori');
        if (firmaProfilKat) firmaProfilKat.innerHTML = opts;
        var firmaProfilSehir = $('firmaProfilSehir');
        if (firmaProfilSehir) firmaProfilSehir.innerHTML = sehirOpts;

        var isTalepKat = $('isTalepKategori');
        if (isTalepKat) isTalepKat.innerHTML = opts;
        var isTalepSehir = $('isTalepSehir');
        if (isTalepSehir) isTalepSehir.innerHTML = sehirOpts;

        var adminKayitKat = $('adminKayitKategori');
        if (adminKayitKat) adminKayitKat.innerHTML = '<option value="" selected>Seçin</option>' + yeniKatOpts;
        var adminKayitSehir = $('adminKayitSehir');
        if (adminKayitSehir) adminKayitSehir.innerHTML = '<option value="" selected>Seçin</option>' + sehirOpts;

        var filtreSehir = $('filtreSehir');
        if (filtreSehir) {
            filtreSehir.innerHTML = '<option value="">Tüm Şehirler</option>' + sehirOpts;
            filtreSehir.value = state.filtre.sehir || '';
        }
    }

    function kategoriGrupAdi(kategoriId) {
        var gruplar = AURIX_DATA.FILTRE_GRUPLARI || [];
        for (var i = 0; i < gruplar.length; i++) {
            if (gruplar[i].kategoriler && gruplar[i].kategoriler.indexOf(kategoriId) !== -1) {
                return gruplar[i].baslik;
            }
        }
        return '—';
    }

    function adminDurumEtiket(durum) {
        var map = {
            beklemede: 'Beklemede',
            onaylandi: 'Onaylandı',
            askida: 'Askıda',
            reddedildi: 'Reddedildi'
        };
        return map[durum] || durum;
    }

    function adminTabloSatirlari() {
        var arama = (state.adminArama || '').toLowerCase();
        var kaynak = state.adminBekleyenFirmalar || [];
        return kaynak.filter(function (f) {
            if (state.adminLokalRedler && state.adminLokalRedler[String(f.id)]) return false;
            if (!arama) return true;
            var ad = (f.firma_adi || f.ad || '').toLowerCase();
            var sehir = (f.sehir || '').toLowerCase();
            var kat = (f.kategori || '').toLowerCase();
            var email = (f.email || '').toLowerCase();
            return ad.indexOf(arama) !== -1 || sehir.indexOf(arama) !== -1 ||
                kat.indexOf(arama) !== -1 || email.indexOf(arama) !== -1;
        });
    }

    function adminAksiyonHtml(f) {
        var id = f.id;
        return '<button type="button" class="admin-btn admin-btn--onay" data-sb-onay="' + esc(String(id)) + '" title="Onayla">Onayla</button>' +
            '<button type="button" class="admin-btn admin-btn--red" data-sb-red="' + esc(String(id)) + '" title="Reddet">Reddet</button>';
    }

    var DEMO_GELIR = {
        uyelikBirim: 200,
        premiumBirim: 500,
        partnerBirim: 1000,
        komisyon: 0
    };

    function tlFormat(tutar) {
        return new Intl.NumberFormat('tr-TR', {
            style: 'currency',
            currency: 'TRY',
            minimumFractionDigits: 0,
            maximumFractionDigits: 0
        }).format(tutar || 0);
    }

    function adminGelirHesapla() {
        var firmalar = state.firmalar;
        var onayliSay = firmalar.filter(function (f) { return f.durum === 'onaylandi'; }).length;
        var premiumSay = firmalar.filter(function (f) { return f.premium; }).length;
        var partnerSay = firmalar.filter(function (f) { return f.sponsor; }).length;

        var uyelik = onayliSay * DEMO_GELIR.uyelikBirim;
        var premium = premiumSay * DEMO_GELIR.premiumBirim;
        var partner = partnerSay * DEMO_GELIR.partnerBirim;
        var komisyon = DEMO_GELIR.komisyon;
        var aylik = uyelik + premium + partner + komisyon;

        return {
            uyelik: uyelik,
            premium: premium,
            partner: partner,
            komisyon: komisyon,
            aylik: aylik,
            yillik: aylik * 12
        };
    }

    function renderAdminGelir() {
        var gelir = adminGelirHesapla();
        var uyelikEl = $('adminGelirUyelik');
        var premiumEl = $('adminGelirPremium');
        var partnerEl = $('adminGelirPartner');
        var komisyonEl = $('adminGelirKomisyon');
        var aylikEl = $('adminGelirAylik');
        var yillikEl = $('adminGelirYillik');

        if (uyelikEl) uyelikEl.textContent = tlFormat(gelir.uyelik);
        if (premiumEl) premiumEl.textContent = tlFormat(gelir.premium);
        if (partnerEl) partnerEl.textContent = tlFormat(gelir.partner);
        if (komisyonEl) komisyonEl.textContent = tlFormat(gelir.komisyon);
        if (aylikEl) aylikEl.textContent = tlFormat(gelir.aylik);
        if (yillikEl) yillikEl.textContent = tlFormat(gelir.yillik);
    }

    function renderAdminOzet() {
        var firmalar = state.firmalar;
        var toplam = $('adminToplam');
        var bekleyen = $('adminBekleyen');
        var onayli = $('adminOnayli');
        var partner = $('adminPartner');
        var prem = $('adminPremium');
        if (toplam) toplam.textContent = firmalar.length;
        if (bekleyen) bekleyen.textContent = (state.adminBekleyenFirmalar || []).filter(function (f) {
            return !(state.adminLokalRedler && state.adminLokalRedler[String(f.id)]);
        }).length;
        if (onayli) onayli.textContent = (state.liveFirmalar && state.liveFirmalar.length)
            ? state.liveFirmalar.length
            : firmalar.filter(function (f) { return f.durum === 'onaylandi'; }).length;
        if (partner) partner.textContent = firmalar.filter(function (f) { return f.sponsor; }).length;
        if (prem) prem.textContent = firmalar.filter(function (f) { return f.premium; }).length;
        renderAdminGelir();
    }

    function adminBasvuruTarihi(iso) {
        if (!iso) return '—';
        var d = new Date(iso);
        if (isNaN(d.getTime())) return '—';
        return d.toLocaleString('tr-TR', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    }

    function adminBekleyenKartHtml(f) {
        var id = f.id;
        var ad = f.firma_adi || f.ad || '—';
        return '<article class="admin-bekleyen-kart" data-id="' + esc(String(id)) + '">' +
            '<div class="admin-bekleyen-kart__ust">' +
            '<h3 class="admin-bekleyen-kart__ad">' + esc(ad) + '</h3>' +
            '<span class="durum durum--beklemede">Beklemede</span>' +
            '</div>' +
            '<dl class="admin-bekleyen-kart__meta">' +
            '<div><dt>Şehir</dt><dd>' + esc(f.sehir || '—') + '</dd></div>' +
            '<div><dt>Kategori</dt><dd>' + esc(f.kategori || '—') + '</dd></div>' +
            '<div><dt>Başvuru</dt><dd>' + esc(adminBasvuruTarihi(f.created_at)) + '</dd></div>' +
            '<div><dt>Telefon</dt><dd>' + esc(f.telefon || f.tel || '—') + '</dd></div>' +
            '<div><dt>E-posta</dt><dd>' + esc(f.email || '—') + '</dd></div>' +
            '</dl>' +
            '<p class="admin-bekleyen-kart__aciklama">' + esc(f.aciklama || '—') + '</p>' +
            '<div class="admin-aksiyon admin-aksiyon--kart">' +
            '<button type="button" class="btn btn--primary btn--sm" data-sb-onay="' + esc(String(id)) + '">Onayla</button>' +
            '<button type="button" class="btn btn--ghost btn--sm" data-sb-red="' + esc(String(id)) + '">Reddet</button>' +
            '</div></article>';
    }

    function renderAdminTablo() {
        var liste = $('adminBekleyenListe');
        if (!liste) return;
        var rows = adminTabloSatirlari();

        if (state.adminBekleyenHata) {
            liste.innerHTML = '<p class="admin-bekleyen-bos admin-bekleyen-bos--hata" role="alert">' +
                esc(state.adminBekleyenHata) + '</p>';
            renderAdminOzet();
            return;
        }

        if (!rows.length) {
            liste.innerHTML = '<p class="admin-bekleyen-bos">Henüz bekleyen firma başvurusu yok.</p>';
            renderAdminOzet();
            return;
        }

        liste.innerHTML = rows.map(adminBekleyenKartHtml).join('');

        liste.querySelectorAll('[data-sb-onay]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                adminSbOnayla(btn.getAttribute('data-sb-onay'), btn);
            });
        });
        liste.querySelectorAll('[data-sb-red]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                adminSbReddet(btn.getAttribute('data-sb-red'), btn);
            });
        });

        renderAdminOzet();
    }

    function yukleAdminBekleyenFirmalar() {
        // Firma onay/ret işlemleri Yönetim Paneli'ndeki (admin_firma_* RPC) akışa taşındı.
        if (!isAdminSession()) return;
        state.adminBekleyenFirmalar = [];
        state.adminBekleyenHata = 'Firma başvuruları Yönetim Paneli üzerinden yönetilir.';
        renderAdminTablo();
    }

    function adminSbOnayla() {
        toast('Firma onayı Yönetim Paneli üzerinden yapılır.', 'error');
    }

    function adminSbReddet() {
        toast('Firma reddi Yönetim Paneli üzerinden yapılır.', 'error');
    }

    function adminModDurumEtiket(durum) {
        var map = { beklemede: 'Beklemede', onaylandi: 'Onaylandı', reddedildi: 'Reddedildi' };
        return map[durum] || durum || '—';
    }

    function adminKullaniciDurumHtml(u) {
        var tip = safeCss(u.durumTip || u.durum, 'aktif');
        return '<span class="admin-mod-durum admin-mod-durum--' + tip + '">' + esc(u.durum || '—') + '</span>';
    }

    function adminModListeBos(metin) {
        return '<div class="admin-mod-bos"><p>' + esc(metin) + '</p></div>';
    }

    function renderAdminIsTalepleriSekme() {
        var el = $('adminSekmeIsTalepleri');
        if (!el) return;
        var bekleyen = state.isTalepleri.filter(function (t) { return t.moderasyon === 'beklemede'; });
        if (!bekleyen.length) {
            el.innerHTML = adminModListeBos('Bekleyen iş talebi yok.');
            return;
        }
        el.innerHTML = '<div class="admin-mod">' +
            '<h3 class="admin-mod__baslik">Bekleyen İş Talepleri</h3>' +
            '<ul class="admin-mod__liste" aria-label="Bekleyen iş talepleri">' +
            bekleyen.map(function (t) {
                return '<li class="admin-mod__oge">' +
                    '<div class="admin-mod__bilgi">' +
                    '<strong class="admin-mod__ad">' + esc(t.baslik || '—') + '</strong>' +
                    '<span class="admin-mod__meta">' + esc(t.sehir || '—') + ' · ' + esc(t.basvuru || t.acilisTarihi || '—') + '</span>' +
                    '<span class="admin-mod__meta">' + esc(t.butce || '—') + ' · ' + esc(t.termin || '—') + '</span>' +
                    '</div>' +
                    '<div class="admin-aksiyon">' +
                    '<button type="button" class="admin-btn admin-btn--onay" data-is-onay="' + esc(t.id) + '" title="Onayla">✓</button>' +
                    '<button type="button" class="admin-btn admin-btn--red" data-is-red="' + esc(t.id) + '" title="Reddet">✕</button>' +
                    '</div></li>';
            }).join('') +
            '</ul></div>';

        el.querySelectorAll('[data-is-onay]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                adminModerasyonGuncelle('is', btn.getAttribute('data-is-onay'), 'onaylandi');
            });
        });
        el.querySelectorAll('[data-is-red]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                adminModerasyonGuncelle('is', btn.getAttribute('data-is-red'), 'reddedildi');
            });
        });
    }

    function renderAdminMalzemelerSekme() {
        var el = $('adminSekmeMalzemeler');
        if (!el) return;
        var bekleyen = state.malzemeler.filter(function (u) { return u.moderasyon === 'beklemede'; });
        if (!bekleyen.length) {
            el.innerHTML = adminModListeBos('Bekleyen malzeme ilanı yok.');
            return;
        }
        el.innerHTML = '<div class="admin-mod">' +
            '<h3 class="admin-mod__baslik">Bekleyen Malzeme İlanları</h3>' +
            '<ul class="admin-mod__liste" aria-label="Bekleyen malzeme ilanları">' +
            bekleyen.map(function (u) {
                return '<li class="admin-mod__oge">' +
                    '<div class="admin-mod__bilgi">' +
                    '<strong class="admin-mod__ad">' + esc(u.baslik || '—') + '</strong>' +
                    '<span class="admin-mod__meta">' + esc(u.satici || '—') + ' · ' + esc(u.sehir || '—') + '</span>' +
                    '<span class="admin-mod__meta">' + esc(u.fiyat || '—') + ' · Başvuru: ' + esc(u.basvuru || '—') + '</span>' +
                    '</div>' +
                    '<div class="admin-aksiyon">' +
                    '<button type="button" class="admin-btn admin-btn--onay" data-mal-onay="' + esc(u.id) + '" title="Onayla">✓</button>' +
                    '<button type="button" class="admin-btn admin-btn--red" data-mal-red="' + esc(u.id) + '" title="Reddet">✕</button>' +
                    '</div></li>';
            }).join('') +
            '</ul></div>';

        el.querySelectorAll('[data-mal-onay]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                adminModerasyonGuncelle('malzeme', btn.getAttribute('data-mal-onay'), 'onaylandi');
            });
        });
        el.querySelectorAll('[data-mal-red]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                adminModerasyonGuncelle('malzeme', btn.getAttribute('data-mal-red'), 'reddedildi');
            });
        });
    }

    function renderAdminKullanicilarSekme() {
        var el = $('adminSekmeKullanicilar');
        if (!el) return;
        var liste = state.kullanicilar || [];
        if (!liste.length) {
            el.innerHTML = adminModListeBos('Kullanıcı kaydı yok.');
            return;
        }
        el.innerHTML = '<div class="admin-mod">' +
            '<h3 class="admin-mod__baslik">Kullanıcılar</h3>' +
            '<div class="admin-mod__tablo-wrap">' +
            '<table class="admin-tablo admin-tablo--mod">' +
            '<thead><tr><th>Ad</th><th>E-posta</th><th>Rol</th><th>Şehir</th><th>Kayıt</th><th>Durum</th></tr></thead>' +
            '<tbody>' +
            liste.map(function (u) {
                return '<tr class="admin-tablo__satir">' +
                    '<td><span class="admin-tablo__firma">' + esc(u.ad || '—') + '</span></td>' +
                    '<td><span class="admin-tablo__meta">' + esc(u.email || '—') + '</span></td>' +
                    '<td><span class="admin-tablo__meta">' + esc(u.role || '—') + '</span></td>' +
                    '<td><span class="admin-tablo__meta">' + esc(u.sehir || '—') + '</span></td>' +
                    '<td><span class="admin-tablo__meta">' + esc(u.kayit || '—') + '</span></td>' +
                    '<td>' + adminKullaniciDurumHtml(u) + '</td></tr>';
            }).join('') +
            '</tbody></table></div></div>';
    }

    function renderAdminRaporlarSekme() {
        var el = $('adminSekmeRaporlar');
        if (!el) return;
        var toplamFirma = state.firmalar.length;
        var bekleyenFirma = state.firmalar.filter(function (f) { return f.durum === 'beklemede'; }).length;
        var bekleyenIs = state.isTalepleri.filter(function (t) { return t.moderasyon === 'beklemede'; }).length;
        var aktifMalzeme = onayliMalzemeler().length;
        el.innerHTML = '<div class="admin-ozet admin-ozet--rapor">' +
            '<div class="admin-kart"><div class="admin-kart__etiket">Toplam Firma</div><div class="admin-kart__sayi">' + toplamFirma + '</div></div>' +
            '<div class="admin-kart admin-kart--uyari"><div class="admin-kart__etiket">Bekleyen Başvuru</div><div class="admin-kart__sayi">' + bekleyenFirma + '</div></div>' +
            '<div class="admin-kart"><div class="admin-kart__etiket">Bekleyen İş Talebi</div><div class="admin-kart__sayi">' + bekleyenIs + '</div></div>' +
            '<div class="admin-kart admin-kart--yesil"><div class="admin-kart__etiket">Yayındaki Malzeme</div><div class="admin-kart__sayi">' + aktifMalzeme + '</div></div>' +
            '</div><p class="panel-not">Metrikler oturumdaki platform verilerinden hesaplanır.</p>';
    }

    function renderAdminModeration() {
        if (!isAdminSession()) return;
        renderAdminIsTalepleriSekme();
        renderAdminMalzemelerSekme();
        renderAdminKullanicilarSekme();
        renderAdminRaporlarSekme();
    }

    function adminModerasyonGuncelle(tip, id, durum) {
        if (!isAdminSession()) return;
        var liste = tip === 'is' ? state.isTalepleri : state.malzemeler;
        var item = liste.find(function (x) { return x.id === id; });
        if (!item) return;
        item.moderasyon = durum;
        if (tip === 'malzeme' && durum === 'onaylandi') item.dogrulandi = true;
        var ad = item.baslik || id;
        toast(ad + ' → ' + adminModDurumEtiket(durum), 'success');
        renderAdminModeration();
        renderIsTalepleri();
        renderMalzemePazari();
    }

    function renderAdminUI() {
        var adminSayfa = document.querySelector('[data-sayfa="admin"]');
        var adminMi = isAdminSession();
        adminOnlyDomGuncelle(adminMi);
        if (adminSayfa) {
            /* Yetkisiz kullanıcıda admin DOM tamamen gizli kalsın */
            if (!adminMi) {
                adminSayfa.hidden = true;
                adminSayfa.classList.remove('sayfa--aktif');
                if (window.AurixAdmin && typeof AurixAdmin.panelKapat === 'function') {
                    AurixAdmin.panelKapat();
                }
            } else if (state.aktifSayfa === 'admin') {
                adminSayfa.hidden = false;
            } else {
                /* DOM’da kalsın ama sayfa aktif değilken gizli tut (hash sızıntısı) */
                adminSayfa.hidden = true;
            }
        }
        var ustKul = document.getElementById('apUstKullanici');
        if (ustKul && window.AuthService) {
            var u = AuthService.getCurrentUser();
            if (u && adminMi) {
                var ad = u.displayName || u.email || '';
                var roleRaw = String(u.role || '').toLowerCase();
                var rolEtiket = (roleRaw === 'super_admin' || roleRaw === 'super')
                    ? 'Süper Yönetici'
                    : 'Yönetici';
                ustKul.innerHTML =
                    '<span class="ap-ust-profil">' +
                    '<span class="ap-ust-profil__durum" aria-hidden="true"></span>' +
                    '<span class="ap-ust-profil__metin">' +
                    '<strong>' + esc(ad) + '</strong>' +
                    '<em>' + esc(rolEtiket) + '</em>' +
                    '</span></span>';
            } else {
                ustKul.textContent = '';
            }
        }
    }

    function renderNavAuth() {
        var el = $('navAuthAlani');
        var menu = $('navMenu');
        if (!el) return;

        function applyNavAuth() {
            var eskiMenuCikis = menu ? menu.querySelector('#navCikisMenu') : null;
            if (eskiMenuCikis) eskiMenuCikis.remove();

            var user = window.AuthService ? AuthService.getCurrentUser() : null;
            if (sifreYenilemeDevamMi()) user = null;
            var adminMi = !!(
                user &&
                (
                    (typeof AuthService.isAdmin === 'function' && AuthService.isAdmin()) ||
                    String(user.role || '').toLowerCase() === 'admin'
                )
            );
            adminOnlyDomGuncelle(adminMi);

            if (user) {
                /* Admin CTA yalnızca admin’e; diğerleri Hesabım → panel */
                el.innerHTML =
                    '<button type="button" class="nav__link nav__link--cta nav__cta-sm" id="navHesabim" data-nav="' +
                    (adminMi ? 'admin' : 'panel') +
                    '">' +
                    (adminMi ? 'Admin Paneli' : 'Hesabım') +
                    '</button>' +
                    '<button type="button" class="nav__link nav__cikis-desktop" id="navCikis" data-nav-cikis="1">Çıkış Yap</button>';
                if (menu) {
                    var menuCikis = document.createElement('button');
                    menuCikis.type = 'button';
                    menuCikis.id = 'navCikisMenu';
                    menuCikis.className = 'nav__link nav__cikis-menu';
                    menuCikis.setAttribute('data-nav-cikis', '1');
                    menuCikis.textContent = 'Çıkış Yap';
                    menu.appendChild(menuCikis);
                }
            } else {
                el.innerHTML = '<button type="button" class="nav__link nav__link--cta nav__cta-sm" id="navKayitOl" data-nav="giris">GİRİŞ YAP</button>';
            }
        }

        /* Anlık durum + init sonrası yeniden çiz (onAuthStateChange da renderNavAuth çağırır) */
        applyNavAuth();
        if (window.AuthService && typeof AuthService.isReady === 'function') {
            AuthService.isReady().then(applyNavAuth).catch(applyNavAuth);
        }
    }

    function kullaniciCikis() {
        var bitir = function () {
            renderNavAuth();
            renderAdminUI();
            sayfaGoster('ana-sayfa');
            toast('Çıkış yapıldı.', 'info');
        };
        if (window.AuthService && typeof AuthService.signOut === 'function') {
            AuthService.signOut().then(bitir).catch(bitir);
        } else {
            bitir();
        }
    }

    function mevcutFirmaPanelProfilAc() {
        sayfaGoster('panel');
        if (window.PanelUI && typeof PanelUI.renderUserPanel === 'function') {
            PanelUI.renderUserPanel();
        }
        var deneme = 0;
        var zaman = setInterval(function () {
            deneme += 1;
            var hazir = window.PanelUI && typeof PanelUI.getFirma === 'function' && PanelUI.getFirma();
            if (hazir || deneme >= 25) {
                clearInterval(zaman);
                if (window.PanelUI && typeof PanelUI.openFirmaProfil === 'function') {
                    PanelUI.openFirmaProfil();
                } else if (window.PanelUI && typeof PanelUI.panelTabSec === 'function') {
                    PanelUI.panelTabSec('profil');
                }
            }
        }, 80);
    }

    function firmaBasvuruModalAc() {
        var user = window.AuthService ? AuthService.getCurrentUser() : null;
        if (!user || !user.id) {
            toast('Firma hesabı oluşturmak için giriş yapmanız gerekir.', 'info');
            uyelikModalAc('giris');
            return;
        }
        if (!window.AurixSupabase || typeof AurixSupabase.getirKullaniciFirma !== 'function') {
            toast('Bağlantı kurulamadı. Sayfayı yenileyip tekrar deneyin.', 'error');
            return;
        }
        /* Panel önbelleğinde kayıt varsa doğrudan profil — toast yok */
        if (window.PanelUI && typeof PanelUI.getFirma === 'function') {
            var cached = PanelUI.getFirma();
            if (cached && cached.id) {
                mevcutFirmaPanelProfilAc();
                return;
            }
        }
        AurixSupabase.getirKullaniciFirma().then(function (res) {
            if (res && res.needsAuth) {
                toast('Firma hesabı oluşturmak için giriş yapmanız gerekir.', 'info');
                uyelikModalAc('giris');
                return;
            }
            if (res && res.ok === false && res.error) {
                toast(res.error, 'error');
                return;
            }
            if (res && res.firma && res.firma.id) {
                /* Mevcut kayıt: oluşturma değil, profil düzenleme */
                toast('Zaten bir firma hesabınız var. Profilinizi buradan düzenleyebilirsiniz.', 'info');
                mevcutFirmaPanelProfilAc();
                return;
            }
            baglaTelInput('firmaBasvuruTel');
            renderKategoriSelectler();
            (function baglaBasvuruIlce() {
                var sehirEl = $('firmaBasvuruSehir');
                var ilceEl = $('firmaBasvuruIlce');
                if (!sehirEl || !ilceEl || sehirEl._aurixIlceBagli) return;
                sehirEl._aurixIlceBagli = true;
                function doldur() {
                    var sehir = sehirEl.value;
                    var ilceler = typeof window.AURIX_ilcelerFor === 'function'
                        ? window.AURIX_ilcelerFor(sehir) : [];
                    if (!sehir || !ilceler.length) {
                        ilceEl.innerHTML = '<option value="">' + (sehir ? 'İlçe seçin' : 'Önce şehir seçin') + '</option>';
                        ilceEl.disabled = true;
                        return;
                    }
                    ilceEl.disabled = false;
                    ilceEl.innerHTML = '<option value="">İlçe seçin</option>' +
                        ilceler.map(function (i) {
                            return '<option value="' + esc(i) + '">' + esc(i) + '</option>';
                        }).join('');
                }
                sehirEl.addEventListener('change', doldur);
                doldur();
            })();
            modalAc('firmaBasvuruModal');
        }).catch(function () {
            toast('Bağlantı hatası. Lütfen tekrar deneyin.', 'error');
        });
    }

    var fpGaleriState = [];
    var fpProfilKayitDevam = false;

    function fpIlceSelectDoldur(sehir, seciliIlce) {
        var ilceEl = $('firmaProfilIlce');
        if (!ilceEl) return;
        var ilceler = typeof window.AURIX_ilcelerFor === 'function'
            ? window.AURIX_ilcelerFor(sehir)
            : [];
        if (!sehir || !ilceler.length) {
            ilceEl.innerHTML = '<option value="">' + (sehir ? 'İlçe seçin' : 'Önce şehir seçin') + '</option>';
            ilceEl.disabled = true;
            return;
        }
        ilceEl.disabled = false;
        ilceEl.innerHTML = '<option value="">İlçe seçin</option>' +
            ilceler.map(function (i) {
                return '<option value="' + esc(i) + '">' + esc(i) + '</option>';
            }).join('');
        if (seciliIlce) {
            ilceEl.value = seciliIlce;
            if (ilceEl.value !== seciliIlce) {
                var opt = document.createElement('option');
                opt.value = seciliIlce;
                opt.textContent = seciliIlce;
                ilceEl.appendChild(opt);
                ilceEl.value = seciliIlce;
            }
        }
    }

    function fpSeciliKategoriler() {
        var chips = document.querySelectorAll('#firmaProfilKatChips .fp-kat-chip--secili');
        var ids = [];
        chips.forEach(function (c) {
            var id = c.getAttribute('data-fp-kat');
            if (id) ids.push(id);
        });
        return ids;
    }

    function fpGaleriOnizlemeYenile() {
        var FP = window.AurixFirmaProfil || {};
        var wrap = $('firmaProfilGaleriOnizleme');
        if (!wrap || typeof FP.galeriOnizlemeHtml !== 'function') return;
        var parent = wrap.parentNode;
        var yeni = document.createElement('div');
        yeni.innerHTML = FP.galeriOnizlemeHtml(fpGaleriState, true);
        var yeniWrap = yeni.firstChild;
        if (yeniWrap && parent) {
            parent.replaceChild(yeniWrap, wrap);
            fpGaleriBagla();
        }
    }

    function fpGaleriBagla() {
        var input = $('firmaProfilGaleriInput');
        if (input && !input.getAttribute('data-bound')) {
            input.setAttribute('data-bound', '1');
            input.addEventListener('change', function () {
                var FP = window.AurixFirmaProfil || {};
                var files = Array.prototype.slice.call(input.files || []);
                input.value = '';
                if (fpGaleriState.length + files.length > 12) {
                    toast('Galeriye en fazla 12 görsel ekleyebilirsiniz.', 'error');
                    files = files.slice(0, 12 - fpGaleriState.length);
                }
                files.forEach(function (file) {
                    var v = typeof FP.validateImageFile === 'function'
                        ? FP.validateImageFile(file)
                        : { ok: true };
                    if (!v.ok) {
                        toast(v.error || 'Geçersiz dosya.', 'error');
                        return;
                    }
                    var url = URL.createObjectURL(file);
                    fpGaleriState.push({ url: url, path: null, file: file, yeni: true });
                });
                fpGaleriOnizlemeYenile();
            });
        }
        document.querySelectorAll('[data-fp-galeri-sil]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var idx = parseInt(btn.getAttribute('data-fp-galeri-sil'), 10);
                if (isNaN(idx) || idx < 0 || idx >= fpGaleriState.length) return;
                var silinen = fpGaleriState.splice(idx, 1)[0];
                if (silinen && silinen.yeni && silinen.url && silinen.url.indexOf('blob:') === 0) {
                    try { URL.revokeObjectURL(silinen.url); } catch (e) { /* ignore */ }
                }
                fpGaleriOnizlemeYenile();
            });
        });
    }

    function fpMedyaOnizleme(inputId, onizlemeId, tip) {
        var input = $(inputId);
        if (!input) return;
        input.addEventListener('change', function () {
            var FP = window.AurixFirmaProfil || {};
            var file = input.files && input.files[0];
            if (!file) return;
            var v = typeof FP.validateImageFile === 'function'
                ? FP.validateImageFile(file)
                : { ok: true };
            if (!v.ok) {
                toast(v.error || 'Geçersiz dosya.', 'error');
                input.value = '';
                return;
            }
            var url = URL.createObjectURL(file);
            var el = $(onizlemeId);
            if (!el) return;
            if (tip === 'logo') {
                el.outerHTML = '<img class="fp-profil-logo" id="firmaProfilLogoOnizleme" src="' + esc(url) + '" alt="" width="72" height="72">';
            } else {
                var wrap = $('firmaProfilKapakWrap') || el.parentNode;
                if (wrap) {
                    wrap.innerHTML = '<img id="firmaProfilKapakOnizleme" src="' + esc(url) + '" alt="" loading="lazy">';
                    wrap.classList.remove('fp-profil-kapak--bos');
                }
            }
        });
    }

    function firmaProfilFormHazirla(firma) {
        if (!firma || !firma.id) return;
        var FP = window.AurixFirmaProfil || {};

        var sehirOpts = (AURIX_DATA.SEHIRLER || []).map(function (s) {
            return '<option value="' + s + '">' + s + '</option>';
        }).join('');
        var sehirEl = $('firmaProfilSehir');
        if (sehirEl) {
            sehirEl.innerHTML = '<option value="">Şehir seçin</option>' + sehirOpts;
            if (firma.sehir) {
                sehirEl.value = firma.sehir;
                if (sehirEl.value !== firma.sehir) {
                    var opt = document.createElement('option');
                    opt.value = firma.sehir;
                    opt.textContent = firma.sehir;
                    sehirEl.appendChild(opt);
                    sehirEl.value = firma.sehir;
                }
            }
            if (!sehirEl.getAttribute('data-bound')) {
                sehirEl.setAttribute('data-bound', '1');
                sehirEl.addEventListener('change', function () {
                    fpIlceSelectDoldur(sehirEl.value, '');
                });
            }
        }
        fpIlceSelectDoldur(firma.sehir, firma.ilce);

        fpGaleriState = typeof FP.parseGaleri === 'function'
            ? FP.parseGaleri(firma).map(function (g) {
                return { url: g.url, path: g.path, file: null, yeni: false };
            })
            : [];

        var katAra = $('firmaProfilKatAra');
        if (katAra && !katAra.getAttribute('data-bound')) {
            katAra.setAttribute('data-bound', '1');
            katAra.addEventListener('input', function () {
                var q = katAra.value.toLowerCase().trim();
                document.querySelectorAll('#firmaProfilKatChips .fp-kat-chip').forEach(function (chip) {
                    var metin = chip.textContent.toLowerCase();
                    chip.hidden = !!(q && metin.indexOf(q) === -1);
                });
            });
        }

        var chipsWrap = $('firmaProfilKatChips');
        if (chipsWrap && !chipsWrap.getAttribute('data-bound')) {
            chipsWrap.setAttribute('data-bound', '1');
            chipsWrap.addEventListener('click', function (e) {
                var chip = e.target.closest('[data-fp-kat]');
                if (!chip) return;
                chip.classList.toggle('fp-kat-chip--secili');
                chip.setAttribute('aria-pressed', chip.classList.contains('fp-kat-chip--secili') ? 'true' : 'false');
            });
        }

        fpGaleriBagla();
        fpMedyaOnizleme('firmaProfilLogo', 'firmaProfilLogoOnizleme', 'logo');
        fpMedyaOnizleme('firmaProfilKapak', 'firmaProfilKapakOnizleme', 'kapak');
        baglaTelInput('firmaProfilTel');

        var taslakBtn = $('firmaProfilTaslakBtn');
        var yayinBtn = $('firmaProfilYayinBtn');
        if (taslakBtn && !taslakBtn.getAttribute('data-bound')) {
            taslakBtn.setAttribute('data-bound', '1');
            taslakBtn.addEventListener('click', function () {
                firmaProfilKaydet('taslak');
            });
        }
        if (yayinBtn && !yayinBtn.getAttribute('data-bound')) {
            yayinBtn.setAttribute('data-bound', '1');
            yayinBtn.addEventListener('click', function () {
                firmaProfilKaydet('yayin');
            });
        }
    }

    function firmaProfilKaydet(mod) {
        if (fpProfilKayitDevam) return;
        var FP = window.AurixFirmaProfil || {};
        var ad = ($('firmaProfilAd') && $('firmaProfilAd').value || '').trim();
        var aciklama = ($('firmaProfilAciklama') && $('firmaProfilAciklama').value || '').trim();
        var sehir = $('firmaProfilSehir') ? $('firmaProfilSehir').value : '';
        var ilce = $('firmaProfilIlce') ? $('firmaProfilIlce').value : '';
        var firmaTuru = $('firmaProfilTuru') ? $('firmaProfilTuru').value : '';
        var yetkili = ($('firmaProfilYetkili') && $('firmaProfilYetkili').value || '').trim();
        var kurulus = $('firmaProfilKurulus') ? $('firmaProfilKurulus').value : '';
        var telDigits = normalizeTrCepDigits(($('firmaProfilTel') && $('firmaProfilTel').value) || '');
        var yeniden = ($('firmaProfilYeniden') && $('firmaProfilYeniden').value) === '1';
        var durum = ($('firmaProfilDurum') && $('firmaProfilDurum').value) || '';
        var logoInput = $('firmaProfilLogo');
        var kapakInput = $('firmaProfilKapak');
        var katIds = fpSeciliKategoriler();
        var hizmetKategorileri = katIds.map(function (id) {
            return kategoriKayitAd(id);
        });

        if ($('firmaProfilTel')) {
            $('firmaProfilTel').value = formatTrCepDisplay(telDigits);
        }

        if (mod === 'yayin') {
            if (ad.length < 2) { toast('Firma adı en az 2 karakter olmalı.', 'error'); return; }
            if (!firmaTuru) { toast('Firma türü seçin.', 'error'); return; }
            if (!sehir) { toast('Şehir seçin.', 'error'); return; }
            if (!ilce) { toast('İlçe seçin.', 'error'); return; }
            if (!hizmetKategorileri.length) { toast('En az bir hizmet kategorisi seçin.', 'error'); return; }
            if (aciklama.length < 10) { toast('Açıklama en az 10 karakter olmalı.', 'error'); return; }
            if (!yetkili) { toast('Yetkili adı girin.', 'error'); return; }
            var yil = parseInt(kurulus, 10);
            var buYil = new Date().getFullYear();
            if (!yil || yil < 1900 || yil > buYil) {
                toast('Geçerli bir kuruluş yılı girin.', 'error');
                return;
            }
        } else if (ad && ad.length < 2) {
            toast('Firma adı en az 2 karakter olmalı.', 'error');
            return;
        }

        if (!window.AurixSupabase || typeof AurixSupabase.kaydetFirmaProfil !== 'function') {
            toast('Profil kaydetme henüz kullanılamıyor. Veritabanı güncellemesi gerekebilir.', 'error');
            return;
        }

        var taslakBtn = $('firmaProfilTaslakBtn');
        var yayinBtn = $('firmaProfilYayinBtn');
        fpProfilKayitDevam = true;
        if (taslakBtn) { taslakBtn.disabled = true; taslakBtn.textContent = 'Kaydediliyor…'; }
        if (yayinBtn) { yayinBtn.disabled = true; yayinBtn.textContent = 'Kaydediliyor…'; }

        var logoFile = logoInput && logoInput.files && logoInput.files[0] ? logoInput.files[0] : null;
        var kapakFile = kapakInput && kapakInput.files && kapakInput.files[0] ? kapakInput.files[0] : null;
        var mevcutLogoUrl = ($('firmaProfilLogoUrl') && $('firmaProfilLogoUrl').value) || '';
        var mevcutKapakUrl = ($('firmaProfilKapakUrl') && $('firmaProfilKapakUrl').value) || '';

        var logoPromise = logoFile
            ? AurixSupabase.yukleFirmaMedya(logoFile, 'logo')
            : Promise.resolve({ ok: true, url: undefined });
        var kapakPromise = kapakFile
            ? AurixSupabase.yukleFirmaMedya(kapakFile, 'kapak')
            : Promise.resolve({ ok: true, url: undefined });

        var yeniGaleriDosyalar = fpGaleriState.filter(function (g) { return g.yeni && g.file; });
        var galeriUploadPromise = Promise.all(yeniGaleriDosyalar.map(function (g) {
            return AurixSupabase.yukleFirmaMedya(g.file, 'galeri').then(function (res) {
                return { eski: g, sonuc: res };
            });
        }));

        Promise.all([logoPromise, kapakPromise, galeriUploadPromise]).then(function (sonuclar) {
            var logoRes = sonuclar[0];
            var kapakRes = sonuclar[1];
            var galeriSonuclar = sonuclar[2] || [];

            if (logoFile && (!logoRes || !logoRes.ok)) {
                toast((logoRes && logoRes.error) || 'Logo yüklenemedi.', 'error');
            }
            if (kapakFile && (!kapakRes || !kapakRes.ok)) {
                toast((kapakRes && kapakRes.error) || 'Kapak yüklenemedi.', 'error');
            }

            galeriSonuclar.forEach(function (item) {
                if (item.sonuc && item.sonuc.ok) {
                    item.eski.url = item.sonuc.url;
                    item.eski.path = item.sonuc.path;
                    item.eski.yeni = false;
                    item.eski.file = null;
                }
            });

            var calismaGorselleri = fpGaleriState
                .filter(function (g) { return g.url && !g.yeni; })
                .map(function (g) {
                    var o = { url: g.url };
                    if (g.path) o.path = g.path;
                    return o;
                });

            var kayitModu = mod === 'taslak'
                ? 'taslak'
                : (yeniden ? 'yeniden_basvur' : 'yayina_gonder');

            var payload = {
                kayit_modu: kayitModu,
                firma_adi: ad,
                sehir: sehir,
                ilce: ilce || null,
                firma_turu: firmaTuru || null,
                hizmet_kategorileri: hizmetKategorileri,
                aciklama: aciklama,
                yetkili_ad: yetkili || null,
                kurulus_yili: kurulus ? parseInt(kurulus, 10) : null,
                adres: ($('firmaProfilAdres') && $('firmaProfilAdres').value || '').trim() || null,
                calisan_sayisi: ($('firmaProfilCalisan') && $('firmaProfilCalisan').value || '').trim() || null,
                calisma_saatleri: ($('firmaProfilSaatler') && $('firmaProfilSaatler').value || '').trim() || null,
                kapasite: ($('firmaProfilKapasite') && $('firmaProfilKapasite').value || '').trim() || null,
                telefon: toE164TrCep(telDigits) || null,
                calisma_gorselleri: calismaGorselleri
            };

            if (logoFile && logoRes && logoRes.ok && logoRes.url) {
                payload.logo_url = logoRes.url;
            }
            if (kapakFile && kapakRes && kapakRes.ok && kapakRes.url) {
                payload.kapak_url = kapakRes.url;
            }

            return AurixSupabase.kaydetFirmaProfil(payload);
        }).then(function (res) {
            fpProfilKayitDevam = false;
            var yayinBtnMetin = durum === 'onaylandi' ? 'Güncelle' : (yeniden ? 'Yeniden Gönder' : 'Yayına Gönder');
            if (taslakBtn) { taslakBtn.disabled = false; taslakBtn.textContent = 'Taslak Kaydet'; }
            if (yayinBtn) { yayinBtn.disabled = false; yayinBtn.textContent = yayinBtnMetin; }

            if (!res || !res.ok) {
                toast((res && res.error) || 'Profil kaydedilemedi.', 'error');
                return;
            }
            var mesaj = mod === 'taslak'
                ? 'Taslak kaydedildi.'
                : (yeniden
                    ? 'Profil güncellendi ve yeniden incelemeye alındı.'
                    : (durum === 'onaylandi' ? 'Profil güncellendi.' : 'Profiliniz incelemeye gönderildi.'));
            toast(mesaj, 'success');
            if (window.PanelUI && typeof PanelUI.renderUserPanel === 'function') {
                PanelUI.renderUserPanel();
            }
            if (typeof yukleFirmalarSupabase === 'function') {
                yukleFirmalarSupabase();
            }
        }).catch(function () {
            fpProfilKayitDevam = false;
            if (taslakBtn) { taslakBtn.disabled = false; taslakBtn.textContent = 'Taslak Kaydet'; }
            if (yayinBtn) { yayinBtn.disabled = false; yayinBtn.textContent = 'Yayına Gönder'; }
            toast('Bağlantı hatası. Lütfen tekrar deneyin.', 'error');
        });
    }

    function isTalepModalAc() {
        if (window.AurixIsTalebi && typeof AurixIsTalebi.openCreate === 'function') {
            AurixIsTalebi.openCreate();
            return;
        }
        var user = window.AuthService ? AuthService.getCurrentUser() : null;
        if (!user) {
            toast('İş talebi oluşturmak için giriş yapmanız gerekir.', 'info');
            try { localStorage.setItem('aurix_pending_is_talep', '1'); } catch (e) { /* ignore */ }
            uyelikModalAc('giris');
            return;
        }
        modalAc('isTalepModal');
    }

    function emailDogrulamaBekleyenGoster(email) {
        kayitBekleyenEmail = String(email || '').trim().toLowerCase();
        var bekleyen = $('emailDogrulamaBekleyen');
        var metin = $('emailDogrulamaMetin');
        var sekmeler = document.querySelector('.uyelik-sekmeler');
        var panelGiris = $('uyelikPanelGiris');
        var panelKayit = $('uyelikPanelKayit');
        var basari = $('sifreYenileBasari');
        if (metin) {
            metin.textContent = (window.AuthService && AuthService.MSG && AuthService.MSG.DOGRULAMA_DETAY)
                ? AuthService.MSG.DOGRULAMA_DETAY
                : EMAIL_DOGRULAMA_MESAJ;
        }
        if (sekmeler) sekmeler.hidden = true;
        if (panelGiris) panelGiris.hidden = true;
        if (panelKayit) panelKayit.hidden = true;
        if (basari) basari.hidden = true;
        if (bekleyen) bekleyen.hidden = false;
        girisModalGirisMetinGoster(false);
        if ($('girisEmail') && kayitBekleyenEmail) $('girisEmail').value = kayitBekleyenEmail;
    }

    function emailDogrulamaBekleyenGizle() {
        var bekleyen = $('emailDogrulamaBekleyen');
        var sekmeler = document.querySelector('.uyelik-sekmeler');
        if (bekleyen) bekleyen.hidden = true;
        if (sekmeler) sekmeler.hidden = false;
    }

    function girisModalGirisMetinGoster(goster) {
        var el = $('girisModalGirisMetin');
        if (el) el.hidden = !goster;
    }

    function sifreYenileBasariGoster() {
        emailDogrulamaBekleyenGizle();
        var sekmeler = document.querySelector('.uyelik-sekmeler');
        var panelGiris = $('uyelikPanelGiris');
        var panelKayit = $('uyelikPanelKayit');
        var girisForm = $('girisForm');
        var sifreSifirlaForm = $('sifreSifirlaForm');
        var sifreYenileForm = $('sifreYenileForm');
        var basari = $('sifreYenileBasari');
        if (sekmeler) sekmeler.hidden = true;
        if (panelGiris) panelGiris.hidden = false;
        if (panelKayit) panelKayit.hidden = true;
        if (girisForm) girisForm.hidden = true;
        if (sifreSifirlaForm) sifreSifirlaForm.hidden = true;
        if ($('sifreSifirlaBasari')) $('sifreSifirlaBasari').hidden = true;
        if (sifreYenileForm) sifreYenileForm.hidden = true;
        if (basari) basari.hidden = false;
        girisModalGirisMetinGoster(false);
        modalAc('girisModal');
    }

    function uyelikSekmeSec(sekme) {
        emailDogrulamaBekleyenGizle();
        var hedef = sekme === 'giris' ? 'giris' : 'kayit';
        var panelGiris = $('uyelikPanelGiris');
        var panelKayit = $('uyelikPanelKayit');
        if (panelGiris) panelGiris.hidden = hedef !== 'giris';
        if (panelKayit) panelKayit.hidden = hedef !== 'kayit';
        var girisForm = $('girisForm');
        var sifreSifirlaForm = $('sifreSifirlaForm');
        var sifreYenileForm = $('sifreYenileForm');
        var basari = $('sifreYenileBasari');
        if (girisForm) girisForm.hidden = false;
        if (sifreSifirlaForm) sifreSifirlaForm.hidden = true;
        if ($('sifreSifirlaBasari')) $('sifreSifirlaBasari').hidden = true;
        if (sifreYenileForm) sifreYenileForm.hidden = true;
        if (basari) basari.hidden = true;
        authFormHataTemizle(girisForm);
        authFormHataTemizle(sifreSifirlaForm);
        authFormHataTemizle($('kayitForm'));
        girisModalGirisMetinGoster(false);
        var modal = $('girisModal');
        if (modal) modal.setAttribute('data-uyelik-mod', hedef);
    }

    function sifreYenileFormGoster() {
        emailDogrulamaBekleyenGizle();
        var sekmeler = document.querySelector('.uyelik-sekmeler');
        var panelGiris = $('uyelikPanelGiris');
        var panelKayit = $('uyelikPanelKayit');
        var girisForm = $('girisForm');
        var sifreSifirlaForm = $('sifreSifirlaForm');
        var sifreYenileForm = $('sifreYenileForm');
        var basari = $('sifreYenileBasari');
        if (sekmeler) sekmeler.hidden = true;
        if (panelGiris) panelGiris.hidden = false;
        if (panelKayit) panelKayit.hidden = true;
        if (girisForm) girisForm.hidden = true;
        if (sifreSifirlaForm) sifreSifirlaForm.hidden = true;
        if ($('sifreSifirlaBasari')) $('sifreSifirlaBasari').hidden = true;
        if (sifreYenileForm) sifreYenileForm.hidden = false;
        if (basari) basari.hidden = true;
        girisModalGirisMetinGoster(false);
        baglaSifreKurallar('sifreYenileYeni', 'sifreYenileKurallar');
        modalAc('girisModal');
    }

    /* Geçersiz / süresi dolmuş şifre sıfırlama bağlantısı (oturum yok): şifre formu yerine
       yeni bağlantı isteme formunu ve açıklamayı göster. */
    function sifreBaglantiGecersizGoster() {
        sifreYenilemeBekliyor = false;
        emailDogrulamaBekleyenGizle();
        var sekmeler = document.querySelector('.uyelik-sekmeler');
        var panelGiris = $('uyelikPanelGiris');
        var panelKayit = $('uyelikPanelKayit');
        var girisForm = $('girisForm');
        var sifreSifirlaForm = $('sifreSifirlaForm');
        var sifreYenileForm = $('sifreYenileForm');
        if (sekmeler) sekmeler.hidden = true;
        if (panelGiris) panelGiris.hidden = false;
        if (panelKayit) panelKayit.hidden = true;
        if (girisForm) girisForm.hidden = true;
        if (sifreYenileForm) sifreYenileForm.hidden = true;
        if ($('sifreYenileBasari')) $('sifreYenileBasari').hidden = true;
        if ($('sifreSifirlaBasari')) $('sifreSifirlaBasari').hidden = true;
        if (sifreSifirlaForm) {
            sifreSifirlaForm.hidden = false;
            authFormHata(sifreSifirlaForm, 'Bağlantı geçersiz veya süresi dolmuş. Lütfen yeni bir şifre sıfırlama bağlantısı isteyin.');
        }
        girisModalGirisMetinGoster(false);
        modalAc('girisModal');
    }

    function paneleYonlendir() {
        renderNavAuth();
        if (window.PanelUI && typeof PanelUI.renderUserPanel === 'function') {
            PanelUI.renderUserPanel();
        }
        sayfaGoster('panel');
    }

    function uyelikModalAc(sekme) {
        uyelikSekmeSec(sekme || 'giris');
        modalAc('girisModal');
    }

    function emailDomainUygula(inputEl, domain) {
        if (!inputEl || !domain) return;
        var val = String(inputEl.value || '').trim();
        var at = val.indexOf('@');
        var local = at === -1 ? val : val.slice(0, at);
        inputEl.value = local + domain;
        try {
            inputEl.focus();
            var len = inputEl.value.length;
            if (typeof inputEl.setSelectionRange === 'function') {
                inputEl.setSelectionRange(len, len);
            }
        } catch (e) { /* ignore */ }
        try {
            inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        } catch (e2) { /* ignore */ }
    }

    function tumunuRenderEt(opts) {
        opts = opts || {};
        if (!opts.skipPiyasa) {
            renderPiyasaBandi();
            renderHeroTerminal(marketQuotes);
        }
        renderSponsorAnaSayfa();
        renderIsTalepleri();
        renderHeroIstatistikler();
        renderKategoriGruplari();
        renderFirmaBolumleri();
        renderNedenAurix();
        renderCanliAktivite();
        renderMalzemePazari();
        renderVitrin();
        if (isAdminSession()) {
            renderAdminTablo();
            renderAdminModeration();
        }
        renderAdminUI();
        renderNavAuth();
        AurixUtils.refreshFirmaGorselleri();
    }

    // ================================================================
    // ETKİLEŞİM
    // ================================================================

    function baglaKartEventleri(container) {
        if (!container) return;
        container.querySelectorAll('[data-detay]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                detayModalAc(btn.getAttribute('data-detay'));
            });
        });
        container.querySelectorAll('[data-teklif]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                detayModalAc(btn.getAttribute('data-teklif'));
            });
        });
        AurixUtils.refreshFirmaGorselleri(container);
    }

    function detayExtraMetaHtml(firma) {
        var FP = window.AurixFirmaProfil || {};
        var parcalar = [];
        if (firma.yetkiliAd) {
            var ad = typeof FP.yetkiliPublicAd === 'function' ? FP.yetkiliPublicAd(firma.yetkiliAd) : firma.yetkiliAd;
            if (ad) parcalar.push('<span class="detay-extra__oge"><strong>Yetkili:</strong> ' + esc(ad) + '</span>');
        }
        if (firma.calisanSayisi) {
            parcalar.push('<span class="detay-extra__oge"><strong>Çalışan:</strong> ' + esc(firma.calisanSayisi) + '</span>');
        }
        if (firma.calismaSaatleri) {
            parcalar.push('<span class="detay-extra__oge"><strong>Saatler:</strong> ' + esc(firma.calismaSaatleri) + '</span>');
        }
        if (firma.kapasite) {
            parcalar.push('<span class="detay-extra__oge"><strong>Kapasite:</strong> ' + esc(firma.kapasite) + '</span>');
        }
        return parcalar.join('');
    }

    function detayModalAc(id) {
        var firma = firmaBulByRouteId(id);
        if (!firma) {
            firma = onayliFirmalar().find(function (f) { return String(f.id) === String(id); });
        }
        if (!firma && isAdminSession()) {
            firma = (state.firmalar || []).find(function (f) { return String(f.id) === String(id); });
        }
        if (!firma) return;
        /* Admin oturumu açık olsa bile profil modalı admin paneline zorlamaz */
        if (window.AurixAdmin && typeof AurixAdmin.panelKapat === 'function' && state.aktifSayfa !== 'admin') {
            AurixAdmin.panelKapat();
        }
        var kat = kategoriBul(firma.kategoriId);
        var FP = window.AurixFirmaProfil || {};
        var FD = window.AurixFirmaDogrulama || {};
        /* Public kart/profil: telefon ve e-posta gösterilmez */
        var sehirMetin = [firma.ilce, firma.sehir].filter(Boolean).join(', ') || firma.sehir || '';
        var turAd = typeof FP.firmaTuruAd === 'function'
            ? FP.firmaTuruAd(firma.firmaTuru)
            : (firma.firmaTuru || '');
        var guvenOk = typeof FD.guvenRozetAktifMi === 'function'
            ? FD.guvenRozetAktifMi(firma)
            : String(firma.guven_dogrulama_durumu || firma.guvenDogrulamaDurumu || '') === 'dogrulandi';

        if ($('detayAd')) $('detayAd').textContent = firma.ad || 'Firma';
        $('detayAciklama').textContent = firma.aciklama || '—';

        var sehirEl = $('detaySehir');
        var sehirSatir = $('detaySehirSatir');
        if (sehirEl) sehirEl.textContent = sehirMetin;
        if (sehirSatir) sehirSatir.hidden = !sehirMetin;

        var turEl = $('detayFirmaTuru');
        var turSatir = $('detayFirmaTuruSatir');
        if (turEl) turEl.textContent = turAd || '';
        if (turSatir) turSatir.hidden = !turAd;

        var kurEl = $('detayKurulus');
        var kurSatir = $('detayKurulusSatir');
        var kurulusMetin = firma.kurulusYili ? String(firma.kurulusYili) : '';
        if (kurEl) kurEl.textContent = kurulusMetin;
        if (kurSatir) kurSatir.hidden = !kurulusMetin;

        var katEl = $('detayKat');
        if (katEl) {
            var katMetin = kat && kat.ad ? ((kat.ikon ? kat.ikon + ' ' : '') + kat.ad) : '';
            katEl.textContent = katMetin;
            katEl.hidden = !katMetin;
        }
        var detayPuanEl = $('detayPuan');
        if (detayPuanEl) detayPuanEl.hidden = true;

        var bilgiGrid = $('detayBilgiGrid');
        var bilgiBolum = $('detayBilgiBolum');
        if (bilgiGrid) {
            var gridHtml = detayBilgiGridHtml(firma, turAd, sehirMetin);
            bilgiGrid.innerHTML = gridHtml;
            if (bilgiBolum) bilgiBolum.hidden = !gridHtml;
        }

        detayGorselGuncelle(firma);
        detayLogoGuncelle(firma);
        detayHizmetlerGuncelle(firma);
        detayGaleriGuncelle(firma);
        detayIslerGuncelle(firma);

        var detayMesajNot = $('detayMesajNot');
        if (detayMesajNot) detayMesajNot.hidden = true;

        /* Üstte tek doğrulama rozeti — yayın/premium etiketleri çoğaltılmaz */
        var rozetler = $('detayRozetler');
        if (rozetler) {
            rozetler.innerHTML = guvenOk
                ? '<span class="detay-hero__badge">✔ AURIX Doğrulanmış Firma</span>'
                : '';
            rozetler.hidden = !guvenOk;
        }

        var detayGuven = $('detayGuven');
        if (detayGuven) detayGuven.innerHTML = detayGuvenPanelHtml(firma);

        var detayPerformans = $('detayPerformans');
        var detayDegerlendirmeler = $('detayDegerlendirmeler');
        if (window.AurixFirmaDegerlendirme &&
            typeof AurixFirmaDegerlendirme.renderProfilDegerlendirme === 'function') {
            AurixFirmaDegerlendirme.renderProfilDegerlendirme(
                detayPerformans,
                detayDegerlendirmeler,
                firma
            );
        } else {
            if (detayPerformans) detayPerformans.innerHTML = '';
            if (detayDegerlendirmeler) detayDegerlendirmeler.innerHTML = '';
        }

        var teklifBtn = $('detayTeklifBtn');
        if (teklifBtn) {
            teklifBtn.onclick = function () {
                toast('Bu firmaya teklif vermek için ilgili iş talebinin detayındaki "Teklif Ver" butonunu kullanın.', 'info');
            };
        }

        var sohbetBtn = $('detaySohbetBtn');
        if (sohbetBtn) {
            sohbetBtn.onclick = function () {
                toast('Firmalarla iş bazlı sohbet etmek için ilgili iş talebinin detayına girin.', 'info');
            };
        }

        try {
            var urlKey = firma.supabaseId != null ? String(firma.supabaseId) : String(firma.id);
            syncFirmaUrl(urlKey, { replace: true });
        } catch (eSync) { /* ignore */ }

        modalAc('detayModal');
        var kutu = $('detayModalKutu') || ($('detayModal') && $('detayModal').querySelector('.modal__kutu--profil'));
        function detayScrollSifirla() {
            if (kutu) kutu.scrollTop = 0;
        }
        detayScrollSifirla();
        requestAnimationFrame(detayScrollSifirla);
        AurixUtils.refreshFirmaGorselleri($('detayModal'));
    }

    var modalGecisTimerleri = {};

    function modalGecisliMi(id) {
        return id === 'girisModal' || id === 'isTalepModal';
    }

    function modalGecisReducedMotion() {
        try {
            return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        } catch (e) {
            return false;
        }
    }

    function modalGecisTemizle(id) {
        if (modalGecisTimerleri[id]) {
            clearTimeout(modalGecisTimerleri[id]);
            modalGecisTimerleri[id] = null;
        }
    }

    function modalAc(id) {
        var el = $(id);
        if (!el) return;
        if (modalGecisliMi(id)) {
            modalGecisTemizle(id);
            el.classList.remove('modal--kapanıyor');
            el.classList.add('modal--acik');
            el.setAttribute('aria-hidden', 'false');
            document.body.classList.add('modal-acik');
            if (modalGecisReducedMotion()) {
                el.classList.add('modal--gorunur');
                return;
            }
            el.classList.remove('modal--gorunur');
            void el.offsetWidth;
            requestAnimationFrame(function () {
                if (el.classList.contains('modal--acik') && !el.classList.contains('modal--kapanıyor')) {
                    el.classList.add('modal--gorunur');
                }
            });
            return;
        }
        el.classList.add('modal--acik');
        document.body.classList.add('modal-acik');
    }

    function modalKapat(id) {
        var el = $(id);
        if (!el) return;

        /* Yeni şifre belirlemeden pencere kapatılırsa kurtarma oturumu açık kalmasın */
        if (id === 'girisModal' && sifreYenilemeBekliyor) {
            sifreYenilemeBekliyor = false;
            if (window.AuthService && typeof AuthService.signOut === 'function') {
                AuthService.signOut().catch(function () { /* ignore */ });
            }
        }

        function modalKapatBitir() {
            modalGecisTemizle(id);
            el.classList.remove('modal--acik', 'modal--gorunur', 'modal--kapanıyor');
            el.setAttribute('aria-hidden', 'true');
            if (!document.querySelector('.modal.modal--acik')) {
                document.body.classList.remove('modal-acik');
            }
            if (id === 'mesajSohbetModal' && window.AurixMesajlasma &&
                typeof AurixMesajlasma.onModalClosed === 'function') {
                AurixMesajlasma.onModalClosed();
            }
            if (id === 'detayModal') {
                syncFirmaUrl(null, { replace: true });
            }
        }

        if (modalGecisliMi(id) && el.classList.contains('modal--acik')) {
            if (modalGecisReducedMotion() || el.classList.contains('modal--kapanıyor')) {
                if (el.classList.contains('modal--kapanıyor') && !modalGecisReducedMotion()) {
                    return;
                }
                modalKapatBitir();
                return;
            }
            el.classList.remove('modal--gorunur');
            el.classList.add('modal--kapanıyor');
            modalGecisTimerleri[id] = setTimeout(modalKapatBitir, 220);
            return;
        }

        el.classList.remove('modal--acik');
        document.body.classList.remove('modal-acik');
        if (id === 'mesajSohbetModal' && window.AurixMesajlasma &&
            typeof AurixMesajlasma.onModalClosed === 'function') {
            AurixMesajlasma.onModalClosed();
        }
        if (id === 'detayModal') {
            /* firma query temizle; demoDegerlendirme ve diğer parametreler kalsın */
            syncFirmaUrl(null, { replace: true });
        }
    }

    function teklifFirmaSelectDoldur() {
        var sel = $('teklifFirma');
        if (!sel) return;
        var firmalar = onayliFirmalar();
        var opts = '<option value="">Firma seçin</option>';
        firmalar.forEach(function (f) {
            if (f.supabaseId == null) return;
            opts += '<option value="' + esc(String(f.supabaseId)) + '">' +
                esc(f.ad) + ' · ' + esc(f.sehir) + '</option>';
        });
        sel.innerHTML = opts;
    }

    function teklifModalAc(talepId) {
        var user = window.AuthService ? AuthService.getCurrentUser() : null;
        if (!user) {
            toast('Teklif vermek için giriş yapmanız gerekir.', 'info');
            uyelikModalAc('giris');
            return;
        }
        if (!user.isFirmaHesabi && !(window.PanelUI && PanelUI.hasFirmaHesabi && PanelUI.hasFirmaHesabi())) {
            toast('Teklif vermek yalnızca firma hesabı olan kullanıcılar içindir.', 'error');
            return;
        }
        var talep = onayliIsTalepleri().find(function (t) {
            return String(t.id) === String(talepId) || String(t.supabaseId) === String(talepId);
        });
        if (!talep || talep.supabaseId == null) {
            toast('İş talebi bulunamadı. Listeyi yenileyip tekrar deneyin.', 'error');
            return;
        }
        if (!window.AurixSupabase || !AurixSupabase.baglantiHazirMi()) {
            toast('Bağlantı kurulamadı. Sayfayı yenileyip tekrar deneyin.', 'error');
            return;
        }

        function modalAcFirmaIle(firma) {
            if (!firma || !firma.id) {
                toast('Firma kaydınız bulunamadı.', 'error');
                return;
            }
            if (!firma.dogrulanmis || firma.durum !== 'onaylandi') {
                toast('Teklif vermek için firmanızın onaylanmış olması gerekir.', 'error');
                return;
            }
            var isIdEl = $('teklifIsId');
            var baslikEl = $('teklifIsBaslik');
            var ozetEl = $('teklifIsOzet');
            var sel = $('teklifFirma');
            if (isIdEl) isIdEl.value = String(talep.supabaseId);
            if (baslikEl) baslikEl.textContent = talep.baslik || 'İş talebi';
            if (ozetEl) {
                ozetEl.textContent = (talep.sehir || '—') +
                    (talep.butce && talep.butce !== '—' ? ' · Bütçe: ' + talep.butce : '') +
                    (talep.termin && talep.termin !== '—' ? ' · Termin: ' + talep.termin : '');
            }
            if (sel) {
                sel.innerHTML = '<option value="' + esc(String(firma.id)) + '">' +
                    esc(firma.firma_adi || 'Firmam') + ' · ' + esc(firma.sehir || '') + '</option>';
            }
            if ($('teklifForm')) $('teklifForm').reset();
            if (isIdEl) isIdEl.value = String(talep.supabaseId);
            if (sel) sel.value = String(firma.id);
            modalAc('teklifModal');
        }

        if (typeof AurixSupabase.getirFirmaPanelOzeti !== 'function') {
            toast('Bağlantı kurulamadı. Sayfayı yenileyip tekrar deneyin.', 'error');
            return;
        }

        AurixSupabase.getirFirmaPanelOzeti().then(function (res) {
            if (!res || !res.hasFirma || !res.firma) {
                toast('Teklif vermek için önce firma hesabı oluşturmanız gerekir.', 'error');
                return;
            }
            modalAcFirmaIle(res.firma);
        }).catch(function () {
            toast('Firma bilgisi alınamadı. Lütfen tekrar deneyin.', 'error');
        });
    }

    function teklifGonder(e) {
        e.preventDefault();
        var isId = ($('teklifIsId') && $('teklifIsId').value || '').trim();
        var firmaId = ($('teklifFirma') && $('teklifFirma').value || '').trim();
        var fiyatHam = ($('teklifFiyat') && $('teklifFiyat').value || '').trim();
        var terminHam = ($('teklifTerminGun') && $('teklifTerminGun').value || '').trim();
        var mesaj = ($('teklifMesaj') && $('teklifMesaj').value || '').trim();

        if (!isId) {
            toast('İş talebi seçilemedi. Lütfen tekrar deneyin.', 'error');
            return;
        }
        if (!firmaId) {
            toast('Lütfen teklif verecek firmayı seçin.', 'error');
            return;
        }
        var fiyat = Number(String(fiyatHam).replace(',', '.'));
        var terminGun = parseInt(terminHam, 10);
        if (isNaN(fiyat) || fiyat <= 0) {
            toast('Fiyat 0’dan büyük olmalıdır.', 'error');
            return;
        }
        if (isNaN(terminGun) || terminGun < 1) {
            toast('Teslim süresi en az 1 gün olmalıdır.', 'error');
            return;
        }

        if (!window.AurixSupabase || typeof AurixSupabase.kaydetTeklif !== 'function') {
            toast('Bağlantı kurulamadı. Sayfayı yenileyip tekrar deneyin.', 'error');
            return;
        }

        var submitBtn = e.target && e.target.querySelector
            ? e.target.querySelector('[type="submit"]')
            : null;
        if (submitBtn) submitBtn.disabled = true;

        var isIdDeger = /^\d+$/.test(isId) ? Number(isId) : isId;
        var firmaIdDeger = /^\d+$/.test(firmaId) ? Number(firmaId) : firmaId;

        AurixSupabase.kaydetTeklif({
            is_id: isIdDeger,
            firma_id: firmaIdDeger,
            fiyat: fiyat,
            termin_gun: terminGun,
            mesaj: mesaj
        }).then(function (res) {
            if (submitBtn) submitBtn.disabled = false;
            if (!res || !res.ok) {
                toast((res && res.error) || 'Teklif kaydedilemedi.', 'error');
                return;
            }
            if ($('teklifForm')) $('teklifForm').reset();
            modalKapat('teklifModal');
            toast('Teklifiniz başarıyla gönderildi.', 'success');
            yukleTeklifSayilariSupabase();
        }).catch(function () {
            if (submitBtn) submitBtn.disabled = false;
            toast('Teklif kaydedilemedi. Lütfen daha sonra tekrar deneyin.', 'error');
        });
    }

    function navMenuKapat() {
        var menu = $('navMenu');
        var toggle = $('menuToggle');
        var backdrop = $('navBackdrop');
        if (menu) menu.classList.remove('nav__menu--acik');
        if (toggle) toggle.setAttribute('aria-expanded', 'false');
        if (backdrop) { backdrop.hidden = true; backdrop.setAttribute('aria-hidden', 'true'); }
        document.body.classList.remove('nav-acik');
    }

    function navMenuAc() {
        var menu = $('navMenu');
        var toggle = $('menuToggle');
        var backdrop = $('navBackdrop');
        if (menu) menu.classList.add('nav__menu--acik');
        if (toggle) toggle.setAttribute('aria-expanded', 'true');
        if (backdrop) { backdrop.hidden = false; backdrop.setAttribute('aria-hidden', 'false'); }
        document.body.classList.add('nav-acik');
    }

    function navMenuToggle() {
        var menu = $('navMenu');
        if (menu && menu.classList.contains('nav__menu--acik')) navMenuKapat();
        else navMenuAc();
    }

    function sayfaGoster(id, opts) {
        if (id === 'piyasa' && !piyasaAktifMi()) id = 'ana-sayfa';
        /* Geçici gizli sayfalar (index.html'de data-gecici-gizli): ana sayfaya yönlendir */
        var geciciGizliSayfa = document.querySelector('[data-sayfa="' + id + '"][data-gecici-gizli]');
        if (geciciGizliSayfa) id = 'ana-sayfa';
        if (id === 'giris' || id === 'kayit') {
            navMenuKapat();
            uyelikModalAc(id === 'giris' ? 'giris' : 'kayit');
            return;
        }
        if (id === 'firma-basvuru') {
            navMenuKapat();
            firmaBasvuruModalAc();
            return;
        }
        document.querySelectorAll('.modal--acik').forEach(function (m) {
            modalKapat(m.id);
        });
        if (id === 'admin') {
            navMenuKapat();
            adminErisimDogrula().then(function (sonuc) {
                if (sonuc !== 'ok') {
                    adminErisimEngelle(sonuc);
                    return;
                }
                document.querySelectorAll('.modal--acik').forEach(function (m) {
                    modalKapat(m.id);
                });
                state.aktifSayfa = 'admin';
                var adminSayfa = document.querySelector('[data-sayfa="admin"]');
                if (adminSayfa) adminSayfa.hidden = false;
                document.querySelectorAll('[data-sayfa]').forEach(function (s) {
                    s.classList.toggle('sayfa--aktif', s.getAttribute('data-sayfa') === 'admin');
                });
                document.querySelectorAll('[data-nav]').forEach(function (n) {
                    n.classList.toggle('nav__link--aktif', n.getAttribute('data-nav') === 'admin');
                });
                window.scrollTo({ top: 0, behavior: 'smooth' });
                renderAdminUI();
                if (window.AurixAdmin && typeof AurixAdmin.panelAc === 'function') {
                    AurixAdmin.panelAc();
                }
            });
            return;
        }
        if (id === 'panel') {
            var user = window.AuthService ? AuthService.getCurrentUser() : null;
            if (!user && !demoVideoMode) {
                /* Init henüz bitmediyse oturumu bekle — yanlışlıkla giriş isteme */
                if (window.AuthService && typeof AuthService.isReady === 'function') {
                    AuthService.isReady().then(function (u) {
                        if (u || AuthService.getCurrentUser()) {
                            PanelUI.renderUserPanel();
                            PanelUI.panelTabSec('dashboard');
                            state.aktifSayfa = 'panel';
                            document.querySelectorAll('[data-sayfa]').forEach(function (s) {
                                s.classList.toggle('sayfa--aktif', s.getAttribute('data-sayfa') === 'panel');
                            });
                            document.querySelectorAll('[data-nav]').forEach(function (n) {
                                n.classList.toggle('nav__link--aktif', n.getAttribute('data-nav') === 'panel');
                            });
                        } else {
                            uyelikModalAc('giris');
                        }
                    });
                    return;
                }
                uyelikModalAc('giris');
                return;
            }
            PanelUI.renderUserPanel();
            PanelUI.panelTabSec('dashboard');
        }
        navMenuKapat();
        state.aktifSayfa = id;
        document.querySelectorAll('[data-sayfa]').forEach(function (s) {
            s.classList.toggle('sayfa--aktif', s.getAttribute('data-sayfa') === id);
        });
        document.querySelectorAll('[data-nav]').forEach(function (n) {
            n.classList.toggle('nav__link--aktif', n.getAttribute('data-nav') === id);
        });
        if (!(opts && opts.skipScrollTop)) {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        if (id === 'admin') {
            if (window.AurixAdmin && typeof AurixAdmin.panelAc === 'function') {
                AurixAdmin.panelAc();
            }
        } else if (window.AurixAdmin && AurixAdmin.panelKapat) {
            AurixAdmin.panelKapat();
        }
        if (id === 'malzeme') renderMalzemePazari();
        if (id === 'piyasa') {
            renderPiyasaBandi();
            renderHeroTerminal(marketQuotes);
        }
        var aktifSayfa = document.querySelector('.sayfa--aktif');
        if (aktifSayfa) AurixUtils.refreshFirmaGorselleri(aktifSayfa);
    }

    function firmaBasvuruDogrula(ad, aciklama, telDigitsOrE164, email) {
        if (ad.length < 2) return 'Firma unvanı en az 2 karakter olmalı.';
        if (aciklama.length < 10) return 'Kısa açıklama en az 10 karakter olmalı.';
        if (aciklama.length > 500) return 'Kısa açıklama en fazla 500 karakter olabilir.';
        if (telDigitsOrE164 !== undefined && telDigitsOrE164 !== null) {
            var digits = normalizeTrCepDigits(telDigitsOrE164);
            if (!isValidTrCep(digits)) return TEL_HATA_MESAJ;
        }
        if (email !== undefined && email !== null) {
            if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return 'Geçerli bir e-posta girin.';
            }
        }
        return null;
    }

    function firmaBasvuruOlustur(ad, tel, aciklama, kategoriId, sehir) {
        return {
            id: yeniId(), ad: ad, kategoriId: kategoriId, sehir: sehir, tel: tel,
            aciklama: aciklama, premium: false, sponsor: false,
            durum: 'basvuru_bekliyor', puan: 0, gorsel: null,
            eklenmeTarihi: new Date().toISOString()
        };
    }

    function kayitGonder(e) {
        e.preventDefault();
        var form = $('kayitForm') || (e.target && e.target.closest ? e.target.closest('form') : e.target);
        var submitBtn = $('kayitBtn') || (form && form.querySelector
            ? form.querySelector('[type="submit"]')
            : null);
        if (authFormBusyMi(form, submitBtn)) return;

        authFormHataBagBag(form);
        authFormHataTemizle(form);

        if (!window.AuthService || typeof AuthService.signUp !== 'function') {
            authFormHata(form, 'Üyelik servisi hazır değil. Sayfayı yenileyip tekrar deneyin.');
            return;
        }
        var adSoyad = ($('kayitAdSoyad') && $('kayitAdSoyad').value || '').trim();
        var email = ($('kayitEmail') && $('kayitEmail').value || '').trim();
        var sifre = ($('kayitSifre') && $('kayitSifre').value || '');
        var sifreTekrar = ($('kayitSifreTekrar') && $('kayitSifreTekrar').value || '');
        var hesapTipiEl = document.querySelector('input[name="kayitHesapTipi"]:checked');
        var hesapTipi = (hesapTipiEl && hesapTipiEl.value === 'firma') ? 'firma' : 'bireysel';
        var hataCtx = {
            form: form,
            adId: 'kayitAdSoyad',
            emailId: 'kayitEmail',
            sifreId: 'kayitSifre',
            sifreTekrarId: 'kayitSifreTekrar'
        };

        if (typeof AuthService.sifreGecerliMi === 'function' && !AuthService.sifreGecerliMi(sifre)) {
            authHataYerlestir(hataCtx, AuthService.sifreGecersizMesaji(sifre));
            return;
        }

        authFormBusyAyarla(form, true);
        authBtnYukle(submitBtn, true);

        AuthService.signUp({
            adSoyad: adSoyad,
            email: email,
            password: sifre,
            passwordAgain: sifreTekrar,
            hesapTipi: hesapTipi
        }).then(function (res) {
            authFormBusyAyarla(form, false);
            authBtnYukle(submitBtn, false);
            if (!res || !res.ok) {
                authHataYerlestir(hataCtx, (res && res.error) || 'Kayıt tamamlanamadı.');
                if (res && res.alreadyRegistered) {
                    if ($('girisEmail')) $('girisEmail').value = res.email || email;
                    uyelikSekmeSec('giris');
                }
                return;
            }
            try {
                if (hesapTipi === 'firma') sessionStorage.setItem('aurix_hesap_niyeti', 'firma');
                else sessionStorage.removeItem('aurix_hesap_niyeti');
            } catch (ex) { /* ignore */ }

            if ($('kayitForm')) $('kayitForm').reset();
            sifreKurallarGuncelle($('kayitSifreKurallar'), '');
            /* Session yoksa firma insert YAPILMAZ — pendingFirmaBasvurusu bekler */
            if (res.needsEmailConfirmation) {
                emailDogrulamaBekleyenGoster(res.email || email);
                toast(authKullaniciMesaji(res.message, 'Doğrulama bağlantısı e-postanıza gönderildi.'), 'success');
                return;
            }
            modalKapat('girisModal');
            toast(authKullaniciMesaji((res && res.message), 'Hesabınız oluşturuldu. Hoş geldiniz.'), 'success');
            pendingFirmaGonder().then(function () {
                if (hesapTipi === 'firma' || (res && res.hesapNiyeti === 'firma')) {
                    firmaBasvuruModalAc();
                } else {
                    paneleYonlendir();
                }
            });
        }).catch(function (err) {
            authFormBusyAyarla(form, false);
            authBtnYukle(submitBtn, false);
            authHataYerlestir(hataCtx, err);
        });
    }

    function firmaBasvuruGonder(e) {
        e.preventDefault();
        var ad = ($('firmaBasvuruAd') && $('firmaBasvuruAd').value || '').trim();
        var yetkili = ($('firmaBasvuruYetkili') && $('firmaBasvuruYetkili').value || '').trim();
        var aciklama = ($('firmaBasvuruAciklama') && $('firmaBasvuruAciklama').value || '').trim();
        var kategoriId = $('firmaBasvuruKategori') ? $('firmaBasvuruKategori').value : '';
        var sehir = $('firmaBasvuruSehir') ? $('firmaBasvuruSehir').value : '';
        var ilce = ($('firmaBasvuruIlce') && $('firmaBasvuruIlce').value || '').trim();
        var vergiNo = ($('firmaBasvuruVergiNo') && $('firmaBasvuruVergiNo').value || '').replace(/\D/g, '');
        var vergiDairesi = ($('firmaBasvuruVergiDairesi') && $('firmaBasvuruVergiDairesi').value || '').trim();
        var adres = ($('firmaBasvuruAdres') && $('firmaBasvuruAdres').value || '').trim();
        var telDigits = normalizeTrCepDigits(($('firmaBasvuruTel') && $('firmaBasvuruTel').value) || '');
        var logoInput = $('firmaBasvuruLogo');
        var kapakInput = $('firmaBasvuruKapak');
        var vergiLevhaInput = $('firmaBasvuruVergiLevha');
        var odaBelgeInput = $('firmaBasvuruOdaBelgesi');

        if ($('firmaBasvuruTel')) {
            $('firmaBasvuruTel').value = formatTrCepDisplay(telDigits);
        }

        var hata = firmaBasvuruDogrula(ad, aciklama, telDigits);
        if (hata) { toast(hata, 'error'); return; }
        if (!yetkili || yetkili.length < 2) {
            toast('Yetkili ad soyad en az 2 karakter olmalı.', 'error');
            return;
        }
        if (!sehir) {
            toast('Lütfen şehir seçin.', 'error');
            return;
        }
        if (!kategoriId) {
            toast('Lütfen hizmet kategorisi seçin.', 'error');
            return;
        }
        if (!vergiNo || (vergiNo.length !== 10 && vergiNo.length !== 11)) {
            toast('Vergi numarası 10 veya 11 haneli olmalıdır.', 'error');
            return;
        }
        if (!vergiDairesi || vergiDairesi.length < 2) {
            toast('Vergi dairesi girin.', 'error');
            return;
        }
        if (!adres || adres.length < 10) {
            toast('Açık adres en az 10 karakter olmalı.', 'error');
            return;
        }

        var vergiFile = vergiLevhaInput && vergiLevhaInput.files && vergiLevhaInput.files[0]
            ? vergiLevhaInput.files[0] : null;
        var odaFile = odaBelgeInput && odaBelgeInput.files && odaBelgeInput.files[0]
            ? odaBelgeInput.files[0] : null;
        if (!vergiFile || !odaFile) {
            toast('Vergi levhası ve oda belgesi yüklemeniz gerekir.', 'error');
            return;
        }
        if (typeof AurixSupabase.validateBasvuruBelgeFile === 'function') {
            var v1 = AurixSupabase.validateBasvuruBelgeFile(vergiFile);
            if (!v1.ok) { toast(v1.error || 'Vergi levhası geçersiz.', 'error'); return; }
            var v2 = AurixSupabase.validateBasvuruBelgeFile(odaFile);
            if (!v2.ok) { toast(v2.error || 'Oda belgesi geçersiz.', 'error'); return; }
        }

        var mevcut = window.AuthService && typeof AuthService.getCurrentUser === 'function'
            ? AuthService.getCurrentUser()
            : null;

        if (!mevcut || !mevcut.id) {
            toast('Firma hesabı oluşturmak için giriş yapmanız gerekir.', 'info');
            modalKapat('firmaBasvuruModal');
            uyelikModalAc('giris');
            return;
        }

        if (!window.AurixSupabase || typeof AurixSupabase.baglantiHazirMi !== 'function' || !AurixSupabase.baglantiHazirMi()) {
            toast('Bağlantı kurulamadı. Sayfayı yenileyip tekrar deneyin.', 'error');
            return;
        }

        var submitBtn = e.target && e.target.querySelector
            ? e.target.querySelector('[type="submit"]')
            : null;
        if (submitBtn) submitBtn.disabled = true;

        var kategoriAd = kategoriId;
        if (window.AURIX_DATA && AURIX_DATA.KATEGORILER) {
            kategoriAd = kategoriKayitAd(kategoriId);
        }

        function medyaYukle() {
            var logoFile = logoInput && logoInput.files && logoInput.files[0] ? logoInput.files[0] : null;
            var kapakFile = kapakInput && kapakInput.files && kapakInput.files[0] ? kapakInput.files[0] : null;
            var logoPromise = logoFile && typeof AurixSupabase.yukleFirmaMedya === 'function'
                ? AurixSupabase.yukleFirmaMedya(logoFile, 'logo')
                : Promise.resolve({ ok: true, url: null });
            var kapakPromise = kapakFile && typeof AurixSupabase.yukleFirmaMedya === 'function'
                ? AurixSupabase.yukleFirmaMedya(kapakFile, 'kapak')
                : Promise.resolve({ ok: true, url: null });
            return Promise.all([logoPromise, kapakPromise]).then(function (sonuclar) {
                var logoUrl = sonuclar[0] && sonuclar[0].ok ? sonuclar[0].url : null;
                var kapakUrl = sonuclar[1] && sonuclar[1].ok ? sonuclar[1].url : null;
                if (logoFile && !logoUrl) {
                    toast('Logo yüklenemedi. Başvuru görselsiz devam edecek.', 'info');
                }
                if (kapakFile && !kapakUrl) {
                    toast('Kapak görseli yüklenemedi. Başvuru görselsiz devam edecek.', 'info');
                }
                return { logo_url: logoUrl, kapak_url: kapakUrl };
            });
        }

        medyaYukle().then(function (medya) {
            var payload = {
                firma_adi: ad,
                yetkili_ad: yetkili,
                kategori: kategoriAd,
                hizmet_kategorileri: [kategoriAd],
                sehir: sehir,
                ilce: ilce || null,
                adres: adres,
                vergi_no: vergiNo,
                vergi_dairesi: vergiDairesi,
                aciklama: aciklama,
                email: (mevcut.email || '').trim().toLowerCase() || null,
                telefon: toE164TrCep(telDigits),
                logo_url: medya.logo_url || null,
                kapak_url: medya.kapak_url || null
            };

            return AurixSupabase.kaydetFirma(payload);
        }).then(function (res) {
            if (!res || !res.ok) {
                if (submitBtn) submitBtn.disabled = false;
                if (res && res.needsAuth) {
                    toast('Firma hesabı oluşturmak için giriş yapmanız gerekir.', 'info');
                    modalKapat('firmaBasvuruModal');
                    uyelikModalAc('giris');
                    return null;
                }
                if (res && res.alreadyExists) {
                    modalKapat('firmaBasvuruModal');
                    mevcutFirmaPanelProfilAc();
                    return null;
                }
                toast((res && res.error) || 'Firma başvurusu kaydedilemedi.', 'error');
                return null;
            }

            var firmaId = (res.firma && res.firma.id) || res.id;
            if (!firmaId || typeof AurixSupabase.yukleFirmaBasvuruBelgesi !== 'function') {
                if (submitBtn) submitBtn.disabled = false;
                pendingFirmaSil();
                toast('Başvuru alındı ancak belge yüklemesi tamamlanamadı.', 'error');
                return null;
            }

            return Promise.all([
                AurixSupabase.yukleFirmaBasvuruBelgesi({
                    firmaId: firmaId,
                    belgeTuru: 'vergi_levhasi',
                    file: vergiFile
                }),
                AurixSupabase.yukleFirmaBasvuruBelgesi({
                    firmaId: firmaId,
                    belgeTuru: 'oda_belgesi',
                    file: odaFile
                })
            ]).then(function (belgeler) {
                return { kayit: res, belgeler: belgeler };
            });
        }).then(function (paket) {
            if (submitBtn) submitBtn.disabled = false;
            if (!paket) return;

            pendingFirmaSil();
            try { sessionStorage.removeItem('aurix_hesap_niyeti'); } catch (ex) { /* ignore */ }

            var belgeler = paket.belgeler || [];
            var basarisiz = belgeler.filter(function (b) { return !b || !b.ok; });

            if ($('firmaBasvuruForm')) $('firmaBasvuruForm').reset();
            if ($('firmaBasvuruTel')) $('firmaBasvuruTel').value = '';
            modalKapat('firmaBasvuruModal');

            if (basarisiz.length) {
                toast(
                    'Başvurunuz alındı ancak ' + basarisiz.length +
                    ' belge yüklenemedi. Destek ile iletişime geçin.',
                    'error'
                );
            } else {
                toast('Firma başvurunuz incelemede. Onaylanınca Firmalar sayfasında görünür.', 'success');
            }
            if (window.AuthService && typeof AuthService.refreshProfile === 'function') {
                AuthService.refreshProfile().then(paneleYonlendir).catch(paneleYonlendir);
            } else {
                paneleYonlendir();
            }
        }).catch(function (err) {
            if (submitBtn) submitBtn.disabled = false;
            try { console.error('firmaBasvuruGonder', err); } catch (ex) { /* ignore */ }
            toast('Bağlantı hatası. Lütfen tekrar deneyin.', 'error');
        });
    }

    function baglaTelInput(elId, blurHata) {
        var el = $(elId);
        if (!el || el.dataset.telBound) return;
        el.dataset.telBound = '1';
        el.addEventListener('input', function () {
            var digits = normalizeTrCepDigits(el.value);
            var start = el.selectionStart;
            var beforeLen = el.value.length;
            el.value = formatTrCepDisplay(digits);
            var afterLen = el.value.length;
            try {
                var pos = Math.max(0, (start || 0) + (afterLen - beforeLen));
                el.setSelectionRange(pos, pos);
            } catch (err) { /* ignore */ }
        });
        el.addEventListener('blur', function () {
            var digits = normalizeTrCepDigits(el.value);
            el.value = formatTrCepDisplay(digits);
            if (blurHata !== false && digits && !isValidTrCep(digits)) {
                toast(TEL_HATA_MESAJ, 'error');
            }
        });
        el.addEventListener('paste', function () {
            setTimeout(function () {
                el.value = formatTrCepDisplay(normalizeTrCepDigits(el.value));
            }, 0);
        });
    }

    function baglaFirmaTelInput() {
        baglaTelInput('firmaBasvuruTel');
        baglaTelInput('adminKayitTel', false);
    }

    function isTalepGonder(e) {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        /* Eski form kaldırıldı — yayınlama AurixIsTalebi üzerinden */
        if (window.AurixIsTalebi && typeof AurixIsTalebi.publish === 'function') {
            AurixIsTalebi.publish();
        }
    }

    function adminDurumGuncelle(id, durum) {
        if (!isAdminSession()) return;
        var firma = state.firmalar.find(function (f) { return f.id === id; });
        if (!firma) return;
        firma.durum = durum;
        StorageAdapter.save(state.firmalar);
        toast(firma.ad + ' → ' + adminDurumEtiket(durum), 'success');
        tumunuRenderEt();
    }

    function adminTogglePremium(id) {
        if (!isAdminSession()) return;
        var firma = state.firmalar.find(function (f) { return f.id === id; });
        if (!firma) return;
        firma.premium = !firma.premium;
        StorageAdapter.save(state.firmalar);
        toast(firma.ad + ' — Premium ' + (firma.premium ? 'açıldı' : 'kapatıldı'), 'success');
        tumunuRenderEt();
    }

    function adminTogglePartner(id) {
        if (!isAdminSession()) return;
        var firma = state.firmalar.find(function (f) { return f.id === id; });
        if (!firma) return;
        firma.sponsor = !firma.sponsor;
        StorageAdapter.save(state.firmalar);
        toast(firma.ad + ' — Öne Çıkan ' + (firma.sponsor ? 'açıldı' : 'kapatıldı'), 'success');
        tumunuRenderEt();
    }

    function adminKayitGonder(e) {
        e.preventDefault();
        if (!isAdminSession()) return;
        var ad = $('adminKayitAd').value.trim();
        var telDigits = normalizeTrCepDigits(($('adminKayitTel') && $('adminKayitTel').value) || '');
        var aciklama = $('adminKayitAciklama').value.trim();
        var kategoriId = $('adminKayitKategori').value;
        var sehir = $('adminKayitSehir').value;

        if ($('adminKayitTel')) $('adminKayitTel').value = formatTrCepDisplay(telDigits);
        var hata = firmaBasvuruDogrula(ad, aciklama, telDigits);
        if (hata) { toast(hata, 'error'); return; }
        if (!sehir) { toast('Lütfen şehir seçin.', 'error'); return; }
        if (!kategoriId) { toast('Lütfen hizmet kategorisi seçin.', 'error'); return; }

        var yeni = firmaBasvuruOlustur(ad, toE164TrCep(telDigits), aciklama, kategoriId, sehir);
        state.firmalar.push(yeni);
        StorageAdapter.save(state.firmalar);
        $('adminKayitForm').reset();
        modalKapat('adminKayitModal');
        toast('Yeni firma kaydı oluşturuldu.', 'success');
        tumunuRenderEt();
    }

    function adminSil(id) {
        if (!isAdminSession()) return;
        state.adminSilBekleyenId = id;
        modalAc('adminSilModal');
    }

    function adminSilOnayla() {
        if (!isAdminSession() || !state.adminSilBekleyenId) return;
        var id = state.adminSilBekleyenId;
        state.firmalar = state.firmalar.filter(function (f) { return f.id !== id; });
        StorageAdapter.save(state.firmalar);
        state.adminSilBekleyenId = null;
        modalKapat('adminSilModal');
        toast('Kayıt silindi.', 'info');
        tumunuRenderEt();
    }

    function adminCikis() {
        AuthService.signOut();
        renderAdminUI();
        renderNavAuth();
        sayfaGoster('ana-sayfa');
        toast('Çıkış yapıldı.', 'info');
    }

    function demoVeriSifirla() {
        if (!confirm('Tüm demo verileri sıfırlansın mı?')) return;
        StorageAdapter.reset();
        StorageAdapter.init();
        initModerationQueues();
        tumunuRenderEt();
        toast('Demo verileri sıfırlandı.', 'info');
    }

    // ================================================================
    // BAŞLATMA
    // ================================================================

    function init() {
        if (init.started) return;
        init.started = true;
        /* PKCE code başka sorgudan önce tüketilsin — AuthService ilk */
        var authBoot = (window.AuthService && typeof AuthService.init === 'function')
            ? AuthService.init()
            : Promise.resolve(null);

        initDemoVideoMode();
        StorageAdapter.init();
        initModerationQueues();

        AurixUtils.initImageFallbackHandler();
        renderKategoriSelectler();
        renderFiltreChips();
        renderSehirChips();
        initCanliAktiviteCanli();
        initMarketService();
        tumunuRenderEt({ skipPiyasa: true });

        var emailConfirmBekleniyor = false;
        var authAppListenerBound = false;

        function emailDogrulamaSonrasi(user) {
            if (!user) return;
            emailConfirmBekleniyor = false;
            toast('E-posta adresiniz doğrulandı. Hoş geldiniz!', 'success');
            pendingFirmaGonder().then(function () {
                paneleYonlendir();
            });
        }

        function authHazirSonrasi() {
            renderNavAuth();
            renderAdminUI();
            yukleCanliVerilerSupabase();
            if (window.AurixAdmin && typeof AurixAdmin.init === 'function') {
                AurixAdmin.init();
            }
            /* Firma profil / demo route açıksa admin paneline otomatik düşme */
            if (firmaProfilRouteIsteniyorMu()) {
                if (window.AurixAdmin && typeof AurixAdmin.panelKapat === 'function') {
                    AurixAdmin.panelKapat();
                }
                return;
            }
            if (adminRouteIsteniyorMu()) {
                adminErisimDogrula().then(function (sonuc) {
                    if (sonuc === 'ok') {
                        sayfaGoster('admin');
                        return;
                    }
                    adminErisimEngelle(sonuc);
                    if (sonuc === 'forbidden') sayfaGoster('ana-sayfa');
                    try {
                        var temiz = window.location.pathname + (window.location.search || '');
                        if (/\/admin$/i.test(String(window.location.pathname || '').replace(/\/+$/, ''))) {
                            temiz = temiz.replace(/\/admin\/?$/i, '/') || '/';
                        }
                        if (String(window.location.hash || '').replace(/^#/, '').split('?')[0] === 'admin') {
                            window.history.replaceState({}, '', temiz.split('#')[0] || temiz);
                            return;
                        }
                        window.history.replaceState({}, '', temiz);
                    } catch (e) { /* ignore */ }
                });
            }
        }

        function authIntentIsle(user) {
            if (!user && window.AuthService && typeof AuthService.consumeLinkError === 'function' &&
                AuthService.consumeLinkError() === 'recovery') {
                sifreBaglantiGecersizGoster();
                return;
            }
            var intent = (window.AuthService && typeof AuthService.consumeAuthIntent === 'function')
                ? AuthService.consumeAuthIntent()
                : null;
            if (intent === 'recovery') {
                sifreYenilemeBekliyor = true;
                renderNavAuth();
                sifreYenileFormGoster();
                toast('Yeni şifrenizi belirleyin.', 'info');
                return;
            }
            if (intent === 'confirmed') {
                if (user && user.id) {
                    emailDogrulamaSonrasi(user);
                    return;
                }
                emailConfirmBekleniyor = true;
                setTimeout(function () {
                    if (!emailConfirmBekleniyor) return;
                    var uLate = window.AuthService ? AuthService.getCurrentUser() : null;
                    if (uLate && uLate.id) {
                        emailDogrulamaSonrasi(uLate);
                        return;
                    }
                    emailConfirmBekleniyor = false;
                    toast('E-posta adresiniz doğrulandı. Devam etmek için giriş yapın.', 'info');
                    uyelikModalAc('giris');
                }, 2800);
                return;
            }
            if (user) {
                pendingFirmaGonder();
            }
        }

        if (!authAppListenerBound && window.AuthService && typeof AuthService.onAuthStateChange === 'function') {
            authAppListenerBound = true;
            AuthService.onAuthStateChange(function (user, event) {
                renderNavAuth();
                renderAdminUI();
                if (event === 'PASSWORD_RECOVERY') {
                    sifreYenilemeBekliyor = true;
                    renderNavAuth();
                    sifreYenileFormGoster();
                    return;
                }
                if (event === 'SIGNED_OUT') sifreYenilemeBekliyor = false;
                /* Yeni şifre belirlenene kadar giriş sonrası işlemler (firma gönderimi, panele yönlendirme) yapılmaz */
                if (sifreYenilemeDevamMi()) return;
                /* TOKEN_REFRESHED / USER_UPDATED veri yüklemez — sonsuz RPC/GET döngüsü önlenir */
                if (event === 'SIGNED_IN' && user && user.id) {
                    if (emailConfirmBekleniyor) {
                        emailDogrulamaSonrasi(user);
                    } else {
                        pendingFirmaGonder();
                    }
                } else if (emailConfirmBekleniyor && user && user.id &&
                    (event === 'INITIAL_SESSION' || event === 'USER_UPDATED')) {
                    emailDogrulamaSonrasi(user);
                }
                if (!user && state.aktifSayfa === 'panel' && !demoVideoMode) {
                    sayfaGoster('ana-sayfa');
                }
                if ((!user || !isAdminSession()) && state.aktifSayfa === 'admin') {
                    adminErisimDogrula().then(function (sonuc) {
                        if (sonuc === 'ok') return;
                        adminErisimEngelle(sonuc);
                        if (sonuc === 'forbidden' || !user) {
                            sayfaGoster('ana-sayfa');
                        }
                    });
                }
            });
        }

        authBoot.then(function (user) {
            authHazirSonrasi();
            authIntentIsle(user);
            if (emailConfirmBekleniyor) {
                var u2 = AuthService.getCurrentUser();
                if (u2 && u2.id) emailDogrulamaSonrasi(u2);
            }
        }).catch(authHazirSonrasi);

        /* Terminal saati: mobilde seyrek; sekme gizliyken durdur (scroll/CPU yükü) */
        (function initHeroSaatTimer() {
            var timer = null;
            function intervalMs() {
                return window.matchMedia('(max-width: 767px)').matches ? 30000 : 1000;
            }
            function durdur() {
                if (timer) {
                    clearInterval(timer);
                    timer = null;
                }
            }
            function baslat() {
                durdur();
                if (document.hidden) return;
                if (!$('heroTerminalSaat')) return;
                heroTerminalSaatGuncelle();
                timer = setInterval(heroTerminalSaatGuncelle, intervalMs());
            }
            document.addEventListener('visibilitychange', baslat);
            baslat();
        })();
        /* firmalar / iş talepleri periyodik yok — yalnızca açılışta yukleCanliVerilerSupabase */

        PanelUI.bindTabs();
        applyDemoVideoUi();
        if (demoVideoMode) {
            PanelUI.renderUserPanel();
        }

        // Navigasyon (delegation — hamburger + üst bar Kayıt Ol / Hesabım)
        var siteNav = $('siteNav');
        var navMenu = $('navMenu');
        if (siteNav) {
            siteNav.addEventListener('click', function (e) {
                var cikisBtn = e.target.closest('[data-nav-cikis]');
                if (cikisBtn && siteNav.contains(cikisBtn)) {
                    e.preventDefault();
                    kullaniciCikis();
                    return;
                }
                var navEl = e.target.closest('[data-nav]');
                if (!navEl || !siteNav.contains(navEl)) return;
                e.preventDefault();
                sayfaGoster(navEl.getAttribute('data-nav'));
            });
        }
        document.querySelectorAll('[data-nav]').forEach(function (el) {
            if (siteNav && siteNav.contains(el)) return;
            el.addEventListener('click', function (e) {
                e.preventDefault();
                sayfaGoster(el.getAttribute('data-nav'));
            });
        });

        document.querySelectorAll('[data-uyelik-sekme]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                uyelikSekmeSec(btn.getAttribute('data-uyelik-sekme'));
            });
        });

        document.querySelectorAll('[data-email-domain]').forEach(function (chip) {
            chip.addEventListener('click', function () {
                var domain = chip.getAttribute('data-email-domain');
                var targetId = chip.getAttribute('data-email-target');
                var input = targetId ? $(targetId) : null;
                emailDomainUygula(input, domain);
            });
        });

        document.querySelectorAll('[data-yakinda]').forEach(function (el) {
            /* Not: bu işaretli öğe şu an sayfada yok (GECE-3 analizi); yine de metinler nötr tutuldu */
            el.addEventListener('click', function (e) {
                e.preventDefault();
                var tip = el.getAttribute('data-yakinda');
                if (tip === 'mobil') {
                    toast('Aurix şu an web üzerinden kullanılmaktadır.', 'info');
                } else if (tip === 'sosyal') {
                    toast('Bu bağlantı şu an aktif değil.', 'info');
                } else {
                    toast('Bu bağlantı şu an aktif değil.', 'info');
                }
            });
        });

        var iletisimForm = $('iletisimForm');
        var iletisimGonderiliyor = false;
        if (iletisimForm) {
            iletisimForm.addEventListener('submit', function (e) {
                e.preventDefault();
                var ad = ($('iletisimAd') && $('iletisimAd').value || '').trim();
                var email = ($('iletisimEmail') && $('iletisimEmail').value || '').trim();
                var konu = ($('iletisimKonu') && $('iletisimKonu').value || '').trim();
                var mesaj = ($('iletisimMesaj') && $('iletisimMesaj').value || '').trim();
                if (ad.length < 2) {
                    toast('Lütfen ad / firma bilgisini girin.', 'error');
                    return;
                }
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                    toast('Geçerli bir e-posta girin.', 'error');
                    return;
                }
                if (!konu) {
                    toast('Lütfen konu seçin.', 'error');
                    return;
                }
                if (mesaj.length < 10) {
                    toast('Mesaj en az 10 karakter olmalı.', 'error');
                    return;
                }
                if (iletisimGonderiliyor) return;
                var gonderBtn = iletisimForm.querySelector('[type="submit"]');
                var botEl = $('iletisimBot');
                if (!window.AurixSupabase || typeof AurixSupabase.iletisimMesajGonder !== 'function') {
                    toast('Mesaj gönderilemedi. Lütfen daha sonra tekrar deneyin.', 'error');
                    return;
                }
                iletisimGonderiliyor = true;
                if (gonderBtn) gonderBtn.disabled = true;
                AurixSupabase.iletisimMesajGonder(ad, email, konu, mesaj, botEl ? botEl.value : '').then(function (res) {
                    if (res && res.ok === true) {
                        iletisimForm.reset();
                        toast('Mesajınız alındı. En kısa sürede dönüş yapılacaktır.', 'success');
                    } else {
                        toast((res && res.error) || 'Mesaj gönderilemedi. Lütfen daha sonra tekrar deneyin.', 'error');
                    }
                }).catch(function () {
                    toast('Mesaj gönderilemedi. Lütfen daha sonra tekrar deneyin.', 'error');
                }).then(function () {
                    iletisimGonderiliyor = false;
                    if (gonderBtn) gonderBtn.disabled = false;
                });
            });
        }

        document.querySelectorAll('[data-scroll]').forEach(function (el) {
            el.addEventListener('click', function (e) {
                e.preventDefault();
                scrollToBolum(el.getAttribute('data-scroll'));
            });
        });

        var heroArama = $('heroArama');
        if (heroArama) {
            heroArama.addEventListener('keydown', function (e) {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    var arama = heroArama.value.trim();
                    var malzemeKelime = /malzeme|makine|mikromotor|freze|terazi|alet|sarf|kimyasal/i.test(arama);
                    if (malzemeKelime) {
                        state.malzeme.arama = arama;
                        var malzemeInput = $('malzemeArama');
                        if (malzemeInput) malzemeInput.value = arama;
                        renderMalzemePazari();
                        sayfaGoster('malzeme');
                        return;
                    }
                    state.filtre.arama = arama;
                    state.filtre.kategoriId = '';
                    state.filtre.grupId = '';
                    guncelleFiltreChipAktif();
                    vitrinSayfaSifirla();
                    var aramaInput = $('aramaInput');
                    if (aramaInput) aramaInput.value = state.filtre.arama;
                    renderVitrin();
                    sayfaGoster('firmalar');
                }
            });
        }

        document.querySelectorAll('[data-hero-kat]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                heroKategoriFiltre(btn.getAttribute('data-hero-kat'), $('heroArama') ? $('heroArama').value.trim() : '');
            });
        });

        document.querySelectorAll('[data-hero-nav]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var hedef = btn.getAttribute('data-hero-nav');
                var arama = $('heroArama') ? $('heroArama').value.trim() : '';
                if (hedef === 'malzeme') {
                    state.malzeme.arama = arama;
                    var malzemeInput = $('malzemeArama');
                    if (malzemeInput) malzemeInput.value = arama;
                    renderMalzemePazari();
                    sayfaGoster('malzeme');
                }
            });
        });

        var malzemeArama = $('malzemeArama');
        if (malzemeArama) {
            malzemeArama.addEventListener('input', function () {
                state.malzeme.arama = this.value.trim();
                renderMalzemePazari();
            });
        }

        var girisForm = $('girisForm');
        if (girisForm) {
            authFormHataBagBag(girisForm);
            girisForm.addEventListener('submit', function (e) {
                e.preventDefault();
                var btn = $('girisBtn');
                if (authFormBusyMi(girisForm, btn)) return;
                authFormHataTemizle(girisForm);
                var hataCtx = {
                    form: girisForm,
                    emailId: 'girisEmail',
                    sifreId: 'girisSifre'
                };
                if (!window.AuthService || typeof AuthService.signIn !== 'function') {
                    authFormHata(girisForm, 'Giriş servisi hazır değil. Sayfayı yenileyip tekrar deneyin.');
                    return;
                }
                var email = $('girisEmail') ? $('girisEmail').value : '';
                var sifre = $('girisSifre') ? $('girisSifre').value : '';
                authFormBusyAyarla(girisForm, true);
                authBtnYukle(btn, true);
                AuthService.signIn(email, sifre).then(function (result) {
                    authFormBusyAyarla(girisForm, false);
                    authBtnYukle(btn, false);
                    if (!result || !result.ok) {
                        if (result && result.needsEmailConfirmation) {
                            emailDogrulamaBekleyenGoster(result.email || email);
                            toast(authKullaniciMesaji(result.error, 'Lütfen e-posta adresinizi doğrulayın.'), 'info');
                            return;
                        }
                        authHataYerlestir(hataCtx, (result && result.error) || 'Giriş yapılamadı.');
                        return;
                    }
                    modalKapat('girisModal');
                    toast(authKullaniciMesaji((result && result.message), 'Giriş başarılı. Hoş geldiniz.'), 'success');
                    pendingFirmaGonder().then(function () {
                        var pendingIs = false;
                        try { pendingIs = localStorage.getItem('aurix_pending_is_talep') === '1'; } catch (eP) { pendingIs = false; }
                        if (pendingIs && window.AurixIsTalebi) {
                            try {
                                document.dispatchEvent(new CustomEvent('aurix:login'));
                            } catch (eL) { /* ignore */ }
                            return;
                        }
                        paneleYonlendir();
                    });
                }).catch(function (err) {
                    authFormBusyAyarla(girisForm, false);
                    authBtnYukle(btn, false);
                    authHataYerlestir(hataCtx, err);
                });
            });
        }

        var emailDogrulamaYenidenBtn = $('emailDogrulamaYenidenBtn');
        if (emailDogrulamaYenidenBtn) {
            emailDogrulamaYenidenBtn.addEventListener('click', function () {
                var email = kayitBekleyenEmail ||
                    (($('girisEmail') && $('girisEmail').value) || '').trim();
                if (!window.AuthService || typeof AuthService.resendSignupEmail !== 'function') {
                    toast('E-posta servisi hazır değil.', 'error');
                    return;
                }
                if (!email) {
                    toast('Geçerli bir e-posta girin.', 'error');
                    return;
                }
                authBtnYukle(emailDogrulamaYenidenBtn, true);
                AuthService.resendSignupEmail(email).then(function (res) {
                    authBtnYukle(emailDogrulamaYenidenBtn, false);
                    if (!res || !res.ok) {
                        toast((res && res.error) || 'E-posta gönderilemedi.', 'error');
                        return;
                    }
                    kayitBekleyenEmail = email;
                    toast(res.message || 'Doğrulama e-postası gönderildi.', 'success');
                }).catch(function (err) {
                    authBtnYukle(emailDogrulamaYenidenBtn, false);
                    toast(
                        (window.AuthService && AuthService.turkceAuthHata)
                            ? AuthService.turkceAuthHata(err)
                            : 'İnternet bağlantınızı kontrol edin.',
                        'error'
                    );
                });
            });
        }

        var emailDogrulamaGirisBtn = $('emailDogrulamaGirisBtn');
        if (emailDogrulamaGirisBtn) {
            emailDogrulamaGirisBtn.addEventListener('click', function () {
                uyelikSekmeSec('giris');
            });
        }

        var sifreUnuttumBtn = $('sifreUnuttumBtn');
        var sifreSifirlaForm = $('sifreSifirlaForm');
        var sifreSifirlaGeriBtn = $('sifreSifirlaGeriBtn');
        var sifreYenileForm = $('sifreYenileForm');
        if (sifreUnuttumBtn && sifreSifirlaForm && girisForm) {
            sifreUnuttumBtn.addEventListener('click', function () {
                girisForm.hidden = true;
                if (sifreYenileForm) sifreYenileForm.hidden = true;
                if ($('sifreYenileBasari')) $('sifreYenileBasari').hidden = true;
                if ($('sifreSifirlaBasari')) $('sifreSifirlaBasari').hidden = true;
                sifreSifirlaForm.hidden = false;
                authFormHataTemizle(sifreSifirlaForm);
                girisModalGirisMetinGoster(false);
                var ge = $('girisEmail');
                var se = $('sifreSifirlaEmail');
                if (ge && se && !se.value) se.value = ge.value || '';
            });
        }
        if (sifreSifirlaGeriBtn && sifreSifirlaForm && girisForm) {
            sifreSifirlaGeriBtn.addEventListener('click', function () {
                sifreSifirlaForm.hidden = true;
                if (sifreYenileForm) sifreYenileForm.hidden = true;
                if ($('sifreYenileBasari')) $('sifreYenileBasari').hidden = true;
                if ($('sifreSifirlaBasari')) $('sifreSifirlaBasari').hidden = true;
                girisForm.hidden = false;
                girisModalGirisMetinGoster(true);
            });
        }
        if (sifreSifirlaForm) {
            authFormHataBagBag(sifreSifirlaForm);
            sifreSifirlaForm.addEventListener('submit', function (e) {
                e.preventDefault();
                var btn = $('sifreSifirlaBtn') || e.target.querySelector('[type="submit"]');
                if (authFormBusyMi(sifreSifirlaForm, btn)) return;
                authFormHataTemizle(sifreSifirlaForm);
                var hataCtx = { form: sifreSifirlaForm, emailId: 'sifreSifirlaEmail' };
                if (!window.AuthService || typeof AuthService.resetPasswordForEmail !== 'function') {
                    authFormHata(sifreSifirlaForm, 'Şifre sıfırlama servisi hazır değil. Sayfayı yenileyip tekrar deneyin.');
                    return;
                }
                var email = ($('sifreSifirlaEmail') && $('sifreSifirlaEmail').value) || '';
                authFormBusyAyarla(sifreSifirlaForm, true);
                authBtnYukle(btn, true);
                AuthService.resetPasswordForEmail(email).then(function (res) {
                    authFormBusyAyarla(sifreSifirlaForm, false);
                    authBtnYukle(btn, false);
                    if (!res || !res.ok) {
                        authHataYerlestir(hataCtx, (res && res.error) || 'Bağlantı gönderilemedi.');
                        return;
                    }
                    sifreSifirlaForm.hidden = true;
                    if (girisForm) girisForm.hidden = true;
                    if (sifreYenileForm) sifreYenileForm.hidden = true;
                    if ($('sifreYenileBasari')) $('sifreYenileBasari').hidden = true;
                    authBasariGoster('sifreSifirlaBasari', {
                        baslik: 'Bağlantı gönderildi',
                        metin: authKullaniciMesaji(res.message, 'Şifre sıfırlama bağlantısını e-posta kutunuzda kontrol edin.')
                    });
                    girisModalGirisMetinGoster(false);
                }).catch(function (err) {
                    authFormBusyAyarla(sifreSifirlaForm, false);
                    authBtnYukle(btn, false);
                    authHataYerlestir(hataCtx, err);
                });
            });
        }
        var sifreSifirlaBasariGirisBtn = $('sifreSifirlaBasariGirisBtn');
        if (sifreSifirlaBasariGirisBtn) {
            sifreSifirlaBasariGirisBtn.addEventListener('click', function () {
                if ($('sifreSifirlaBasari')) $('sifreSifirlaBasari').hidden = true;
                if (sifreSifirlaForm) sifreSifirlaForm.hidden = true;
                if (sifreYenileForm) sifreYenileForm.hidden = true;
                if ($('sifreYenileBasari')) $('sifreYenileBasari').hidden = true;
                if (girisForm) girisForm.hidden = false;
                girisModalGirisMetinGoster(true);
            });
        }
        if (sifreYenileForm) {
            authFormHataBagBag(sifreYenileForm);
            sifreYenileForm.addEventListener('submit', function (e) {
                e.preventDefault();
                var btn = $('sifreYenileBtn');
                if (authFormBusyMi(sifreYenileForm, btn)) return;
                authFormHataTemizle(sifreYenileForm);
                var hataCtx = {
                    form: sifreYenileForm,
                    sifreId: 'sifreYenileYeni',
                    sifreTekrarId: 'sifreYenileTekrar'
                };
                if (!window.AuthService || typeof AuthService.updatePassword !== 'function') {
                    authFormHata(sifreYenileForm, 'Şifre güncelleme servisi hazır değil. Sayfayı yenileyip tekrar deneyin.');
                    return;
                }
                var yeni = ($('sifreYenileYeni') && $('sifreYenileYeni').value) || '';
                var tekrar = ($('sifreYenileTekrar') && $('sifreYenileTekrar').value) || '';
                if (typeof AuthService.sifreGecerliMi === 'function' && !AuthService.sifreGecerliMi(yeni)) {
                    authHataYerlestir(hataCtx, AuthService.sifreGecersizMesaji(yeni));
                    return;
                }
                authFormBusyAyarla(sifreYenileForm, true);
                authBtnYukle(btn, true);
                AuthService.updatePassword(yeni, tekrar).then(function (res) {
                    authFormBusyAyarla(sifreYenileForm, false);
                    authBtnYukle(btn, false);
                    if (!res || !res.ok) {
                        authHataYerlestir(hataCtx, (res && res.error) || 'Şifre güncellenemedi.');
                        return;
                    }
                    sifreYenilemeBekliyor = false;
                    sifreYenileForm.reset();
                    sifreKurallarGuncelle($('sifreYenileKurallar'), '');
                    sifreYenileBasariGoster();
                }).catch(function (err) {
                    authFormBusyAyarla(sifreYenileForm, false);
                    authBtnYukle(btn, false);
                    authHataYerlestir(hataCtx, err);
                });
            });
        }

        var sifreYenileBasariGirisBtn = $('sifreYenileBasariGirisBtn');
        if (sifreYenileBasariGirisBtn) {
            sifreYenileBasariGirisBtn.addEventListener('click', function () {
                uyelikSekmeSec('giris');
            });
        }

        baglaSifreKurallar('kayitSifre', 'kayitSifreKurallar');
        baglaSifreKurallar('sifreYenileYeni', 'sifreYenileKurallar');

        // Arama
        var aramaInput = $('aramaInput');
        if (aramaInput) {
            aramaInput.addEventListener('input', function () {
                state.filtre.arama = this.value;
                vitrinSayfaSifirla();
                renderVitrin();
            });
        }

        var filtreSehir = $('filtreSehir');
        if (filtreSehir) {
            filtreSehir.addEventListener('change', function () {
                state.filtre.sehir = this.value;
                guncelleSehirChipAktif();
                vitrinSayfaSifirla();
                renderVitrin();
            });
        }

        function vitrinFiltrePanelAc() {
            var panel = $('vitrinFiltrePanel');
            var backdrop = $('vitrinFiltreBackdrop');
            var btn = $('vitrinFiltreAcBtn');
            if (panel) panel.classList.add('vitrin-filtre__panel--acik');
            if (backdrop) {
                backdrop.hidden = false;
                backdrop.setAttribute('aria-hidden', 'false');
            }
            if (btn) btn.setAttribute('aria-expanded', 'true');
            document.body.classList.add('vitrin-filtre-acik');
        }
        function vitrinFiltrePanelKapat() {
            var panel = $('vitrinFiltrePanel');
            var backdrop = $('vitrinFiltreBackdrop');
            var btn = $('vitrinFiltreAcBtn');
            if (panel) panel.classList.remove('vitrin-filtre__panel--acik');
            if (backdrop) {
                backdrop.hidden = true;
                backdrop.setAttribute('aria-hidden', 'true');
            }
            if (btn) btn.setAttribute('aria-expanded', 'false');
            document.body.classList.remove('vitrin-filtre-acik');
        }
        var vitrinFiltreAcBtn = $('vitrinFiltreAcBtn');
        if (vitrinFiltreAcBtn) vitrinFiltreAcBtn.addEventListener('click', vitrinFiltrePanelAc);
        var vitrinFiltreKapatBtn = $('vitrinFiltreKapatBtn');
        if (vitrinFiltreKapatBtn) vitrinFiltreKapatBtn.addEventListener('click', vitrinFiltrePanelKapat);
        var vitrinFiltreBackdrop = $('vitrinFiltreBackdrop');
        if (vitrinFiltreBackdrop) vitrinFiltreBackdrop.addEventListener('click', vitrinFiltrePanelKapat);
        var vitrinFiltreUygulaBtn = $('vitrinFiltreUygulaBtn');
        if (vitrinFiltreUygulaBtn) {
            vitrinFiltreUygulaBtn.addEventListener('click', function () {
                vitrinSayfaSifirla();
                renderVitrin();
                vitrinFiltrePanelKapat();
            });
        }
        var vitrinFiltreTemizleBtn = $('vitrinFiltreTemizleBtn');
        if (vitrinFiltreTemizleBtn) {
            vitrinFiltreTemizleBtn.addEventListener('click', function () {
                state.filtre.arama = '';
                state.filtre.sehir = '';
                state.filtre.grupId = '';
                state.filtre.kategoriId = '';
                if (aramaInput) aramaInput.value = '';
                if (filtreSehir) filtreSehir.value = '';
                guncelleSehirChipAktif();
                vitrinSayfaSifirla();
                renderVitrin();
                renderFiltreChips();
            });
        }

        var vitrinSiralama = $('vitrinSiralama');
        if (vitrinSiralama) {
            vitrinSiralama.addEventListener('change', function () {
                state.vitrin.siralama = this.value;
                vitrinSayfaSifirla();
                renderVitrin();
            });
        }

        // Form
        var kayitForm = $('kayitForm');
        if (kayitForm) {
            authFormHataBagBag(kayitForm);
            kayitForm.addEventListener('submit', kayitGonder);
        }
        var firmaBasvuruForm = $('firmaBasvuruForm');
        if (firmaBasvuruForm) firmaBasvuruForm.addEventListener('submit', firmaBasvuruGonder);
        baglaFirmaTelInput();

        ['isTalepAcBtn', 'mobilIsTalepCta'].forEach(function (id) {
            var isTalepAcBtn = $(id);
            if (isTalepAcBtn && !isTalepAcBtn.getAttribute('data-it-bound')) {
                isTalepAcBtn.addEventListener('click', function () {
                    isTalepModalAc();
                });
            }
        });
        initIsTalebiFiltreler();
        document.addEventListener('aurix:is-talebi-yayinlandi', function () {
            yukleAcikIsTalepleriSupabase();
            yukleHeroIstatistiklerSupabase();
        });
        var teklifForm = $('teklifForm');
        if (teklifForm) teklifForm.addEventListener('submit', teklifGonder);

        // Admin — yalnızca ADMIN_PANEL_ENABLED true iken bağlanır
        if ($('demoSifirlaBtn')) $('demoSifirlaBtn').addEventListener('click', demoVeriSifirla);

        var adminArama = $('adminAramaInput');
        if (adminArama) {
            adminArama.addEventListener('input', function () {
                state.adminArama = this.value;
                renderAdminTablo();
            });
        }
        var adminYeniFirma = $('adminYeniFirmaBtn');
        if (adminYeniFirma) {
            adminYeniFirma.addEventListener('click', function () {
                if (!isAdminSession()) return;
                modalAc('adminKayitModal');
            });
        }
        var adminKayitForm = $('adminKayitForm');
        if (adminKayitForm) adminKayitForm.addEventListener('submit', adminKayitGonder);
        var adminSilOnay = $('adminSilOnayBtn');
        if (adminSilOnay) adminSilOnay.addEventListener('click', adminSilOnayla);
        var adminPanelCikis = $('adminPanelCikisBtn');
        if (adminPanelCikis) adminPanelCikis.addEventListener('click', adminCikis);
        var adminYenile = $('adminBekleyenYenileBtn');
        if (adminYenile) {
            adminYenile.addEventListener('click', function () {
                yukleAdminBekleyenFirmalar();
            });
        }

        // Galeri lightbox
        var lbKapat = $('galeriLightboxKapat');
        if (lbKapat) lbKapat.addEventListener('click', galeriLightboxKapat);
        var lb = $('galeriLightbox');
        if (lb) {
            lb.addEventListener('click', function (e) {
                if (e.target === lb) galeriLightboxKapat();
            });
        }

        // Modal kapat
        document.querySelectorAll('[data-modal-kapat]').forEach(function (btn) {
            btn.addEventListener('click', function () { modalKapat(btn.getAttribute('data-modal-kapat')); });
        });
        document.querySelectorAll('.modal').forEach(function (m) {
            m.addEventListener('click', function (e) { if (e.target === m) modalKapat(m.id); });
        });
        document.addEventListener('keydown', function (e) {
            if (e.key !== 'Escape') return;
            var lbAcik = $('galeriLightbox');
            if (lbAcik && lbAcik.classList.contains('galeri-lightbox--acik')) {
                galeriLightboxKapat();
                return;
            }
            var acikModallar = document.querySelectorAll('.modal--acik');
            if (acikModallar.length) {
                acikModallar.forEach(function (m) { modalKapat(m.id); });
                return;
            }
            navMenuKapat();
        });

        // Mobil menü
        var menuToggle = $('menuToggle');
        if (menuToggle) menuToggle.addEventListener('click', navMenuToggle);
        var navBackdrop = $('navBackdrop');
        if (navBackdrop) navBackdrop.addEventListener('click', navMenuKapat);

        renderAdminUI();

        window.addEventListener('hashchange', function () {
            if (firmaProfilRouteIsteniyorMu()) {
                deepLinkFirmaProfilIsle();
                return;
            }
            if (adminRouteIsteniyorMu()) {
                if (isAdminSession()) sayfaGoster('admin');
                else {
                    toast('Bu alana erişim yetkiniz bulunmuyor.', 'error');
                    sayfaGoster('ana-sayfa');
                }
            }
        });

        window.addEventListener('popstate', function () {
            if (firmaProfilRouteIsteniyorMu()) {
                deepLinkFirmaProfilIsle();
            } else {
                var detay = $('detayModal');
                if (detay && detay.classList.contains('modal--acik')) {
                    detay.classList.remove('modal--acik');
                    document.body.classList.remove('modal-acik');
                }
            }
        });

    }

    // Global (HTML onclick yerine event delegation tercih edildi; geriye dönük)
    window.Aurix = {
        sayfaGoster: sayfaGoster,
        scrollToBolum: scrollToBolum,
        modalKapat: modalKapat,
        modalAc: modalAc,
        demoSifirla: demoVeriSifirla,
        toast: toast,
        renderAdminModeration: renderAdminModeration,
        isDemoVideoMode: isDemoVideoMode,
        firmaBasvuruModalAc: firmaBasvuruModalAc,
        firmaProfilFormHazirla: firmaProfilFormHazirla,
        isTalepModalAc: isTalepModalAc,
        yukleAcikIsTalepleri: yukleAcikIsTalepleriSupabase,
        getMarketStatus: getMarketStatus,
        teklifModalAc: teklifModalAc
    };

    document.addEventListener('DOMContentLoaded', init);
})();
