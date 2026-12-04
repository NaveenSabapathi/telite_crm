-- Additive migration; all previous migrations remain frozen.
CREATE TABLE app.hierarchy_levels (tenant_id uuid NOT NULL REFERENCES control.tenants(id),
id uuid NOT NULL DEFAULT gen_random_uuid(),
created_at timestamptz NOT NULL DEFAULT now(),
updated_at timestamptz NOT NULL DEFAULT now(),
version integer NOT NULL DEFAULT 1 CHECK(version>0),
PRIMARY KEY(tenant_id,id),
level_rank smallint NOT NULL CHECK(level_rank BETWEEN 1 AND 5), name text NOT NULL CHECK(length(name) BETWEEN 1 AND 120), UNIQUE(tenant_id,level_rank));
ALTER TABLE app.hierarchy_levels ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.hierarchy_levels FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON app.hierarchy_levels USING(tenant_id=app.current_tenant()) WITH CHECK(tenant_id=app.current_tenant());
CREATE TRIGGER protect_row BEFORE UPDATE ON app.hierarchy_levels FOR EACH ROW EXECUTE FUNCTION app.protect_row();
CREATE TABLE app.departments (tenant_id uuid NOT NULL REFERENCES control.tenants(id),
id uuid NOT NULL DEFAULT gen_random_uuid(),
created_at timestamptz NOT NULL DEFAULT now(),
updated_at timestamptz NOT NULL DEFAULT now(),
version integer NOT NULL DEFAULT 1 CHECK(version>0),
PRIMARY KEY(tenant_id,id),
name text NOT NULL CHECK(length(name) BETWEEN 1 AND 120), UNIQUE(tenant_id,name));
ALTER TABLE app.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.departments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON app.departments USING(tenant_id=app.current_tenant()) WITH CHECK(tenant_id=app.current_tenant());
CREATE TRIGGER protect_row BEFORE UPDATE ON app.departments FOR EACH ROW EXECUTE FUNCTION app.protect_row();
CREATE TABLE app.enterprise_settings (tenant_id uuid NOT NULL REFERENCES control.tenants(id),
id uuid NOT NULL DEFAULT gen_random_uuid(),
created_at timestamptz NOT NULL DEFAULT now(),
updated_at timestamptz NOT NULL DEFAULT now(),
version integer NOT NULL DEFAULT 1 CHECK(version>0),
PRIMARY KEY(tenant_id,id),
industry text NOT NULL DEFAULT 'hardware_service' CHECK(industry IN ('hardware_service','textiles','hardware_manufacturing','construction','healthcare')),
labels jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(labels)='object'),
modules jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(modules)='object'),
custom_fields jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(custom_fields)='object'),
help_content jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(help_content)='array'),
overduty_approval_window_days integer NOT NULL DEFAULT 3 CHECK(overduty_approval_window_days BETWEEN 1 AND 15),
pre_shift_minutes integer NOT NULL DEFAULT 15 CHECK(pre_shift_minutes BETWEEN 1 AND 120),
notify_supervisor boolean NOT NULL DEFAULT true,
whatsapp_phone_number_id text NOT NULL DEFAULT '', whatsapp_token_ciphertext text,
recipient_admin_phones jsonb NOT NULL DEFAULT '[]', daily_report_time time NOT NULL DEFAULT '18:30',
whatsapp_enabled boolean NOT NULL DEFAULT false,
whatsapp_template_name text NOT NULL DEFAULT 'telite_daily_attendance', whatsapp_template_language text NOT NULL DEFAULT 'en',
UNIQUE(tenant_id));
ALTER TABLE app.enterprise_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.enterprise_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON app.enterprise_settings USING(tenant_id=app.current_tenant()) WITH CHECK(tenant_id=app.current_tenant());
CREATE TRIGGER protect_row BEFORE UPDATE ON app.enterprise_settings FOR EACH ROW EXECUTE FUNCTION app.protect_row();
CREATE TABLE app.rosters (tenant_id uuid NOT NULL REFERENCES control.tenants(id),
id uuid NOT NULL DEFAULT gen_random_uuid(),
created_at timestamptz NOT NULL DEFAULT now(),
updated_at timestamptz NOT NULL DEFAULT now(),
version integer NOT NULL DEFAULT 1 CHECK(version>0),
PRIMARY KEY(tenant_id,id),
active boolean NOT NULL DEFAULT true, user_id uuid NOT NULL, starts_on date NOT NULL, ends_on date NOT NULL,
cycle_days integer NOT NULL CHECK(cycle_days BETWEEN 1 AND 366),
shift_ids uuid[] NOT NULL, CHECK(ends_on>=starts_on), CHECK(cardinality(shift_ids)=cycle_days),
FOREIGN KEY(tenant_id,user_id) REFERENCES app.users(tenant_id,id));
ALTER TABLE app.rosters ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.rosters FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON app.rosters USING(tenant_id=app.current_tenant()) WITH CHECK(tenant_id=app.current_tenant());
CREATE TRIGGER protect_row BEFORE UPDATE ON app.rosters FOR EACH ROW EXECUTE FUNCTION app.protect_row();
CREATE TABLE app.expenses (tenant_id uuid NOT NULL REFERENCES control.tenants(id),
id uuid NOT NULL DEFAULT gen_random_uuid(),
created_at timestamptz NOT NULL DEFAULT now(),
updated_at timestamptz NOT NULL DEFAULT now(),
version integer NOT NULL DEFAULT 1 CHECK(version>0),
PRIMARY KEY(tenant_id,id),
user_id uuid NOT NULL, supervisor_id uuid, category text NOT NULL, amount numeric(14,2) NOT NULL CHECK(amount>0),
currency char(3) NOT NULL, expense_date date NOT NULL, ticket_id uuid, lead_id uuid, site_id uuid, notes text NOT NULL,
receipt_media_id uuid, status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','PARTIAL','REJECTED')),
approved_amount numeric(14,2) CHECK(approved_amount>=0 AND approved_amount<=amount), reviewed_by uuid, reviewed_at timestamptz, decision_reason text,
FOREIGN KEY(tenant_id,user_id) REFERENCES app.users(tenant_id,id),
FOREIGN KEY(tenant_id,supervisor_id) REFERENCES app.users(tenant_id,id),
FOREIGN KEY(tenant_id,reviewed_by) REFERENCES app.users(tenant_id,id),
FOREIGN KEY(tenant_id,ticket_id) REFERENCES app.tickets(tenant_id,id),
FOREIGN KEY(tenant_id,lead_id) REFERENCES app.leads(tenant_id,id),
FOREIGN KEY(tenant_id,site_id) REFERENCES app.sites(tenant_id,id),
FOREIGN KEY(tenant_id,receipt_media_id) REFERENCES app.media(tenant_id,id));
ALTER TABLE app.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.expenses FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON app.expenses USING(tenant_id=app.current_tenant()) WITH CHECK(tenant_id=app.current_tenant());
CREATE TRIGGER protect_row BEFORE UPDATE ON app.expenses FOR EACH ROW EXECUTE FUNCTION app.protect_row();
CREATE TABLE app.overduty_requests (tenant_id uuid NOT NULL REFERENCES control.tenants(id),
id uuid NOT NULL DEFAULT gen_random_uuid(),
created_at timestamptz NOT NULL DEFAULT now(),
updated_at timestamptz NOT NULL DEFAULT now(),
version integer NOT NULL DEFAULT 1 CHECK(version>0),
PRIMARY KEY(tenant_id,id),
user_id uuid NOT NULL, supervisor_id uuid, duty_date date NOT NULL,
starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, reason text NOT NULL,
ticket_id uuid, site_id uuid, status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','REJECTED','EXPIRED')),
reviewed_by uuid, reviewed_at timestamptz, decision_reason text, CHECK(ends_at>starts_at AND ends_at<=starts_at+interval '24 hours'),
FOREIGN KEY(tenant_id,user_id) REFERENCES app.users(tenant_id,id),
FOREIGN KEY(tenant_id,supervisor_id) REFERENCES app.users(tenant_id,id),
FOREIGN KEY(tenant_id,reviewed_by) REFERENCES app.users(tenant_id,id),
FOREIGN KEY(tenant_id,ticket_id) REFERENCES app.tickets(tenant_id,id),
FOREIGN KEY(tenant_id,site_id) REFERENCES app.sites(tenant_id,id));
ALTER TABLE app.overduty_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.overduty_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON app.overduty_requests USING(tenant_id=app.current_tenant()) WITH CHECK(tenant_id=app.current_tenant());
CREATE TRIGGER protect_row BEFORE UPDATE ON app.overduty_requests FOR EACH ROW EXECUTE FUNCTION app.protect_row();
CREATE TABLE app.support_issues (tenant_id uuid NOT NULL REFERENCES control.tenants(id),
id uuid NOT NULL DEFAULT gen_random_uuid(),
created_at timestamptz NOT NULL DEFAULT now(),
updated_at timestamptz NOT NULL DEFAULT now(),
version integer NOT NULL DEFAULT 1 CHECK(version>0),
PRIMARY KEY(tenant_id,id),
user_id uuid NOT NULL, category text NOT NULL CHECK(category IN ('BUG','UI','GPS_CAMERA','FEATURE')),
description text NOT NULL, diagnostics jsonb NOT NULL, screenshot_media_id uuid, contact_number text,
FOREIGN KEY(tenant_id,user_id) REFERENCES app.users(tenant_id,id),
FOREIGN KEY(tenant_id,screenshot_media_id) REFERENCES app.media(tenant_id,id));
ALTER TABLE app.support_issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.support_issues FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON app.support_issues USING(tenant_id=app.current_tenant()) WITH CHECK(tenant_id=app.current_tenant());
CREATE TRIGGER protect_row BEFORE UPDATE ON app.support_issues FOR EACH ROW EXECUTE FUNCTION app.protect_row();
CREATE TABLE app.enterprise_jobs (tenant_id uuid NOT NULL REFERENCES control.tenants(id),
id uuid NOT NULL DEFAULT gen_random_uuid(),
created_at timestamptz NOT NULL DEFAULT now(),
updated_at timestamptz NOT NULL DEFAULT now(),
version integer NOT NULL DEFAULT 1 CHECK(version>0),
PRIMARY KEY(tenant_id,id),
kind text NOT NULL CHECK(kind IN ('SUPPORT_EMAIL','WHATSAPP_REPORT','PUSH_NOTIFICATION')), dedupe_key text NOT NULL,
payload jsonb NOT NULL, attempts integer NOT NULL DEFAULT 0, available_at timestamptz NOT NULL DEFAULT now(),
delivered_at timestamptz, last_error_code text, UNIQUE(tenant_id,dedupe_key));
ALTER TABLE app.enterprise_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.enterprise_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON app.enterprise_jobs USING(tenant_id=app.current_tenant()) WITH CHECK(tenant_id=app.current_tenant());
CREATE TRIGGER protect_row BEFORE UPDATE ON app.enterprise_jobs FOR EACH ROW EXECUTE FUNCTION app.protect_row();
CREATE TABLE app.event_logs (tenant_id uuid NOT NULL REFERENCES control.tenants(id),
id uuid NOT NULL DEFAULT gen_random_uuid(),
created_at timestamptz NOT NULL DEFAULT now(),
updated_at timestamptz NOT NULL DEFAULT now(),
version integer NOT NULL DEFAULT 1 CHECK(version>0),
PRIMARY KEY(tenant_id,id),
actor_id uuid, action text NOT NULL, entity_type text NOT NULL, entity_id uuid,
occurred_at timestamptz NOT NULL DEFAULT now(), ip_address text, device_metadata jsonb NOT NULL DEFAULT '{}', details jsonb NOT NULL DEFAULT '{}',
FOREIGN KEY(tenant_id,actor_id) REFERENCES app.users(tenant_id,id));
ALTER TABLE app.event_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.event_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON app.event_logs USING(tenant_id=app.current_tenant()) WITH CHECK(tenant_id=app.current_tenant());

