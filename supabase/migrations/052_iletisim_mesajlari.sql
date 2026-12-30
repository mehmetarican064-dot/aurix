-- SQL-ONERI-052: Iletisim formu mesajlari (gercek kayit + admin listesi)
-- Yeni tablo: public.iletisim_mesajlari. Mevcut tablolara DOKUNMAZ.
-- Guvenlik: tabloya dogrudan erisim yok (RLS acik, politika yok, izinler kapali).
--           Yazma sadece iletisim_mesaj_gonder() ile, okuma/guncelleme sadece admin RPC'leri ile.
-- Kotuye kullanim korumasi: uzunluk sinirlari, ayni e-postadan saatte en fazla 3 mesaj,
--           tum siteden saatte en fazla 40 mesaj, gizli "bot" alani.

BEGIN;

CREATE TABLE IF NOT EXISTS public.iletisim_mesajlari (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ad                 TEXT        NOT NULL,
    email              TEXT        NOT NULL,
    konu               TEXT        NOT NULL,
    mesaj              TEXT        NOT NULL,
    durum              TEXT        NOT NULL DEFAULT 'yeni',
    admin_not          TEXT,
    user_id            UUID,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    guncellenme_tarihi TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT iletisim_durum_chk CHECK (durum IN ('yeni', 'okundu', 'cevaplandi')),
    CONSTRAINT iletisim_konu_chk  CHECK (konu IN ('destek', 'basvuru', 'geri-bildirim', 'kvkk', 'diger'))
);

CREATE INDEX IF NOT EXISTS iletisim_mesajlari_created_idx
    ON public.iletisim_mesajlari (created_at DESC);

ALTER TABLE public.iletisim_mesajlari ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.iletisim_mesajlari FROM PUBLIC, anon, authenticated;

-- 1) Ziyaretci / uye mesaj gonderir
CREATE OR REPLACE FUNCTION public.iletisim_mesaj_gonder(
    p_ad    text,
    p_email text,
    p_konu  text,
    p_mesaj text,
    p_bot   text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public, pg_temp
AS $$
DECLARE
    v_ad    text := btrim(COALESCE(p_ad, ''));
    v_email text := lower(btrim(COALESCE(p_email, '')));
    v_konu  text := lower(btrim(COALESCE(p_konu, '')));
    v_mesaj text := btrim(COALESCE(p_mesaj, ''));
BEGIN
    -- Gizli alan doluysa bot: sessizce basarili don, kaydetme
    IF NULLIF(btrim(COALESCE(p_bot, '')), '') IS NOT NULL THEN
        RETURN jsonb_build_object('ok', true);
    END IF;

    IF char_length(v_ad) < 2 OR char_length(v_ad) > 120 THEN
        RAISE EXCEPTION 'ad_gecersiz' USING ERRCODE = '22023';
    END IF;
    IF char_length(v_email) > 120 OR v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
        RAISE EXCEPTION 'email_gecersiz' USING ERRCODE = '22023';
    END IF;
    IF v_konu NOT IN ('destek', 'basvuru', 'geri-bildirim', 'kvkk', 'diger') THEN
        RAISE EXCEPTION 'konu_gecersiz' USING ERRCODE = '22023';
    END IF;
    IF char_length(v_mesaj) < 10 OR char_length(v_mesaj) > 2000 THEN
        RAISE EXCEPTION 'mesaj_gecersiz' USING ERRCODE = '22023';
    END IF;

    IF (SELECT count(*) FROM public.iletisim_mesajlari
        WHERE email = v_email AND created_at > NOW() - INTERVAL '1 hour') >= 3 THEN
        RAISE EXCEPTION 'cok_sik' USING ERRCODE = 'P0001';
    END IF;
    IF (SELECT count(*) FROM public.iletisim_mesajlari
        WHERE created_at > NOW() - INTERVAL '1 hour') >= 40 THEN
        RAISE EXCEPTION 'cok_sik' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.iletisim_mesajlari (ad, email, konu, mesaj, user_id)
    VALUES (v_ad, v_email, v_konu, v_mesaj, auth.uid());

    RETURN jsonb_build_object('ok', true);
END;
$$;

-- 2) Admin: liste
CREATE OR REPLACE FUNCTION public.admin_iletisim_listesi(p_durum text DEFAULT NULL)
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
        SELECT m.id, m.ad, m.email, m.konu, m.mesaj, m.durum, m.admin_not,
               m.user_id, m.created_at, m.guncellenme_tarihi
        FROM public.iletisim_mesajlari m
        WHERE filtre IS NULL OR filtre = 'hepsi' OR m.durum = filtre
    ) x;

    RETURN jsonb_build_object('ok', true, 'mesajlar', COALESCE(rows, '[]'::jsonb));
END;
$$;

-- 3) Admin: durum guncelle
CREATE OR REPLACE FUNCTION public.admin_iletisim_guncelle(
    p_id         bigint,
    p_yeni_durum text,
    p_admin_not  text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public, pg_temp
AS $$
DECLARE
    yeni      text := lower(btrim(COALESCE(p_yeni_durum, '')));
    not_temiz text := NULLIF(btrim(COALESCE(p_admin_not, '')), '');
    satir     record;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'yetkisiz' USING ERRCODE = '42501';
    END IF;
    IF p_id IS NULL THEN
        RAISE EXCEPTION 'id_zorunlu' USING ERRCODE = '22023';
    END IF;
    IF yeni NOT IN ('yeni', 'okundu', 'cevaplandi') THEN
        RAISE EXCEPTION 'gecersiz_durum' USING ERRCODE = '22023';
    END IF;

    UPDATE public.iletisim_mesajlari
    SET durum = yeni,
        admin_not = COALESCE(not_temiz, admin_not),
        guncellenme_tarihi = NOW()
    WHERE id = p_id
    RETURNING * INTO satir;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'mesaj_yok' USING ERRCODE = 'P0002';
    END IF;

    RETURN jsonb_build_object('ok', true, 'id', satir.id, 'durum', satir.durum);
END;
$$;

REVOKE ALL ON FUNCTION public.iletisim_mesaj_gonder(text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_iletisim_listesi(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_iletisim_guncelle(bigint, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.iletisim_mesaj_gonder(text, text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_iletisim_listesi(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_iletisim_guncelle(bigint, text, text) TO authenticated;

COMMIT;
