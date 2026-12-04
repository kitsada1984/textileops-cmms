-- Ensure unique (Part_Code, COALESCE(Location_Store, '')) per warehouse in D1
CREATE UNIQUE INDEX IF NOT EXISTS idx_spareparts_code_location
  ON spareparts(Part_Code, COALESCE(Location_Store, ''));
