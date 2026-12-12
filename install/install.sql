-- causross · Push entegrasyonu kurulumu / Push integration install
-- Sürüm / version 2026-11-17.1 · sha256 749a3a8bd4f73769 (anahtar hariç / key excluded)
-- Supabase SQL Editor'da bir kez çalıştır. Kaldırmak için kurulum kartındaki kaldırma SQL'ini kullan.
-- Run once in the Supabase SQL Editor. To remove it, use the uninstall SQL on the setup card.
-- Bu betik tablolarındaki satırları okumaz, fonksiyon kodu ve şifre göndermez, değişikliklerini asla engellemez.
-- Yalnızca izin listesindeki komut türlerinin metni gider; diğerleri "[withheld]" olur.
-- This script never reads table rows, never sends function bodies or passwords, never blocks your changes.
-- Only allowlisted statement kinds are sent as text; everything else becomes "[withheld]".

-- 0) pg_net (gönderim) ve pg_cron (zamanlayıcı) eklentilerini aç; açıksa dokunmaz.
--    Enable pg_net (sending) and pg_cron (scheduler); left as is if already on.
do $ext$ begin
  create extension if not exists pg_net with schema extensions;
  create extension if not exists pg_cron;
exception when others then
  raise exception 'causross: pg_net / pg_cron açılamadı (%). Supabase → Database → Extensions bölümünden ikisini açıp bu SQL''i yeniden çalıştır. / Could not enable pg_net / pg_cron: enable both under Database → Extensions and run this SQL again.', sqlerrm;
end $ext$;

-- 1) Ayrı bir şema: her şey burada durur, tek komutla kaldırılır.
--    A separate schema: everything lives here and is removed with one command.
create schema if not exists causross;
revoke all on schema causross from public, anon, authenticated;

-- 2) Gönderilecek değişikliklerin kaydı. Burada ne varsa bize o gider; kendin bakabilirsin:
--    The log of changes to send. What is here is what we receive; check it any time:
--      select * from causross.ddl_log order by at desc;
create table if not exists causross.ddl_log (
  id uuid primary key default gen_random_uuid(),
  txid bigint not null default txid_current(),
  at timestamptz not null default clock_timestamp(),
  tag text, obj_type text, schema_name text, identity text, objsubid int,
  stmt text,          -- komut metni, maskelenmiş / the statement, masked (null for function/role commands)
  app text, who text,
  fn_hash text,       -- fonksiyonun sadece md5 özeti, kodu asla / only an md5 of a function body, never the body
  request_id bigint, attempts int not null default 0, sent boolean not null default false
);
alter table causross.ddl_log enable row level security;
revoke all on causross.ddl_log from public, anon, authenticated;

-- 3) Maskeleme: şifreler, JWT'ler, anahtarlar ve uzun gizli değerler gönderilmeden önce silinir.
--    Masking: passwords, JWTs, keys and long secret-looking values are removed before sending.
create or replace function causross.mask(t text) returns text
language sql immutable set search_path = '' as $fn$
  select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(t,
    '(password|passwd)\s+''[^'']*''', '\1 ''[masked]''', 'gi'),
    'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+', '[jwt]', 'g'),
    '(sb_secret_|sb_publishable_|sk_|pk_|re_)[A-Za-z0-9_-]{8,}', '[key]', 'g'),
    '(key|secret|token|apikey)(\s*[:=]\s*)''[^'']*''', '\1\2''[masked]''', 'gi'),
    '[A-Fa-f0-9]{32,}', '[hex]', 'g'),
    '[A-Za-z0-9+/]{40,}={0,2}', '[base64]', 'g')
$fn$;

-- 4) Gönderici: anahtar Vault'tan okunur, istek değişiklik kaydedildikten sonra çıkar (pg_net).
--    Sender: the key is read from Vault; the request leaves after the change commits (pg_net).
create or replace function causross.post(path text, payload jsonb) returns bigint
language plpgsql security definer set search_path = '' as $fn$
declare k text;
begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'causross_push_key';
  if k is null then return null; end if;
  return net.http_post(
    url := 'https://causross.com/api/push/v1' || path,
    body := payload,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || k),
    timeout_milliseconds := 5000
  );
