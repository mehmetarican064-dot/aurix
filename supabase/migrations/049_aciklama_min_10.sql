-- ============================================================
-- SQL-ONERI-049-aciklama-min-10.sql   (ÇALIŞTIRILMAMIŞ ÖNERİ — commit'e girmez)
-- ============================================================
-- NE YAPAR
--   İş talebi açıklamasının en az karakter sınırını 40'tan 10'a indirir
--   (üst sınır 2000 aynı). İki yeri günceller:
--   1) CHECK kısıtı  public.is_talepleri.is_talepleri_aciklama_len_check  (028)
--   2) Doğrulama fonksiyonu public._is_talebi_validate_payload(jsonb, boolean)
--      (CANLI son tanım: 029_is_talebi_constraint_hotfix.sql; 032/034 bunu çağırır,
--       sonraki hiçbir migration (030–048) yeniden tanımlamaz.)
--
-- NE ZAMAN ÇALIŞTIRILIR
--   Sitenin yeni sürümü (is-talebi.js v=46) yayına çıkmadan ÖNCE, Supabase
--   SQL Editor'de, tek seferde. Sonra Cloudflare'de bu commit canlıya/önizlemeye çıkar.
--   (Önizleme de aynı canlı veritabanını kullanır; SQL'den önce 10–39 karakterle
--    yayınlama hata verir.)
--
-- GÜVENLİK
--   Fonksiyonun imzası, dili (plpgsql), STABLE niteliği 029'daki gibidir
--   (029'da SECURITY DEFINER / SET search_path YOKTUR; eklenmedi, değiştirilmedi).
--   CREATE OR REPLACE mevcut yetkileri korur; 028'deki REVOKE satırı aynen tekrarlandı.
--
-- GERİ ALMA
--   Dosyanın en altındaki "GERİ ALMA" bölümünü çalıştırın (40'lı eski hal).
-- ============================================================

BEGIN;

-- 1) CHECK kısıtı: >= 10
ALTER TABLE public.is_talepleri
    DROP CONSTRAINT IF EXISTS is_talepleri_aciklama_len_check;

ALTER TABLE public.is_talepleri
    ADD CONSTRAINT is_talepleri_aciklama_len_check
    CHECK (
        aciklama IS NULL
        OR (
            char_length(aciklama) <= 2000
            AND (
                durum IN ('Acik', 'Tamamlandi', 'Iptal')
                OR char_length(aciklama) >= 10
                OR durum = 'taslak'
            )
        )
    ) NOT VALID;

ALTER TABLE public.is_talepleri VALIDATE CONSTRAINT is_talepleri_aciklama_len_check;

-- 2) Doğrulama fonksiyonu: < 10  (029 tanımının birebir kopyası, yalnız 40 → 10)
CREATE OR REPLACE FUNCTION public._is_talebi_validate_payload(
    p_payload jsonb,
    p_yayinla boolean
)
RETURNS void
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    b text := btrim(COALESCE(p_payload->>'baslik', ''));
    a text := COALESCE(p_payload->>'aciklama', '');
    t text := p_payload->>'teknik_bilgiler';
    adet_v int;
    gram_v numeric;
    bmin numeric;
    bmax numeric;
    acil text;
    bt text;
    pb text;
    ms text;
    td text;
    ts text;
