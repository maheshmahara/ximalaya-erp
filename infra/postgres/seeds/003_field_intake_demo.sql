-- Demo entities, farmers and plots so Field intake has someone to pick.
-- Safe to run more than once.
BEGIN;
INSERT INTO operating_entities (id, code, legal_name, vat_pan_number, base_currency) VALUES
('11111111-1111-1111-1111-111111111111', 'XCG_HOLDING', 'Ximalaya Coffee Group Pvt. Ltd.', '601234567', 'NPR'),
('22222222-2222-2222-2222-222222222222', 'XCC_PROCUREMENT', 'Ximalaya Coffee Procurement Company Ltd.', '601234568', 'NPR'),
('33333333-3333-3333-3333-333333333333', 'XCC_PROCESSING', 'Ximalaya Coffee Processing Company Ltd.', '601234569', 'NPR'),
('44444444-4444-4444-4444-444444444444', 'XCC_SALES', 'Ximalaya Sales & Marketing Company Ltd.', '601234570', 'NPR')
ON CONFLICT (code) DO NOTHING;

INSERT INTO suppliers (id, entity_id, supplier_code, supplier_type, full_name, phone_number, pan_number, district, altitude_masl, payment_method_pref, name_on_bag_consent) VALUES
('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '22222222-2222-2222-2222-222222222222', 'F-GUL-0142', 'SAHAKARI', 'Ruru Coffee Sahakari', '9857012345', '302918273', 'Gulmi', 1450, 'BANK', TRUE),
('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '22222222-2222-2222-2222-222222222222', 'F-GUL-0143', 'FARMER', 'Hari Prasad Thapa', '9847054321', NULL, 'Gulmi', 1520, 'ESEWA', TRUE),
('cccccccc-cccc-cccc-cccc-cccccccccccc', '22222222-2222-2222-2222-222222222222', 'F-GUL-0144', 'FARMER', 'Sita Gurung', '9847123456', NULL, 'Gulmi', 1380, 'KHALTI', TRUE),
('dddddddd-dddd-dddd-dddd-dddddddddddd', '22222222-2222-2222-2222-222222222222', 'F-PAL-0101', 'FARMER', 'Bishnu Maya Rana', '9857098765', NULL, 'Palpa', 1250, 'CASH', FALSE)
ON CONFLICT (supplier_code) DO NOTHING;

INSERT INTO farm_plots (id, supplier_id, plot_label, area_hectares, altitude_masl, is_eudr_verified)
SELECT * FROM (VALUES
  ('a1a1a1a1-0000-0000-0000-000000000001'::uuid, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid, 'Ruru block A', 1.20::numeric, 1450, TRUE),
  ('b1b1b1b1-0000-0000-0000-000000000001'::uuid, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid, 'Thapa upper terrace', 0.45::numeric, 1520, TRUE),
  ('c1c1c1c1-0000-0000-0000-000000000001'::uuid, 'cccccccc-cccc-cccc-cccc-cccccccccccc'::uuid, 'Gurung home garden', 0.30::numeric, 1380, TRUE),
  ('c1c1c1c1-0000-0000-0000-000000000002'::uuid, 'cccccccc-cccc-cccc-cccc-cccccccccccc'::uuid, 'Gurung river plot', 0.25::numeric, 1340, FALSE),
  ('d1d1d1d1-0000-0000-0000-000000000001'::uuid, 'dddddddd-dddd-dddd-dddd-dddddddddddd'::uuid, 'Rana hillside', 0.60::numeric, 1250, TRUE)
) AS v(id, supplier_id, plot_label, area_hectares, altitude_masl, is_eudr_verified)
WHERE NOT EXISTS (SELECT 1 FROM farm_plots f WHERE f.id = v.id);
COMMIT;
