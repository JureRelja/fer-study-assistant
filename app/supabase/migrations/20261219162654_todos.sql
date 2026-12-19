CREATE TABLE "public"."todos" (
  "id"    bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "title" text   NOT NULL,
  CONSTRAINT "todos_pkey" PRIMARY KEY (id)
);

ALTER TABLE "public"."todos"
  ENABLE ROW LEVEL SECURITY;

CREATE POLICY "anyone can read todos" ON "public"."todos"
  FOR SELECT
  TO "anon"
  USING (true);

REVOKE ALL ON SEQUENCE "public"."todos_id_seq" FROM "anon";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."todos_id_seq" TO "anon";

REVOKE ALL ON SEQUENCE "public"."todos_id_seq" FROM "authenticated";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."todos_id_seq" TO "authenticated";

REVOKE ALL ON SEQUENCE "public"."todos_id_seq" FROM "postgres";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."todos_id_seq" TO "postgres";

REVOKE ALL ON SEQUENCE "public"."todos_id_seq" FROM "service_role";

GRANT SELECT, UPDATE, USAGE ON SEQUENCE "public"."todos_id_seq" TO "service_role";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."todos" TO "anon", "authenticated";

REVOKE ALL ON TABLE "public"."todos" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."todos" TO "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."todos" TO "service_role";