BEGIN
    IF char_length(b) < 5 OR char_length(b) > 90 THEN
        RAISE EXCEPTION 'baslik_uzunluk' USING ERRCODE = '22023';
    END IF;

    IF p_yayinla THEN
        IF char_length(a) < 10 OR char_length(a) > 2000 THEN
            RAISE EXCEPTION 'aciklama_uzunluk' USING ERRCODE = '22023';
        END IF;
    ELSIF a IS NOT NULL AND a <> '' AND char_length(a) > 2000 THEN
        RAISE EXCEPTION 'aciklama_uzunluk' USING ERRCODE = '22023';
    END IF;

    IF t IS NOT NULL AND char_length(t) > 1000 THEN
        RAISE EXCEPTION 'teknik_bilgiler_uzunluk' USING ERRCODE = '22023';
    END IF;

    IF p_payload ? 'adet' AND p_payload->>'adet' IS NOT NULL AND btrim(p_payload->>'adet') <> '' THEN
        adet_v := (p_payload->>'adet')::int;
        IF adet_v IS NULL OR adet_v <= 0 THEN
            RAISE EXCEPTION 'adet_gecersiz' USING ERRCODE = '22023';
        END IF;
    END IF;

    IF p_payload ? 'tahmini_gram' AND p_payload->>'tahmini_gram' IS NOT NULL
       AND btrim(p_payload->>'tahmini_gram') <> '' THEN
        gram_v := (p_payload->>'tahmini_gram')::numeric;
        IF gram_v < 0 THEN
            RAISE EXCEPTION 'tahmini_gram_gecersiz' USING ERRCODE = '22023';
        END IF;
    END IF;

    bmin := NULLIF(btrim(COALESCE(p_payload->>'butce_min', '')), '')::numeric;
    bmax := NULLIF(btrim(COALESCE(p_payload->>'butce_max', '')), '')::numeric;
    IF bmin IS NOT NULL AND bmin < 0 THEN
        RAISE EXCEPTION 'butce_gecersiz' USING ERRCODE = '22023';
    END IF;
    IF bmax IS NOT NULL AND bmax < 0 THEN
        RAISE EXCEPTION 'butce_gecersiz' USING ERRCODE = '22023';
    END IF;
    IF bmin IS NOT NULL AND bmax IS NOT NULL AND bmax < bmin THEN
        RAISE EXCEPTION 'butce_aralik' USING ERRCODE = '22023';
    END IF;

    acil := COALESCE(NULLIF(btrim(p_payload->>'aciliyet'), ''), 'standart');
    IF acil NOT IN ('standart', 'oncelikli', 'acil') THEN
        RAISE EXCEPTION 'aciliyet_gecersiz' USING ERRCODE = '22023';
    END IF;

    bt := COALESCE(NULLIF(btrim(p_payload->>'butce_tipi'), ''), 'teklif_bekliyorum');
    IF bt NOT IN ('teklif_bekliyorum', 'tahmini', 'sabit') THEN
        RAISE EXCEPTION 'butce_tipi_gecersiz' USING ERRCODE = '22023';
    END IF;

    pb := COALESCE(NULLIF(btrim(p_payload->>'para_birimi'), ''), 'TRY');
    IF pb NOT IN ('TRY') THEN
        RAISE EXCEPTION 'para_birimi_gecersiz' USING ERRCODE = '22023';
    END IF;

    ms := NULLIF(btrim(COALESCE(p_payload->>'malzeme_saglayici', '')), '');
    IF ms IS NOT NULL AND ms NOT IN ('is_veren', 'hizmet_veren', 'gorusulecek') THEN
        RAISE EXCEPTION 'malzeme_saglayici_gecersiz' USING ERRCODE = '22023';
    END IF;

    td := NULLIF(btrim(COALESCE(p_payload->>'tas_durumu', '')), '');
    IF td IS NOT NULL AND td NOT IN ('yok', 'is_veren', 'hizmet_veren', 'gorusulecek') THEN
        RAISE EXCEPTION 'tas_durumu_gecersiz' USING ERRCODE = '22023';
    END IF;

    ts := NULLIF(btrim(COALESCE(p_payload->>'teslim_sekli', '')), '');
    IF ts IS NOT NULL AND ts NOT IN ('elden', 'kargo', 'kurye', 'gorusulecek') THEN
        RAISE EXCEPTION 'teslim_sekli_gecersiz' USING ERRCODE = '22023';
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._is_talebi_validate_payload(jsonb, boolean) FROM PUBLIC;

COMMIT;

-- ============================================================
-- KONTROL (salt okunur; ayrı ayrı çalıştırın)
-- ============================================================
-- (a) Kısıtın yeni tanımı ">= 10" içermeli:
SELECT conname, pg_get_constraintdef(oid) AS tanim
FROM pg_constraint
WHERE conname = 'is_talepleri_aciklama_len_check'
  AND conrelid = 'public.is_talepleri'::regclass;

-- (b) Fonksiyonda "< 10" geçmeli, "< 40" geçmemeli (ikisi de true/false döner):
SELECT
    pg_get_functiondef('public._is_talebi_validate_payload(jsonb, boolean)'::regprocedure) LIKE '%char_length(a) < 10%' AS min10_var,
    pg_get_functiondef('public._is_talebi_validate_payload(jsonb, boolean)'::regprocedure) LIKE '%char_length(a) < 40%' AS min40_var;
-- Beklenen: min10_var = true, min40_var = false

