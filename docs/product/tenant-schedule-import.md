# Tenant schedule import

**Status:** Implemented (2026-12-28) — Jobber Visits, Jobber Recurring jobs, Housecall Pro jobs, and a generic column map at `/schedule/import`. Owners and admins with schedule and customer manage. Import does not send email, SMS, or webhooks.  
**Audience:** Tenant owners and admins  
**Related:** Customer CSV import (`/customers/import`), office schedule, recurring series

## Purpose

After customers are in the workspace, an owner or admin can upload a competitor schedule CSV and create upcoming one-off visits and recurring series. The import never creates customers or service addresses.

## Sources

| Source                       | File                                                                                                                                                   | What it creates                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| Jobber Visits report         | `Job #`, `Date`, `Visit title`, client and service address columns, `Visit completed`, `Scheduled duration`                                            | One-off upcoming visits                                 |
| Jobber Recurring jobs report | `Job #`, `Visit frequency`, `Schedule start date`, `Schedule end date`                                                                                 | Recurring series, then visits in the series horizon     |
| Housecall Pro jobs CSV       | `Invoice`, `HCP Id`, `Date`, `End Time`, customer and address columns, `Job Status`                                                                    | One-off visits only                                     |
| Spreadsheet                  | Owner maps columns. ZenMaid headers such as `Customer Full Name`, `Service Frequency`, `Recurrence`, and `Appointment Date` are suggested when present | Visits, or a series when a frequency is on the same row |

ZenMaid, Launch27, BookingKoala, Swept, and Automaid are not confirmed presets.

## What the office sees

1. Upload a CSV (5 MB, 10,000 rows).
2. Preview creates, skips with reasons, unmatched customers, and duplicates.
3. Confirm. Confirm stays unavailable when the preview has nothing new. Re-uploading the same file creates nothing new. After a series import, the result names visits generated for those series.

Rows with a date and no start time land at 9:00 AM workspace time and are flagged. Visit reminders stay off unless the office checks **Send visit reminders for imported visits**. A recurring job that started in the past is imported when it has no end date or a future end date. When a spreadsheet lists many appointments for the same recurring job, cancelled and completed rows stay skipped, and the series starts from the earliest upcoming usable appointment.

## Out of scope

Creating customers, properties, or services; past or completed visits; quotes, invoices, payments, and saved cards; `.xlsx`; live API sync; undo; background import jobs; inferring recurrence from a list of visits. Employee import and imported visit assignment are a separate step at `/employees/import`.
