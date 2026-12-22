-- The provider catalogue is only seeded on first setup, so existing installations are renamed here.
UPDATE "providers" SET "name" = 'Magnific Stock (Freepik)' WHERE "key" = 'freepik' AND "name" = 'Freepik';
