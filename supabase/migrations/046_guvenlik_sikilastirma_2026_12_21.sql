-- ============================================================================
-- 046_guvenlik_sikilastirma_2026_12_21.sql
-- 21.12.2026 tarihinde Supabase SQL Editor'da (production) tek tek calistirilan
-- duzeltmelerin kayit amacli, tekrar calistirilabilir (idempotent) toplami.
-- Yeni bir veritabani kurulurken 045'ten sonra calistirilir.
--
-- 1)  firma kayit politikasi: durum = 'basvuru_bekliyor' (eski 'beklemede',
--     firmalar_durum_check ile uyumsuzdu, firma kaydi imkansizdi)
-- 2)  firma_profil_kaydet: 'beklemede' -> 'basvuru_bekliyor' (yeniden basvuru)
-- 3)  mesajlar SELECT: yalnizca gonderen / alici / admin
-- 4)  mesaj dosyalari (storage): yalnizca yukleyen / alici / admin
-- 5)  profiles: kullanici yalnizca ad_soyad ve telefon guncelleyebilir
-- 6)  firma_dogrulama_* tablolari: dogrudan erisim kapali (RPC ile calisir)
-- 7)  teklifler INSERT: yalnizca formun yazdigi sutunlar
-- 8)  firmalar: giris yapanlar adres/email/mersis_no/telefon/vergi_* okuyamaz
-- 9)  is_talepleri: hassas sutunlar kapali, dogrudan insert/update/delete kapali
-- 10) is_talebi_sahip_islem fonksiyonu (034'te vardi, production'da eksikti)
-- 11) eski firmalar kurallari kaldirildi (read_verified, insert_pending)
-- ============================================================================

-- 1) Firma kayit politikasi -------------------------------------------------
drop policy if exists firmalar_authenticated_insert on public.firmalar;
create policy firmalar_authenticated_insert on public.firmalar
  for insert to authenticated
  with check (
    auth.uid() = user_id
    and dogrulanmis is false
    and durum = 'basvuru_bekliyor'
  );

