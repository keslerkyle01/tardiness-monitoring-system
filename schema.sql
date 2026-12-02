--
-- PostgreSQL database dump
--

-- HISTORICAL SNAPSHOT. The source of truth is supabase/migrations/.
-- This dump predates the later migrations, including the removal of
-- students.school_id and the attendance reason parameters.



\restrict yCScYbjXKwk15frr7DTltUGgGBn3cqFru9fpsnhoE5wgem59KWJ1ewdFbB5Conb

-- Dumped from database version 17.12
-- Dumped by pg_dump version 19.0

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA public;


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: alert_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.alert_status AS ENUM (
    'pending',
    'reviewed',
    'resolved'
);


--
-- Name: attendance_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.attendance_status AS ENUM (
    'on_time',
    'late'
);


--
-- Name: user_role; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.user_role AS ENUM (
    'admin',
    'recorder',
    'adviser',
    'student',
    'researcher'
);


--
-- Name: _alert_status_label(text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._alert_status_label(p_names text[]) RETURNS public.alert_status
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_label public.alert_status;
begin
  select e.enumlabel::public.alert_status
    into v_label
    from pg_catalog.pg_enum e
    join pg_catalog.pg_type t on t.oid = e.enumtypid
    join pg_catalog.pg_namespace n on n.oid = t.typnamespace
   where n.nspname = 'public'
     and t.typname = 'alert_status'
     and lower(e.enumlabel) = any (p_names)
   order by array_position(p_names, lower(e.enumlabel))
   limit 1;

  return v_label;
end;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: attendance; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attendance (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    student_id uuid NOT NULL,
    enrollment_id uuid NOT NULL,
    section_id uuid NOT NULL,
    attendance_date date NOT NULL,
    recorded_at timestamp with time zone NOT NULL,
    applied_cutoff time without time zone NOT NULL,
    status public.attendance_status NOT NULL,
    recorded_by uuid NOT NULL,
    is_excused boolean DEFAULT false NOT NULL,
    excuse_reason text,
    excused_by uuid,
    excused_at timestamp with time zone,
    voided_at timestamp with time zone,
    voided_by uuid,
    void_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    minutes_late integer,
    CONSTRAINT valid_excuse_information CHECK ((((is_excused = false) AND (excuse_reason IS NULL) AND (excused_by IS NULL) AND (excused_at IS NULL)) OR ((is_excused = true) AND (excuse_reason IS NOT NULL) AND (excused_by IS NOT NULL) AND (excused_at IS NOT NULL)))),
    CONSTRAINT valid_void_information CHECK ((((voided_at IS NULL) AND (voided_by IS NULL) AND (void_reason IS NULL)) OR ((voided_at IS NOT NULL) AND (voided_by IS NOT NULL) AND (void_reason IS NOT NULL))))
);


--
-- Name: _create_attendance(text, timestamp with time zone, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._create_attendance(p_school_id text, p_recorded_at timestamp with time zone, p_reason text) RETURNS public.attendance
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
    v_student public.students%rowtype;
    v_enrollment public.student_enrollments%rowtype;
    v_settings public.system_settings%rowtype;
    v_local_datetime timestamp;
    v_local_date date;
    v_local_time time;
    v_status public.attendance_status;
    v_record public.attendance%rowtype;
    v_is_school_day boolean;
begin
    if not public.has_role(
        array['admin', 'recorder', 'researcher']::public.user_role[]
    ) then
        raise exception 'Not authorized to record attendance';
    end if;

    if p_school_id is null or btrim(p_school_id) = '' then
        raise exception 'Student school ID is required';
    end if;

    select *
    into v_student
    from public.students
    where school_id = btrim(p_school_id)
      and is_active = true;

    if not found then
        raise exception 'Student not found or inactive';
    end if;

    select *
    into v_enrollment
    from public.student_enrollments
    where student_id = v_student.id
      and is_active = true
      and start_date <= (p_recorded_at at time zone 'Asia/Manila')::date
      and (
          end_date is null
          or end_date >= (p_recorded_at at time zone 'Asia/Manila')::date
      );

    if not found then
        raise exception 'Student has no valid enrollment for this date';
    end if;

    select *
    into v_settings
    from public.system_settings
    where id = 1;

    if not found then
        raise exception 'System settings are missing';
    end if;

    v_local_datetime := p_recorded_at at time zone 'Asia/Manila';
    v_local_date := v_local_datetime::date;
    v_local_time := v_local_datetime::time;

    select is_school_day
    into v_is_school_day
    from public.calendar_exceptions
    where exception_date = v_local_date;

    if not found then
        v_is_school_day :=
            extract(isodow from v_local_date) between 1 and 5;
    end if;

    if not v_is_school_day then
        raise exception 'The selected date is not a school day';
    end if;

    if v_local_time <= v_settings.cutoff_time then
        v_status := 'on_time';
    else
        v_status := 'late';
    end if;

    insert into public.attendance (
        student_id,
        enrollment_id,
        section_id,
        attendance_date,
        recorded_at,
        applied_cutoff,
        status,
        recorded_by
    )
    values (
        v_student.id,
        v_enrollment.id,
        v_enrollment.section_id,
        v_local_date,
        p_recorded_at,
        v_settings.cutoff_time,
        v_status,
        auth.uid()
    )
    returning * into v_record;

    return v_record;
end;
$$;


--
-- Name: _evaluate_alerts_statement(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._evaluate_alerts_statement() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.evaluate_alerts();
  return null;
end;
$$;


--
-- Name: _is_increasing_trend(integer[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._is_increasing_trend(p_counts integer[]) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $$
declare
  v_len int := coalesce(array_length(p_counts, 1), 0);
begin
  if v_len < 2 then
    return false;
  end if;

  for i in 2..v_len loop
    if p_counts[i] <= p_counts[i - 1] then
      return false;
    end if;
  end loop;

  return p_counts[v_len] > 0;
end;
$$;


--
-- Name: _sync_alert(uuid, uuid, uuid, boolean, integer, date, date, public.alert_status, public.alert_status); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._sync_alert(p_student_id uuid, p_section_id uuid, p_rule_id uuid, p_flagged boolean, p_late_count integer, p_period_start date, p_period_end date, p_open_status public.alert_status, p_resolved_status public.alert_status) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_alert_id uuid;
begin
  select id
    into v_alert_id
    from public.tardiness_alerts
   where student_id = p_student_id
     and rule_id = p_rule_id
     and status <> p_resolved_status
   order by created_at desc
   limit 1;

  if p_flagged then
    if v_alert_id is null then
      insert into public.tardiness_alerts (
        student_id, section_id, rule_id, status, late_count, period_start, period_end
      )
      values (
        p_student_id, p_section_id, p_rule_id, p_open_status,
        p_late_count, p_period_start, p_period_end
      );
    else
      update public.tardiness_alerts
         set section_id = p_section_id,
             late_count = p_late_count,
             period_start = p_period_start,
             period_end = p_period_end
       where id = v_alert_id;
    end if;
  elsif v_alert_id is not null then
    update public.tardiness_alerts
       set status = p_resolved_status,
           reviewed_at = now(),
           resolution_notes = coalesce(
             resolution_notes,
             'Auto-resolved: student is no longer flagged.'
           )
     where id = v_alert_id;
  end if;
end;
$$;


--
-- Name: _test_alert_trend(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._test_alert_trend() RETURNS TABLE(series text, expected boolean, actual boolean, passed boolean)
    LANGUAGE sql IMMUTABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with cases(label, counts, expected) as (
    values
      ('2, 3, 4', array[2, 3, 4], true),
      ('0, 2, 1', array[0, 2, 1], false),
      ('0, 1, 2', array[0, 1, 2], true),
      ('1, 1, 2', array[1, 1, 2], false),
      ('0, 0, 1', array[0, 0, 1], false)
  )
  select
    c.label,
    c.expected,
    public._is_increasing_trend(c.counts),
    public._is_increasing_trend(c.counts) = c.expected
  from cases c;
$$;


--
-- Name: attendance_set_minutes_late(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.attendance_set_minutes_late() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  v_cutoff time;
begin
  select cutoff_time
    into v_cutoff
    from public.system_settings
   where id = 1;

  if tg_op = 'INSERT' then
    new.applied_cutoff := coalesce(v_cutoff, time '06:00');
  else
    new.applied_cutoff := coalesce(old.applied_cutoff, v_cutoff, time '06:00');
  end if;

  new.minutes_late := greatest(
    0,
    floor(
      extract(epoch from (
        new.recorded_at
          - ((new.attendance_date + new.applied_cutoff) at time zone 'Asia/Manila')
      )) / 60
    )
  )::int;

  if new.minutes_late > 0 then
    new.status := 'late';
  else
    new.status := 'on_time';
  end if;

  return new;
end;
$$;


--
-- Name: correct_arrival(uuid, timestamp with time zone, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.correct_arrival(p_attendance_id uuid, p_new_recorded_at timestamp with time zone, p_reason text) RETURNS public.attendance
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_record public.attendance%ROWTYPE;
    v_local_datetime TIMESTAMP;
    v_new_date DATE;
    v_new_time TIME;
    v_new_status public.attendance_status;
    v_is_school_day BOOLEAN;
    v_enrollment public.student_enrollments%ROWTYPE;
BEGIN
    IF NOT public.has_role(
        ARRAY['admin', 'researcher']::public.user_role[]
    ) THEN
        RAISE EXCEPTION 'Not authorized to correct attendance';
    END IF;

    IF p_new_recorded_at IS NULL THEN
        RAISE EXCEPTION 'Corrected timestamp is required';
    END IF;

    IF p_new_recorded_at > NOW() THEN
        RAISE EXCEPTION 'Future timestamps are not allowed';
    END IF;

    IF p_reason IS NULL OR BTRIM(p_reason) = '' THEN
        RAISE EXCEPTION 'Correction reason is required';
    END IF;

    SELECT *
    INTO v_record
    FROM public.attendance
    WHERE id = p_attendance_id
    FOR UPDATE;

    IF NOT FOUND OR v_record.voided_at IS NOT NULL THEN
        RAISE EXCEPTION 'Active attendance record not found';
    END IF;

    v_local_datetime :=
        p_new_recorded_at AT TIME ZONE 'Asia/Manila';

    v_new_date := v_local_datetime::DATE;
    v_new_time := v_local_datetime::TIME;

    SELECT is_school_day
    INTO v_is_school_day
    FROM public.calendar_exceptions
    WHERE exception_date = v_new_date;

    IF NOT FOUND THEN
        v_is_school_day :=
            EXTRACT(ISODOW FROM v_new_date) BETWEEN 1 AND 5;
    END IF;

    IF NOT v_is_school_day THEN
        RAISE EXCEPTION 'Corrected date is not a school day';
    END IF;

    SELECT *
    INTO v_enrollment
    FROM public.student_enrollments
    WHERE id = v_record.enrollment_id
      AND student_id = v_record.student_id
      AND start_date <= v_new_date
      AND (end_date IS NULL OR end_date >= v_new_date);

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Student was not enrolled in this section on the corrected date';
    END IF;

    IF v_new_time <= v_record.applied_cutoff THEN
        v_new_status := 'on_time';
    ELSE
        v_new_status := 'late';
    END IF;

    PERFORM set_config(
        'app.audit_reason',
        p_reason,
        TRUE
    );

    UPDATE public.attendance
    SET recorded_at = p_new_recorded_at,
        attendance_date = v_new_date,
        status = v_new_status
    WHERE id = p_attendance_id
    RETURNING * INTO v_record;

    RETURN v_record;
END;
$$;


--
-- Name: evaluate_alerts(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.evaluate_alerts() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_open_status public.alert_status;
  v_resolved_status public.alert_status;
  v_threshold_rule uuid;
  v_trend_rule uuid;
  v_threshold int;
  v_window int;
  v_current_week date;
  v_student record;
  v_flagged boolean;
  v_late_count int;
  v_start date;
  v_end date;
begin
  v_open_status := public._alert_status_label(
    array['open', 'pending', 'new', 'active']
  );
  v_resolved_status := public._alert_status_label(
    array['resolved', 'closed', 'dismissed']
  );

  if v_open_status is null then
    raise exception 'alert_status enum has no open/pending/new/active label';
  end if;
  if v_resolved_status is null then
    raise exception 'alert_status enum has no resolved/closed/dismissed label';
  end if;

  select
    late_threshold_count,
    trend_window_weeks,
    date_trunc('week', (now() at time zone 'Asia/Manila')::date)::date
    into v_threshold, v_window, v_current_week
    from public.system_settings
   where id = 1;

  select id into v_threshold_rule
    from public.alert_rules
   where rule_type = 'threshold' and is_active
   order by created_at nulls last, rule_name
   limit 1;

  select id into v_trend_rule
    from public.alert_rules
   where rule_type = 'trend' and is_active
   order by created_at nulls last, rule_name
   limit 1;

  if v_threshold_rule is null or v_trend_rule is null then
    raise exception 'alert_rules must include active threshold and trend rules';
  end if;

  select coalesce(late_threshold, v_threshold)
    into v_threshold
    from public.alert_rules
   where id = v_threshold_rule;

  select coalesce(trend_window_weeks, v_window)
    into v_window
    from public.alert_rules
   where id = v_trend_rule;

  v_window := greatest(coalesce(v_window, 3), 2);

  for v_student in
    select
      s.id,
      coalesce(
        (
          select e.section_id
            from public.student_enrollments e
           where e.student_id = s.id
             and e.is_active
             and e.start_date <= (now() at time zone 'Asia/Manila')::date
             and (
               e.end_date is null
               or e.end_date >= (now() at time zone 'Asia/Manila')::date
             )
           order by e.start_date desc
           limit 1
        ),
        (
          select a.section_id
            from public.attendance a
           where a.student_id = s.id
             and a.voided_at is null
             and a.section_id is not null
           order by a.attendance_date desc, a.recorded_at desc
           limit 1
        )
      ) as section_id,
      coalesce(
        count(a.id) filter (
          where a.minutes_late > 0 and a.is_excused = false
        ),
        0
      )::int as late_count,
      min(a.attendance_date) filter (
        where a.minutes_late > 0 and a.is_excused = false
      ) as first_late,
      max(a.attendance_date) filter (
        where a.minutes_late > 0 and a.is_excused = false
      ) as last_late
    from public.students s
    left join public.attendance a
      on a.student_id = s.id
     and a.voided_at is null
    where s.is_active
    group by s.id
  loop
    -- section_id is NOT NULL in tardiness_alerts; skip students with no section.
    if v_student.section_id is null then
      continue;
    end if;

    -- Threshold rule: all-time cumulative non-excused late count.
    v_flagged := v_student.late_count >= coalesce(v_threshold, 3);
    perform public._sync_alert(
      v_student.id,
      v_student.section_id,
      v_threshold_rule,
      v_flagged,
      v_student.late_count,
      coalesce(v_student.first_late, v_current_week),
      coalesce(v_student.last_late, v_current_week),
      v_open_status,
      v_resolved_status
    );

    -- Trend rule: last N Monday-Sunday weeks (current week included), missing
    -- weeks count as zero, strict increase for every adjacent pair.
    with weeks as (
      select
        (v_current_week - ((v_window - 1 - g.n) * 7))::date as week_start,
        g.n
      from generate_series(0, v_window - 1) as g(n)
    ),
    counts as (
      select
        date_trunc('week', a.attendance_date)::date as week_start,
        count(*)::int as late_count
      from public.attendance a
      where a.student_id = v_student.id
        and a.voided_at is null
        and a.minutes_late > 0
        and a.is_excused = false
        and a.attendance_date >= (v_current_week - ((v_window - 1) * 7))::date
      group by date_trunc('week', a.attendance_date)::date
    ),
    series as (
      select w.n, w.week_start, coalesce(c.late_count, 0) as late_count
      from weeks w
      left join counts c on c.week_start = w.week_start
    )
    select
      public._is_increasing_trend(array_agg(late_count order by n)),
      (array_agg(late_count order by n))[count(*)],
      min(week_start),
      max(week_start) + 6
      into v_flagged, v_late_count, v_start, v_end
      from series;

    perform public._sync_alert(
      v_student.id,
      v_student.section_id,
      v_trend_rule,
      v_flagged,
      coalesce(v_late_count, 0),
      coalesce(v_start, v_current_week),
      coalesce(v_end, v_current_week),
      v_open_status,
      v_resolved_status
    );
  end loop;
end;
$$;


--
-- Name: handle_new_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  insert into public.profiles (id, full_name, role, is_active)
  values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      'New User'
    ),
    'researcher',
    false
  );

  return new;
end;
$$;


--
-- Name: has_role(public.user_role[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_role(p_roles public.user_role[]) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = (SELECT auth.uid())
          AND p.role = ANY(p_roles)
          AND p.is_active = TRUE
    );
$$;


--
-- Name: is_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT public.has_role(
        ARRAY['admin']::public.user_role[]
    );
$$;


--
-- Name: is_adviser_of_section(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_adviser_of_section(p_section_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.adviser_sections a
        JOIN public.profiles p
          ON p.id = a.adviser_id
        JOIN public.sections s
          ON s.id = a.section_id
        WHERE a.adviser_id = (SELECT auth.uid())
          AND a.section_id = p_section_id
          AND p.role = 'adviser'
          AND p.is_active = TRUE
          AND s.is_active = TRUE
    );
$$;


--
-- Name: log_attendance_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.log_attendance_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_reason TEXT;
    v_action TEXT;
BEGIN
    v_reason := current_setting(
        'app.audit_reason',
        TRUE
    );

    IF TG_OP = 'INSERT' THEN
        v_action := 'INSERT';

        INSERT INTO public.audit_logs (
            entity_type,
            entity_id,
            action,
            new_values,
            reason,
            performed_by
        )
        VALUES (
            'attendance',
            NEW.id,
            v_action,
            to_jsonb(NEW),
            v_reason,
            auth.uid()
        );

        RETURN NEW;

    ELSIF TG_OP = 'UPDATE' THEN
        v_action := 'UPDATE';

        INSERT INTO public.audit_logs (
            entity_type,
            entity_id,
            action,
            old_values,
            new_values,
            reason,
            performed_by
        )
        VALUES (
            'attendance',
            NEW.id,
            v_action,
            to_jsonb(OLD),
            to_jsonb(NEW),
            v_reason,
            auth.uid()
        );

        RETURN NEW;
    END IF;

    RETURN NULL;
END;
$$;


--
-- Name: owns_student(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owns_student(p_student_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.students s
        WHERE s.id = p_student_id
          AND s.user_id = (SELECT auth.uid())
    );
$$;


--
-- Name: record_arrival(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_arrival(p_school_id text) RETURNS public.attendance
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
    PERFORM set_config(
        'app.audit_reason',
        'Normal attendance recording',
        TRUE
    );

    RETURN public._create_attendance(
        p_school_id,
        NOW(),
        'Normal attendance recording'
    );
END;
$$;


--
-- Name: record_manual_arrival(text, timestamp with time zone, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_manual_arrival(p_school_id text, p_recorded_at timestamp with time zone, p_reason text) RETURNS public.attendance
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
    IF p_recorded_at IS NULL THEN
        RAISE EXCEPTION 'Arrival timestamp is required';
    END IF;

    IF p_reason IS NULL OR BTRIM(p_reason) = '' THEN
        RAISE EXCEPTION 'Manual recording reason is required';
    END IF;

    IF p_recorded_at > NOW() THEN
        RAISE EXCEPTION 'Future attendance timestamps are not allowed';
    END IF;

    PERFORM set_config(
        'app.audit_reason',
        p_reason,
        TRUE
    );

    RETURN public._create_attendance(
        p_school_id,
        p_recorded_at,
        p_reason
    );
END;
$$;


--
-- Name: refresh_alerts(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refresh_alerts() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.evaluate_alerts();
end;
$$;


--
-- Name: tardiness_alerts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tardiness_alerts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rule_id uuid NOT NULL,
    student_id uuid NOT NULL,
    section_id uuid NOT NULL,
    late_count integer NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    status public.alert_status DEFAULT 'pending'::public.alert_status NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    resolution_notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tardiness_alerts_late_count_check CHECK ((late_count > 0)),
    CONSTRAINT valid_alert_period CHECK ((period_end >= period_start))
);


--
-- Name: review_alert_action(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.review_alert_action(p_alert_id uuid, p_action text, p_notes text DEFAULT NULL::text) RETURNS public.tardiness_alerts
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_alert public.tardiness_alerts%rowtype;
  v_status public.alert_status;
  v_action text := lower(coalesce(p_action, ''));
begin
  if not public.has_role(
    array['admin', 'researcher']::public.user_role[]
  ) then
    raise exception 'Not authorized to review alerts';
  end if;

  if v_action in ('acknowledge', 'acknowledged') then
    v_status := public._alert_status_label(
      array['reviewed', 'review', 'acknowledged', 'acknowledge', 'in_review', 'reviewing']
    );
  elsif v_action in ('resolve', 'resolved', 'close', 'closed') then
    v_status := public._alert_status_label(
      array['resolved', 'closed', 'dismissed']
    );
  else
    raise exception 'Unsupported alert action: %', p_action;
  end if;

  if v_status is null then
    raise exception 'alert_status enum has no label for action %', p_action;
  end if;

  select *
    into v_alert
    from public.tardiness_alerts
   where id = p_alert_id
   for update;

  if not found then
    raise exception 'Alert not found';
  end if;

  update public.tardiness_alerts
     set status = v_status,
         reviewed_by = auth.uid(),
         reviewed_at = now(),
         resolution_notes = p_notes
   where id = p_alert_id
   returning * into v_alert;

  return v_alert;
end;
$$;


--
-- Name: review_tardiness_alert(uuid, public.alert_status, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.review_tardiness_alert(p_alert_id uuid, p_status public.alert_status, p_notes text DEFAULT NULL::text) RETURNS public.tardiness_alerts
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
    v_alert public.tardiness_alerts%rowtype;
begin
    if not public.has_role(
        array['admin', 'researcher']::public.user_role[]
    ) then
        raise exception 'Not authorized to review alerts';
    end if;

    select *
    into v_alert
    from public.tardiness_alerts
    where id = p_alert_id
    for update;

    if not found then
        raise exception 'Alert not found';
    end if;

    update public.tardiness_alerts
    set status = p_status,
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        resolution_notes = p_notes
    where id = p_alert_id
    returning * into v_alert;

    return v_alert;
end;
$$;


--
-- Name: rls_auto_enable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


--
-- Name: set_excused(uuid, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_excused(p_attendance_id uuid, p_is_excused boolean, p_reason text DEFAULT NULL::text) RETURNS public.attendance
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_record public.attendance%ROWTYPE;
BEGIN
    IF NOT public.has_role(
        ARRAY['admin', 'researcher']::public.user_role[]
    ) THEN
        RAISE EXCEPTION 'Not authorized to manage excuses';
    END IF;

    IF p_is_excused AND (
        p_reason IS NULL OR BTRIM(p_reason) = ''
    ) THEN
        RAISE EXCEPTION 'Excuse reason is required';
    END IF;

    SELECT *
    INTO v_record
    FROM public.attendance
    WHERE id = p_attendance_id
    FOR UPDATE;

    IF NOT FOUND OR v_record.voided_at IS NOT NULL THEN
        RAISE EXCEPTION 'Active attendance record not found';
    END IF;

    PERFORM set_config(
        'app.audit_reason',
        COALESCE(p_reason, 'Excuse status removed'),
        TRUE
    );

    UPDATE public.attendance
    SET is_excused = p_is_excused,
        excuse_reason = CASE
            WHEN p_is_excused THEN p_reason
            ELSE NULL
        END,
        excused_by = CASE
            WHEN p_is_excused THEN auth.uid()
            ELSE NULL
        END,
        excused_at = CASE
            WHEN p_is_excused THEN NOW()
            ELSE NULL
        END
    WHERE id = p_attendance_id
    RETURNING * INTO v_record;

    RETURN v_record;
END;
$$;


--
-- Name: void_arrival(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.void_arrival(p_attendance_id uuid, p_reason text) RETURNS public.attendance
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
    v_record public.attendance%rowtype;
    v_is_admin boolean;
begin
    if not public.has_role(
        array['admin', 'recorder', 'researcher']::public.user_role[]
    ) then
        raise exception 'Not authorized to void attendance';
    end if;

    if p_reason is null or btrim(p_reason) = '' then
        raise exception 'Void reason is required';
    end if;

    select *
    into v_record
    from public.attendance
    where id = p_attendance_id
    for update;

    if not found then
        raise exception 'Attendance record not found';
    end if;

    if v_record.voided_at is not null then
        raise exception 'Attendance record is already voided';
    end if;

    v_is_admin := public.is_admin();

    if not v_is_admin
       and (v_record.recorded_at at time zone 'Asia/Manila')::date
           <> (now() at time zone 'Asia/Manila')::date
    then
        raise exception 'Researchers may only void same-day attendance';
    end if;

    perform set_config(
        'app.audit_reason',
        p_reason,
        true
    );

    update public.attendance
    set voided_at = now(),
        voided_by = auth.uid(),
        void_reason = p_reason
    where id = p_attendance_id
    returning * into v_record;

    return v_record;
end;
$$;


--
-- Name: adviser_sections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.adviser_sections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    adviser_id uuid NOT NULL,
    section_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: alert_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.alert_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rule_name text NOT NULL,
    description text,
    late_threshold integer NOT NULL,
    period_school_days integer NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    rule_type text,
    trend_window_weeks integer,
    CONSTRAINT alert_rules_late_threshold_check CHECK ((late_threshold > 0)),
    CONSTRAINT alert_rules_period_school_days_check CHECK ((period_school_days > 0))
);


--
-- Name: alert_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.alert_settings (
    id boolean DEFAULT true NOT NULL,
    threshold_count integer DEFAULT 5 NOT NULL,
    trend_window_weeks integer DEFAULT 3 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT alert_settings_id_check CHECK (id),
    CONSTRAINT alert_settings_threshold_count_check CHECK ((threshold_count > 0)),
    CONSTRAINT alert_settings_trend_window_weeks_check CHECK ((trend_window_weeks >= 2))
);


--
-- Name: audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    action text NOT NULL,
    old_values jsonb,
    new_values jsonb,
    reason text,
    performed_by uuid,
    performed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: calendar_exceptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.calendar_exceptions (
    exception_date date NOT NULL,
    is_school_day boolean DEFAULT false NOT NULL,
    description text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    full_name text NOT NULL,
    role public.user_role DEFAULT 'student'::public.user_role NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    grade_level text NOT NULL,
    section_name text NOT NULL,
    school_year text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: student_enrollments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.student_enrollments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    student_id uuid NOT NULL,
    section_id uuid NOT NULL,
    start_date date NOT NULL,
    end_date date,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT valid_enrollment_dates CHECK (((end_date IS NULL) OR (end_date >= start_date)))
);


--
-- Name: students; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.students (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    school_id text NOT NULL,
    first_name text NOT NULL,
    middle_name text,
    last_name text NOT NULL,
    user_id uuid,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    grade_level text,
    section text
);


--
-- Name: system_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.system_settings (
    id smallint DEFAULT 1 NOT NULL,
    cutoff_time time without time zone DEFAULT '06:30:00'::time without time zone NOT NULL,
    timezone text DEFAULT 'Asia/Manila'::text NOT NULL,
    late_threshold_count integer DEFAULT 3 NOT NULL,
    threshold_school_days integer DEFAULT 7 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    trend_window_weeks integer DEFAULT 3 NOT NULL,
    CONSTRAINT system_settings_id_check CHECK ((id = 1)),
    CONSTRAINT system_settings_late_threshold_count_check CHECK ((late_threshold_count > 0)),
    CONSTRAINT system_settings_threshold_school_days_check CHECK ((threshold_school_days > 0)),
    CONSTRAINT system_settings_timezone_check CHECK ((timezone = 'Asia/Manila'::text)),
    CONSTRAINT system_settings_trend_window_check CHECK ((trend_window_weeks >= 2))
);


--
-- Name: v_daily_late_counts; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_daily_late_counts WITH (security_invoker='true') AS
 SELECT attendance_date,
    count(*) AS late_count,
    COALESCE(sum(minutes_late), (0)::bigint) AS total_minutes_late
   FROM public.attendance a
  WHERE ((voided_at IS NULL) AND (minutes_late > 0))
  GROUP BY attendance_date;


--
-- Name: v_student_tardiness; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_student_tardiness WITH (security_invoker='true') AS
 SELECT s.id AS student_id,
    s.school_id,
    s.first_name,
    s.last_name,
    cur.grade_level AS current_grade_level,
    cur.section_name AS current_section,
    count(a.id) FILTER (WHERE (a.minutes_late > 0)) AS late_count,
    count(a.id) FILTER (WHERE ((a.minutes_late > 0) AND (a.is_excused = false))) AS late_count_nonexcused,
    COALESCE(sum(a.minutes_late) FILTER (WHERE (a.minutes_late > 0)), (0)::bigint) AS total_minutes_late,
    COALESCE(sum(a.minutes_late) FILTER (WHERE ((a.minutes_late > 0) AND (a.is_excused = false))), (0)::bigint) AS total_minutes_nonexcused,
    COALESCE(round(avg(a.minutes_late) FILTER (WHERE (a.minutes_late > 0)), 1), (0)::numeric) AS avg_minutes_late,
    max(a.attendance_date) FILTER (WHERE (a.minutes_late > 0)) AS last_late_date
   FROM ((public.students s
     LEFT JOIN public.attendance a ON (((a.student_id = s.id) AND (a.voided_at IS NULL))))
     LEFT JOIN LATERAL ( SELECT sec.grade_level,
            sec.section_name
           FROM (public.student_enrollments e
             JOIN public.sections sec ON ((sec.id = e.section_id)))
          WHERE ((e.student_id = s.id) AND (e.is_active = true) AND (e.start_date <= ((now() AT TIME ZONE 'Asia/Manila'::text))::date) AND ((e.end_date IS NULL) OR (e.end_date >= ((now() AT TIME ZONE 'Asia/Manila'::text))::date)))
          ORDER BY e.start_date DESC
         LIMIT 1) cur ON (true))
  GROUP BY s.id, s.school_id, s.first_name, s.last_name, cur.grade_level, cur.section_name;


--
-- Name: v_flagged_students; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_flagged_students WITH (security_invoker='true') AS
 WITH params AS (
         SELECT s.late_threshold_count,
            s.trend_window_weeks,
            (date_trunc('week'::text, (((now() AT TIME ZONE 'Asia/Manila'::text))::date)::timestamp with time zone))::date AS current_week
           FROM public.system_settings s
          WHERE (s.id = 1)
        ), weeks AS (
         SELECT (p_1.current_week - (((p_1.trend_window_weeks - 1) - g.n) * 7)) AS week_start,
            g.n
           FROM (params p_1
             CROSS JOIN LATERAL generate_series(0, (p_1.trend_window_weeks - 1)) g(n))
        ), counts AS (
         SELECT a.student_id,
            (date_trunc('week'::text, (a.attendance_date)::timestamp with time zone))::date AS week_start,
            count(*) AS late_count
           FROM public.attendance a
          WHERE ((a.voided_at IS NULL) AND (a.minutes_late > 0) AND (a.is_excused = false))
          GROUP BY a.student_id, ((date_trunc('week'::text, (a.attendance_date)::timestamp with time zone))::date)
        ), student_weeks AS (
         SELECT s.id AS student_id,
            w.week_start,
            w.n,
            COALESCE(c.late_count, (0)::bigint) AS late_count
           FROM ((public.students s
             CROSS JOIN weeks w)
             LEFT JOIN counts c ON (((c.student_id = s.id) AND (c.week_start = w.week_start))))
        ), ranked AS (
         SELECT student_weeks.student_id,
            student_weeks.week_start,
            student_weeks.n,
            student_weeks.late_count,
            lag(student_weeks.late_count) OVER (PARTITION BY student_weeks.student_id ORDER BY student_weeks.n) AS prev_count
           FROM student_weeks
        ), trend AS (
         SELECT ranked.student_id,
            bool_and((ranked.late_count > ranked.prev_count)) AS increasing
           FROM ranked
          GROUP BY ranked.student_id
         HAVING (bool_and((ranked.late_count > ranked.prev_count)) AND (max(ranked.late_count) > 0))
        )
 SELECT t.student_id,
    t.school_id,
    t.first_name,
    t.last_name,
    t.current_grade_level AS grade_level,
    t.current_section AS section,
    t.late_count_nonexcused AS late_count,
    t.total_minutes_nonexcused AS total_minutes_late,
        CASE
            WHEN (t.late_count_nonexcused > 0) THEN round(((t.total_minutes_nonexcused)::numeric / (t.late_count_nonexcused)::numeric), 1)
            ELSE (0)::numeric
        END AS avg_minutes_late,
    t.last_late_date,
    (t.late_count_nonexcused >= p.late_threshold_count) AS threshold_reached,
    COALESCE(tr.increasing, false) AS increasing_trend,
        CASE
            WHEN ((t.late_count_nonexcused >= p.late_threshold_count) AND COALESCE(tr.increasing, false)) THEN 'threshold_and_trend'::text
            WHEN (t.late_count_nonexcused >= p.late_threshold_count) THEN 'threshold'::text
            ELSE 'trend'::text
        END AS alert_reason
   FROM ((public.v_student_tardiness t
     CROSS JOIN params p)
     LEFT JOIN trend tr ON ((tr.student_id = t.student_id)))
  WHERE ((t.late_count_nonexcused >= p.late_threshold_count) OR COALESCE(tr.increasing, false));


--
-- Name: v_dashboard_totals; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_dashboard_totals WITH (security_invoker='true') AS
 SELECT ( SELECT count(*) AS count
           FROM public.attendance a
          WHERE ((a.voided_at IS NULL) AND (a.minutes_late > 0))) AS total_late_records,
    ( SELECT count(*) AS count
           FROM public.students s
          WHERE s.is_active) AS students_monitored,
    ( SELECT COALESCE(sum(a.minutes_late), (0)::bigint) AS "coalesce"
           FROM public.attendance a
          WHERE ((a.voided_at IS NULL) AND (a.minutes_late > 0))) AS total_minutes_late,
    ( SELECT count(*) AS count
           FROM public.v_flagged_students) AS students_flagged;


--
-- Name: v_section_tardiness; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_section_tardiness WITH (security_invoker='true') AS
 SELECT COALESCE(sec.grade_level, 'Unassigned'::text) AS grade_level,
    COALESCE(sec.section_name, 'Unassigned'::text) AS section_name,
    sec.school_year,
    count(DISTINCT a.student_id) AS student_count,
    count(a.id) FILTER (WHERE (a.minutes_late > 0)) AS late_count,
    COALESCE(sum(a.minutes_late) FILTER (WHERE (a.minutes_late > 0)), (0)::bigint) AS total_minutes_late
   FROM (public.attendance a
     LEFT JOIN public.sections sec ON ((sec.id = a.section_id)))
  WHERE (a.voided_at IS NULL)
  GROUP BY sec.id, sec.grade_level, sec.section_name, sec.school_year;


--
-- Name: v_weekly_trends; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_weekly_trends WITH (security_invoker='true') AS
 SELECT a.student_id,
    s.school_id,
    s.first_name,
    s.last_name,
    a.section_id,
    sec.grade_level,
    sec.section_name,
    (date_trunc('week'::text, (a.attendance_date)::timestamp with time zone))::date AS week_start,
    count(*) AS late_count,
    COALESCE(sum(a.minutes_late), (0)::bigint) AS total_minutes_late
   FROM ((public.attendance a
     JOIN public.students s ON ((s.id = a.student_id)))
     LEFT JOIN public.sections sec ON ((sec.id = a.section_id)))
  WHERE ((a.voided_at IS NULL) AND (a.minutes_late > 0))
  GROUP BY a.student_id, s.school_id, s.first_name, s.last_name, a.section_id, sec.grade_level, sec.section_name, ((date_trunc('week'::text, (a.attendance_date)::timestamp with time zone))::date);


--
-- Name: adviser_sections adviser_sections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.adviser_sections
    ADD CONSTRAINT adviser_sections_pkey PRIMARY KEY (id);


--
-- Name: alert_rules alert_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_rules
    ADD CONSTRAINT alert_rules_pkey PRIMARY KEY (id);


--
-- Name: alert_settings alert_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_settings
    ADD CONSTRAINT alert_settings_pkey PRIMARY KEY (id);


--
-- Name: attendance attendance_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance
    ADD CONSTRAINT attendance_pkey PRIMARY KEY (id);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: calendar_exceptions calendar_exceptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_exceptions
    ADD CONSTRAINT calendar_exceptions_pkey PRIMARY KEY (exception_date);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: sections sections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sections
    ADD CONSTRAINT sections_pkey PRIMARY KEY (id);


--
-- Name: student_enrollments student_enrollments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_enrollments
    ADD CONSTRAINT student_enrollments_pkey PRIMARY KEY (id);


--
-- Name: students students_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.students
    ADD CONSTRAINT students_pkey PRIMARY KEY (id);


--
-- Name: students students_school_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.students
    ADD CONSTRAINT students_school_id_key UNIQUE (school_id);


--
-- Name: students students_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.students
    ADD CONSTRAINT students_user_id_key UNIQUE (user_id);


--
-- Name: system_settings system_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_settings
    ADD CONSTRAINT system_settings_pkey PRIMARY KEY (id);


--
-- Name: tardiness_alerts tardiness_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tardiness_alerts
    ADD CONSTRAINT tardiness_alerts_pkey PRIMARY KEY (id);


--
-- Name: adviser_sections unique_adviser_section; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.adviser_sections
    ADD CONSTRAINT unique_adviser_section UNIQUE (adviser_id, section_id);


--
-- Name: sections unique_section_per_school_year; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sections
    ADD CONSTRAINT unique_section_per_school_year UNIQUE (grade_level, section_name, school_year);


--
-- Name: tardiness_alerts unique_student_rule_period; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tardiness_alerts
    ADD CONSTRAINT unique_student_rule_period UNIQUE (student_id, rule_id, period_start, period_end);


--
-- Name: attendance_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX attendance_date_idx ON public.attendance USING btree (attendance_date);


--
-- Name: attendance_section_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX attendance_section_idx ON public.attendance USING btree (section_id);


--
-- Name: attendance_student_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX attendance_student_date_idx ON public.attendance USING btree (student_id, attendance_date);


--
-- Name: idx_adviser_sections_adviser; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_adviser_sections_adviser ON public.adviser_sections USING btree (adviser_id);


--
-- Name: idx_adviser_sections_section; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_adviser_sections_section ON public.adviser_sections USING btree (section_id);


--
-- Name: idx_alerts_section; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_alerts_section ON public.tardiness_alerts USING btree (section_id);


--
-- Name: idx_alerts_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_alerts_status ON public.tardiness_alerts USING btree (status);


--
-- Name: idx_alerts_student; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_alerts_student ON public.tardiness_alerts USING btree (student_id);


--
-- Name: idx_attendance_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_attendance_date ON public.attendance USING btree (attendance_date);


--
-- Name: idx_attendance_section_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_attendance_section_date ON public.attendance USING btree (section_id, attendance_date);


--
-- Name: idx_attendance_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_attendance_status ON public.attendance USING btree (status);


--
-- Name: idx_attendance_student; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_attendance_student ON public.attendance USING btree (student_id);


--
-- Name: idx_audit_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_entity ON public.audit_logs USING btree (entity_type, entity_id);


--
-- Name: idx_audit_performed_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_performed_at ON public.audit_logs USING btree (performed_at);


--
-- Name: idx_enrollments_section; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_enrollments_section ON public.student_enrollments USING btree (section_id);


--
-- Name: idx_students_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_students_name ON public.students USING btree (last_name, first_name);


--
-- Name: students_grade_section_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX students_grade_section_idx ON public.students USING btree (grade_level, section);


--
-- Name: unique_active_student_attendance; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX unique_active_student_attendance ON public.attendance USING btree (student_id, attendance_date) WHERE (voided_at IS NULL);


--
-- Name: unique_active_student_enrollment; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX unique_active_student_enrollment ON public.student_enrollments USING btree (student_id) WHERE (is_active = true);


--
-- Name: alert_rules alert_rules_evaluate_alerts; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER alert_rules_evaluate_alerts AFTER UPDATE ON public.alert_rules FOR EACH STATEMENT EXECUTE FUNCTION public._evaluate_alerts_statement();


--
-- Name: attendance attendance_audit_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER attendance_audit_trigger AFTER INSERT OR UPDATE ON public.attendance FOR EACH ROW EXECUTE FUNCTION public.log_attendance_change();


--
-- Name: attendance attendance_evaluate_alerts; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER attendance_evaluate_alerts AFTER INSERT OR DELETE OR UPDATE ON public.attendance FOR EACH STATEMENT EXECUTE FUNCTION public._evaluate_alerts_statement();


--
-- Name: attendance attendance_set_minutes_late; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER attendance_set_minutes_late BEFORE INSERT OR UPDATE OF recorded_at, attendance_date ON public.attendance FOR EACH ROW EXECUTE FUNCTION public.attendance_set_minutes_late();


--
-- Name: system_settings system_settings_evaluate_alerts; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER system_settings_evaluate_alerts AFTER UPDATE ON public.system_settings FOR EACH STATEMENT EXECUTE FUNCTION public._evaluate_alerts_statement();


--
-- Name: adviser_sections adviser_sections_adviser_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.adviser_sections
    ADD CONSTRAINT adviser_sections_adviser_id_fkey FOREIGN KEY (adviser_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: adviser_sections adviser_sections_section_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.adviser_sections
    ADD CONSTRAINT adviser_sections_section_id_fkey FOREIGN KEY (section_id) REFERENCES public.sections(id) ON DELETE RESTRICT;


--
-- Name: attendance attendance_enrollment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance
    ADD CONSTRAINT attendance_enrollment_id_fkey FOREIGN KEY (enrollment_id) REFERENCES public.student_enrollments(id) ON DELETE RESTRICT;


--
-- Name: attendance attendance_excused_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance
    ADD CONSTRAINT attendance_excused_by_fkey FOREIGN KEY (excused_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: attendance attendance_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance
    ADD CONSTRAINT attendance_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: attendance attendance_section_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance
    ADD CONSTRAINT attendance_section_id_fkey FOREIGN KEY (section_id) REFERENCES public.sections(id) ON DELETE RESTRICT;


--
-- Name: attendance attendance_student_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance
    ADD CONSTRAINT attendance_student_id_fkey FOREIGN KEY (student_id) REFERENCES public.students(id) ON DELETE RESTRICT;


--
-- Name: attendance attendance_voided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance
    ADD CONSTRAINT attendance_voided_by_fkey FOREIGN KEY (voided_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: audit_logs audit_logs_performed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_performed_by_fkey FOREIGN KEY (performed_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: student_enrollments student_enrollments_section_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_enrollments
    ADD CONSTRAINT student_enrollments_section_id_fkey FOREIGN KEY (section_id) REFERENCES public.sections(id) ON DELETE RESTRICT;


--
-- Name: student_enrollments student_enrollments_student_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_enrollments
    ADD CONSTRAINT student_enrollments_student_id_fkey FOREIGN KEY (student_id) REFERENCES public.students(id) ON DELETE RESTRICT;


--
-- Name: students students_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.students
    ADD CONSTRAINT students_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: system_settings system_settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_settings
    ADD CONSTRAINT system_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: tardiness_alerts tardiness_alerts_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tardiness_alerts
    ADD CONSTRAINT tardiness_alerts_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: tardiness_alerts tardiness_alerts_rule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tardiness_alerts
    ADD CONSTRAINT tardiness_alerts_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES public.alert_rules(id) ON DELETE RESTRICT;


--
-- Name: tardiness_alerts tardiness_alerts_section_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tardiness_alerts
    ADD CONSTRAINT tardiness_alerts_section_id_fkey FOREIGN KEY (section_id) REFERENCES public.sections(id) ON DELETE RESTRICT;


--
-- Name: tardiness_alerts tardiness_alerts_student_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tardiness_alerts
    ADD CONSTRAINT tardiness_alerts_student_id_fkey FOREIGN KEY (student_id) REFERENCES public.students(id) ON DELETE RESTRICT;


--
-- Name: adviser_sections Admins manage adviser assignments; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins manage adviser assignments" ON public.adviser_sections TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());


--
-- Name: alert_rules Admins manage alert rules; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins manage alert rules" ON public.alert_rules TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());


--
-- Name: tardiness_alerts Admins manage alerts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins manage alerts" ON public.tardiness_alerts TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());


--
-- Name: calendar_exceptions Admins manage calendar; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins manage calendar" ON public.calendar_exceptions TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());


--
-- Name: student_enrollments Admins manage enrollments; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins manage enrollments" ON public.student_enrollments TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());


--
-- Name: profiles Admins manage profiles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins manage profiles" ON public.profiles TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());


--
-- Name: sections Admins manage sections; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins manage sections" ON public.sections TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());


--
-- Name: system_settings Admins manage settings; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins manage settings" ON public.system_settings TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());


--
-- Name: students Admins manage students; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins manage students" ON public.students TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());


--
-- Name: system_settings Admins update settings; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins update settings" ON public.system_settings FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());


--
-- Name: audit_logs Admins view audit logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins view audit logs" ON public.audit_logs FOR SELECT TO authenticated USING (public.is_admin());


--
-- Name: tardiness_alerts Advisers review assigned section alerts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Advisers review assigned section alerts" ON public.tardiness_alerts FOR UPDATE TO authenticated USING (public.is_adviser_of_section(section_id)) WITH CHECK ((public.is_adviser_of_section(section_id) AND (reviewed_by = ( SELECT auth.uid() AS uid))));


--
-- Name: adviser_sections Advisers view own assignments; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Advisers view own assignments" ON public.adviser_sections FOR SELECT TO authenticated USING (((adviser_id = ( SELECT auth.uid() AS uid)) OR public.is_admin()));


--
-- Name: alert_rules Authenticated users view alert rules; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authenticated users view alert rules" ON public.alert_rules FOR SELECT TO authenticated USING (true);


--
-- Name: calendar_exceptions Authenticated users view calendar; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authenticated users view calendar" ON public.calendar_exceptions FOR SELECT TO authenticated USING (true);


--
-- Name: sections Authenticated users view sections; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authenticated users view sections" ON public.sections FOR SELECT TO authenticated USING ((public.is_admin() OR public.has_role(ARRAY['researcher'::public.user_role])));


--
-- Name: system_settings Authenticated users view settings; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authenticated users view settings" ON public.system_settings FOR SELECT TO authenticated USING (true);


--
-- Name: tardiness_alerts Authorized users view alerts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized users view alerts" ON public.tardiness_alerts FOR SELECT TO authenticated USING ((public.is_admin() OR public.owns_student(student_id) OR public.is_adviser_of_section(section_id)));


--
-- Name: attendance Authorized users view attendance; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized users view attendance" ON public.attendance FOR SELECT TO authenticated USING ((public.is_admin() OR public.has_role(ARRAY['researcher'::public.user_role])));


--
-- Name: student_enrollments Authorized users view enrollments; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized users view enrollments" ON public.student_enrollments FOR SELECT TO authenticated USING ((public.is_admin() OR public.has_role(ARRAY['researcher'::public.user_role])));


--
-- Name: students Authorized users view students; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized users view students" ON public.students FOR SELECT TO authenticated USING ((public.is_admin() OR public.has_role(ARRAY['researcher'::public.user_role])));


--
-- Name: student_enrollments Researchers manage enrollments; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Researchers manage enrollments" ON public.student_enrollments TO authenticated USING (public.has_role(ARRAY['researcher'::public.user_role])) WITH CHECK (public.has_role(ARRAY['researcher'::public.user_role]));


--
-- Name: sections Researchers manage sections; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Researchers manage sections" ON public.sections TO authenticated USING (public.has_role(ARRAY['researcher'::public.user_role])) WITH CHECK (public.has_role(ARRAY['researcher'::public.user_role]));


--
-- Name: students Researchers manage students; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Researchers manage students" ON public.students TO authenticated USING (public.has_role(ARRAY['researcher'::public.user_role])) WITH CHECK (public.has_role(ARRAY['researcher'::public.user_role]));


--
-- Name: alert_rules Researchers view alert rules; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Researchers view alert rules" ON public.alert_rules FOR SELECT TO authenticated USING ((public.is_admin() OR public.has_role(ARRAY['researcher'::public.user_role])));


--
-- Name: tardiness_alerts Researchers view alerts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Researchers view alerts" ON public.tardiness_alerts FOR SELECT TO authenticated USING ((public.is_admin() OR public.has_role(ARRAY['researcher'::public.user_role])));


--
-- Name: system_settings Researchers view settings; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Researchers view settings" ON public.system_settings FOR SELECT TO authenticated USING ((public.is_admin() OR public.has_role(ARRAY['researcher'::public.user_role])));


--
-- Name: profiles Users view own profile or admin views all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users view own profile or admin views all" ON public.profiles FOR SELECT TO authenticated USING (((id = ( SELECT auth.uid() AS uid)) OR public.is_admin()));


--
-- Name: adviser_sections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.adviser_sections ENABLE ROW LEVEL SECURITY;

--
-- Name: alert_rules; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.alert_rules ENABLE ROW LEVEL SECURITY;

--
-- Name: alert_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.alert_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: alert_settings alert_settings_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY alert_settings_insert ON public.alert_settings FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = auth.uid()) AND (p.role = 'admin'::public.user_role)))));


--
-- Name: alert_settings alert_settings_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY alert_settings_select ON public.alert_settings FOR SELECT TO authenticated USING (true);


--
-- Name: alert_settings alert_settings_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY alert_settings_update ON public.alert_settings FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = auth.uid()) AND (p.role = 'admin'::public.user_role))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = auth.uid()) AND (p.role = 'admin'::public.user_role)))));


--
-- Name: attendance; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.attendance ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: calendar_exceptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.calendar_exceptions ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: sections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sections ENABLE ROW LEVEL SECURITY;

--
-- Name: student_enrollments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.student_enrollments ENABLE ROW LEVEL SECURITY;

--
-- Name: students; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;

--
-- Name: system_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: tardiness_alerts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tardiness_alerts ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--

\unrestrict yCScYbjXKwk15frr7DTltUGgGBn3cqFru9fpsnhoE5wgem59KWJ1ewdFbB5Conb

