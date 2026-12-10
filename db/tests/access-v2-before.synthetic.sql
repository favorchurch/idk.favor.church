-- Seed the old representation before 0021 applies, against a disposable socket-only cluster.
INSERT INTO idk.articles (id, slug, audience, category, section, campus, state, replacement_id) VALUES
  ('10000000-0000-0000-0000-000000000001','scope-wide','signed-in','test','test',NULL,'active',NULL),
  ('10000000-0000-0000-0000-000000000002','scope-mnl','leaders','test','test','mANiLa','active',NULL),
  ('10000000-0000-0000-0000-000000000003','scope-bne','staff','test','test','bNe','deprecated',NULL),
  ('10000000-0000-0000-0000-000000000004','scope-sel','staff','test','test','Seoul','superseded','10000000-0000-0000-0000-000000000002'),
  ('10000000-0000-0000-0000-000000000005','scope-unknown','signed-in','test','test','invented','active',NULL);
INSERT INTO idk.revisions (article_id, id, title, schema_version, blocks, author_kind, author_id, created_at, ai_authored) VALUES
  ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','Synthetic wide',1,'[]','person','person:wide',now(),false),
  ('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002','Synthetic MNL',1,'[]','person','person:narrow',now(),true);
UPDATE idk.articles a SET published_revision_id = r.id FROM idk.revisions r WHERE r.article_id = a.id;
INSERT INTO idk.assets (id, kind, media_type, size_bytes, sha256, object_key, audience, created_by_kind, created_by_id, created_at, state)
  VALUES ('synthetic-asset','image','image/png',1,repeat('a',64),'synthetic-object','staff','worker','test',now(),'approved');
INSERT INTO idk.escalations (id, article_id, audience, reason, summary, why, raised_at)
  VALUES ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','leaders','conflict','Synthetic','Synthetic',now());
INSERT INTO idk.people(person_id, display_name, first_name, updated_at) VALUES ('person:narrow','Synthetic Editor','Synthetic',now());