end $fn$;

create or replace function causross.send_event(event_id uuid) returns void
language plpgsql security definer set search_path = '' as $fn$
begin
  update causross.ddl_log l set
    request_id = causross.post('/ddl', jsonb_build_object('version', '2026-11-17.1', 'events', jsonb_build_array(jsonb_build_object(
      'id', l.id, 'txid', l.txid::text, 'at', l.at, 'tag', l.tag, 'obj_type', l.obj_type, 'schema', l.schema_name,
      'identity', l.identity, 'objsubid', l.objsubid, 'stmt', l.stmt, 'app', l.app, 'who', l.who, 'fn_hash', l.fn_hash)))),
    attempts = l.attempts + 1
  where l.id = event_id;
end $fn$;

-- İZİN LİSTESİ: "şüpheli olanı sil" değil, "yalnızca bildiğimizi gönder". Betik komutlara bölünür
-- (tırnaklar, "adlar", $…$ gövdeleri ve yorumlar dikkate alınır), yorumlar atılır ve yalnızca şu
-- komutlar kalır: CREATE/ALTER/DROP POLICY, ALTER TABLE, CREATE TABLE, DROP TABLE/FUNCTION/
-- PROCEDURE/INDEX, CREATE INDEX, GRANT/REVOKE … ON …. Diğer her komut (INSERT, UPDATE, SELECT, DO,
-- CREATE FUNCTION, rol/şifre komutları, vault çağrıları…) "[withheld]" olur, metni hiç gitmez.
-- Kalan komutlarda kısa küçük harfli kelimeler dışındaki her tırnaklı değer '[value]' olur.
-- Emin olunamayan her durumda (kapanmamış tırnak, E'…' metni, tırnak içinde ters eğik çizgi, tek başına "$",
-- 20.000 karakterden uzun betik) hiçbir şey gitmez.
-- ALLOWLIST: "send only what we know", not "remove what looks secret". The script is split into
-- statements, comments dropped, and only the statement kinds above are kept; everything else
-- becomes "[withheld]". In kept statements every quoted value except a short lowercase word
-- becomes '[value]'. When unsure (unterminated quote, E'…' string, backslash in a string, stray "$",
-- script over 20,000 characters) nothing is sent.
create or replace function causross.allowlist(q text) returns text
language plpgsql immutable set search_path = '' as $fn$
declare
  n int; i int := 1; j int; k int; c text; nx text; tag text; lit text; p text; s text;
  cur text := ''; probe text := ''; risky boolean := false; kept boolean := false; out text[] := '{}';
