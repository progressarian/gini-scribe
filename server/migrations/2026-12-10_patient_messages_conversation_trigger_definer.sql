-- ============================================================
-- Patient app chat: "permission denied for table conversations" (42501)
--
-- WHY. 2026-10-11_patient_app_rls.sql gives the app's `authenticated` token
-- only UPDATE (patient_unread_count) on conversations. But every insert into
-- patient_messages fires trg_patient_messages_update_conversation, whose
-- function was SECURITY INVOKER, so it ran as the patient and tried to write
-- last_message_at / last_message_preview / last_sender / team_unread_count.
-- The column grant rejected it and the whole message insert failed.
--
-- HOW. Run the trigger function as its owner (SECURITY DEFINER) with a pinned
-- search_path, so the cache columns are maintained by the DB rather than by
-- whoever inserted the message. Widening the patient's grant instead would let
-- the app rewrite those columns directly.
--
-- GUARD. A definer function bypasses RLS, so the UPDATE now also requires the
-- conversation to belong to the message's patient. Without it a patient could
-- insert a message on their own patient_id carrying someone else's
-- conversation_id and bump that conversation. Checked on 2026-12-10: 0 of 109
-- existing messages point at another patient's conversation, so staff/server
-- inserts are unaffected.
--
-- EXECUTE is revoked from PUBLIC per the note in 2026-10-11_patient_app_rls.sql.
-- Triggers do not need EXECUTE on their function to fire.
--
-- Run: node migrations/_runOne.mjs migrations/2026-12-10_patient_messages_conversation_trigger_definer.sql
--
-- Rollback: re-create the function without SECURITY DEFINER / SET search_path
-- and without the patient_id condition.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.patient_messages_update_conversation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NEW.conversation_id IS NULL THEN RETURN NEW; END IF;
  UPDATE public.conversations
     SET last_message_at = NEW.created_at,
         last_message_preview = LEFT(COALESCE(NEW.message, '[attachment]'), 120),
         last_sender = CASE WHEN NEW.direction = 'outbound' THEN 'patient' ELSE 'team' END,
         team_unread_count = CASE
           WHEN NEW.direction = 'outbound' THEN team_unread_count + 1
           ELSE team_unread_count END,
         patient_unread_count = CASE
           WHEN NEW.direction = 'inbound' THEN patient_unread_count + 1
           ELSE patient_unread_count END
   WHERE id = NEW.conversation_id
     AND patient_id = NEW.patient_id::text;
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.patient_messages_update_conversation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.patient_messages_update_conversation() TO service_role;

COMMIT;