-- 2) firma_profil_kaydet (022'deki surum; yalniz durum degerleri degisti) ---

CREATE OR REPLACE FUNCTION public.firma_profil_kaydet(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public, pg_temp
AS $$
DECLARE
    uid uuid := auth.uid();
    eski public.firmalar%ROWTYPE;
    kayit_modu text;
    yil_now integer := EXTRACT(YEAR FROM NOW())::integer;

    v_firma_adi text;
    v_sehir text;
    v_ilce text;
    v_firma_turu text;
    v_kategori text;
    v_hizmet jsonb;
    v_aciklama text;
    v_yetkili_ad text;
    v_kurulus_yili integer;
    v_logo_url text;
    v_kapak_url text;
    v_calisma_gorselleri jsonb;
    v_adres text;
    v_website text;
    v_calisan_sayisi text;
    v_calisma_saatleri text;
    v_kapasite text;
    v_instagram text;
    v_vergi_dairesi text;
    v_vergi_no text;
    v_telefon text;

    new_durum text;
    new_yayin text;
    new_dogrulanmis boolean;
BEGIN
    IF uid IS NULL THEN
        RAISE EXCEPTION 'oturum_yok' USING ERRCODE = '42501';
    END IF;
    IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
        RAISE EXCEPTION 'payload_gecersiz' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO eski
    FROM public.firmalar
    WHERE user_id = uid
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'firma_yok' USING ERRCODE = 'P0002';
    END IF;

    IF COALESCE(eski.askiya_alindi, FALSE) IS TRUE THEN
        RAISE EXCEPTION 'aski_guncelleme_yok' USING ERRCODE = '42501';
    END IF;

    kayit_modu := lower(btrim(COALESCE(p_payload->>'kayit_modu', 'taslak')));
    IF kayit_modu NOT IN ('taslak', 'yayina_gonder', 'yeniden_basvur') THEN
        RAISE EXCEPTION 'kayit_modu_gecersiz' USING ERRCODE = '22023';
    END IF;

    -- Mevcut değerler + payload birleşimi
    IF p_payload ? 'firma_adi' THEN
        v_firma_adi := nullif(btrim(p_payload->>'firma_adi'), '');
    ELSE
        v_firma_adi := eski.firma_adi;
    END IF;

    IF p_payload ? 'sehir' THEN
        v_sehir := nullif(btrim(p_payload->>'sehir'), '');
    ELSE
        v_sehir := eski.sehir;
    END IF;

    IF p_payload ? 'ilce' THEN
        v_ilce := nullif(btrim(p_payload->>'ilce'), '');
    ELSE
        v_ilce := eski.ilce;
    END IF;

    IF p_payload ? 'firma_turu' THEN
        v_firma_turu := nullif(btrim(p_payload->>'firma_turu'), '');
    ELSE
        v_firma_turu := eski.firma_turu;
    END IF;

    IF p_payload ? 'kategori' THEN
        v_kategori := nullif(btrim(p_payload->>'kategori'), '');
    ELSE
        v_kategori := eski.kategori;
    END IF;

    IF p_payload ? 'hizmet_kategorileri' THEN
        IF jsonb_typeof(p_payload->'hizmet_kategorileri') = 'array' THEN
            v_hizmet := p_payload->'hizmet_kategorileri';
        ELSE
            RAISE EXCEPTION 'hizmet_kategorileri_dizi_degil' USING ERRCODE = '22023';
        END IF;
    ELSE
        v_hizmet := COALESCE(eski.hizmet_kategorileri, '[]'::jsonb);
    END IF;

    IF p_payload ? 'aciklama' THEN
        v_aciklama := nullif(btrim(p_payload->>'aciklama'), '');
    ELSE
        v_aciklama := eski.aciklama;
    END IF;

    IF p_payload ? 'yetkili_ad' THEN
        v_yetkili_ad := nullif(btrim(p_payload->>'yetkili_ad'), '');
    ELSE
        v_yetkili_ad := eski.yetkili_ad;
    END IF;

    IF p_payload ? 'kurulus_yili' THEN
        IF p_payload->>'kurulus_yili' IS NULL OR btrim(p_payload->>'kurulus_yili') = '' THEN
            v_kurulus_yili := NULL;
        ELSE
            BEGIN
                v_kurulus_yili := (p_payload->>'kurulus_yili')::integer;
            EXCEPTION WHEN OTHERS THEN
                RAISE EXCEPTION 'kurulus_yili_gecersiz' USING ERRCODE = '22023';
            END;
        END IF;
    ELSE
        v_kurulus_yili := eski.kurulus_yili;
    END IF;

    IF p_payload ? 'logo_url' THEN
        v_logo_url := p_payload->>'logo_url';
    ELSE
        v_logo_url := NULL;
    END IF;

    IF p_payload ? 'kapak_url' THEN
        v_kapak_url := p_payload->>'kapak_url';
    ELSE
        v_kapak_url := NULL;
    END IF;

    IF p_payload ? 'calisma_gorselleri' THEN
        IF p_payload->'calisma_gorselleri' IS NULL THEN
            v_calisma_gorselleri := NULL;
        ELSIF jsonb_typeof(p_payload->'calisma_gorselleri') = 'array' THEN
            v_calisma_gorselleri := p_payload->'calisma_gorselleri';
        ELSE
            RAISE EXCEPTION 'calisma_gorselleri_dizi_degil' USING ERRCODE = '22023';
        END IF;
    ELSE
        v_calisma_gorselleri := NULL;
    END IF;

    IF p_payload ? 'adres' THEN v_adres := nullif(btrim(p_payload->>'adres'), ''); ELSE v_adres := eski.adres; END IF;
    IF p_payload ? 'website' THEN v_website := nullif(btrim(p_payload->>'website'), ''); ELSE v_website := eski.website; END IF;
    IF p_payload ? 'calisan_sayisi' THEN v_calisan_sayisi := nullif(btrim(p_payload->>'calisan_sayisi'), ''); ELSE v_calisan_sayisi := eski.calisan_sayisi; END IF;
    IF p_payload ? 'calisma_saatleri' THEN v_calisma_saatleri := nullif(btrim(p_payload->>'calisma_saatleri'), ''); ELSE v_calisma_saatleri := eski.calisma_saatleri; END IF;
    IF p_payload ? 'kapasite' THEN v_kapasite := nullif(btrim(p_payload->>'kapasite'), ''); ELSE v_kapasite := eski.kapasite; END IF;
    IF p_payload ? 'instagram' THEN v_instagram := nullif(btrim(p_payload->>'instagram'), ''); ELSE v_instagram := eski.instagram; END IF;
    IF p_payload ? 'vergi_dairesi' THEN v_vergi_dairesi := nullif(btrim(p_payload->>'vergi_dairesi'), ''); ELSE v_vergi_dairesi := eski.vergi_dairesi; END IF;
    IF p_payload ? 'vergi_no' THEN v_vergi_no := nullif(btrim(p_payload->>'vergi_no'), ''); ELSE v_vergi_no := eski.vergi_no; END IF;
    IF p_payload ? 'telefon' THEN v_telefon := nullif(btrim(p_payload->>'telefon'), ''); ELSE v_telefon := eski.telefon; END IF;

    -- kategori geriye dönük uyum: ilk hizmet veya payload kategori
    IF jsonb_array_length(COALESCE(v_hizmet, '[]'::jsonb)) > 0 THEN
        v_kategori := btrim(v_hizmet->>0);
    END IF;

    -- Doğrulama
    IF kayit_modu = 'taslak' THEN
        IF p_payload ? 'firma_adi' AND (v_firma_adi IS NULL OR char_length(v_firma_adi) < 2) THEN
            RAISE EXCEPTION 'firma_adi_gecersiz' USING ERRCODE = '22023';
        END IF;
    ELSIF kayit_modu IN ('yayina_gonder', 'yeniden_basvur') THEN
        IF v_firma_adi IS NULL OR char_length(v_firma_adi) < 2 THEN
            RAISE EXCEPTION 'firma_adi_gecersiz' USING ERRCODE = '22023';
        END IF;
        IF v_firma_turu IS NULL THEN
            RAISE EXCEPTION 'firma_turu_zorunlu' USING ERRCODE = '22023';
        END IF;
        IF v_sehir IS NULL THEN
            RAISE EXCEPTION 'sehir_zorunlu' USING ERRCODE = '22023';
        END IF;
        IF v_ilce IS NULL THEN
            RAISE EXCEPTION 'ilce_zorunlu' USING ERRCODE = '22023';
        END IF;
        IF jsonb_array_length(COALESCE(v_hizmet, '[]'::jsonb)) = 0 AND v_kategori IS NULL THEN
            RAISE EXCEPTION 'kategori_zorunlu' USING ERRCODE = '22023';
        END IF;
        IF v_aciklama IS NULL OR char_length(v_aciklama) < 10 THEN
            RAISE EXCEPTION 'aciklama_kisa' USING ERRCODE = '22023';
        END IF;
        IF v_yetkili_ad IS NULL THEN
            RAISE EXCEPTION 'yetkili_ad_zorunlu' USING ERRCODE = '22023';
        END IF;
        IF v_kurulus_yili IS NULL OR v_kurulus_yili < 1900 OR v_kurulus_yili > yil_now THEN
            RAISE EXCEPTION 'kurulus_yili_gecersiz' USING ERRCODE = '22023';
        END IF;
    END IF;

    -- Durum / yayın
    new_durum := eski.durum;
    new_yayin := eski.yayin_durumu;
    new_dogrulanmis := eski.dogrulanmis;

    IF kayit_modu = 'taslak' THEN
        new_yayin := 'taslak';
    ELSIF kayit_modu = 'yayina_gonder' THEN
        IF eski.durum = 'onaylandi' THEN
            new_durum := 'onaylandi';
            new_yayin := 'yayinda';
            new_dogrulanmis := TRUE;
        ELSE
            new_durum := 'basvuru_bekliyor';
            new_yayin := 'incelemede';
            new_dogrulanmis := FALSE;
        END IF;
    ELSIF kayit_modu = 'yeniden_basvur' THEN
        new_durum := 'basvuru_bekliyor';
        new_yayin := 'incelemede';
        new_dogrulanmis := FALSE;
    END IF;

    UPDATE public.firmalar SET
        firma_adi = COALESCE(v_firma_adi, firma_adi),
        sehir = COALESCE(v_sehir, sehir),
        ilce = v_ilce,
        firma_turu = v_firma_turu,
        kategori = COALESCE(v_kategori, kategori),
        hizmet_kategorileri = COALESCE(v_hizmet, hizmet_kategorileri),
        aciklama = COALESCE(v_aciklama, aciklama),
        yetkili_ad = v_yetkili_ad,
        kurulus_yili = v_kurulus_yili,
        adres = v_adres,
        website = v_website,
        calisan_sayisi = v_calisan_sayisi,
        calisma_saatleri = v_calisma_saatleri,
        kapasite = v_kapasite,
        instagram = v_instagram,
        vergi_dairesi = v_vergi_dairesi,
        vergi_no = v_vergi_no,
        telefon = COALESCE(v_telefon, telefon),
        logo_url = CASE
            WHEN NOT (p_payload ? 'logo_url') THEN logo_url
            WHEN v_logo_url IS NULL THEN logo_url
            WHEN btrim(v_logo_url) = '' THEN NULL
            ELSE btrim(v_logo_url)
        END,
        kapak_url = CASE
            WHEN NOT (p_payload ? 'kapak_url') THEN kapak_url
            WHEN v_kapak_url IS NULL THEN kapak_url
            WHEN btrim(v_kapak_url) = '' THEN NULL
            ELSE btrim(v_kapak_url)
        END,
        calisma_gorselleri = CASE
            WHEN NOT (p_payload ? 'calisma_gorselleri') THEN calisma_gorselleri
            WHEN v_calisma_gorselleri IS NULL THEN calisma_gorselleri
            ELSE v_calisma_gorselleri
        END,
        durum = new_durum,
        yayin_durumu = new_yayin,
        dogrulanmis = new_dogrulanmis,
        red_nedeni = CASE
            WHEN kayit_modu IN ('yayina_gonder', 'yeniden_basvur') THEN NULL
            ELSE red_nedeni
        END,
        onaylayan_admin = CASE
            WHEN kayit_modu IN ('yayina_gonder', 'yeniden_basvur') AND eski.durum <> 'onaylandi' THEN NULL
            ELSE onaylayan_admin
        END,
        onay_tarihi = CASE
            WHEN kayit_modu IN ('yayina_gonder', 'yeniden_basvur') AND eski.durum <> 'onaylandi' THEN NULL
            ELSE onay_tarihi
        END,
        updated_at = NOW()
    WHERE id = eski.id;

    RETURN (
        SELECT jsonb_build_object(
            'ok', true,
            'id', f.id,
            'durum', f.durum,
            'yayin_durumu', f.yayin_durumu,
            'dogrulanmis', f.dogrulanmis
        )
        FROM public.firmalar f
        WHERE f.id = eski.id
    );
END;
$$;

REVOKE ALL ON FUNCTION public.firma_profil_kaydet(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.firma_profil_kaydet(jsonb) TO authenticated;


-- 3) mesajlar SELECT --------------------------------------------------------
drop policy if exists mesajlar_select_katilimci on public.mesajlar;
drop policy if exists mesajlar_select_taraf on public.mesajlar;
create policy mesajlar_select_taraf on public.mesajlar
  for select to authenticated
  using (gonderen_id = auth.uid() or alici_id = auth.uid() or public.is_admin());

-- 4) Mesaj dosyalari (storage) ----------------------------------------------
drop policy if exists mesaj_dosya_select on storage.objects;
create policy mesaj_dosya_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'mesaj-dosyalari'
    and (
      (storage.foldername(objects.name))[1] = auth.uid()::text
      or public.is_admin()
      or exists (
        select 1 from public.mesajlar m
        where m.dosya_url = objects.name
          and m.alici_id = auth.uid()
      )
    )
  );

