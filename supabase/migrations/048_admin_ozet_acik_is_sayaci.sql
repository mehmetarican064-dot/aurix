-- ============================================================================
-- 048_admin_ozet_acik_is_sayaci.sql
-- 26.12.2026 (GOREV-GECE-3, M2). Yonetici paneli "Acik is talebi" sayaci
-- (admin_ozet -> 'acik_is') hep 0 donuyordu: sorgu durum = 'Acik' ariyor, ama
-- is_talepleri.durum CHECK kisiti (043) 'Acik' degerini kabul etmiyor.
-- Yeni teklif talepleri 'teklif_bekliyor' durumuyla olusuyor; ana sayfa
-- sayaci (js/supabase.js getirIstatistikler) simdi ['teklif_bekliyor', 'Acik'] sayiyor;
-- is-talebi-service listeleFallback de ayni kumeyi kullaniyor (asil liste RPC'si sadece
-- 'teklif_bekliyor' gosterir). Bu dosya ayni kumeyi admin_ozet icinde kullanir.
-- Baska hicbir sey degismez.
--
-- ONEMLI: Bu dosya SADECE yazildi, CALISTIRILMADI. Supabase panelinde
-- proje sahibi calistirir (SQL Editor). Calistirmadan once canli admin_ozet
-- tanimini (047 sonrasi hali) degistirmeden yedeklemek isterseniz:
--   select pg_get_functiondef('public.admin_ozet()'::regprocedure);
--
-- Yontem: 047 ile ayni. Fonksiyonun MEVCUT (canlidaki) tanimi okunur,
-- yalnizca "WHERE durum = 'Acik' AND" -> "WHERE durum IN ('teklif_bekliyor', 'Acik') AND"
-- degistirilir ve fonksiyon yeniden yazilir. Metin bulunamazsa hata verir,
-- hicbir sey uygulanmaz (transaction).
--
-- GERI ALMA: admin_ozet'in 021 migration'indaki tanimi yeniden calistirilir
-- (ayrica 047'nin 'basvuru_bekliyor' degisikligini korumak icin 047'deki
-- degisiklik de tekrar uygulanmalidir). En kolayi: Supabase'de bu dosyadan
-- once alinan pg_get_functiondef ciktisini calistirmak.
-- ============================================================================
begin;

do $$
declare
  def  text;
  yeni text;
  say  int := 0;
begin
  for def in
    select pg_get_functiondef(p.oid)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_ozet' and p.prokind = 'f'
  loop
    yeni := replace(
      def,
      'WHERE durum = ''Acik'' AND',
      'WHERE durum IN (''teklif_bekliyor'', ''Acik'') AND'
    );
    if yeni = def then
      raise exception 'admin_ozet: beklenen metin (WHERE durum = ''Acik'' AND) bulunamadi. Hicbir sey degistirilmedi.';
    end if;
    execute yeni;
    say := say + 1;
  end loop;

  if say = 0 then
    raise exception 'admin_ozet fonksiyonu bulunamadi.';
  end if;
end $$;

-- KONTROL: sonuc TRUE olmali (fonksiyon artik yeni kumeyi iceriyor)
select bool_or(pg_get_functiondef(p.oid) like '%''teklif_bekliyor'', ''Acik''%') as acik_is_sayaci_guncel
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'admin_ozet' and p.prokind = 'f';

commit;