ALTER TABLE app.users ADD COLUMN hierarchy_level_id uuid;
ALTER TABLE app.users ADD COLUMN reporting_supervisor_id uuid;
ALTER TABLE app.users ADD COLUMN department_id uuid;
ALTER TABLE app.users ADD COLUMN require_attendance_photo boolean NOT NULL DEFAULT false;
ALTER TABLE app.users ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(metadata)='object');
ALTER TABLE app.users ADD FOREIGN KEY(tenant_id,hierarchy_level_id) REFERENCES app.hierarchy_levels(tenant_id,id);
ALTER TABLE app.users ADD FOREIGN KEY(tenant_id,reporting_supervisor_id) REFERENCES app.users(tenant_id,id);
ALTER TABLE app.users ADD FOREIGN KEY(tenant_id,department_id) REFERENCES app.departments(tenant_id,id);
ALTER TABLE app.users ADD CHECK(reporting_supervisor_id IS DISTINCT FROM id);
ALTER TABLE app.attendance ADD COLUMN out_selfie_media_id uuid;
ALTER TABLE app.attendance ADD FOREIGN KEY(tenant_id,out_selfie_media_id) REFERENCES app.media(tenant_id,id);
ALTER TABLE app.leave_requests ADD COLUMN supervisor_id uuid;
ALTER TABLE app.leave_requests ADD FOREIGN KEY(tenant_id,supervisor_id) REFERENCES app.users(tenant_id,id);
ALTER TABLE app.media ADD COLUMN captured_at timestamptz;
ALTER TABLE app.branches ADD CHECK(radius_m BETWEEN 50 AND 2000) NOT VALID;
ALTER TABLE app.tickets ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(metadata)='object');
ALTER TABLE app.leads ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(metadata)='object');
ALTER TABLE app.customers ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(metadata)='object');
ALTER TABLE app.sites ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(metadata)='object');
ALTER TABLE app.assets ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(metadata)='object');