-- 5) profiles ---------------------------------------------------------------
revoke insert, update on public.profiles from anon, authenticated;
grant update (ad_soyad, telefon) on public.profiles to authenticated;

-- 6) Dogrulama tablolari ----------------------------------------------------
revoke select, insert, update, delete on public.firma_dogrulama_basvurulari from anon, authenticated;
revoke insert, update, delete on public.firma_dogrulama_belgeler from anon, authenticated;

-- 7) teklifler INSERT -------------------------------------------------------
revoke insert on public.teklifler from anon, authenticated;
grant insert (is_id, firma_id, fiyat, termin_gun, mesaj) on public.teklifler to authenticated;

-- 8) firmalar: hassas sutunlar giris yapanlara da kapali --------------------
--    (firma sahibi kendi bilgilerini firma_panel_getir RPC'si ile okur)
revoke select on public.firmalar from authenticated;
do $$
declare
  cols text;
begin
  select string_agg(format('%I', column_name), ', ' order by ordinal_position)
    into cols
  from information_schema.columns
  where table_schema = 'public' and table_name = 'firmalar'
    and column_name <> all (array[
      'adres','email','mersis_no','telefon','vergi_dairesi','vergi_no']);
  execute format('grant select (%s) on public.firmalar to authenticated', cols);
end $$;

-- 9) is_talepleri -----------------------------------------------------------
revoke insert, update, delete on public.is_talepleri from anon, authenticated;
revoke select on public.is_talepleri from anon, authenticated;
do $$
declare
  cols text;
