-- SQL-ONERI-051: admin_sikayet_listesi "column p.email does not exist" duzeltmesi
-- Sorun: profiles tablosunda email sutunu yok. E-posta auth.users tablosundan okunmali
-- (021 ve 026 migration'lariyla ayni yontem).
-- Sadece bu fonksiyonu yeniden tanimlar. Tablo/veri degismez. Ayni imza (text) -> DROP gerekmez.

BEGIN;

CREATE OR REPLACE FUNCTION public.admin_sikayet_listesi(p_durum text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO public, pg_temp
AS $$
DECLARE
    rows jsonb;
    filtre text := NULLIF(btrim(COALESCE(p_durum, '')), '');
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'yetkisiz' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC), '[]'::jsonb)
    INTO rows
    FROM (
        SELECT
            s.id,
            s.is_talebi_id::text AS is_talebi_id,
            COALESCE(NULLIF(btrim(i.baslik), ''), 'İş talebi') AS is_baslik,
            s.bildiren_id,
            COALESCE(u.email::text, '') AS bildiren_email,
            s.sikayet_nedeni,
            s.detay,
            s.durum,
            s.admin_not,
            s.created_at,
            s.guncellenme_tarihi
        FROM public.sikayetler s
        LEFT JOIN public.is_talepleri i ON i.id = s.is_talebi_id
        LEFT JOIN auth.users u ON u.id = s.bildiren_id
        WHERE filtre IS NULL OR filtre = 'hepsi' OR s.durum = filtre
    ) x;

    RETURN jsonb_build_object('ok', true, 'sikayetler', COALESCE(rows, '[]'::jsonb));
END;
$$;

REVOKE ALL ON FUNCTION public.admin_sikayet_listesi(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_sikayet_listesi(text) TO authenticated;

COMMIT;
