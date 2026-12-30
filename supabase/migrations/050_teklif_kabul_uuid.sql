-- AURIX SQL-ONERI 050 — is_teklif_kabul_et: teklif numarası UUID olacak
-- Sebep: public.teklifler.id canlı veritabanında UUID. Eski fonksiyon bigint bekliyordu,
-- bu yüzden "Teklifi Kabul Et" 400 / teklif_zorunlu hatası veriyordu.
-- Bu dosyayı SADECE kullanıcı Supabase SQL Editor'de çalıştırır. Claude Code çalıştırmaz.
-- Gövde 043'ün birebir kopyasıdır; tek fark parametre tipi: bigint -> uuid.

BEGIN;

DROP FUNCTION IF EXISTS public.is_teklif_kabul_et(bigint);

CREATE OR REPLACE FUNCTION public.is_teklif_kabul_et(p_teklif_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public, pg_temp
AS $$
DECLARE
    uid uuid := auth.uid();
    t record;
    is_row record;
BEGIN
    IF uid IS NULL THEN
        RAISE EXCEPTION 'oturum_yok' USING ERRCODE = '42501';
    END IF;
    IF p_teklif_id IS NULL THEN
        RAISE EXCEPTION 'teklif_zorunlu' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO t
    FROM public.teklifler
    WHERE id = p_teklif_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'teklif_yok' USING ERRCODE = 'P0002';
    END IF;

    SELECT * INTO is_row
    FROM public.is_talepleri i
    WHERE i.id = t.is_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'is_yok' USING ERRCODE = 'P0002';
    END IF;

    IF NOT (is_row.kullanici_id = uid OR is_row.owner_id = uid) THEN
        RAISE EXCEPTION 'yetkisiz' USING ERRCODE = '42501';
    END IF;

    IF is_row.durum NOT IN ('teklif_bekliyor', 'Acik') THEN
        RAISE EXCEPTION 'durum_uygun_degil' USING ERRCODE = '22023';
    END IF;

    IF COALESCE(t.durum, 'gonderildi') NOT IN ('gonderildi') THEN
        RAISE EXCEPTION 'teklif_durum_uygun_degil' USING ERRCODE = '22023';
    END IF;

    -- Seçilen teklif kabul, diğerleri red
    UPDATE public.teklifler
    SET durum = CASE WHEN id = p_teklif_id THEN 'kabul_edildi' ELSE 'reddedildi' END
    WHERE is_id = t.is_id;

    UPDATE public.is_talepleri
    SET
        durum = 'firma_secildi',
        secilen_firma_id = t.firma_id,
        guncellenme_tarihi = NOW()
    WHERE id = t.is_id;

    BEGIN
        INSERT INTO public.is_talebi_islem_loglari (is_talebi_id, admin_id, islem, notlar, eski_durum, yeni_durum)
        VALUES (
            t.is_id,
            uid,
            'teklif_kabul',
            'İş sahibi teklifi kabul etti.',
            is_row.durum,
            'firma_secildi'
        );
    EXCEPTION WHEN OTHERS THEN
        NULL;
    END;

    RETURN jsonb_build_object(
        'ok', true,
        'is_talebi_id', t.is_id::text,
        'teklif_id', p_teklif_id,
        'firma_id', t.firma_id::text,
        'durum', 'firma_secildi'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.is_teklif_kabul_et(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_teklif_kabul_et(uuid) TO authenticated;

COMMIT;

-- Kontrol (ayrı çalıştır): bir satır, argüman tipi uuid olmalı
-- SELECT proname, pg_get_function_identity_arguments(oid) FROM pg_proc
--   WHERE proname = 'is_teklif_kabul_et' AND pronamespace = 'public'::regnamespace;

-- ROLLBACK (gerekirse): eski bigint sürümü 043 dosyasından yeniden kurulur.