begin
  select string_agg(format('%I', column_name), ', ' order by ordinal_position)
    into cols
  from information_schema.columns
  where table_schema = 'public' and table_name = 'is_talepleri'
    and column_name <> all (array[
      'moderasyon_notu','istemci_anahtar','butce_min','butce_max','tahmini_gram']);
  execute format('grant select (%s) on public.is_talepleri to anon, authenticated', cols);
end $$;

-- 10) is_talebi_sahip_islem (034'ten) --------------------------------------
CREATE OR REPLACE FUNCTION public.is_talebi_sahip_islem(
    p_id text,
    p_islem text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public, pg_temp
AS $$
DECLARE
    uid uuid := auth.uid();
    islem text := lower(btrim(COALESCE(p_islem, '')));
    pid text := btrim(COALESCE(p_id, ''));
    r record;
    yeni_durum text;
    eski_durum_v text;
    is_id_type text;
BEGIN
    IF uid IS NULL THEN
        RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
    END IF;
    IF pid = '' THEN
        RAISE EXCEPTION 'id_zorunlu' USING ERRCODE = '22023';
    END IF;
    IF islem NOT IN ('yayindan_kaldir', 'iptal', 'arsiv', 'sil') THEN
        RAISE EXCEPTION 'gecersiz_islem' USING ERRCODE = '22023';
    END IF;

    SELECT i.* INTO r
    FROM public.is_talepleri i
    WHERE i.id::text = pid
      AND (i.kullanici_id = uid OR i.owner_id = uid)
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'is_yok_veya_yetkisiz' USING ERRCODE = '42501';
    END IF;

    eski_durum_v := r.durum;

    IF islem = 'yayindan_kaldir' THEN
        IF r.durum NOT IN ('teklif_bekliyor', 'Acik') THEN
            RAISE EXCEPTION 'durum_uygun_degil' USING ERRCODE = '22023';
        END IF;
        UPDATE public.is_talepleri SET
            durum = 'taslak',
            yayinlanma_tarihi = NULL
        WHERE id::text = pid;
        yeni_durum := 'taslak';
    ELSIF islem = 'iptal' THEN
        IF r.durum NOT IN ('taslak', 'teklif_bekliyor', 'Acik') THEN
            RAISE EXCEPTION 'durum_uygun_degil' USING ERRCODE = '22023';
        END IF;
        UPDATE public.is_talepleri SET
            durum = 'iptal_edildi',
            iptal_tarihi = NOW()
        WHERE id::text = pid;
        yeni_durum := 'iptal_edildi';
    ELSIF islem = 'arsiv' THEN
        IF r.durum NOT IN ('iptal_edildi', 'tamamlandi', 'Iptal', 'Tamamlandi') THEN
            RAISE EXCEPTION 'durum_uygun_degil' USING ERRCODE = '22023';
        END IF;
        UPDATE public.is_talepleri SET
            durum = 'arsivlendi',
            arsiv_tarihi = NOW()
        WHERE id::text = pid;
        yeni_durum := 'arsivlendi';
    ELSIF islem = 'sil' THEN
        IF r.durum <> 'taslak' THEN
            RAISE EXCEPTION 'yalniz_taslak_silinebilir' USING ERRCODE = '22023';
        END IF;
        DELETE FROM public.is_talepleri WHERE id::text = pid;
        yeni_durum := 'silindi';
    END IF;

    IF islem <> 'sil' THEN
        is_id_type := public._aurix_col_type('is_talepleri', 'id');
        IF to_regclass('public.is_talebi_islem_loglari') IS NOT NULL AND is_id_type IS NOT NULL THEN
            BEGIN
                EXECUTE format(
                    $sql$
                    INSERT INTO public.is_talebi_islem_loglari (is_talebi_id, admin_id, islem, notlar, eski_durum, yeni_durum)
                    VALUES ($1::%s, $2, $3, $4, $5, $6)
                    $sql$,
                    is_id_type
                ) USING pid, uid, 'sahip_' || islem, 'Sahip kendi talebinde işlem yaptı.',
                    eski_durum_v, yeni_durum;
            EXCEPTION WHEN OTHERS THEN
                RAISE NOTICE 'sahip_islem_log: %', SQLERRM;
            END;
        END IF;
    END IF;

    RETURN jsonb_build_object('ok', true, 'id', pid, 'durum', yeni_durum);
END;
$$;

REVOKE ALL ON FUNCTION public.is_talebi_sahip_islem(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_talebi_sahip_islem(text, text) TO authenticated;

-- 11) Eski firmalar kurallari -----------------------------------------------
drop policy if exists firmalar_public_read_verified on public.firmalar;
drop policy if exists firmalar_public_insert_pending on public.firmalar;
