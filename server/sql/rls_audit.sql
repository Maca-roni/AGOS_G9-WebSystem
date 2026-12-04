-- REVIEW BEFORE RUNNING: this file is read-only except for the fully commented policy and trigger proposals below.
-- REVIEW BEFORE RUNNING: run only the SELECT audit query first; verify the schema, grants, helper functions, and app behavior.

-- REVIEW BEFORE RUNNING: read-only audit of public tables queried by the client and the report-media storage table.
WITH client_tables (schema_name, table_name) AS (
    VALUES
        ('public', 'profiles'),
        ('public', 'alerts'),
        ('public', 'announcements'),
        ('public', 'alert_targets'),
        ('public', 'announcement_targets'),
        ('public', 'provinces'),
        ('public', 'cities_municipalities'),
        ('public', 'barangays'),
        ('public', 'audit_events'),
        ('public', 'evacuation_centers'),
        ('public', 'hotlines'),
        ('public', 'contact_messages'),
        ('public', 'flood_reports'),
        ('public', 'reports'),
        ('public', 'report_media'),
        ('public', 'report_reviews'),
        ('public', 'transport_routes'),
        ('public', 'push_subscriptions'),
        ('storage', 'objects')
)
SELECT
    requested.schema_name,
    requested.table_name,
    (relation.oid IS NOT NULL) AS table_exists,
    COALESCE(relation.relrowsecurity, false) AS rls_enabled,
    COALESCE(policy_list.policies, '[]'::jsonb) AS policies
FROM client_tables AS requested
LEFT JOIN pg_namespace AS namespace
    ON namespace.nspname = requested.schema_name
LEFT JOIN pg_class AS relation
    ON relation.relnamespace = namespace.oid
    AND relation.relname = requested.table_name
    AND relation.relkind IN ('r', 'p')
LEFT JOIN LATERAL (
    SELECT jsonb_agg(
        jsonb_build_object(
            'name', policy.policyname,
            'command', policy.cmd,
            'roles', policy.roles,
            'using', policy.qual,
            'with_check', policy.with_check
        )
        ORDER BY policy.policyname
    ) AS policies
    FROM pg_policies AS policy
    WHERE policy.schemaname = requested.schema_name
      AND policy.tablename = requested.table_name
) AS policy_list ON true
ORDER BY requested.schema_name, requested.table_name;

-- REVIEW BEFORE RUNNING: proposals below are commented out; validate exact enum values, columns, foreign keys, grants,
-- REVIEW BEFORE RUNNING: admin-role helper semantics, anonymous access requirements, and existing policies first.
-- REVIEW BEFORE RUNNING: the examples assume public.is_resource_directory_admin() is installed and safe to call.

-- REVIEW BEFORE RUNNING: public communication reads; admins retain access to drafts and may manage rows.
-- create policy "Public can read active alerts"
--     on public.alerts for select to anon, authenticated using (status = 'active');
-- create policy "Admins can manage alerts"
--     on public.alerts for all to authenticated
--     using (public.is_resource_directory_admin())
--     with check (public.is_resource_directory_admin());
-- create policy "Public can read published announcements"
--     on public.announcements for select to anon, authenticated using (status = 'published');
-- create policy "Admins can manage announcements"
--     on public.announcements for all to authenticated
--     using (public.is_resource_directory_admin())
--     with check (public.is_resource_directory_admin());
-- create policy "Admins can read alert targets"
--     on public.alert_targets for select to authenticated
--     using (public.is_resource_directory_admin());
-- create policy "Admins can manage alert targets"
--     on public.alert_targets for all to authenticated
--     using (public.is_resource_directory_admin())
--     with check (public.is_resource_directory_admin());
-- create policy "Admins can read announcement targets"
--     on public.announcement_targets for select to authenticated
--     using (public.is_resource_directory_admin());
-- create policy "Admins can manage announcement targets"
--     on public.announcement_targets for all to authenticated
--     using (public.is_resource_directory_admin())
--     with check (public.is_resource_directory_admin());

-- REVIEW BEFORE RUNNING: location tables are read by public forms and administrative communication editors.
-- create policy "Public can read provinces"
--     on public.provinces for select to anon, authenticated using (true);
-- create policy "Public can read cities and municipalities"
--     on public.cities_municipalities for select to anon, authenticated using (true);
-- create policy "Public can read barangays"
--     on public.barangays for select to anon, authenticated using (true);

-- REVIEW BEFORE RUNNING: active flood reports are displayed publicly; only administrators currently create or resolve them.
-- create policy "Public can read active flood reports"
--     on public.flood_reports for select to anon, authenticated
--     using (resolved = false and expires_at > now());
-- create policy "Admins can manage flood reports"
--     on public.flood_reports for all to authenticated
--     using (public.is_resource_directory_admin())
--     with check (public.is_resource_directory_admin());