begin
  if q is null or length(q) > 20000 then return null; end if;
  n := length(q);
  loop
    -- Bir komutun sonu (; ya da metnin sonu) / end of a statement (; or end of text)
    if i > n or substr(q, i, 1) = ';' then
      s := btrim(cur); p := lower(btrim(probe));
      if s <> '' then
        if not risky and p !~ '\mpassword\M' and (
             p ~ '^(create|alter|drop) policy\M' or p ~ '^alter table\M' or p ~ '^create (unlogged )?table\M'
          or p ~ '^drop (table|function|procedure|index)\M' or p ~ '^create (unique )?index\M'
          or (p ~ '^(grant|revoke)\M' and p ~ '\mon\M')) then
          out := out || regexp_replace(s, '\m[0-9]{7,}\M', '[number]', 'g'); kept := true;
        else
          out := out || '[withheld]'::text;
        end if;
      end if;
      cur := ''; probe := ''; risky := false;
      exit when i > n;
      i := i + 1; continue;
    end if;
    c := substr(q, i, 1); nx := substr(q, i + 1, 1);
    if c = '-' and nx = '-' then
      j := strpos(substr(q, i), chr(10));
      i := case when j = 0 then n + 1 else i + j end;
      if cur <> '' and right(cur, 1) <> ' ' then cur := cur || ' '; probe := probe || ' '; end if;
    elsif c = '/' and nx = '*' then
      j := strpos(substr(q, i + 2), '*/');
      if j = 0 then return null; end if;
      i := i + j + 3;
      if cur <> '' and right(cur, 1) <> ' ' then cur := cur || ' '; probe := probe || ' '; end if;
    elsif c = '''' then
      -- E'…' / U&'…': ters eğik çizgili kaçışlar, sonu kesin değil → hiçbir şey gönderme / backslash escapes: send nothing
      if (lower(substr(q, i - 1, 1)) = 'e' and (i < 3 or substr(q, i - 2, 1) !~ '[A-Za-z0-9_$]')) or substr(q, i - 1, 1) = '&' then return null; end if;
      j := i + 1; lit := '';
      loop
        k := strpos(substr(q, j), '''');
        if k = 0 then return null; end if;
        lit := lit || substr(q, j, k - 1);
        j := j + k - 1;
        if substr(q, j + 1, 1) = '''' then lit := lit || ''''; j := j + 2; else exit; end if;
      end loop;
      if strpos(lit, chr(92)) > 0 then return null; end if;
      cur := cur || case when lit ~ '^[a-z_]{1,31}$' then '''' || lit || '''' else '''[value]''' end;
      probe := probe || '''?''';
      i := j + 1;
    elsif c = '"' then
      j := i + 1;
      loop
        k := strpos(substr(q, j), '"');
        if k = 0 then return null; end if;
        j := j + k - 1;
        if substr(q, j + 1, 1) = '"' then j := j + 2; else exit; end if;
      end loop;
      cur := cur || substr(q, i, j - i + 1); probe := probe || '"i"';
      i := j + 1;
    elsif c = '$' and (i = 1 or substr(q, i - 1, 1) !~ '[A-Za-z0-9_$]') then
      -- $etiket$ gövdesi: komut gönderilmez; etiket açmayan bir "$" belirsizdir → hiçbir şey gönderme
      -- a $tag$ body: the statement is withheld; a "$" that opens no tag is unclear → send nothing
      tag := substring(substr(q, i, 66) from '^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$');
      if tag is null then return null; end if;
      j := strpos(substr(q, i + length(tag)), tag);
      if j = 0 then return null; end if;
      risky := true; cur := cur || ' [body] '; probe := probe || ' [body] ';
      i := i + length(tag) + j - 1 + length(tag);
    elsif c ~ '\s' then
      if cur <> '' and right(cur, 1) <> ' ' then cur := cur || ' '; probe := probe || ' '; end if;
      i := i + 1;
    else
      cur := cur || c; probe := probe || c; i := i + 1;
    end if;
  end loop;
  if not kept then return null; end if;
  return array_to_string(out, ';' || chr(10));
end $fn$;

-- Yapı özetindeki politika ifadeleri için aynı tırnak kuralı / the same quoted-value rule for snapshot policy expressions
create or replace function causross.scrub(t text) returns text
language plpgsql immutable set search_path = '' as $fn$
declare m text;
begin
  if t is null then return null; end if;
  for m in select (regexp_matches(t, '''((?:[^'']|'''')*)''', 'g'))[1] loop
    if m !~ '^[a-z_]{1,31}$' then t := replace(t, '''' || m || '''', '''[value]'''); end if;
  end loop;
  return t;
end $fn$;

-- Kayda girecek metin: önce izin listesi, sonra ek güvenlik ağı olarak maskeleme.
-- The text that goes into the log: the allowlist first, then masking as an extra safety net.
create or replace function causross.safe_text(q text) returns text
language sql immutable set search_path = '' as $fn$
  select causross.mask(causross.allowlist(q))
$fn$;

-- Uygulama ve kullanıcı adı: yalnızca düz adlar, yoksa boş / application and user name: plain names only
create or replace function causross.safe_name(v text, max int) returns text
language sql immutable set search_path = '' as $fn$
  select case when v ~ ('^[A-Za-z0-9_ .:/()@+$-]{1,' || max || '}$') then v end
$fn$;

-- 5) Değişiklik bekçisi. Hata olursa DEĞİŞİKLİĞİNİ ASLA ENGELLEMEZ (hata yutulur).
--    The change watcher. On any error it NEVER blocks your change (the error is swallowed).
create or replace function causross.on_ddl() returns event_trigger
language plpgsql security definer set search_path = '' as $fn$
declare r record; fn text; rid uuid;
begin
  for r in select * from pg_event_trigger_ddl_commands() loop
    continue when r.in_extension;
    continue when r.schema_name is not null and r.schema_name <> 'public';
    fn := null;
    if r.object_type in ('function', 'procedure') then
      select md5(p.prosrc) into fn from pg_catalog.pg_proc p where p.oid = r.objid;
    end if;
    insert into causross.ddl_log (tag, obj_type, schema_name, identity, objsubid, stmt, app, who, fn_hash)
    values (r.command_tag, r.object_type, r.schema_name, r.object_identity, r.objsubid,
            causross.safe_text(current_query()), causross.safe_name(current_setting('application_name', true), 120), causross.safe_name(session_user, 63), fn)
    returning id into rid;
    perform causross.send_event(rid);
  end loop;
exception when others then null;
end $fn$;

create or replace function causross.on_drop() returns event_trigger
language plpgsql security definer set search_path = '' as $fn$
declare r record; rid uuid;
begin
  for r in select * from pg_event_trigger_dropped_objects() loop
    continue when not r.original;
    continue when r.schema_name is not null and r.schema_name <> 'public';
    continue when r.object_type not in ('policy', 'table', 'function', 'procedure', 'index', 'table column');
    insert into causross.ddl_log (tag, obj_type, schema_name, identity, stmt, app, who)
    values (tg_tag, r.object_type, r.schema_name, r.object_identity,
            causross.safe_text(current_query()), causross.safe_name(current_setting('application_name', true), 120), causross.safe_name(session_user, 63))
    returning id into rid;
    perform causross.send_event(rid);
  end loop;
exception when others then null;
end $fn$;

-- 6) Yapı özeti: kurallar, kolonlar, fonksiyon imzaları (+ md5), yetkiler, RLS, tahmini satır sayısı. Satırların kendisi asla.
--    Structure snapshot: policies, columns, function signatures (+ md5), grants, RLS, row estimates. Never the rows.
create or replace function causross.push_snapshot() returns bigint
language plpgsql security definer set search_path = '' as $fn$
declare s json; m json := '[]';
begin
  execute $snap$select json_build_object(
  'policies', coalesce((select json_agg(json_build_object('table', tablename, 'name', policyname, 'cmd', cmd, 'roles', roles, 'permissive', permissive, 'qual', causross.scrub(qual), 'with_check', causross.scrub(with_check)) order by tablename, policyname) from pg_policies where schemaname = 'public'), '[]'::json),
  'columns', coalesce((select json_agg(json_build_object('table', table_name, 'column', column_name, 'type', data_type) order by table_name, ordinal_position) from information_schema.columns where table_schema = 'public'), '[]'::json),
  'functions', coalesce((select json_agg(json_build_object('name', p.proname, 'args', pg_get_function_identity_arguments(p.oid), 'hash', md5(p.prosrc)) order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'), '[]'::json),
  'tables', coalesce((select json_agg(json_build_object('table', c.relname, 'rls', c.relrowsecurity, 'rows', greatest(c.reltuples, 0)::bigint, 'grants', json_build_object(
      'anon', array_remove(array[case when has_table_privilege('anon', c.oid, 'SELECT') then 'SELECT' end, case when has_table_privilege('anon', c.oid, 'INSERT') then 'INSERT' end, case when has_table_privilege('anon', c.oid, 'UPDATE') then 'UPDATE' end, case when has_table_privilege('anon', c.oid, 'DELETE') then 'DELETE' end], null),
      'authenticated', array_remove(array[case when has_table_privilege('authenticated', c.oid, 'SELECT') then 'SELECT' end, case when has_table_privilege('authenticated', c.oid, 'INSERT') then 'INSERT' end, case when has_table_privilege('authenticated', c.oid, 'UPDATE') then 'UPDATE' end, case when has_table_privilege('authenticated', c.oid, 'DELETE') then 'DELETE' end], null)
    )) order by c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p')), '[]'::json)
) as snapshot$snap$ into s;
  -- Supabase CLI ile uygulanan son 50 migration: sürüm, ad ve komutların md5 özeti. Komutların kendisi asla.
  -- The last 50 migrations applied with the Supabase CLI: version, name and an md5 of their statements. Never the statements.
  begin
    if to_regclass('supabase_migrations.schema_migrations') is not null then
      execute $mig$select coalesce(json_agg(json_build_object('version', version, 'name', name, 'md5', md5(array_to_string(statements, chr(10)))) order by version desc), '[]'::json) from (select version, name, statements from supabase_migrations.schema_migrations order by version desc limit 50) x$mig$ into m;
    end if;
  exception when others then m := '[]';
  end;
  return causross.post('/snapshot', jsonb_build_object('version', '2026-11-17.1', 'snapshot', s::jsonb || jsonb_build_object('migrations', coalesce(m, '[]'::json))));
exception when others then return null;
end $fn$;

-- 7) Teslim edilemeyenleri yeniden dener; 7 günden eski gönderilmiş kayıtları siler.
--    Retries what wasn't confirmed; deletes sent rows older than 7 days.
create or replace function causross.retry() returns void
language plpgsql security definer set search_path = '' as $fn$
declare r record;
begin
  update causross.ddl_log l set sent = true
  where not l.sent and l.request_id is not null
    and exists (select 1 from net._http_response h where h.id = l.request_id and h.status_code between 200 and 299);
  for r in
    select l.id from causross.ddl_log l
    where not l.sent and l.attempts < 30 and l.at < now() - interval '1 minute'
      and not exists (select 1 from net._http_response h where h.id = l.request_id and h.status_code between 200 and 299)
    order by l.at limit 50
  loop
    perform causross.send_event(r.id);
  end loop;
  delete from causross.ddl_log where sent and at < now() - interval '7 days';
exception when others then null;
end $fn$;

revoke all on all functions in schema causross from public, anon, authenticated;

-- 8) Zamanlayıcılar / schedules
select cron.unschedule(jobid) from cron.job where jobname in ('causross_retry', 'causross_snapshot');
select cron.schedule('causross_retry', '* * * * *', 'select causross.retry()');
select cron.schedule('causross_snapshot', '17 * * * *', 'select causross.push_snapshot()');

-- 9) Bekçileri kur (en sonda, kurulumun kendisi kaydedilmesin).
--    Install the watchers (last, so the install itself isn't recorded).
drop event trigger if exists causross_ddl_end;
drop event trigger if exists causross_sql_drop;
create event trigger causross_ddl_end on ddl_command_end execute function causross.on_ddl();
create event trigger causross_sql_drop on sql_drop execute function causross.on_drop();

-- 10) Proje anahtarı Vault'a (şifreli). Buraya anahtar yapıştırılmadıysa kayıtlı anahtara dokunulmaz.
--     The project key goes into Vault (encrypted). If no key was pasted here, the stored key is left as it is.
do $vault$
declare sid uuid;
begin
  if '<<CAUSROSS_PUSH_KEY>>' !~ '^crp_[A-Za-z0-9_-]{20,64}$' then
    raise notice 'causross: anahtar yok, Vault''taki mevcut anahtar korundu / no key given, the key in Vault is kept';
    return;
  end if;
  select id into sid from vault.secrets where name = 'causross_push_key';
  if sid is null then
    perform vault.create_secret('<<CAUSROSS_PUSH_KEY>>', 'causross_push_key', 'causross push key');
  else
    perform vault.update_secret(sid, '<<CAUSROSS_PUSH_KEY>>');
  end if;
end $vault$;

-- 11) İlk yapı özetini hemen gönder / send the first snapshot now
select causross.push_snapshot();
