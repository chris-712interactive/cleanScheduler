-- Staff can attach an ambiguous SMS thread to one customer.
-- Apply by hand after 0142. Do not apply this file from an agent.
--
-- customer_link is match when the contact number matched exactly one customer,
-- and staff when someone in the office chose. It is null when the thread is
-- unassigned. Two or more matches clear it so the office chooses again.

alter table public.tenant_sms_conversations
  add column if not exists customer_link text null;

alter table public.tenant_sms_conversations
  drop constraint if exists tenant_sms_conversations_customer_link_check;

alter table public.tenant_sms_conversations
  add constraint tenant_sms_conversations_customer_link_check
  check (
    customer_link is null
    or (
      customer_link in ('match', 'staff')
      and customer_id is not null
    )
  );

comment on column public.tenant_sms_conversations.customer_link is
  'match: exactly one customer shared this phone. staff: the office chose. Null when unassigned, including when two or more customers share the phone.';
