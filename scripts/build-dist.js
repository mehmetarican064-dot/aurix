/**
 * AURIX — yayın klasörü hazırlayıcı (GOREV-GECE-3 / M6)
 *
 * Ne yapar:
 *   Sitenin tarayıcıda gerçekten ihtiyaç duyduğu dosyaları `dist/` klasörüne KOPYALAR.
 *   Kaynak dosyaları değiştirmez, hiçbir şeyi silmez.
 *
 * Nasıl bulur:
 *   1) index.html içindeki yerel href/src dosyaları (zorunlu: yoksa build hata verir),
 *   2) bu dosyaların (index.html, js, css) içinde geçen js/..., css/..., assets/... yolları
 *      (bulunamazsa yalnızca uyarı verir).
 *
 * Kullanım (Cloudflare Pages build komutu olarak da kullanılır):
 *   node scripts/build-dist.js
 *
 * Sadece Node'un yerleşik modülleri kullanır (kurulum gerekmez, eski Node sürümleriyle uyumlu).
 */
'use strict';

const fs = require('fs');
const path = require('path');

const KOK = path.resolve(__dirname, '..');
const HEDEF = path.join(KOK, 'dist');

/** Her zaman kopyalanacak küçük yardımcı dosyalar (varsa). */
const EK_DOSYALAR = [
  'robots.txt', 'sitemap.xml', '_headers', '_redirects',
  'favicon.ico', 'favicon.svg', 'site.webmanifest', 'manifest.json'
];

/** dist/ içinde ASLA olmaması gereken yollar (kontrol için). */
const YASAK = [
  /^supabase(\/|$)/i, /^scripts(\/|$)/i, /^CLAUDE\.md$/i, /^README\.md$/i, /^YOL-HARITASI\.md$/i,
  /^GOREV-/i, /^RAPOR-/i, /\.sql$/i, /^\.git/i, /^_yedek/i, /^tools(\/|$)/i,
  /^package(-lock)?\.json$/i, /^\.env/i, /^node_modules(\/|$)/i, /^dist(\/|$)/i
];

function oku(goreli) {
  return fs.readFileSync(path.join(KOK, goreli), 'utf8');
}

function varMi(goreli) {
  const tam = path.join(KOK, goreli);
  return fs.existsSync(tam) && fs.statSync(tam).isFile();
}

/** Metin içinde geçen js/ css/ assets/ yollarını bulur. */
function yollariBul(metin) {
  const bulunan = new Set();
  /* Başında boşluk, tırnak, parantez, '=', ',' ya da '/' olabilir (ör. https://aurixb2b.com/assets/og-image.png) */
  const re = /(?:^|[\s'"(=,/])((?:js|css|assets)\/[A-Za-z0-9_\-./]+\.[A-Za-z0-9]+)/g;
  let m;
  while ((m = re.exec(metin)) !== null) bulunan.add(m[1]);
  return bulunan;
}

/** index.html içindeki yerel href/src dosyaları. */
function zorunluDosyalar() {
  const set = new Set(['index.html']);
  const html = oku('index.html');
  const attrRe = /(?:href|src)="([^"#?]+)/g;
  let m;
  while ((m = attrRe.exec(html)) !== null) {
    const yol = m[1];
    if (/^(https?:|mailto:|data:|\/\/)/i.test(yol)) continue;
    set.add(yol.replace(/^\.\//, ''));
  }
  return set;
}

function guvenliHedefYolu(goreli) {
  const hedef = path.resolve(HEDEF, goreli);
  if (hedef.indexOf(HEDEF + path.sep) !== 0) {
    throw new Error('Güvenlik: hedef dist/ dışında: ' + goreli);
  }
  return hedef;
}

function dosyalariTara(klasor, on, cikti) {
  const adlar = fs.readdirSync(klasor);
  for (let i = 0; i < adlar.length; i++) {
    const tam = path.join(klasor, adlar[i]);
    const goreli = (on ? on + '/' : '') + adlar[i];
    if (fs.statSync(tam).isDirectory()) dosyalariTara(tam, goreli, cikti);
    else cikti.push(goreli);
  }
  return cikti;
}

function main() {
  const zorunlu = zorunluDosyalar();
  const tumu = new Set(zorunlu);

  // index.html + referans verdiği js/css dosyalarının içindeki yollar
  const taranacak = ['index.html'];
  zorunlu.forEach(function (g) { if (/\.(js|css)$/i.test(g)) taranacak.push(g); });
  taranacak.forEach(function (g) {
    if (!varMi(g)) return;
    yollariBul(oku(g)).forEach(function (y) { tumu.add(y); });
  });
  EK_DOSYALAR.forEach(function (ek) { if (varMi(ek)) tumu.add(ek); });

  /* E-posta şablonları (Supabase Auth) sitedeki görselleri https://aurixb2b.com/assets/... adresinden çeker.
     Bu dosyalar index.html'de geçmez ama dist/ içinde OLMAZSA e-postalardaki logo kırılır. */
  const sablonKlasoru = path.join(KOK, 'supabase', 'auth-templates');
  if (fs.existsSync(sablonKlasoru)) {
    fs.readdirSync(sablonKlasoru).forEach(function (ad) {
      if (!/\.html?$/i.test(ad)) return;
      const metin = fs.readFileSync(path.join(sablonKlasoru, ad), 'utf8');
      const sabRe = /https:\/\/(?:www\.)?aurixb2b\.com\/(assets\/[A-Za-z0-9_\-./]+\.[A-Za-z0-9]+)/g;
      let sm;
      while ((sm = sabRe.exec(metin)) !== null) tumu.add(sm[1]);
    });
  }

  const liste = Array.from(tumu).sort();
  const hatalar = [];
  const uyarilar = [];
  let kopyalanan = 0;

  liste.forEach(function (goreli) {
    if (!varMi(goreli)) {
      (zorunlu.has(goreli) ? hatalar : uyarilar).push('kaynakta yok: ' + goreli);
      return;
    }
    const hedef = guvenliHedefYolu(goreli);
    fs.mkdirSync(path.dirname(hedef), { recursive: true });
    fs.copyFileSync(path.join(KOK, goreli), hedef);
    kopyalanan++;
  });

  // Doğrulama 1: dist/ içinde olmaması gereken dosya var mı?
  const dist = dosyalariTara(HEDEF, '', []);
  dist.forEach(function (d) {
    if (YASAK.some(function (r) { return r.test(d); })) hatalar.push('dist/ içinde olmaması gereken dosya: ' + d);
  });

  // Doğrulama 2: index.html'in istediği her yerel dosya dist/ içinde mi?
  zorunlu.forEach(function (g) {
    if (!fs.existsSync(path.join(HEDEF, g))) hatalar.push('dist/ içinde eksik: ' + g);
  });

  console.log('dist/ hazırlandı.');
  console.log('  Kopyalanan dosya: ' + kopyalanan);
  console.log('  dist/ içindeki toplam dosya: ' + dist.length);
  uyarilar.forEach(function (u) { console.log('  UYARI — ' + u); });
  hatalar.forEach(function (h) { console.log('  HATA — ' + h); });
  if (hatalar.length) process.exitCode = 1;
}

main();
