-- Issue #177: the shipped business-trip template gained a purpose
-- step ([person, purpose, location, time]). Templates are stored
-- per school, so schools set up before this change still carry the
-- old standard steps. Rewrite only rows whose steps are exactly
-- the old standard; a school that customized its steps keeps them.
UPDATE "kind_templates" SET "steps" = '[{"kind": "person", "itemDefinitionId": null}, {"kind": "purpose", "itemDefinitionId": null}, {"kind": "location", "itemDefinitionId": null}, {"kind": "time", "itemDefinitionId": null}]'::jsonb WHERE "key" = 'business_trip' AND "steps" = '[{"kind": "person", "itemDefinitionId": null}, {"kind": "location", "itemDefinitionId": null}, {"kind": "time", "itemDefinitionId": null}]'::jsonb;
