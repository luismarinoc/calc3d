import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const admin = 'ab174a71-71c7-4cd7-8a4f-60ebd5f99fd6';
const member = '11111111-1111-4111-8111-111111111111';
const json = value => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
function run(program, args) {
  const result = spawnSync(program, args, { encoding: 'utf8' });
  assert.equal(result.status, 0, `${program} exited ${result.status}: ${result.error?.message ?? ''}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`);
  return result.stdout;
}
function psql(port, args) { return run('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', 'postgres', ...args]); }
function freePort() { return new Promise((accept, reject) => {
  const server = createServer(); server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => accept(port)); });
}); }
test('legacy brands bootstrap through public reads and saves stay owner scoped', async () => {
  const root = mkdtempSync(join(tmpdir(), 'calc3d-brands-'));
  const data = join(root, 'data'); let started = false;
  try {
    run('initdb', ['-D', data, '-U', 'postgres', '-A', 'trust', '--no-instructions']);
    const port = await freePort(); const log = join(root, 'server.log');
    const start = spawnSync('pg_ctl', ['-D', data, '-l', log, '-o', `-c listen_addresses=127.0.0.1 -c unix_socket_directories= -p ${port}`, '-w', 'start'], { encoding: 'utf8' });
    assert.equal(start.status, 0, `pg_ctl startup exited ${start.status}: ${start.error?.message ?? ''}\nstdout: ${start.stdout}\nstderr: ${start.stderr}\nserver.log: ${existsSync(log) ? readFileSync(log, 'utf8') : '(absent)'}`);
    started = true;
    psql(port, ['-c', `create role anon nologin; create role authenticated nologin;
      create schema auth; create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      insert into auth.users values ('${admin}','Admin@Example.com',now()),
      ('11111111-1111-4111-8111-111111111111','Member@Example.com',now()),
      ('22222222-2222-4222-8222-222222222222','Other@Example.com',now());`]);
    for (const file of ['202610210001_calc3d_storage.sql', '202610210002_calc3d_invitations.sql', '202610220001_calc3d_spool_profiles.sql'])
      psql(port, ['-f', resolve('supabase/migrations', file)]);
    psql(port, ['-c', `set role authenticated; set request.jwt.claim.sub = '${admin}';
      select public.calc3d_invite_user('member@example.com'); select public.calc3d_invite_user('other@example.com');
      select public.calc3d_save_purchase('{"date":"2026-01-01","supplier":{"name":"Shop"},"lines":[{"material":"PLA","brand":"${'L'.repeat(121)}","color":"Blue","quantity":1,"netWeightGrams":1000,"purchasePrice":200}]}');
      set request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
      select public.calc3d_save_spool_profile('{"name":"PLA","material":"PLA","brand":"eSun  PLA","purchasePrice":123,"netWeightGrams":1000}');
      select public.calc3d_save_purchase('{"date":"2026-01-01","supplier":{"name":"Shop"},"lines":[{"material":"PLA","brand":"ESUN PLA","color":"Blue","quantity":1,"netWeightGrams":1000,"purchasePrice":200}]}');
      set request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
      select public.calc3d_save_spool_profile('{"name":"Other","material":"PLA","brand":"eSun PLA","purchasePrice":321,"netWeightGrams":500}');`]);
    // Existing immutable quote snapshot/counter fixture; there is no simple independent quote RPC input.
    psql(port, ['-c', `insert into public.calc3d_quote_counters(owner_id,next_number)
      values ('11111111-1111-4111-8111-111111111111', 2);
      insert into public.calc3d_quotes(owner_id,number,client,title,spool_id,form,input,result)
      values ('11111111-1111-4111-8111-111111111111','COT-000001','{}','Legacy','legacy','{}','{}','{}');`]);
    const publicReads = `set role authenticated; set request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
      select jsonb_build_object('profiles', (select jsonb_agg(to_jsonb(x)) from public.calc3d_spool_profiles x),
        'purchases', (select jsonb_agg(to_jsonb(x)) from public.calc3d_purchases x),
        'spools', (select jsonb_agg(to_jsonb(x)) from public.calc3d_spools x),
        'quotes', (select jsonb_agg(to_jsonb(x)) from public.calc3d_quotes x),
        'counters', (select jsonb_agg(to_jsonb(x)) from public.calc3d_quote_counters x));`;
    const before = psql(port, ['-At', '-c', publicReads]);
    psql(port, ['-f', resolve('supabase/migrations/202610230001_calc3d_brands.sql')]);
    assert.equal(psql(port, ['-At', '-c', publicReads]), before, 'migration changed publicly visible historical rows');
    assert.equal(psql(port, ['-At', '-c', `set role authenticated; set request.jwt.claim.sub = '${admin}';
      select count(*) from public.calc3d_brands where length(name) = 121 and color is null;`]).trim().split('\n').at(-1), '1');
    psql(port, ['-f', resolve('supabase/tests/brands.sql')]);
  } finally {
    if (started || spawnSync('pg_ctl', ['-D', data, 'status'], { encoding: 'utf8' }).status === 0) run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    rmSync(root, { recursive: true, force: true });
  }
});

