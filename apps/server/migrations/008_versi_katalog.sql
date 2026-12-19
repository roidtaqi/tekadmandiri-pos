-- Nomor versi daftar barang. Naik setiap kali harga, satuan, barcode, nama,
-- kategori, atau status aktif barang berubah, sehingga PC kasir cukup menanyakan
-- nomor kecil ini tiap beberapa detik dan baru mengunduh daftar lengkap bila berubah.
-- Perubahan stok saja (dari penjualan/barang datang) tidak menaikkan versi.
CREATE TABLE catalog_version (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  version BIGINT NOT NULL DEFAULT 1
);
INSERT INTO catalog_version DEFAULT VALUES;

CREATE FUNCTION bump_catalog_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE catalog_version SET version = version + 1;
  RETURN NULL;
END;
$$;

CREATE TRIGGER catalog_version_products
  AFTER INSERT OR DELETE OR UPDATE OF code, name, category_id, is_active ON products
  FOR EACH STATEMENT EXECUTE FUNCTION bump_catalog_version();
CREATE TRIGGER catalog_version_units
  AFTER INSERT OR UPDATE OR DELETE ON product_units
  FOR EACH STATEMENT EXECUTE FUNCTION bump_catalog_version();
CREATE TRIGGER catalog_version_tiers
  AFTER INSERT OR UPDATE OR DELETE ON price_tiers
  FOR EACH STATEMENT EXECUTE FUNCTION bump_catalog_version();
CREATE TRIGGER catalog_version_categories
  AFTER INSERT OR UPDATE OR DELETE ON categories
  FOR EACH STATEMENT EXECUTE FUNCTION bump_catalog_version();
