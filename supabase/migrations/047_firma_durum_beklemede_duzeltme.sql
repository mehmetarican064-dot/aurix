-- ============================================================================
-- 047_firma_durum_beklemede_duzeltme.sql
-- 24.12.2026. firmalar_durum_check 'beklemede' degerini kabul etmez
-- (gecerli: taslak, basvuru_bekliyor, inceleniyor, ek_belge_gerekli, onaylandi,
--  reddedildi, askiya_alindi). Asagidaki 5 fonksiyon hala 'beklemede' kullaniyor:
--   firma_yeniden_basvur, firma_profil_guncelle -> yazma, CHECK ihlali verir
--   admin_ozet, admin_son_kayitlar, admin_harita_il_ozet -> sayim/liste, hep 0
-- Yontem: fonksiyonlarin MEVCUT (canlidaki) tanimi okunur, yalnizca
-- 'beklemede' -> 'basvuru_bekliyor' degistirilir, ayni fonksiyon yeniden yazilir.
-- Degisiklik yoksa hata verir ve hicbir sey uygulanmaz (transaction).
-- Not: admin_firma_listesi ve admin_is_moderasyon DEGISTIRILMEZ.
-- GERI ALMA: bu 5 fonksiyonun 013, 014, 019, 020, 021 migration'lardaki tanimlari
-- yeniden calistirilir (gerekirse birlikte yapilir).
-- ============================================================================
begin;

do $$
declare
  fn  text;
  def text;
  yeni text;
  say int;
begin
  foreach fn in array array[
    'firma_profil_guncelle', 'firma_yeniden_basvur',
    'admin_ozet', 'admin_son_kayitlar', 'admin_harita_il_ozet'
  ]
  loop
    say := 0;
    for def in
      select pg_get_functiondef(p.oid)
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = fn and p.prokind = 'f'
    loop
      yeni := replace(def, '''beklemede''', '''basvuru_bekliyor''');
      if yeni = def then
        raise exception 'Degisiklik yok: % (beklemede bulunamadi)', fn;
      end if;
      execute yeni;
      say := say + 1;
    end loop;
    if say = 0 then
      raise exception 'Fonksiyon bulunamadi: %', fn;
    end if;
  end loop;
end $$;

-- KONTROL: sonuc BOS olmali
select p.proname as hala_beklemede_iceren
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prokind = 'f'
  and p.proname in ('firma_profil_guncelle','firma_yeniden_basvur','admin_ozet',
                    'admin_son_kayitlar','admin_harita_il_ozet')
  and p.prosrc ilike '%beklemede%';

commit;