CREATE FUNCTION app.seed_enterprise() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO app.hierarchy_levels(tenant_id,level_rank,name) SELECT NEW.id,n,label FROM
 (VALUES(1,'Executive / Management'),(2,'Department Head / Operations Manager'),(3,'Supervisor / Team Lead'),(4,'Senior Staff / Senior Engineer'),(5,'Field Executive / Technician / Staff')) v(n,label);
 INSERT INTO app.enterprise_settings(tenant_id) VALUES(NEW.id);
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION app.seed_enterprise() FROM PUBLIC;
CREATE TRIGGER seed_enterprise AFTER INSERT ON control.tenants FOR EACH ROW EXECUTE FUNCTION app.seed_enterprise();
-- Owner migration backfills before enabling graph validation; no runtime role bypass.
INSERT INTO app.hierarchy_levels(tenant_id,level_rank,name) SELECT t.id,n,label FROM control.tenants t CROSS JOIN
 (VALUES(1,'Executive / Management'),(2,'Department Head / Operations Manager'),(3,'Supervisor / Team Lead'),(4,'Senior Staff / Senior Engineer'),(5,'Field Executive / Technician / Staff')) v(n,label);
INSERT INTO app.enterprise_settings(tenant_id) SELECT id FROM control.tenants;
UPDATE app.users u SET hierarchy_level_id=l.id FROM app.hierarchy_levels l
 WHERE l.tenant_id=u.tenant_id AND l.level_rank=CASE WHEN u.role='COMPANY_ADMIN' THEN 1 ELSE 5 END;
