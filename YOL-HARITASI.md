# AURIX v2 — Yol haritası

Kuyumculuk üretim zincirinde (çizim → mum → döküm → mıhlama → cila) işi veren ile işi yapanı güvenle buluşturan, işi **kayıt altına alan** iş ağı.

## Çalışma kuralları (Claude Code için)
- Aynı anda **tek görev** yap. Görev bitince "Bitti sayılır" kutularını tek tek doğrula, sonuçları listele, dur ve sahibinden onay bekle.
- Her görevden önce planı yaz, onay al. Dal: `guvenlik-duzeltme` (main'e dokunma). Ayrıntılar için `CLAUDE.md`.
- Veritabanı değişikliği = yalnızca SQL dosyası yazmak (`supabase/migrations/` altında sıradaki numara). Çalıştırmayı sahibi yapar. Her SQL dosyasında GERİ ALMA bloğu olsun.
- Para, altın, komisyon veya ödeme tutma özelliği YAZMA. Platform yalnızca kayıt tutar.
- Hukuki metinleri (KVKK, kullanım koşulları, komisyon) yazma, taslak bile.

---

## FAZ 0 — Güvenli yayın (bu hafta)

**0.1 Düzeltme paketini uygula**
- `..\aurix-duzeltmeler.zip` içindeki 4 dosyayı kopyala: `index.html`, `js/app.js`, `js/supabase.js`, `README.md`.
- Sil: `supabase/functions/admin-firmalar` (klasör) ve `js/schema-org.json`.
- Bitti sayılır: `node --check js/app.js` ve `js/supabase.js` hatasız; `git diff --stat` yalnızca bu 4 dosya + 2 silme + önceki çalışmayı gösteriyor.

**0.2 `aurix-yeni.html` ve `css/aurix-yeni.css`** (tasarım önizlemesi): commit etme, sahibine sor.

**0.3 Önizleme**
- Commit mesajı: "Yeni tasarım, güvenlik düzeltmeleri, eski Edge Function temizliği". `git push -u origin guvenlik-duzeltme`.
- Bitti sayılır: Cloudflare'de önizleme adresi çıktı, canlı site değişmedi. Sahibi önizlemede ana sayfa, giriş, firmalar, piyasa sayfalarını telefonda ve bilgisayarda dener.

**0.4 Veritabanı güvenlik SQL'i** (sahibi çalıştırır)
- `aurix-guvenlik-duzeltme.sql` dosyasını `supabase/maintenance/` altına kaydet (çalıştırma).
- Sahibi bölümleri tek tek uygular: sıra 1, 2, 7, 5, 4, 6, 3, 8. Her bölümden sonra siteyi dener.

**0.5 Sahibi Supabase'de yapar:** `admin-firmalar` fonksiyonunu ve `SUPABASE_ADMIN_TOKEN` gizli anahtarını siler.

---

## FAZ 1 — İskelet (kodun çekirdeği)

**1.1 Firma kayıt akışını doğrula ve düzelt**
- `kaydetFirma()` doğrudan INSERT yapıyor ve `durum: 'basvuru_bekliyor'` gönderiyor, veritabanı kuralı `'beklemede'` bekliyor. Gerçek akışı test et; çalışmıyorsa `firma_profil_kaydet` RPC'sini kullan.
- Bitti sayılır: yeni test hesabıyla firma başvurusu hata vermeden kaydediliyor ve admin panelinde görünüyor.

**1.2 Firma bilgileri sızmasın**
- Giriş yapan herkes onaylı firmaların vergi no, MERSİS, vergi dairesi, telefon, e-posta, adresini okuyabiliyor. Bunları sütun yetkisinden çıkaracak SQL yaz, sitenin kendi firmasını görmesi için RPC kullan.
- Bitti sayılır: başka bir kullanıcı hesabı bu alanları okuyamıyor, firma sahibi kendi bilgilerini hâlâ görüyor.

**1.3 Gram / milyem bazlı teklif**
- Teklif formuna TL'nin yanında "gram başına milyem işçilik" seçeneği ve bilgi amaçlı has karşılığı (piyasa verisinden) ekle. Birim: TL veya milyem.
- Bitti sayılır: iki birimle teklif verilebiliyor, hesap örneği doğru (ör. 20 g, 80 milyem işçilik).

**1.4 İş emri + teslim kaydı** (en değerli özellik)
- Teklif seçilince iş emri oluşsun. Alanlar: verilen gram, ayar, has karşılığı, fotoğraf, işçilik birimi, kararlaştırılan fire oranı, ramat (atölye artığı) kimde, alt atölye var mı, ayar evi ve ayar raporu dosyası, termin.
- İki taraflı onay: teslim edildi / teslim alındı, fire ve iade notu. Dosyalar özel depoda (private).
- Yeni tablolar için RLS + RPC; SQL dosyası yaz, çalıştırma.
- Bitti sayılır: iki test hesabı baştan sona iş emri açıp teslim kaydını onaylayabiliyor, üçüncü bir hesap göremiyor.

**1.5 Doğrulama alanları:** oda kaydı, (perakende satış yapanlar için) yetki belgesi, belge geçerlilik tarihi ve yenileme hatırlatması. "Doğrulandı" rozetinin neyi kapsadığını açıkça yaz.

**1.6 Kategoriler ve aşama filtresi**
- Aktif: CAD çizim, mum basım, döküm. Mıhlama ve lazer pasif/yakında DEĞİL, hiç gösterme.
- İş talebinde aşama alanı: tasarım / numune / üretim. Atölye profilinde "küçük seri kabul eder, asgari adet".

**1.7 Metin temizliği:** vitrinden "yakında", "planlanmaktadır", taslak ifadeleri kaldır. Hazır olmayan hiçbir özelliği iddia etme.

**1.8 Uçtan uca test**
- Üç test hesabıyla (iş veren, atölye, admin): kayıt, giriş, şifre sıfırlama, firma başvurusu ve belge, admin onayı, iş talebi, teklif, seçim, iş emri, mesaj + dosya, puan, şikâyet.
- Bitti sayılır: hepsi hatasız, hata/uyarı listesi çıkarıldı.

**1.9 Mobil ve hız:** büyük görselleri sıkıştır (`kalip`, `lazer`, `makine` 1,7-1,9 MB), telefonda her sayfayı dene, `?v=` sürümlerini güncelle.

---

## FAZ 2 — İlk kullanıcılar (çoğu kod dışı)
- Kurucu üye rozeti (küçük kod işi): ilk firmalara ücretsiz üyelik ve rozet.
- Sahibi: tanıdık atölye ve kuyumcuları ekler, ilk gerçek iş talepleri girilir.
- Hukuki metinler avukattan gelince siteye konur. Gelene kadar canlıya gerçek kullanıcı alınmaz.
- Supabase Pro kararı (yedek, duraklama yok), kendi alan adından e-posta gönderimi.

## FAZ 3 — Büyütme (sonra)
- Firma ve iş sayfalarına gerçek adres, WhatsApp'ta paylaşılabilir kartlar.
- Fotoğraftan taslak iş talebi (yapay zeka, sunucu tarafında; anahtar asla tarayıcıda).
- Telefonla giriş (SMS), bildirimler.
- Tedarikçi/malzeme, mıhlama, lazer, usta ilanı.
