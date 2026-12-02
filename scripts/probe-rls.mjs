import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";

await db.exec(`
  create role app_user nologin;
  create table t (id int primary key, business_id uuid not null, note text);
  alter table t enable row level security;
  alter table t force row level security;
  create policy tenant_isolation on t for all to app_user
    using (business_id = current_setting('app.business_id', true)::uuid)
    with check (business_id = current_setting('app.business_id', true)::uuid);
  grant select, insert, update, delete on t to app_user;
  insert into t values (1,'${A}','A'), (2,'${B}','B');
`);

console.log("version:", (await db.query("select version() v")).rows[0].v.slice(0, 40));

await db.exec("set role app_user");
await db.query("select set_config('app.business_id', $1, false)", [A]);

const visible = await db.query("select id, note from t order by id");
console.log("visible as app_user for A:", visible.rows);

try {
  await db.exec(`insert into t values (3,'${B}','forged')`);
  console.log("FORGED INSERT ALLOWED — bad");
} catch (error) {
  console.log("forged insert rejected:", error.message.split("\n")[0]);
}

try {
  await db.exec("set row_security = off");
  const off = await db.query("select count(*)::int c from t");
  console.log("set row_security=off accepted; rows seen:", off.rows[0].c);
} catch (error) {
  console.log("set row_security=off rejected:", error.message.split("\n")[0]);
}

await db.exec("reset role");
const all = await db.query("select count(*)::int c from t");
console.log("rows as owner:", all.rows[0].c);