-- REVIEW BEFORE RUNNING: reporters can create and read their own pending reports and withdraw those reports;
-- REVIEW BEFORE RUNNING: administrators can review all reports through the existing review workflow.
-- create policy "Reporters can read their own reports"
--     on public.reports for select to authenticated using (reporter_id = auth.uid());
-- create policy "Admins can read all reports"
--     on public.reports for select to authenticated
--     using (public.is_resource_directory_admin());
-- create policy "Authenticated users can submit their own pending reports"
--     on public.reports for insert to authenticated
--     with check (reporter_id = auth.uid() and status = 'pending');
-- create policy "Reporters can withdraw pending reports"
--     on public.reports for update to authenticated
--     using (reporter_id = auth.uid() and status = 'pending')
--     with check (reporter_id = auth.uid() and status = 'withdrawn');
-- create policy "Admins can manage reports"
--     on public.reports for all to authenticated
--     using (public.is_resource_directory_admin())
--     with check (public.is_resource_directory_admin());
-- create policy "Admins can read report media metadata"
--     on public.report_media for select to authenticated
--     using (public.is_resource_directory_admin());
-- create policy "Reporters can attach media to their own reports"
--     on public.report_media for insert to authenticated
--     with check (exists (
--         select 1 from public.reports AS report
--         where report.id = report_media.report_id
--           and report.reporter_id = auth.uid()
--     ));
-- create policy "Admins can manage report media metadata"
--     on public.report_media for all to authenticated
--     using (public.is_resource_directory_admin())
--     with check (public.is_resource_directory_admin());
-- create policy "Admins can read report reviews"
--     on public.report_reviews for select to authenticated
--     using (public.is_resource_directory_admin());

-- REVIEW BEFORE RUNNING: storage object proposals match the client folder layout {user_id}/{report_id}/{random_name}.
-- REVIEW BEFORE RUNNING: replace report-media with the configured VITE_REPORT_MEDIA_BUCKET if that differs.
-- create policy "Reporters can upload their own report photos"
--     on storage.objects for insert to authenticated
--     with check (
--         bucket_id = 'report-media'
--         and (storage.foldername(name))[1] = auth.uid()::text
--     );
-- create policy "Admins and owners can read report photos"
--     on storage.objects for select to authenticated
--     using (
--         bucket_id = 'report-media'
--         and (
--             public.is_resource_directory_admin()
--             or (storage.foldername(name))[1] = auth.uid()::text
--         )
--     );
-- create policy "Reporters can remove their own report photos"
--     on storage.objects for delete to authenticated
--     using (
--         bucket_id = 'report-media'
--         and (storage.foldername(name))[1] = auth.uid()::text
--     );

-- REVIEW BEFORE RUNNING: route reads are public; route creation, updates, and archival are administrator-only.
-- create policy "Public can read active transport routes"
--     on public.transport_routes for select to anon, authenticated using (active = true);
-- create policy "Admins can manage transport routes"
--     on public.transport_routes for all to authenticated
--     using (public.is_resource_directory_admin())
--     with check (public.is_resource_directory_admin());

-- REVIEW BEFORE RUNNING: profiles are read by their owner and by administrators; clients may update only their own row.
-- create policy "Users and admins can read profiles"
--     on public.profiles for select to authenticated
--     using (id = auth.uid() or public.is_resource_directory_admin());
-- create policy "Users can create their own profile"
--     on public.profiles for insert to authenticated
--     with check (id = auth.uid());
-- create policy "Users and admins can update profiles"
--     on public.profiles for update to authenticated
--     using (id = auth.uid() or public.is_resource_directory_admin())
--     with check (id = auth.uid() or public.is_resource_directory_admin());

-- REVIEW BEFORE RUNNING: administrative audit data should be writable/readable only by administrators.
-- create policy "Admins can read audit events"
--     on public.audit_events for select to authenticated
--     using (public.is_resource_directory_admin());
-- create policy "Admins can create audit events"
--     on public.audit_events for insert to authenticated
--     with check (public.is_resource_directory_admin() and actor_id = auth.uid());

-- REVIEW BEFORE RUNNING: trigger proposal blocks role changes through signed-in client requests; privileged server-side
-- REVIEW BEFORE RUNNING: operations with auth.uid() = null remain available for controlled administrative tooling.
-- create or replace function public.prevent_client_profile_role_change()
-- returns trigger
-- language plpgsql
-- set search_path = public
-- as $$
-- begin
--     if auth.uid() is not null and new.role is distinct from old.role then
--         raise exception 'Profile roles cannot be changed by signed-in clients';
--     end if;
--     return new;
-- end;
-- $$;
-- drop trigger if exists prevent_client_profile_role_change on public.profiles;
-- create trigger prevent_client_profile_role_change
--     before update of role on public.profiles
--     for each row execute function public.prevent_client_profile_role_change();