// S1/S4: the quotable decision is a new, admin-only brand state that leaves every existing row
// meaning exactly what it meant before, and never touches the independent brand archive.
test('the brand quotable state is additive, admin-only and independent from the archive', async () => {
  const root = mkdtempSync(join(tmpdir(), 'calc3d-brand-quotable-'));
  const data = join(root, 'data'); let started = false;
  try {
    run('initdb', ['-D', data, '-U', 'postgres', '-A', 'trust', '--no-instructions']);
    const port = await freePort(); const log = join(root, 'server.log');
    const start = spawnSync('pg_ctl', ['-D', data, '-l', log, '-o', `-c listen_addresses=127.0.0.1 -c unix_socket_directories= -p ${port}`, '-w', 'start'], { encoding: 'utf8' });
    assert.equal(start.status, 0, `pg_ctl startup exited ${start.status}: ${start.error?.message ?? ''}\nstdout: ${start.stdout}\nstderr: ${start.stderr}\nserver.log: ${existsSync(log) ? readFileSync(log, 'utf8') : '(absent)'}`);
    started = true;
    const query = sql => spawnSync('psql', ['-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-c', sql], { encoding: 'utf8' });
    const ok = sql => { const r = query(sql); assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`); assert.equal(r.stderr, ''); return r.stdout.trim().split('\n').at(-1); };
    const as = (id, sql) => `set role authenticated; set request.jwt.claim.sub = '${id}'; ${sql}`;
    const migrate = name => psql(port, ['-f', resolve('supabase/migrations', name)]);
    ok(`create role anon nologin; create role authenticated nologin; create schema auth;
      create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      insert into auth.users values ('${admin}','admin@example.com',now()),('${member}','member@example.com',now());`);
    // The deployed chain, exactly as 202611040001 documents it: no shared-model migration.
    for (const name of ['202610210001_calc3d_storage.sql', '202610210002_calc3d_invitations.sql',
      '202610220001_calc3d_spool_profiles.sql', '202610230001_calc3d_brands.sql',
      '202610230002_calc3d_profile_brand_colors.sql', '202610230003_calc3d_catalog_archive.sql',
      '202610260002_calc3d_quote_integrity.sql', '202610290001_calc3d_profile_source_urls.sql',
      '202610290002_calc3d_supplier_references.sql',
      '202611040001_calc3d_existing_catalog_permissions.sql']) migrate(name);
    ok(as(admin, `select public.calc3d_invite_user('member@example.com')`));
    // Catalogue rows created before the migration, one of them already archived.
    const esun = ok(as(admin, `select id from public.calc3d_save_brand(${json({ name: 'ESUN', color: '#123456' })})`));
    const creality = ok(as(admin, `select id from public.calc3d_save_brand(${json({ name: 'CREALITY', color: '#ABCDEF' })})`));
    const profile = ok(as(admin, `select id from public.calc3d_save_spool_profile(${json({ name: 'PLA Negro',
      material: 'PLA', brand: 'ESUN', purchasePrice: 13890, netWeightGrams: 1000 })})`));
    ok(as(admin, `select public.calc3d_archive_brand('${creality}', 1)`));
    ok(`insert into public.calc3d_quote_counters(owner_id,next_number) values ('${member}', 2);
      insert into public.calc3d_quotes(owner_id,number,client,title,spool_id,form,input,result)
      values ('${member}','COT-000001','{}','Historica','profile:${profile}','{}','{}','{}');`);
    const stored = mask => ok(`select jsonb_build_object(
      'brands',(select jsonb_agg((to_jsonb(b) ${mask ? "- 'quotable'" : ''}) order by b.id) from public.calc3d_brands b),
      'aliases',(select jsonb_agg(to_jsonb(a) order by a.alias) from public.calc3d_brand_aliases a),
      'profiles',(select jsonb_agg(to_jsonb(p) order by p.id) from public.calc3d_spool_profiles p),
      'quotes',(select jsonb_agg(to_jsonb(q) order by q.number) from public.calc3d_quotes q),
      'counters',(select jsonb_agg(to_jsonb(c) order by c.owner_id) from public.calc3d_quote_counters c))::text`);
    const before = stored(false);
    migrate('202611290001_calc3d_brand_quotable.sql');
    // Additive: the migration adds the column and changes nothing else in any existing row.
    assert.equal(stored(true), before, 'the migration rewrote existing brand, profile, quote or counter rows');
    assert.equal(ok(`select count(*) from public.calc3d_brands where quotable is not true`), '0',
      'every brand created before the migration must come out quotable');
    assert.equal(ok(`select count(*) from public.calc3d_brands where archived_at is not null and quotable`), '1',
      'the archived brand stays quotable: archiving never implied withdrawing it');
    const brandRow = id => JSON.parse(ok(`select to_jsonb(b)::text from public.calc3d_brands b where id='${id}'`));
    // An administrator turns it off and on again, carrying the revision as calc3d_save_brand does.
    const off = JSON.parse(ok(as(admin, `select to_jsonb(b)::text from public.calc3d_set_brand_quotable('${esun}', false, 1) b`)));
    assert.equal(off.quotable, false); assert.equal(off.revision, 2);
    assert.equal(off.archived_at, null, 'withdrawing a brand from quoting must not archive it');
    assert.equal(off.name, 'ESUN'); assert.equal(off.color, '#123456');
    assert.deepEqual(JSON.parse(ok(`select to_jsonb(p)::text from public.calc3d_spool_profiles p where id='${profile}'`)),
      JSON.parse(before).profiles.find(p => p.id === profile), 'no spool profile may be modified');
    assert.equal(ok(as(member, `select quotable from public.calc3d_brands where id='${esun}'`)), 'f',
      'a member reads the resulting catalogue state');
    const on = JSON.parse(ok(as(admin, `select to_jsonb(b)::text from public.calc3d_set_brand_quotable('${esun}', true, 2) b`)));
    assert.equal(on.quotable, true); assert.equal(on.revision, 3);
    assert.ok(Date.parse(on.updated_at) >= Date.parse(off.updated_at));
    // The two states are independent in both directions.
    const archivedOff = JSON.parse(ok(as(admin, `select to_jsonb(b)::text from public.calc3d_set_brand_quotable('${creality}', false, 2) b`)));
    assert.equal(archivedOff.quotable, false);
    assert.equal(archivedOff.archived_at, brandRow(creality).archived_at);
    assert.ok(archivedOff.archived_at, 'an archived brand stays archived when it stops being quotable');
    const archivedEsun = JSON.parse(ok(as(admin, `select to_jsonb(b)::text from public.calc3d_archive_brand('${esun}', 3) b`)));
    assert.ok(archivedEsun.archived_at); assert.equal(archivedEsun.quotable, true,
      'archiving a brand must not change its quotable state');
    // A member has no control over it, and the rejection mutates nothing.
    const refused = (sql, pattern) => {
      const snapshot = stored(false); const r = query(sql);
      assert.equal(r.status, 1, `${r.stdout}\n${r.stderr}`);
      assert.match(r.stderr, pattern);
      assert.equal(stored(false), snapshot, 'a rejected call changed a row');
    };
    refused(as(member, `select public.calc3d_set_brand_quotable('${esun}', false, 4)`), /Calc3D admin required/);
    refused(as(member, `select public.calc3d_set_brand_quotable('${creality}', true, 3)`), /Calc3D admin required/);
    const reported = spawnSync('psql', ['-X', '-A', '-t', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', 'postgres',
      '-c', as(member, `do $$ begin perform public.calc3d_set_brand_quotable('${esun}', false, 4);
      exception when others then raise exception '%|%', sqlstate, sqlerrm; end $$;`)], { encoding: 'utf8' });
    assert.match(reported.stderr, /28000\|Calc3D admin required/, 'a member is rejected with the project error code');
    // Optimistic concurrency and argument validation keep the project codes and messages.
    refused(as(admin, `select public.calc3d_set_brand_quotable('${esun}', false, 3)`), /Brand revision conflict/);
    refused(as(admin, `select public.calc3d_set_brand_quotable('${esun}', false, 99)`), /Brand revision conflict/);
    refused(as(admin, `select public.calc3d_set_brand_quotable(null, false, 1)`), /Invalid brand quotable state/);
    refused(as(admin, `select public.calc3d_set_brand_quotable('${esun}', null, 4)`), /Invalid brand quotable state/);
    refused(as(admin, `select public.calc3d_set_brand_quotable('${esun}', false, 0)`), /Invalid brand quotable state/);
    refused(as(admin, `select public.calc3d_set_brand_quotable('${esun}', false, 9007199254740991)`), /Invalid brand quotable state/);
    refused(`set role authenticated; set request.jwt.claim.sub = ''; select public.calc3d_set_brand_quotable('${esun}', false, 4)`, /Calc3D admin required/);
    refused(`set role authenticated; set request.jwt.claim.sub = '${admin}'; update public.calc3d_brands set quotable = false`, /permission denied/);
    assert.equal(ok(`select pg_catalog.has_function_privilege('anon', 'public.calc3d_set_brand_quotable(uuid,boolean,bigint)', 'execute')::text`), 'false');
    assert.equal(ok(`select pg_catalog.has_function_privilege('authenticated', 'public.calc3d_set_brand_quotable(uuid,boolean,bigint)', 'execute')::text`), 'true');
  } finally {
    if (started || spawnSync('pg_ctl', ['-D', data, 'status'], { encoding: 'utf8' }).status === 0) run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    rmSync(root, { recursive: true, force: true });
  }
});
