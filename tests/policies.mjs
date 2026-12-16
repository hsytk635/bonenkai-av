import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '../node_modules/.qa/node_modules/@electric-sql/pglite/dist/index.js'

const db=new PGlite()
const admin='00000000-0000-4000-8000-000000000001'
const editor='00000000-0000-4000-8000-000000000002'
const viewer='00000000-0000-4000-8000-000000000003'
const item='00000000-0000-4000-8000-000000000004'
const second='00000000-0000-4000-8000-000000000005'
const dir=editor+'/'+item
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    create function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;
    create table storage.buckets(id text primary key,name text,public bool,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text);
    alter table storage.objects enable row level security;
    grant usage on schema auth,storage to authenticated,anon;
    grant select,insert,delete on storage.objects to authenticated,anon;
    create publication supabase_realtime;
  `)
  await db.exec(await readFile(new URL('../supabase/migrations/202611270001_av.sql',import.meta.url),'utf8'))
  await db.exec(await readFile(new URL('../supabase/migrations/202611270002_shared_access.sql',import.meta.url),'utf8'))
  await db.exec(await readFile(new URL('../supabase/migrations/202611270003_m4a.sql',import.meta.url),'utf8'))
  assert.ok((await db.query("select allowed_mime_types from storage.buckets where id='av-media'")).rows[0].allowed_mime_types.includes('audio/mp4'))
  await db.exec(`
    insert into auth.users values ('${admin}'),('${editor}'),('${viewer}');
    insert into public.profiles(user_id,display_name,role) values ('${admin}','admin','admin'),('${editor}','editor','editor'),('${viewer}','viewer','viewer');
  `)
  const assume=(role,id='')=>db.exec(`reset role; set test.uid='${id}'; set role ${role}`)
  const count=async table=>Number((await db.query('select count(*) from '+table)).rows[0].count)
  await db.exec(await readFile(new URL('../supabase/migrations/202611270004_reorder_media.sql',import.meta.url),'utf8'))
  await db.exec(await readFile(new URL('../supabase/migrations/202612040001_schedule_time.sql',import.meta.url),'utf8'))
  await db.exec(await readFile(new URL('../supabase/migrations/202612050001_reuse_audio.sql',import.meta.url),'utf8'))
  await db.exec(await readFile(new URL('../supabase/migrations/202612120001_media_fade_curves.sql',import.meta.url),'utf8'))
  const saveSettings=standby=>db.query(`insert into public.settings(setting_key,setting_value) values('show',$1::jsonb)
    on conflict(setting_key) do update set setting_value=excluded.setting_value returning setting_key`,
    [JSON.stringify({duck:true,reduction:60,attack:100,release:500,standby})])
  // The shared link is one operator account, distinct from individually invited editors.
  const linkUser='00000000-0000-4000-8000-000000000007'
  await db.exec(`insert into auth.users values ('${linkUser}');
    insert into av_private.shared_access(code_hash,expires_at)
      values (encode(sha256(convert_to(repeat('x',43),'UTF8')),'hex'),now()+interval '1 day');
    select public.av_bind_link(repeat('x',43),'${linkUser}');`)
  await assume('authenticated',linkUser)
  await assert.rejects(saveSettings(item),{code:'42501'})
  await db.exec('reset role')
  const promote=await readFile(new URL('../supabase/operations/20261216_committee_access.sql',import.meta.url),'utf8')
  assert.deepEqual((await db.query(promote)).rows,[{role:'admin'}])
  assert.equal((await db.query(promote)).rows.length,0)
  await db.exec(`select public.av_bind_link(repeat('x',43),'${linkUser}')`)
  await assume('authenticated',linkUser)
  assert.equal((await db.query('select public.av_role() as role')).rows[0].role,'admin')
  assert.equal((await saveSettings(item)).rows.length,1)
  await assume('authenticated',admin)
  await saveSettings('')
  await assume('authenticated',linkUser)
  await saveSettings(second)
  assert.deepEqual((await db.query('select setting_value from public.settings')).rows,[{setting_value:{duck:true,reduction:60,attack:100,release:500,standby:second}}])
  await assert.rejects(saveSettings('invalid'),{code:'23514'})
  assert.equal(await count('public.profiles'),4)
  await assert.rejects(db.query('select public.manage_member($1,null)',[linkUser]))
  await db.exec('begin')
  await db.query("select public.manage_member($1,'editor')",[viewer])
  await db.query('select public.manage_member($1,null)',[viewer])
  assert.equal(await count('public.profiles'),3)
  await db.exec('rollback')
  await db.exec("reset role; update av_private.shared_access set expires_at=now()-interval '1 day'")
  await assume('authenticated',linkUser)
  assert.equal((await db.query('select public.av_role() as role')).rows[0].role,null)
  await assert.rejects(saveSettings(item),{code:'42501'})
  await assert.rejects(db.query("select public.manage_member($1,'editor')",[viewer]),{code:'42501'})
  await assume('authenticated',editor)
  await assert.rejects(saveSettings(''),{code:'42501'})
  await assume('authenticated',viewer)
  await assert.rejects(saveSettings(''),{code:'42501'})
  assert.equal((await db.query('update public.settings set setting_value=setting_value returning id')).rows.length,0)
  await assume('anon')
  await assert.rejects(saveSettings(''),{code:'42501'})
  await assert.rejects(db.query('select * from public.media'))
  assert.equal(await count('storage.objects'),0)
  await assume('authenticated',editor)
  await db.exec(`insert into storage.objects values ('av-media','${dir}/original.m4a'); insert into public.media(id,title,media_type,storage_path,file_name,mime_type,file_size,checksum) values ('${item}','Bell','effect','${dir}/original.m4a','Bell.m4a','audio/mp4',1024,repeat('a',64));`)
  await assert.rejects(db.query("select public.manage_member($1,'viewer')",[admin]))
  assert.equal((await db.query('delete from storage.objects returning name')).rows.length,0)
  await db.exec("update public.media set title='Desk bell'")
  // Reproduce the production replacement failure before the new grant.
  const replacementColumns=['storage_path','thumbnail_path','file_name','mime_type','file_size','duration','checksum']
  for (const field of replacementColumns) {
    await assert.rejects(db.query(`update public.media set ${field}=${field} where id=$1`,[item]),{code:'42501'})
  }
  await db.exec('reset role')
  const replacementMigration=await readFile(new URL('../supabase/migrations/202612070001_media_replacement.sql',import.meta.url),'utf8')
  await db.exec(replacementMigration)
  await db.exec(replacementMigration) // Safe to reapply to an existing deployment.
  await assume('authenticated',editor)
  await db.exec('begin')
  const replacementPath=dir+'/original.mp3'
  await db.query("insert into storage.objects values ('av-media',$1)",[replacementPath])
  const replaced=await db.query(`update public.media set storage_path=$2,thumbnail_path=null,
    file_name='Replacement.mp3',mime_type='audio/mpeg',file_size=2048,duration=5,checksum=repeat('c',64)
    where id=$1 returning id,storage_path,file_name,created_by`,[item,replacementPath])
  assert.deepEqual(replaced.rows,[{id:item,storage_path:replacementPath,file_name:'Replacement.mp3',created_by:editor}])
  assert.equal((await db.query('delete from storage.objects where name=$1 returning name',[replacementPath])).rows.length,0)
  assert.equal((await db.query('delete from storage.objects where name=$1 returning name',[dir+'/original.m4a'])).rows.length,1)
  await db.exec('rollback')
  for (const field of ['id','created_by','created_at','updated_at']) {
    await assert.rejects(db.query(`update public.media set ${field}=${field} where id=$1`,[item]),{code:'42501'})
  }
  await db.query("insert into public.media(id,title,media_type,storage_path,file_name,mime_type,file_size,checksum,sort_order) values ($1,'Video','video',$2,'Video.mp4','video/mp4',1024,repeat('b',64),1)",[second,editor+'/'+second+'/original.mp4'])
  const originalDir=editor+'/'+second
  const nextDir=admin+'/00000000-0000-4000-8000-000000000006'
  await db.query("update public.media set thumbnail_path=$2 where id=$1",[second,originalDir+'/thumb.jpg'])
  const changeVideo=()=>db.query('update public.media set storage_path=$2,thumbnail_path=$3 where id=$1 returning id,created_by,storage_path,thumbnail_path',[second,nextDir+'/original.mp4',nextDir+'/thumb.jpg'])
  await assume('authenticated',admin)
  await assert.rejects(changeVideo(),{code:'23514',constraint:'media_check1'})
  await db.exec('reset role')
  await db.exec(await readFile(new URL('../supabase/migrations/202612160001_media_thumbnail.sql',import.meta.url),'utf8'))
  await assume('authenticated',admin)
  await db.exec('begin')
  for(const folder of [originalDir,nextDir]) {
    await assume('authenticated',folder.split('/')[0])
    for(const name of ['original.mp4','thumb.jpg']) await db.query("insert into storage.objects values ('av-media',$1)",[folder+'/'+name])
  }
  assert.deepEqual((await changeVideo()).rows,[{id:second,created_by:editor,storage_path:nextDir+'/original.mp4',thumbnail_path:nextDir+'/thumb.jpg'}])
  assert.equal((await db.query("delete from storage.objects where name like $1 returning name",[nextDir+'/%'])).rows.length,0)
  assert.equal((await db.query("delete from storage.objects where name like $1 returning name",[originalDir+'/%'])).rows.length,2)
  await db.exec('rollback')
  await assume('authenticated',editor)
  await db.query('update public.media set storage_path=$2,thumbnail_path=$3 where id=$1',[second,dir+'/original.webm',dir+'/thumb.jpg'])
  for(const path of [originalDir+'/thumb.jpg',nextDir+'/thumb.jpg',dir+'/wrong.jpg']) {
    await assert.rejects(db.query('update public.media set thumbnail_path=$2 where id=$1',[second,path]),{code:'23514',constraint:'media_thumbnail_matches_original'})
  }
  await db.query('update public.media set thumbnail_path=null where id=$1',[second])
  await assert.rejects(db.query('select public.reorder_media($1::uuid[],$2::uuid[])',[[item,second],[item,item]]),{code:'22023'})
  await db.query('select public.reorder_media($1::uuid[],$2::uuid[])',[[item,second],[second,item]])
  assert.deepEqual((await db.query('select id from public.media order by sort_order')).rows.map(x=>x.id),[second,item])
  await assert.rejects(db.query('select public.reorder_media($1::uuid[],$2::uuid[])',[[item,second],[second,item]]),{code:'40001'})
  await db.query('delete from public.media where id=$1',[second])
  const reused=(await db.query('select public.reuse_audio_cue($1,null) as id',[item])).rows[0].id
  await db.query("update public.media set fade_in_ms=125,fade_out_ms=7350,fade_in_curve='smooth',fade_out_curve='linear' where id=$1",[reused])
  const fadeCopy=(await db.query('select public.reuse_audio_cue($1,null) as id',[reused])).rows[0].id
  assert.deepEqual((await db.query('select fade_in_ms,fade_out_ms,fade_in_curve,fade_out_curve from public.media where id=$1',[fadeCopy])).rows,[{fade_in_ms:125,fade_out_ms:7350,fade_in_curve:'smooth',fade_out_curve:'linear'}])
  await assert.rejects(db.query("update public.media set fade_out_curve='invalid' where id=$1",[fadeCopy]),{code:'23514'})
  await db.query('delete from public.media where id=$1',[fadeCopy])
  assert.ok(reused && reused!==item)
  await db.query('delete from public.media where id=$1',[item])
  assert.equal((await db.query('delete from storage.objects returning name')).rows.length,0)
  await assume('authenticated',viewer)
  assert.equal((await db.query("update public.media set fade_out_curve='smooth' returning id")).rows.length,0,'Viewer cannot edit fade curves')
  assert.equal(await count('public.media'),1)
  assert.equal(await count('storage.objects'),1)
  assert.equal((await db.query('select public.reuse_audio_cue($1,null) as id',[reused])).rows[0].id,null)
  assert.equal((await db.query("update public.media set title='blocked' returning title")).rows.length,0)
  for (const field of replacementColumns) {
    assert.equal((await db.query(`update public.media set ${field}=${field} returning id`)).rows.length,0,'Viewer cannot replace '+field)
  }
  assert.equal((await db.query('delete from public.media returning id')).rows.length,0)
  await assert.rejects(db.query("insert into storage.objects values ('av-media','invalid')"))
  await assume('authenticated',admin)
  for (const field of replacementColumns) {
    assert.equal((await db.query(`update public.media set ${field}=${field} returning id`)).rows.length,1,'Admin can replace '+field)
  }
  await db.query("select public.manage_member($1,'editor')",[viewer])
  await assert.rejects(db.query("select public.manage_member($1,'viewer')",[admin]))
  await db.query('select public.manage_member($1,null)',[viewer])
  await assume('authenticated',viewer)
  assert.equal(await count('public.media'),0)
  assert.equal(await count('storage.objects'),0)
  assert.equal((await db.query('update public.media set file_name=file_name returning id')).rows.length,0,'Revoked member cannot replace files')
  await assume('anon')
  await assert.rejects(db.query('update public.media set file_name=file_name'),{code:'42501'})
  await assume('authenticated',editor)
  await db.exec('delete from public.media')
  assert.equal((await db.query('delete from storage.objects returning name')).rows.length,1)
  console.log('Migration and role / Storage policies passed in local PostgreSQL (mock Supabase schemas)')
} finally {await db.close()}