CREATE FUNCTION app.validate_reporting_chain() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE parent_rank integer; own_rank integer;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text||':hierarchy',0));
 IF NEW.hierarchy_level_id IS NULL THEN
 SELECT id INTO NEW.hierarchy_level_id FROM app.hierarchy_levels WHERE tenant_id=NEW.tenant_id
 AND level_rank=CASE WHEN NEW.role='COMPANY_ADMIN' THEN 1 ELSE 5 END;
 END IF;
 SELECT level_rank INTO own_rank FROM app.hierarchy_levels WHERE tenant_id=NEW.tenant_id AND id=NEW.hierarchy_level_id;
 IF TG_OP='UPDATE' AND OLD.active AND OLD.role='COMPANY_ADMIN'
 AND (SELECT level_rank FROM app.hierarchy_levels WHERE tenant_id=OLD.tenant_id AND id=OLD.hierarchy_level_id)=1
 AND (NOT NEW.active OR NEW.role<>'COMPANY_ADMIN' OR own_rank<>1)
 AND NOT EXISTS(SELECT 1 FROM app.users u JOIN app.hierarchy_levels l ON l.tenant_id=u.tenant_id AND l.id=u.hierarchy_level_id
 WHERE u.tenant_id=NEW.tenant_id AND u.id<>NEW.id AND u.active AND u.role='COMPANY_ADMIN' AND l.level_rank=1)
 THEN RAISE EXCEPTION 'last level one admin protected' USING ERRCODE='23514'; END IF;
 IF own_rank=1 AND NEW.role<>'COMPANY_ADMIN' THEN RAISE EXCEPTION 'level one requires company admin' USING ERRCODE='23514'; END IF;
 IF NEW.reporting_supervisor_id IS NOT NULL THEN
 SELECT l.level_rank INTO parent_rank FROM app.users u JOIN app.hierarchy_levels l ON l.tenant_id=u.tenant_id AND l.id=u.hierarchy_level_id
 WHERE u.tenant_id=NEW.tenant_id AND u.id=NEW.reporting_supervisor_id AND u.active;
 IF parent_rank IS NULL OR parent_rank>=own_rank THEN RAISE EXCEPTION 'invalid supervisor rank' USING ERRCODE='23514'; END IF;
 IF EXISTS(WITH RECURSIVE chain AS (
 SELECT id,reporting_supervisor_id,ARRAY[id] AS path FROM app.users WHERE tenant_id=NEW.tenant_id AND id=NEW.reporting_supervisor_id
 UNION ALL SELECT u.id,u.reporting_supervisor_id,c.path||u.id FROM app.users u JOIN chain c ON u.id=c.reporting_supervisor_id
 WHERE u.tenant_id=NEW.tenant_id AND NOT u.id=ANY(c.path)) SELECT 1 FROM chain WHERE id=NEW.id)
 THEN RAISE EXCEPTION 'reporting cycle' USING ERRCODE='23514'; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM app.users c JOIN app.hierarchy_levels l ON l.tenant_id=c.tenant_id AND l.id=c.hierarchy_level_id
 WHERE c.tenant_id=NEW.tenant_id AND c.reporting_supervisor_id=NEW.id AND (l.level_rank<=own_rank OR NOT NEW.active))
 THEN RAISE EXCEPTION 'invalid subordinate rank or inactive supervisor' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER validate_reporting_chain BEFORE INSERT OR UPDATE OF hierarchy_level_id,reporting_supervisor_id,role,active ON app.users FOR EACH ROW EXECUTE FUNCTION app.validate_reporting_chain();