-- ============================================================
-- GERİ ALMA (eski 40'lı hal) — yalnız gerekirse çalıştırın
-- ============================================================
/*
BEGIN;

ALTER TABLE public.is_talepleri
    DROP CONSTRAINT IF EXISTS is_talepleri_aciklama_len_check;

ALTER TABLE public.is_talepleri
    ADD CONSTRAINT is_talepleri_aciklama_len_check
    CHECK (
        aciklama IS NULL
        OR (
            char_length(aciklama) <= 2000
            AND (
                durum IN ('Acik', 'Tamamlandi', 'Iptal')
                OR char_length(aciklama) >= 40
                OR durum = 'taslak'
            )
        )
    ) NOT VALID;

ALTER TABLE public.is_talepleri VALIDATE CONSTRAINT is_talepleri_aciklama_len_check;

CREATE OR REPLACE FUNCTION public._is_talebi_validate_payload(
    p_payload jsonb,
    p_yayinla boolean
)
RETURNS void
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    b text := btrim(COALESCE(p_payload->>'baslik', ''));
    a text := COALESCE(p_payload->>'aciklama', '');
    t text := p_payload->>'teknik_bilgiler';
    adet_v int;
    gram_v numeric;
    bmin numeric;
    bmax numeric;
    acil text;
    bt text;
    pb text;
    ms text;
    td text;
    ts text;
BEGIN
    IF char_length(b) < 5 OR char_length(b) > 90 THEN
        RAISE EXCEPTION 'baslik_uzunluk' USING ERRCODE = '22023';
    END IF;

    IF p_yayinla THEN
        IF char_length(a) < 40 OR char_length(a) > 2000 THEN
            RAISE EXCEPTION 'aciklama_uzunluk' USING ERRCODE = '22023';
        END IF;
    ELSIF a IS NOT NULL AND a <> '' AND char_length(a) > 2000 THEN
        RAISE EXCEPTION 'aciklama_uzunluk' USING ERRCODE = '22023';
    END IF;

    IF t IS NOT NULL AND char_length(t) > 1000 THEN
        RAISE EXCEPTION 'teknik_bilgiler_uzunluk' USING ERRCODE = '22023';
    END IF;

    IF p_payload ? 'adet' AND p_payload->>'adet' IS NOT NULL AND btrim(p_payload->>'adet') <> '' THEN
        adet_v := (p_payload->>'adet')::int;
        IF adet_v IS NULL OR adet_v <= 0 THEN
            RAISE EXCEPTION 'adet_gecersiz' USING ERRCODE = '22023';
        END IF;
    END IF;

    IF p_payload ? 'tahmini_gram' AND p_payload->>'tahmini_gram' IS NOT NULL
       AND btrim(p_payload->>'tahmini_gram') <> '' THEN
        gram_v := (p_payload->>'tahmini_gram')::numeric;
        IF gram_v < 0 THEN
            RAISE EXCEPTION 'tahmini_gram_gecersiz' USING ERRCODE = '22023';
        END IF;
    END IF;

    bmin := NULLIF(btrim(COALESCE(p_payload->>'butce_min', '')), '')::numeric;
    bmax := NULLIF(btrim(COALESCE(p_payload->>'butce_max', '')), '')::numeric;
    IF bmin IS NOT NULL AND bmin < 0 THEN
        RAISE EXCEPTION 'butce_gecersiz' USING ERRCODE = '22023';
    END IF;
    IF bmax IS NOT NULL AND bmax < 0 THEN
        RAISE EXCEPTION 'butce_gecersiz' USING ERRCODE = '22023';
    END IF;
    IF bmin IS NOT NULL AND bmax IS NOT NULL AND bmax < bmin THEN
        RAISE EXCEPTION 'butce_aralik' USING ERRCODE = '22023';
    END IF;

    acil := COALESCE(NULLIF(btrim(p_payload->>'aciliyet'), ''), 'standart');
    IF acil NOT IN ('standart', 'oncelikli', 'acil') THEN
        RAISE EXCEPTION 'aciliyet_gecersiz' USING ERRCODE = '22023';
    END IF;

    bt := COALESCE(NULLIF(btrim(p_payload->>'butce_tipi'), ''), 'teklif_bekliyorum');
    IF bt NOT IN ('teklif_bekliyorum', 'tahmini', 'sabit') THEN
        RAISE EXCEPTION 'butce_tipi_gecersiz' USING ERRCODE = '22023';
    END IF;

    pb := COALESCE(NULLIF(btrim(p_payload->>'para_birimi'), ''), 'TRY');
    IF pb NOT IN ('TRY') THEN
        RAISE EXCEPTION 'para_birimi_gecersiz' USING ERRCODE = '22023';
    END IF;

    ms := NULLIF(btrim(COALESCE(p_payload->>'malzeme_saglayici', '')), '');
    IF ms IS NOT NULL AND ms NOT IN ('is_veren', 'hizmet_veren', 'gorusulecek') THEN
        RAISE EXCEPTION 'malzeme_saglayici_gecersiz' USING ERRCODE = '22023';
    END IF;

    td := NULLIF(btrim(COALESCE(p_payload->>'tas_durumu', '')), '');
    IF td IS NOT NULL AND td NOT IN ('yok', 'is_veren', 'hizmet_veren', 'gorusulecek') THEN
        RAISE EXCEPTION 'tas_durumu_gecersiz' USING ERRCODE = '22023';
    END IF;

    ts := NULLIF(btrim(COALESCE(p_payload->>'teslim_sekli', '')), '');
    IF ts IS NOT NULL AND ts NOT IN ('elden', 'kargo', 'kurye', 'gorusulecek') THEN
        RAISE EXCEPTION 'teslim_sekli_gecersiz' USING ERRCODE = '22023';
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._is_talebi_validate_payload(jsonb, boolean) FROM PUBLIC;

COMMIT;
*/
