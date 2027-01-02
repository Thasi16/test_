-- Saves AI scores in the practice history. Run the WHOLE file in Supabase SQL Editor,
-- after 202611080001_learning_auth.sql. Repeatable; existing rows are never changed or deleted.
-- Until it runs, the web app scores as before and simply does not save AI scores.
-- If 202611080001 is ever run again, run this file again after it.
begin;

-- One practice row is either a self-assessment (checklist) or an AI score (ai).
alter table public.practice_sessions add column if not exists ai jsonb;
alter table public.practice_sessions alter column checklist drop not null;
alter table public.practice_sessions drop constraint if exists sh_practice_has_result;
alter table public.practice_sessions add constraint sh_practice_has_result
  check (checklist is not null or jsonb_typeof(ai) is not distinct from 'object');

create or replace function public.sh_record_learning_event(event jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  kind text := event->>'type';
  resource text := event->>'id';
  entry uuid;
  stamp timestamptz := statement_timestamp();
  changed integer;
  ai_result jsonb;
  self_check jsonb;
begin
  if uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if jsonb_typeof(event) <> 'object' or resource is null or length(resource) not between 1 and 120
     or resource !~ '^[a-zA-Z0-9_-]+$' then
    raise exception 'invalid resource' using errcode = '22023';
  end if;
  -- Serialize one user's writes, including simultaneous quiz completion requests.
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  if kind = 'sign' then
    insert into public.viewed_signs values (uid, resource, stamp) on conflict do nothing;
  elsif kind = 'favorite' then
    if jsonb_typeof(event->'on') is distinct from 'boolean' then raise exception 'invalid favorite'; end if;
    if (event->>'on')::boolean then
      insert into public.favorite_signs values (uid, resource, stamp) on conflict do nothing;
    else
      delete from public.favorite_signs where user_id = uid and sign_slug = resource;
    end if;
  elsif kind = 'lesson' then
    if event->>'state' is null or event->>'state' not in ('in_progress','completed') then
      raise exception 'invalid lesson state';
    end if;
    if event->>'state' = 'completed' and not exists (
      select 1 from public.quiz_attempts where user_id = uid and lesson_id = resource
      and score::numeric / total >= 0.8
    ) then raise exception 'pass the lesson quiz first'; end if;
    insert into public.lesson_progress values (uid, resource, event->>'state', stamp)
    on conflict (user_id, lesson_id) do update
      set state = excluded.state, updated_at = excluded.updated_at
      where lesson_progress.state <> 'completed' and lesson_progress.state <> excluded.state;
    if event->>'state' = 'completed' then
      insert into public.study_activities values (uid, 'lesson:'||resource, 'lesson', resource, stamp)
      on conflict do nothing;
    end if;
  elsif kind = 'practice' then
    entry := (event->>'event_id')::uuid;
    if jsonb_typeof(event->'ai') = 'object' then
      ai_result := event->'ai';
      if entry is null
         or exists (select 1 from unnest(array['total','hand','position']) k
                    where jsonb_typeof(ai_result->k) is distinct from 'number'
                       or (ai_result->>k)::numeric not between 0 and 100)
         or jsonb_typeof(ai_result->'passed') is distinct from 'boolean'
         or length(coalesce(ai_result->>'other','')) > 80
      then raise exception 'invalid ai score'; end if;
      -- Keep only the known fields, whatever else a client sends.
      ai_result := jsonb_build_object('total',ai_result->'total','hand',ai_result->'hand',
        'position',ai_result->'position','passed',ai_result->'passed','other',ai_result->>'other');
    elsif entry is null or jsonb_typeof(event->'checklist') is distinct from 'object'
       or (select count(*) from jsonb_object_keys(event->'checklist')) <> 5
       or not (event->'checklist' ?& array['handshape','location','orientation','movement','expression'])
       or exists (select 1 from jsonb_each(event->'checklist') p where jsonb_typeof(p.value) <> 'boolean')
    then raise exception 'invalid practice';
    else self_check := event->'checklist';
    end if;
    insert into public.practice_sessions(user_id, id, sign_slug, checklist, completed_at, ai)
    values (uid, entry, resource, self_check, stamp, ai_result)
    on conflict do nothing;
    get diagnostics changed = row_count;
    if changed = 1 then
      insert into public.study_activities values (uid, 'practice:'||entry, 'practice', resource, stamp);
    end if;
  elsif kind = 'quiz' then
    entry := (event->>'event_id')::uuid;
    if entry is null or event->>'score' is null or event->>'total' is null then
      raise exception 'invalid quiz';
    end if;
    insert into public.quiz_attempts values
      (uid, entry, resource, (event->>'score')::integer, (event->>'total')::integer, stamp)
    on conflict do nothing;
    get diagnostics changed = row_count;
    if changed = 1 then
      insert into public.study_activities values (uid, 'quiz:'||entry, 'quiz', resource, stamp);
      if resource <> 'video' and (event->>'score')::numeric / (event->>'total')::integer >= 0.8 then
        insert into public.lesson_progress values (uid, resource, 'completed', stamp)
        on conflict (user_id, lesson_id) do update set state = 'completed', updated_at = excluded.updated_at
          where lesson_progress.state <> 'completed';
        insert into public.study_activities values (uid, 'lesson:'||resource, 'lesson', resource, stamp)
        on conflict do nothing;
      end if;
    end if;
  else raise exception 'invalid event type' using errcode = '22023';
  end if;
end $$;
revoke all on function public.sh_record_learning_event(jsonb) from public, anon;
grant execute on function public.sh_record_learning_event(jsonb) to authenticated;

-- SECURITY INVOKER: every aggregate below is subject to the same own-row RLS.
create or replace function public.sh_learning_snapshot()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'ai_scores', true, -- tells the web app that this migration has been run
    'profile', (select to_jsonb(p) from public.profiles p where user_id = auth.uid()),
    'lessons', coalesce((select jsonb_object_agg(lesson_id,
      jsonb_build_object('state',state,'at',updated_at)) from public.lesson_progress), '{}'::jsonb),
    'signs', coalesce((select jsonb_object_agg(sign_slug,
      jsonb_build_object('at',viewed_at)) from public.viewed_signs), '{}'::jsonb),
    'favorites', coalesce((select jsonb_agg(sign_slug order by created_at) from public.favorite_signs), '[]'::jsonb),
    'practice', coalesce((select jsonb_agg(jsonb_build_object('id',id,'slug',sign_slug,
      'checklist',checklist,'ai',ai,'at',completed_at) order by completed_at, id) from public.practice_sessions), '[]'::jsonb),
    'quiz', coalesce((select jsonb_object_agg(lesson_id, records) from (
      select lesson_id, jsonb_agg(jsonb_build_object('id',id,'score',score,'total',total,
        'at',submitted_at) order by submitted_at, id) records from public.quiz_attempts group by lesson_id
    ) q), '{}'::jsonb),
    'activities', coalesce((select jsonb_agg(jsonb_build_object('type',activity_type,
      'id',resource_id,'at',occurred_at) order by occurred_at, event_key) from public.study_activities), '[]'::jsonb),
    'activity', (select jsonb_build_object('type',activity_type,'id',resource_id,'at',occurred_at)
      from public.study_activities order by occurred_at desc, event_key limit 1)
  );
$$;
revoke all on function public.sh_learning_snapshot() from public, anon;
grant execute on function public.sh_learning_snapshot() to authenticated;

commit;