CREATE FUNCTION app.reject_event_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'immutable event log' USING ERRCODE='42501'; END; $$;
CREATE TRIGGER immutable_events BEFORE UPDATE OR DELETE ON app.event_logs FOR EACH ROW EXECUTE FUNCTION app.reject_event_mutation();
CREATE INDEX event_logs_search ON app.event_logs(tenant_id,occurred_at DESC,action);
CREATE INDEX employee_supervisor ON app.users(tenant_id,reporting_supervisor_id);
CREATE INDEX expense_queue ON app.expenses(tenant_id,supervisor_id,status,expense_date);
CREATE INDEX od_queue ON app.overduty_requests(tenant_id,supervisor_id,status,duty_date);
CREATE INDEX enterprise_jobs_ready ON app.enterprise_jobs(tenant_id,available_at) WHERE delivered_at IS NULL;

CREATE TABLE app.direct_messages(
 tenant_id uuid NOT NULL REFERENCES control.tenants(id), id uuid NOT NULL DEFAULT gen_random_uuid(),
 sender_id uuid NOT NULL, recipient_id uuid NOT NULL, body text NOT NULL CHECK(length(body) BETWEEN 1 AND 2000),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,sender_id) REFERENCES app.users(tenant_id,id), FOREIGN KEY(tenant_id,recipient_id) REFERENCES app.users(tenant_id,id)
);
ALTER TABLE app.direct_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.direct_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON app.direct_messages USING(tenant_id=app.current_tenant()) WITH CHECK(tenant_id=app.current_tenant());
CREATE INDEX direct_message_conversation ON app.direct_messages(tenant_id,recipient_id,created_at DESC);
