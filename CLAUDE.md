# AURIX B2B — Claude Code proje kuralları

Aurix, kuyumculuk sektörü için bir B2B iş ağı sitesidir (iş talebi, teklif, firma vitrini, mesajlaşma, canlı piyasa).
Proje sahibi yazılımcı değil. Açıklamaları sade Türkçe yap, teknik terimleri kısaca açıkla.

## Mimari (değiştirme, önce sor)
- Statik site: HTML + CSS + düz JavaScript. Derleme adımı (build) YOK. Framework ekleme.
- Veritabanı/kimlik/dosya depolama: Supabase. Site tabloları çoğunlukla `rpc(...)` (SECURITY DEFINER fonksiyonlar) ile kullanır.
- Yayın: Cloudflare Pages, GitHub deposuna bağlı. **`main` dalı CANLI sitedir.**
- Piyasa verisi: `js/market-service.js` (üçüncü taraf açık API).

## Dal ve yayın kuralları (ÇOK ÖNEMLİ)
- Çalışma dalı: `guvenlik-duzeltme`. Her oturumda ilk iş `git branch --show-current` ile dalı doğrula.
- `main`'e ASLA push etme, birleştirme (merge) yapma, `main`'e geçme. Birleştirmeyi proje sahibi kendi yapar.
- `git push --force`, `git reset --hard`, `git clean -fd`, toplu silme (`rm -rf`, `Remove-Item -Recurse`) komutlarını kullanma.
- Commit ve push'tan önce `git status` ve `git diff --stat` göster, onay bekle.

## Gizlilik ve güvenlik
- `.env` dosyalarını açma, yazdırma, commit etme. Anahtar/şifre isteme.
- Kodda yalnızca Supabase **publishable (anon)** anahtarı bulunabilir. `service_role` veya `sb_secret_` ASLA koda girmez.
- Veritabanına bağlanma, SQL çalıştırma, Supabase/Cloudflare komut satırı araçlarını (`supabase`, `wrangler`) kullanma. Veritabanı değişikliklerini sadece SQL dosyası olarak yaz; proje sahibi Supabase panelinde kendisi çalıştırır.
- Paket kurma, internetten dosya indirme, yeni dış servis ekleme: önce sor.
- Admin işlemleri yalnızca `admin_*` RPC'leri ile yapılır (giriş yapmış admin kullanıcı). Ortak admin şifresi/token mantığı kaldırıldı, geri getirme.

## Kod kuralları
- `index.html` içinde Content-Security-Policy (CSP) var: satır içi `<script>`, `onclick=` gibi işleyiciler ve yeni dış alan adları YASAK. Yeni bir dış kaynak gerekiyorsa önce söyle (CSP güncellemesi gerekir).
- Bir `.js` veya `.css` dosyasını değiştirirsen `index.html` içindeki `?v=` sürüm numarasını artır (tarayıcı önbelleği için).
- Dosyalarda Windows satır sonu (CRLF) var. Satır sonlarını değiştirme, tüm dosyayı yeniden biçimlendirme.
- Küçük, hedefli değişiklik yap. İstenmeyen dosyaya dokunma. Kullanılmayan kodu sormadan silme.
- Değişiklikten sonra: `node --check js/app.js` ve `node --check js/supabase.js` çalıştır.
- Kullanıcıya gösterilen tüm metinler Türkçe. Henüz hazır olmayan özellikleri (ör. "güvenli ödeme") vitrinde iddia etme.
- Kullanıcı girdisini HTML'e basarken mutlaka kaçışla (`esc(...)`), `innerHTML`'e ham veri koyma.

## Çalışma şekli
- Büyük işleri küçük adımlara böl. Her adımdan önce planı yaz, onay al, sonra yap.
- Emin olmadığın yerde varsayım yapma, sor.
- İş bitince ne değiştirdiğini ve proje sahibinin tarayıcıda neyi denemesi gerektiğini listele.
- Hukuki metinler (KVKK, kullanım koşulları, komisyon) ve ödeme/komisyon mantığı: kod yazma, taslak bile yazma; avukat ve proje sahibi karar verecek.
